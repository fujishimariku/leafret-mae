# tracker/consumers.py - リファクタリング版
import asyncio
import importlib
import json
import logging
import re
import time
import uuid
import weakref
from contextlib import asynccontextmanager
from datetime import datetime, timedelta
from math import radians, cos, sin, asin, sqrt
from typing import Any, Dict, List, Optional, Tuple

from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncWebsocketConsumer
from django.conf import settings
from django.core.cache import cache
from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import Q
from django.db.utils import OperationalError
from django.utils import timezone
from django.utils.html import escape

from .models import ChatMessage, ChatUnreadCount, LocationData, LocationSession, PushSubscription

logger = logging.getLogger(__name__)

# =============================================================================
# 設定・ユーティリティ
# =============================================================================


class Config:
    """各種サーバ設定・閾値"""
    MAX_PARTICIPANT_NAME_LENGTH = 30
    MAX_IMAGE_SIZE = 50 * 1024 * 1024  # 50MB
    ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"]
    MAX_WEBSOCKET_MESSAGE_SIZE = 50 * 1024 * 1024  # 50MB
    MAX_MESSAGES_PER_MINUTE = 100
    OFFLINE_DELAY = 40
    ALLOWED_STATUSES = ["waiting", "sharing", "stopped"]
    ALLOWED_NOTIFICATION_TYPES = ["info", "success", "warning", "danger", "secondary"]
    MIN_SAVE_INTERVAL_SECONDS = 3
    MIN_DISTANCE_METERS = 3.0
    ACCURACY_SAVE_THRESHOLD = 5.0
    FORCE_SAVE_MAX_AGE_SECONDS = 30
    STAY_DISTANCE_THRESHOLD = 30
    ALLOWED_MESSAGE_TYPES = [
        "join", "location_update", "name_update", "background_status_update",
        "immediate_foreground_return", "stop_sharing", "sync_status", "offline",
        "leave", "ping", "notification", "chat_message", "typing_indicator",
        "request_chat_history", "mark_as_read", "stay_reset", "stay_time_update",
        "single_participant_update", "delete_message", "admin_announcement",
        "request_locations",
    ]


EARTH_RADIUS_M = 6_371_000


def _safe_float(v: Any) -> Optional[float]:
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def _is_uuid(v: str) -> bool:
    try:
        uuid.UUID(v)
        return True
    except Exception:
        return False


def _has_real_location(lat: Optional[float], lng: Optional[float]) -> bool:
    return lat is not None and lng is not None and lat != 999.0 and lng != 999.0


def _haversine_m(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    """ハバーサインの公式で2点間の距離[m]を返す"""
    lon1, lat1, lon2, lat2 = map(radians, [lon1, lat1, lon2, lat2])
    dlon, dlat = lon2 - lon1, lat2 - lat1
    a = sin(dlat / 2) ** 2 + cos(lat1) * cos(lat2) * sin(dlon / 2) ** 2
    return EARTH_RADIUS_M * 2 * asin(sqrt(a))


# =============================================================================
# コンシューマ
# =============================================================================


# =============================================================================
# 修正1: 分散ロック機能（キャッシュ競合対策）
# =============================================================================


class DistributedLock:
    """Redis分散ロック（SETNX使用）"""
    
    def __init__(self, key: str, timeout: int = 5):
        self.key = f"lock:{key}"
        self.timeout = timeout
        self.acquired = False
    
    async def acquire(self) -> bool:
        """ロック取得"""
        try:
            result = cache.add(self.key, "1", self.timeout)
            self.acquired = result
            return result
        except Exception as e:
            logger.warning(f"[LOCK] Acquire failed: {e}")
            return False
    
    async def release(self):
        """ロック解放"""
        if self.acquired:
            try:
                cache.delete(self.key)
            except Exception as e:
                logger.warning(f"[LOCK] Release failed: {e}")
            finally:
                self.acquired = False


@asynccontextmanager
async def distributed_lock(key: str, timeout: int = 5):
    """分散ロックのコンテキストマネージャ"""
    lock = DistributedLock(key, timeout)
    try:
        acquired = await lock.acquire()
        if not acquired:
            await asyncio.sleep(0.1)
            acquired = await lock.acquire()
        yield acquired
    finally:
        await lock.release()


# =============================================================================
# 修正5: 安全なタイマー管理（タイマーリーク対策）
# =============================================================================


class SafeTimerManager:
    """
    安全なタイマー管理クラス
    - WeakRefでコンシューマへの参照を保持
    - 自動クリーンアップ
    - 最大タイマー数制限
    """
    MAX_TIMERS_PER_SESSION = 100
    
    def __init__(self, consumer: 'LocationConsumer'):
        self._consumer_ref = weakref.ref(consumer)
        self._timers: Dict[str, asyncio.Task] = {}
        self._lock = asyncio.Lock()
    
    @property
    def consumer(self) -> Optional['LocationConsumer']:
        return self._consumer_ref()
    
    async def start_timer(self, participant_id: str, coro_factory) -> bool:
        """タイマー開始（既存があれば停止してから開始）"""
        async with self._lock:
            if len(self._timers) >= self.MAX_TIMERS_PER_SESSION:
                await self._cleanup_completed_timers_unlocked()
                if len(self._timers) >= self.MAX_TIMERS_PER_SESSION:
                    return False
            
            await self._stop_timer_unlocked(participant_id)
            
            consumer = self.consumer
            if not consumer:
                return False
            
            task = asyncio.create_task(
                coro_factory(),
                name=f"stay_timer_{participant_id}"
            )
            
            def on_done(t):
                asyncio.create_task(self._on_timer_done(participant_id, t))
            
            task.add_done_callback(on_done)
            self._timers[participant_id] = task
            return True
    
    async def stop_timer(self, participant_id: str):
        """タイマー停止"""
        async with self._lock:
            await self._stop_timer_unlocked(participant_id)
    
    async def _stop_timer_unlocked(self, participant_id: str):
        """ロックなしでタイマー停止（内部用）"""
        task = self._timers.pop(participant_id, None)
        if task and not task.done():
            task.cancel()
            try:
                await asyncio.wait_for(asyncio.shield(task), timeout=2.0)
            except (asyncio.CancelledError, asyncio.TimeoutError):
                pass
    
    async def _on_timer_done(self, participant_id: str, task: asyncio.Task):
        """タイマー完了時のコールバック"""
        async with self._lock:
            current = self._timers.get(participant_id)
            if current is task:
                self._timers.pop(participant_id, None)
    
    async def _cleanup_completed_timers_unlocked(self):
        """完了済みタイマーのクリーンアップ"""
        to_remove = [pid for pid, task in self._timers.items() if task.done()]
        for pid in to_remove:
            self._timers.pop(pid, None)
    
    async def cleanup_all(self):
        """全タイマーをクリーンアップ"""
        async with self._lock:
            tasks = list(self._timers.values())
            self._timers.clear()
        
        for task in tasks:
            if not task.done():
                task.cancel()
        
        if tasks:
            try:
                await asyncio.wait(tasks, timeout=5.0)
            except Exception:
                pass


class LocationConsumer(AsyncWebsocketConsumer):
    """位置共有・チャット用 WebSocket コンシューマ"""

    # 修正4: クラスレベルの接続追跡（再接続時の重複対策）
    _active_connections: Dict[str, Dict[str, Any]] = {}
    _connection_lock = asyncio.Lock()

    # -------------------------------------------------------------------------
    # ライフサイクル
    # -------------------------------------------------------------------------

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.session_id: Optional[str] = None
        self.room_group_name: Optional[str] = None
        self.participant_id: Optional[str] = None
        self.client_ip: Optional[str] = None
        self.is_mobile: bool = False
        self.message_count: int = 0
        self.last_message_time = timezone.now()
        self.stay_timers: Dict[str, asyncio.Task] = {}
        self._timer_lock = asyncio.Lock()
        self.participant_name: Optional[str] = None
        self._broadcast_pending: bool = False
        self._broadcast_debounce_time: float = 0.05
        self._last_foreground_return: Dict[str, float] = {}
        self._foreground_return_cooldown: float = 2.0
        # 修正4: 接続追跡用
        self._connection_id: str = str(uuid.uuid4())[:8]
        # 修正5: 安全なタイマー管理
        self._timer_manager: Optional[SafeTimerManager] = None
        # BUG-005 FIX: バックグラウンドタスクの追跡
        self._background_tasks: set = set()
        # BUG-008 FIX: セッション単位のレート制限用キャッシュキー
        self._rate_limit_key: Optional[str] = None

    async def connect(self):
        """WebSocket接続処理"""
        try:
            self.session_id = self.scope["url_route"]["kwargs"]["session_id"]
            self.room_group_name = f"location_{self.session_id}"
            self.client_ip = self._get_client_ip()

            if not self._validate_session_id(self.session_id):
                logger.warning(f"[WS] Invalid session_id: {self.session_id}")
                await self.close(code=4000)
                return

            if not await self._check_session_exists():
                logger.warning(f"[WS] Session not found: {self.session_id}")
                await self.close(code=4404)
                return

            existing = await self._get_participant_by_ip()
            if existing:
                self.participant_id = existing["participant_id"]

            await self.channel_layer.group_add(self.room_group_name, self.channel_name)
            await self.accept()
            logger.info(f"[接続] session={self.session_id}")

        except Exception as e:
            logger.error(f"[WS] Connection error: {e}")
            await self.close(code=4500)

    async def disconnect(self, close_code):
        """WebSocket切断処理"""
        try:
            # 修正4: 接続登録を解除
            await self._unregister_connection()
            
            is_explicit_leave = getattr(self, "_is_leaving", False)
            is_normal_close = close_code in (1000, 1001)
            set_background = not is_explicit_leave and (is_normal_close or close_code >= 1006)

            if is_explicit_leave:
                logger.info(f"[退出] session={self.session_id}")

            await self._cleanup_resources()

            if set_background and self.participant_id:
                try:
                    await self._set_background_with_last_seen()
                except Exception as e:
                    logger.error(f"[WS] set_background error: {e}")

        except Exception as e:
            logger.error(f"[WS] disconnect error: {e}")
        finally:
            try:
                if self.room_group_name:
                    await self.channel_layer.group_discard(self.room_group_name, self.channel_name)
            except Exception as e:
                logger.error(f"[WS] group_discard error: {e}")

    async def _cleanup_resources(self):
        """リソース開放"""
        # 修正5: タイマーマネージャのクリーンアップ
        if self._timer_manager:
            await self._timer_manager.cleanup_all()
            self._timer_manager = None
        
        # BUG-005 FIX: バックグラウンドタスクのクリーンアップ
        for task in list(self._background_tasks):
            if not task.done():
                task.cancel()
        if self._background_tasks:
            try:
                await asyncio.gather(*self._background_tasks, return_exceptions=True)
            except Exception:
                pass
            self._background_tasks.clear()
        
        to_cancel: List[asyncio.Task] = []
        async with self._timer_lock:
            to_cancel = list(self.stay_timers.values())
            self.stay_timers.clear()

        for t in to_cancel:
            try:
                t.cancel()
            except Exception:
                pass

        if to_cancel:
            try:
                await asyncio.wait(to_cancel, timeout=5.0)
            except Exception:
                pass

    @database_sync_to_async
    def _set_background_with_last_seen(self):
        """バックグラウンド状態更新"""
        for attempt in range(3):
            try:
                with transaction.atomic():
                    session = LocationSession.objects.select_for_update(skip_locked=True).filter(
                        session_id=self.session_id
                    ).first()
                    if not session:
                        if attempt < 2:
                            time.sleep(0.1 * (attempt + 1))
                            continue
                        session = LocationSession.objects.filter(session_id=self.session_id).first()
                        if not session:
                            return

                    now = timezone.now()
                    LocationData.objects.filter(
                        session=session, participant_id=self.participant_id, is_active=True
                    ).update(is_background=True, background_entered_at=now, last_seen_at=now, is_online=True)
                return
            except OperationalError as e:
                if attempt >= 2:
                    logger.error(f"[WS] BG update failed: {e}")
                    return
                time.sleep(0.1 * (2 ** attempt))
            except Exception as e:
                logger.error(f"[WS] BG error: {e}")
                return

    # -------------------------------------------------------------------------
    # 修正4: 接続追跡（再接続時の重複対策）
    # -------------------------------------------------------------------------

    async def _register_connection(self):
        """接続を登録し、同一参加者の古い接続を切断"""
        if not self.participant_id or not self.session_id:
            return
        
        connection_key = f"{self.session_id}:{self.participant_id}"
        
        async with LocationConsumer._connection_lock:
            existing = LocationConsumer._active_connections.get(connection_key)
            if existing and existing['connection_id'] != self._connection_id:
                old_channel = existing.get('channel_name')
                if old_channel:
                    try:
                        await self.channel_layer.send(old_channel, {
                            'type': 'force_disconnect',
                            'reason': 'duplicate_connection',
                            'new_connection_id': self._connection_id
                        })
                        logger.info(f"[WS] Forcing disconnect of old connection for {self.participant_id[:8]}")
                    except Exception as e:
                        logger.warning(f"[WS] Failed to notify old connection: {e}")
            
            LocationConsumer._active_connections[connection_key] = {
                'connection_id': self._connection_id,
                'channel_name': self.channel_name,
                'connected_at': timezone.now().isoformat()
            }

    async def _unregister_connection(self):
        """接続登録を解除"""
        if not self.participant_id or not self.session_id:
            return
        
        connection_key = f"{self.session_id}:{self.participant_id}"
        
        async with LocationConsumer._connection_lock:
            existing = LocationConsumer._active_connections.get(connection_key)
            if existing and existing['connection_id'] == self._connection_id:
                del LocationConsumer._active_connections[connection_key]

    async def force_disconnect(self, event: Dict[str, Any]):
        """強制切断ハンドラ（channel_layer.sendから呼び出される）"""
        reason = event.get('reason', 'unknown')
        logger.info(f"[WS] Force disconnect received: {reason}")
        
        await self.send_json({
            'type': 'force_disconnect',
            'reason': reason,
            'message': '別のタブまたはデバイスから接続されました'
        })
        
        await self.close(code=4409)  # 4409 = Conflict

    # -------------------------------------------------------------------------
    # 受信・ディスパッチ
    # -------------------------------------------------------------------------

    async def receive(self, text_data: str):
        """メッセージ受信処理"""
        if len(text_data) > Config.MAX_WEBSOCKET_MESSAGE_SIZE:
            await self.close(code=4413)
            return

        try:
            data = json.loads(text_data)
            msg_type = data.get("type")

            # if msg_type not in {"location_update", "ping", "sync_status", "stay_time_update"}:
            #     if not await self._check_rate_limit():
            #         await self.close(code=4429)
            #         return

            if msg_type not in Config.ALLOWED_MESSAGE_TYPES:
                await self._send_error("無効なメッセージタイプです")
                return

            await self._dispatch_message(msg_type, data)

        except json.JSONDecodeError:
            await self._send_error("無効なJSONフォーマットです")
        except Exception as e:
            logger.error(f"[WS] Message error: {e}")
            await self._send_error("メッセージ処理中にエラーが発生しました")

    async def _dispatch_message(self, msg_type: str, data: Dict[str, Any]):
        """メッセージディスパッチ"""
        handlers = {
            "join": self._handle_join,
            "location_update": self._handle_location_update,
            "name_update": self._handle_name_update,
            "background_status_update": self._handle_background_status_update,
            "immediate_foreground_return": self._handle_immediate_foreground_return,
            "stop_sharing": self._handle_stop_sharing,
            "sync_status": self._handle_sync_status,
            "leave": self._handle_leave,
            "ping": self._handle_ping,
            "notification": self._handle_notification,
            "chat_message": self._handle_chat_message,
            "typing_indicator": self._handle_typing_indicator,
            "request_chat_history": self._handle_chat_history_request,
            "mark_as_read": self._handle_mark_as_read,
            "stay_reset": self._handle_stay_reset,
            "stay_time_update": self._handle_stay_time_update,
            "single_participant_update": self._handle_single_participant_update,
            "delete_message": self._handle_delete_message,
            "admin_announcement": self._handle_admin_announcement,
            "request_locations": self._handle_request_locations,
        }
        handler = handlers.get(msg_type)
        if handler:
            await handler(data)

    # -------------------------------------------------------------------------
    # キャッシュ管理（共通化）
    # -------------------------------------------------------------------------

    def _invalidate_cache(self):
        """キャッシュ無効化（共通メソッド） - BUG-007 FIX: 例外ログ追加"""
        try:
            cache.delete(f"locations_{self.session_id}")
        except Exception as e:
            logger.warning(f"[CACHE] Failed to invalidate cache for session {self.session_id}: {e}")

    def _invalidate_cache_with_version(self):
        """バージョン付きキャッシュ無効化 - BUG-007 FIX: 例外ログ追加"""
        try:
            ver_key = f"locations_version_{self.session_id}"
            ver = cache.get(ver_key, 0) or 0
            cache.set(ver_key, ver + 1, timeout=60)
            cache.delete(f"locations_{self.session_id}")
        except Exception as e:
            logger.warning(f"[CACHE] Failed to invalidate versioned cache for session {self.session_id}: {e}")

    # -------------------------------------------------------------------------
    # 単体参加者アップデート
    # -------------------------------------------------------------------------

    async def _handle_single_participant_update(self, data: Dict[str, Any]):
        """特定参加者の位置更新処理"""
        try:
            participant_id = self._validate_participant_id(data.get("participant_id"))
            participant_name = self._sanitize_participant_name(data.get("participant_name", ""))
            lat, lng = self._validate_coordinates(data.get("latitude"), data.get("longitude"))
            accuracy = self._validate_accuracy(data.get("accuracy"))

            if not await self._check_session_valid():
                await self.send_json({"type": "session_expired", "message": "Session has expired"})
                return

            save_result = await self._save_location_data({
                "participant_id": participant_id,
                "participant_name": participant_name,
                "latitude": lat, "longitude": lng, "accuracy": accuracy,
                "is_background": bool(data.get("is_background", False)),
                "is_online": True, "status": data.get("status", "sharing"),
                "has_shared_before": True,
            })

            await self._handle_timer_action(participant_id, save_result.get("timer_action"))

            if save_result.get("should_broadcast", True):
                await self._broadcast_locations(force_refresh=save_result.get("status_changed", False))
            else:
                nearby = await self._find_nearby_participants(participant_id, lat, lng)
                if nearby:
                    await self._broadcast_locations(force_refresh=save_result.get("status_changed", False))
                else:
                    await self._broadcast_single_participant(participant_id)

        except ValidationError as e:
            await self._send_error(str(e))
        except Exception as e:
            logger.error(f"[LOC] Single update error: {e}")

    async def _handle_timer_action(self, participant_id: str, action: Optional[str]):
        """タイマーアクション処理"""
        if action == "start":
            await self._start_stay_timer(participant_id)
        elif action == "restart":
            await self._stop_stay_timer(participant_id)
            await self._start_stay_timer(participant_id)
        elif action == "stop":
            await self._stop_stay_timer(participant_id)

    @database_sync_to_async
    def _find_nearby_participants(self, participant_id: str, lat: float, lng: float) -> List[str]:
        """近接参加者検索（30m以内）"""
        try:
            session = LocationSession.objects.get(session_id=self.session_id)
            nearby = []
            others = LocationData.objects.filter(
                session=session, is_active=True, status="sharing",
                latitude__isnull=False, longitude__isnull=False
            ).exclude(participant_id=participant_id).exclude(latitude=999.0).exclude(longitude=999.0)

            for loc in others:
                try:
                    dist = _haversine_m(float(loc.longitude), float(loc.latitude), float(lng), float(lat))
                    if dist <= 30:
                        nearby.append(loc.participant_id)
                except (TypeError, ValueError):
                    pass
            return nearby
        except Exception:
            return []

    async def _broadcast_single_participant(self, participant_id: str):
        """単体参加者ブロードキャスト"""
        try:
            data = await self._get_single_participant_data(participant_id)
            if data:
                await self.channel_layer.group_send(self.room_group_name, {
                    "type": "single_participant_broadcast",
                    "participant_id": participant_id,
                    "participant_data": data,
                    "timestamp": timezone.now().isoformat(),
                })
        except Exception as e:
            logger.error(f"[CLUSTER] Broadcast error: {e}")

    @database_sync_to_async
    def _get_single_participant_data(self, participant_id: str) -> Optional[Dict[str, Any]]:
        """単体参加者データ取得"""
        try:
            session = LocationSession.objects.get(session_id=self.session_id)
            loc = LocationData.objects.filter(session=session, participant_id=participant_id, is_active=True).first()
            if not loc:
                return None

            has_loc = _has_real_location(loc.latitude, loc.longitude)
            stay_minutes = 0
            if loc.stay_start_time and loc.is_online and loc.status == "sharing":
                stay_minutes = int((timezone.now() - loc.stay_start_time).total_seconds() / 60)
            elif loc.total_stay_minutes:
                stay_minutes = loc.total_stay_minutes

            return {
                "participant_id": loc.participant_id,
                "participant_name": escape(loc.participant_name or f"参加者{loc.participant_id[:4]}"),
                "latitude": float(loc.latitude) if has_loc else None,
                "longitude": float(loc.longitude) if has_loc else None,
                "accuracy": float(loc.accuracy) if has_loc and loc.accuracy else None,
                "last_updated": loc.last_updated.isoformat(),
                "last_seen_at": loc.last_seen_at.isoformat() if loc.last_seen_at else None,
                "is_background": loc.is_background,
                "is_online": loc.is_online,
                "is_mobile": getattr(loc, "is_mobile", False),
                "status": loc.status,
                "has_shared_before": getattr(loc, "has_shared_before", False),
                "stay_minutes": stay_minutes,
            }
        except Exception:
            return None

    async def single_participant_broadcast(self, event: Dict[str, Any]):
        await self.send_json({
            "type": "single_participant_update",
            "participant_id": event["participant_id"],
            "participant_data": event["participant_data"]
        })

    # -------------------------------------------------------------------------
    # 滞在時間
    # -------------------------------------------------------------------------

    async def _handle_stay_reset(self, data: Dict[str, Any]):
        try:
            participant_id = self._validate_participant_id(data.get("participant_id"))
            await self._reset_stay_time(participant_id)
            await self._broadcast_locations()
        except Exception as e:
            logger.error(f"[STAY] Reset error: {e}")

    async def _handle_stay_time_update(self, data: Dict[str, Any]):
        try:
            participant_id = self._validate_participant_id(data.get("participant_id"))
            await self._update_stay_time(participant_id, int(data.get("stay_minutes", 0)))
            await self._broadcast_locations()
        except Exception as e:
            logger.error(f"[STAY] Update error: {e}")

    @database_sync_to_async
    def _reset_stay_time(self, participant_id: str):
        try:
            session = LocationSession.objects.get(session_id=self.session_id)
            LocationData.objects.filter(session=session, participant_id=participant_id).update(
                stay_start_time=timezone.now(), total_stay_minutes=0
            )
        except Exception as e:
            logger.error(f"[STAY] Reset DB error: {e}")

    @database_sync_to_async
    def _update_stay_time(self, participant_id: str, additional_minutes: int):
        try:
            session = LocationSession.objects.get(session_id=self.session_id)
            loc = LocationData.objects.filter(session=session, participant_id=participant_id).first()
            if loc:
                loc.total_stay_minutes = (loc.total_stay_minutes or 0) + additional_minutes
                loc.save()
        except Exception as e:
            logger.error(f"[STAY] Update DB error: {e}")

    async def _start_stay_timer(self, participant_id: str):
        """滞在時間タイマー開始 - 修正5: SafeTimerManager使用"""
        # SafeTimerManagerを使用
        if not self._timer_manager:
            self._timer_manager = SafeTimerManager(self)
        
        async def timer_coro():
            return await self._stay_time_auto_update_task(participant_id)
        
        await self._timer_manager.start_timer(participant_id, timer_coro)
        
        # 互換性のため既存のタイマー辞書もクリア
        async with self._timer_lock:
            existing = self.stay_timers.pop(participant_id, None)
            if existing and not existing.done():
                existing.cancel()

    async def _cleanup_timer_done(self, participant_id: str):
        async with self._timer_lock:
            task = self.stay_timers.get(participant_id)
            if task and task.done():
                self.stay_timers.pop(participant_id, None)

    async def _stop_stay_timer(self, participant_id: str):
        """滞在時間タイマー停止 - 修正5: SafeTimerManager使用"""
        # SafeTimerManagerのタイマーを停止
        if self._timer_manager:
            await self._timer_manager.stop_timer(participant_id)
        
        # 互換性のため既存のタイマー辞書もクリア
        async with self._timer_lock:
            task = self.stay_timers.pop(participant_id, None)
            if task and not task.done():
                task.cancel()
                try:
                    await asyncio.wait_for(task, timeout=2.0)
                except (asyncio.CancelledError, asyncio.TimeoutError):
                    pass

    async def _stay_time_auto_update_task(self, participant_id: str):
        """60秒ごとに滞在時間を自動更新"""
        consecutive_errors = 0
        try:
            while True:
                try:
                    await asyncio.sleep(60)
                    updated = await self._update_stay_time_auto(participant_id)
                    if updated:
                        consecutive_errors = 0
                        await self._broadcast_locations()
                    else:
                        break
                except asyncio.CancelledError:
                    raise
                except Exception as e:
                    consecutive_errors += 1
                    logger.error(f"[STAY] Auto update error ({consecutive_errors}/3): {e}")
                    if consecutive_errors >= 3:
                        break
                    await asyncio.sleep(5)
        except asyncio.CancelledError:
            pass

    @database_sync_to_async
    def _update_stay_time_auto(self, participant_id: str) -> bool:
        try:
            session = LocationSession.objects.get(session_id=self.session_id)
            loc = LocationData.objects.filter(session=session, participant_id=participant_id, is_active=True).first()
            if not loc or loc.status != "sharing" or not loc.is_online or not loc.stay_start_time:
                return False
            new_minutes = int((timezone.now() - loc.stay_start_time).total_seconds() / 60)
            if new_minutes != loc.total_stay_minutes:
                loc.total_stay_minutes = new_minutes
                loc.save()
                return True
            return False
        except Exception:
            return False

    # -------------------------------------------------------------------------
    # チャット
    # -------------------------------------------------------------------------

    async def _handle_chat_history_request(self, data: Dict[str, Any]):
        try:
            session_id = data.get("session_id")
            participant_id = self._validate_participant_id(data.get("participant_id"))
            history = await self._get_chat_history(session_id, participant_id)
            unread = await self._get_unread_counts(session_id, participant_id)
            await self.send_json({"type": "chat_history", "messages": history, "unread_counts": unread})
            await self._broadcast_group_read_status_snapshot()
        except Exception as e:
            logger.error(f"[CHAT] History error: {e}")

    @database_sync_to_async
    def _get_chat_history(self, session_id: str, participant_id: str) -> Dict[str, Any]:
        """チャット履歴取得"""
        try:
            cutoff = timezone.now() - timedelta(hours=24)
            session = LocationSession.objects.get(session_id=session_id)
            messages = ChatMessage.objects.filter(session=session, timestamp__gte=cutoff).order_by("timestamp")

            result = {"group": [], "individual": {}}
            deleted_ids = {m.client_message_id or str(m.id) for m in messages if m.is_deleted}
            to_update = []

            for msg in messages:
                rb = list(msg.read_by or [])
                if msg.sender_id and msg.sender_id not in rb:
                    rb.append(msg.sender_id)
                    msg.read_by = rb
                    to_update.append(msg)

                base = {
                    "sender_id": msg.sender_id, "sender_name": msg.sender_name,
                    "message_type": msg.message_type, "timestamp": msg.timestamp.isoformat(),
                    "target_id": msg.target_id, "is_read": msg.is_read,
                    "message_id": msg.client_message_id or str(msg.id),
                    "read_by": rb, "is_deleted": msg.is_deleted,
                }

                if msg.reply_to:
                    reply_data = dict(msg.reply_to) if isinstance(msg.reply_to, dict) else msg.reply_to
                    if isinstance(reply_data, dict):
                        reply_id = reply_data.get("message_id")
                        if reply_id and reply_id in deleted_ids:
                            reply_data = reply_data.copy()
                            reply_data["is_deleted"] = True
                    base["reply_to"] = reply_data

                if msg.message_type == "system":
                    base["system_type"] = msg.system_type
                    base["text"] = msg.text
                elif msg.message_type == "image" and not msg.is_deleted:
                    base["image_thumbnail"] = msg.image_thumbnail
                    base["image_data"] = msg.image_data
                    base["image_mime_type"] = msg.image_mime_type
                elif msg.message_type == "stamp" and not msg.is_deleted:
                    base.update({
                        "stamp_type": msg.stamp_type, "stamp_icon": msg.stamp_icon,
                        "stamp_label": msg.stamp_label, "stamp_image": msg.stamp_image,
                        "stamp_name": msg.stamp_name
                    })
                else:
                    base["text"] = msg.text if not msg.is_deleted else "削除されました。"

                if msg.chat_type == "group":
                    result["group"].append(base)
                else:
                    conv_key = msg.sender_id if msg.target_id == participant_id else msg.target_id
                    if conv_key and conv_key != participant_id:
                        result["individual"].setdefault(conv_key, []).append(base)

            if to_update:
                with transaction.atomic():
                    ChatMessage.objects.bulk_update(to_update, ['read_by'], batch_size=500)

            return result
        except Exception as e:
            logger.error(f"[CHAT] History error: {e}")
            return {"group": [], "individual": {}}

    async def _handle_chat_message(self, data: Dict[str, Any]):
        """チャットメッセージ処理"""
        try:
            chat_type = data.get("chat_type", "group")
            msg_type = data.get("message_type", "text")
            sender_id = self._validate_participant_id(data.get("sender_id"))
            sender_name = self._sanitize_participant_name(data.get("sender_name", "")) or f"参加者{sender_id[:4]}"
            timestamp = data.get("timestamp", timezone.now().isoformat())
            reply_to = data.get("reply_to")

            if msg_type == "text":
                text = self._sanitize_message(data.get("text", ""))
                if not text:
                    await self._send_error("メッセージが空です")
                    return

                await self._save_chat_message({
                    "session_id": self.session_id, "chat_type": chat_type,
                    "message_type": "text", "sender_id": sender_id, "sender_name": sender_name,
                    "target_id": data.get("target_id"), "text": text, "timestamp": timestamp,
                    "message_id": data.get("message_id"), "reply_to": reply_to,
                })

                await self.channel_layer.group_send(self.room_group_name, {
                    "type": "chat_broadcast", "chat_type": chat_type, "message_type": "text",
                    "sender_id": sender_id, "sender_name": sender_name,
                    "target_id": data.get("target_id"), "text": text, "timestamp": timestamp,
                    "message_id": data.get("message_id"), "reply_to": reply_to,
                    "server_timestamp": timezone.now().isoformat(),
                })

                await self._send_chat_push(chat_type, data.get("target_id"), sender_id, sender_name, text[:100])

            elif msg_type == "image":
                image_data = data.get("image_data")
                mime_type = data.get("image_mime_type")
                if not image_data:
                    await self._send_error("画像データがありません")
                    return
                if mime_type not in Config.ALLOWED_IMAGE_TYPES:
                    await self._send_error("サポートされていない画像形式です")
                    return
                if len(image_data) > Config.MAX_IMAGE_SIZE * 1.4:
                    await self._send_error("画像サイズが大きすぎます")
                    return

                await self._save_chat_message({
                    "session_id": self.session_id, "chat_type": chat_type,
                    "message_type": "image", "sender_id": sender_id, "sender_name": sender_name,
                    "target_id": data.get("target_id"), "image_data": image_data,
                    "image_mime_type": mime_type, "image_thumbnail": data.get("image_thumbnail"),
                    "timestamp": timestamp, "message_id": data.get("message_id"), "reply_to": reply_to,
                })

                broadcast = {
                    "type": "chat_broadcast", "chat_type": chat_type, "message_type": "image",
                    "sender_id": sender_id, "sender_name": sender_name,
                    "target_id": data.get("target_id"), "image_thumbnail": data.get("image_thumbnail"),
                    "image_data": image_data, "image_mime_type": mime_type,
                    "timestamp": timestamp, "message_id": data.get("message_id"),
                    "server_timestamp": timezone.now().isoformat(),
                }
                if reply_to:
                    broadcast["reply_to"] = reply_to
                await self.channel_layer.group_send(self.room_group_name, broadcast)
                await self._send_chat_push(chat_type, data.get("target_id"), sender_id, sender_name, "📷 画像を送信しました")

            elif msg_type == "stamp":
                stamp_type = data.get("stamp_type", "emoji")
                stamp_icon = data.get("stamp_icon")
                stamp_image = data.get("stamp_image")
                if stamp_type == "emoji" and not stamp_icon:
                    await self._send_error("スタンプアイコンがありません")
                    return
                if stamp_type == "image" and not stamp_image:
                    await self._send_error("スタンプ画像がありません")
                    return

                await self._save_chat_message({
                    "session_id": self.session_id, "chat_type": chat_type,
                    "message_type": "stamp", "sender_id": sender_id, "sender_name": sender_name,
                    "target_id": data.get("target_id"), "stamp_type": stamp_type,
                    "stamp_icon": stamp_icon, "stamp_label": data.get("stamp_label", ""),
                    "stamp_image": stamp_image, "stamp_name": data.get("stamp_name"),
                    "timestamp": timestamp, "message_id": data.get("message_id"), "reply_to": reply_to,
                })

                broadcast = {
                    "type": "chat_broadcast", "chat_type": chat_type, "message_type": "stamp",
                    "sender_id": sender_id, "sender_name": sender_name,
                    "target_id": data.get("target_id"), "stamp_type": stamp_type,
                    "stamp_icon": stamp_icon, "stamp_label": data.get("stamp_label", ""),
                    "stamp_image": stamp_image, "stamp_name": data.get("stamp_name"),
                    "timestamp": timestamp, "message_id": data.get("message_id"),
                    "server_timestamp": timezone.now().isoformat(),
                }
                if reply_to:
                    broadcast["reply_to"] = reply_to
                await self.channel_layer.group_send(self.room_group_name, broadcast)
                stamp_text = f"[スタンプ: {data.get('stamp_label', '')}]" if data.get('stamp_label') else "[スタンプ]"
                await self._send_chat_push(chat_type, data.get("target_id"), sender_id, sender_name, stamp_text)

        except ValidationError as e:
            await self._send_error(str(e))

    async def _send_chat_push(self, chat_type: str, target_id: Optional[str], sender_id: str, sender_name: str, message: str):
        """チャットPUSH通知送信"""
        if chat_type == "individual" and target_id:
            await self.send_push_notification(target_id, f"{sender_name}からのメッセージ", message)
        elif chat_type == "group":
            await self._send_group_push_notification(sender_id, sender_name, message)

    @database_sync_to_async
    def _save_chat_message(self, data: Dict[str, Any]) -> Optional[int]:
        """チャットメッセージ保存（統合版）"""
        try:
            session = LocationSession.objects.get(session_id=data["session_id"])
            msg_type = data.get("message_type", "text")

            kwargs = {
                "session": session,
                "chat_type": data["chat_type"],
                "message_type": msg_type,
                "sender_id": data["sender_id"],
                "sender_name": data["sender_name"],
                "target_id": data.get("target_id"),
                "client_message_id": data.get("message_id"),
                "reply_to": data.get("reply_to"),
                "timestamp": timezone.now(),
                "is_read": False,
                "read_by": [data["sender_id"]],
            }

            if msg_type == "text":
                kwargs["text"] = data.get("text", "")
            elif msg_type == "image":
                kwargs.update({
                    "image_data": data.get("image_data"),
                    "image_mime_type": data.get("image_mime_type"),
                    "image_thumbnail": data.get("image_thumbnail"),
                })
            elif msg_type == "stamp":
                kwargs.update({
                    "stamp_type": data.get("stamp_type"),
                    "stamp_icon": data.get("stamp_icon"),
                    "stamp_label": data.get("stamp_label"),
                    "stamp_image": data.get("stamp_image"),
                    "stamp_name": data.get("stamp_name"),
                })

            msg = ChatMessage.objects.create(**kwargs)
            return msg.id
        except Exception as e:
            logger.error(f"[CHAT] Save error: {e}")
            return None

    async def _send_group_push_notification(self, sender_id: str, sender_name: str, message: str):
        """グループPUSH通知 - BUG-005 FIX: タスク追跡"""
        notification_key = f"{self.session_id}_{sender_id}_{hash(message)}_{int(time.time() / 5)}"
        lock_key = f"push_lock:{notification_key}"

        if cache.get(lock_key):
            return
        try:
            cache.set(lock_key, 1, timeout=5)
        except Exception:
            pass

        # BUG-005 FIX: タスクを追跡セットに追加
        task = asyncio.create_task(self._send_group_push_impl(sender_id, sender_name, message))
        self._background_tasks.add(task)
        task.add_done_callback(self._background_tasks.discard)

    async def _send_group_push_impl(self, sender_id: str, sender_name: str, message: str):
        try:
            participants = await database_sync_to_async(
                lambda: list(LocationData.objects.filter(
                    session__session_id=self.session_id, is_active=True
                ).exclude(participant_id=sender_id).values('participant_id', 'is_online', 'is_background', 'last_seen_at'))
            )()

            now = timezone.now()
            tasks = []
            for p in participants:
                is_online = (
                    p['is_online'] and not p['is_background'] and
                    p['last_seen_at'] and (now - p['last_seen_at']).total_seconds() <= 60
                )
                if not is_online:
                    tasks.append(self.send_push_notification(p['participant_id'], f"{sender_name}からのメッセージ", message))

            if tasks:
                await asyncio.gather(*tasks, return_exceptions=True)
        except Exception as e:
            logger.error(f"[FCM] Group push error: {e}")

    async def _handle_typing_indicator(self, data: Dict[str, Any]):
        try:
            await self.channel_layer.group_send(self.room_group_name, {
                "type": "typing_broadcast",
                "chat_type": data.get("chat_type", "group"),
                "sender_id": self._validate_participant_id(data.get("sender_id")),
                "sender_name": self._sanitize_participant_name(data.get("sender_name", "")),
                "target_id": data.get("target_id"),
                "is_typing": bool(data.get("is_typing", False)),
                "timestamp": timezone.now().isoformat(),
            })
        except ValidationError as e:
            await self._send_error(str(e))

    async def chat_broadcast(self, event: Dict[str, Any]):
        payload = {
            "type": "chat_message",
            "chat_type": event["chat_type"],
            "message_type": event.get("message_type", "text"),
            "sender_id": event["sender_id"],
            "sender_name": event["sender_name"],
            "target_id": event.get("target_id"),
            "timestamp": event["timestamp"],
            "message_id": event.get("message_id"),
        }
        if event.get("reply_to"):
            payload["reply_to"] = event["reply_to"]
        if event.get("message_type") == "image":
            payload.update({
                "image_thumbnail": event.get("image_thumbnail"),
                "image_data": event.get("image_data"),
                "image_mime_type": event.get("image_mime_type"),
            })
        elif event.get("message_type") == "stamp":
            payload.update({
                "stamp_type": event.get("stamp_type"),
                "stamp_icon": event.get("stamp_icon"),
                "stamp_label": event.get("stamp_label"),
                "stamp_image": event.get("stamp_image"),
                "stamp_name": event.get("stamp_name"),
            })
        else:
            payload["text"] = event.get("text")
        await self.send_json(payload)

    async def typing_broadcast(self, event: Dict[str, Any]):
        await self.send_json({
            "type": "typing_indicator",
            "chat_type": event["chat_type"],
            "sender_id": event["sender_id"],
            "sender_name": event["sender_name"],
            "target_id": event.get("target_id"),
            "is_typing": event["is_typing"],
        })

    async def _handle_mark_as_read(self, data: Dict[str, Any]):
        confirmation_id = data.get("confirmation_id")
        try:
            participant_id = self._validate_participant_id(data.get("participant_id"))
            chat_type = data.get("chat_type", "group")
            sender_id = data.get("sender_id")

            updated = await self._mark_messages_as_read_with_retry(participant_id, chat_type, sender_id)

            if updated:
                await self.channel_layer.group_send(self.room_group_name, {
                    "type": "read_status_batch_broadcast",
                    "reader_id": participant_id,
                    "chat_type": chat_type,
                    "target_id": participant_id if chat_type == "individual" else None,
                    "messages": updated,
                    "timestamp": timezone.now().isoformat(),
                })

            if confirmation_id:
                await self.send_json({
                    "type": "read_confirmation",
                    "confirmation_id": confirmation_id,
                    "chat_type": chat_type,
                    "sender_id": sender_id,
                    "success": True,
                    "timestamp": timezone.now().isoformat(),
                })
        except Exception as e:
            logger.error(f"[READ] Error: {e}")
            if confirmation_id:
                await self.send_json({
                    "type": "read_confirmation",
                    "confirmation_id": confirmation_id,
                    "success": False,
                    "error": str(e),
                })

    async def read_status_batch_broadcast(self, event):
        await self.send_json({
            "type": "read_status_batch_update",
            "reader_id": event.get("reader_id"),
            "chat_type": event.get("chat_type"),
            "target_id": event.get("target_id"),
            "messages": event.get("messages", []),
            "timestamp": event.get("timestamp"),
        })

    async def read_status_broadcast(self, event):
        await self.send_json({
            "type": "read_status_update",
            "reader_id": event.get("reader_id"),
            "chat_type": event.get("chat_type"),
            "message_sender_id": event.get("message_sender_id"),
            "target_id": event.get("target_id"),
            "message_id": event.get("message_id"),
            "read_by": event.get("read_by") or [],
            "ts": event.get("ts"),
        })

    async def _handle_delete_message(self, data: Dict[str, Any]):
        try:
            participant_id = self._validate_participant_id(data.get("participant_id"))
            message_id = data.get("message_id")
            if not message_id:
                await self._send_error("メッセージIDが指定されていません")
                return

            success, msg_type = await self._delete_message(participant_id, message_id)
            if success:
                await self.channel_layer.group_send(self.room_group_name, {
                    "type": "message_deleted_broadcast",
                    "message_id": message_id,
                    "deleted_by": participant_id,
                    "message_type": msg_type,
                    "timestamp": timezone.now().isoformat(),
                })
            else:
                await self._send_error("メッセージの削除に失敗しました")
        except Exception as e:
            logger.error(f"[DELETE] Error: {e}")

    async def message_deleted_broadcast(self, event):
        await self.send_json({
            "type": "message_deleted",
            "message_id": event.get("message_id"),
            "deleted_by": event.get("deleted_by"),
            "message_type": event.get("message_type"),
            "timestamp": event.get("timestamp"),
        })

    async def _handle_admin_announcement(self, data: Dict[str, Any]):
        try:
            text = (
                "📢 お知らせ 「チョコシェアMAP」をご利用の皆さまへ\n"
                "本日19時よりメンテナンス作業を実施いたします。"
                "作業中は一時的に動作が不安定になる可能性がございます。\n"
                "ご不便をおかけいたしますが、あらかじめご了承くださいますようお願い申し上げます。"
            )
            session_ids = await self._get_all_active_session_ids()
            if not session_ids:
                await self.send_json({"type": "admin_announcement_result", "success": False, "count": 0})
                return

            count = 0
            for sid in session_ids:
                try:
                    await self._save_admin_announcement(sid, text)
                    await self.channel_layer.group_send(f"location_{sid}", {
                        "type": "chat_broadcast", "chat_type": "group", "message_type": "text",
                        "sender_id": "system", "sender_name": "システム", "target_id": None,
                        "text": text, "timestamp": timezone.now().isoformat(),
                        "message_id": f"admin-{uuid.uuid4()}", "server_timestamp": timezone.now().isoformat(),
                    })
                    count += 1
                except Exception:
                    pass

            await self.send_json({"type": "admin_announcement_result", "success": True, "count": count})
        except Exception as e:
            logger.error(f"[ADMIN] Error: {e}")

    @database_sync_to_async
    def _get_all_active_session_ids(self) -> List[str]:
        try:
            return list(LocationSession.objects.filter(
                is_active=True, expires_at__gt=timezone.now()
            ).values_list('session_id', flat=True))
        except Exception:
            return []

    @database_sync_to_async
    def _save_admin_announcement(self, session_id: str, text: str):
        try:
            session = LocationSession.objects.get(session_id=session_id)
            ChatMessage.objects.create(
                session=session, chat_type="group", message_type="text",
                sender_id="system", sender_name="システム", text=text,
                client_message_id=f"admin-{uuid.uuid4()}", timestamp=timezone.now(),
                is_read=False, read_by=[],
            )
        except Exception:
            pass

    @database_sync_to_async
    def _delete_message(self, participant_id: str, message_id: str) -> tuple:
        try:
            session = LocationSession.objects.get(session_id=self.session_id)
            message = None

            # 検索: client_message_id → 数値ID → 部分一致
            try:
                message = ChatMessage.objects.get(session=session, client_message_id=message_id, sender_id=participant_id)
            except ChatMessage.DoesNotExist:
                pass

            if not message and message_id.isdigit():
                try:
                    message = ChatMessage.objects.get(session=session, id=int(message_id), sender_id=participant_id)
                except ChatMessage.DoesNotExist:
                    pass

            if not message:
                message = ChatMessage.objects.filter(
                    session=session, client_message_id__icontains=message_id, sender_id=participant_id
                ).first()

            if message:
                msg_type = message.message_type
                actual_id = message.client_message_id or str(message.id)
                message.is_deleted = True
                fields = ['is_deleted']

                if message.message_type == 'text':
                    message.text = "削除されました。"
                    fields.append('text')
                elif message.message_type == 'image':
                    message.image_data = message.image_thumbnail = message.image_mime_type = None
                    fields.extend(['image_data', 'image_thumbnail', 'image_mime_type'])
                elif message.message_type == 'stamp':
                    message.stamp_type = message.stamp_icon = message.stamp_label = None
                    message.stamp_image = message.stamp_name = None
                    fields.extend(['stamp_type', 'stamp_icon', 'stamp_label', 'stamp_image', 'stamp_name'])

                message.save(update_fields=fields)

                # 参照しているリプライを更新
                try:
                    for ref in ChatMessage.objects.filter(session=session, reply_to__message_id=actual_id):
                        ref.reply_to = {"message_id": actual_id, "deleted": True, "sender_name": message.sender_name or '削除されたユーザー'}
                        ref.save(update_fields=['reply_to'])
                except Exception:
                    pass

                return (True, msg_type)
            return (False, None)
        except Exception as e:
            logger.error(f"[DELETE] DB error: {e}")
            return (False, None)

    @database_sync_to_async
    def _collect_recent_group_read_status(self) -> List[Dict[str, Any]]:
        try:
            session = LocationSession.objects.get(session_id=self.session_id)
            cutoff = timezone.now() - timedelta(hours=24)
            qs = ChatMessage.objects.filter(
                session=session, chat_type='group', timestamp__gte=cutoff
            ).exclude(message_type='system').order_by('timestamp')

            snapshot = []
            to_update = []
            for msg in qs:
                rb = list(msg.read_by or [])
                ordered = []
                for pid in rb + ([msg.sender_id] if msg.sender_id else []):
                    if pid and pid not in ordered:
                        ordered.append(pid)
                if ordered != rb:
                    msg.read_by = ordered
                    to_update.append(msg)
                snapshot.append({
                    'message_id': msg.client_message_id or str(msg.id),
                    'sender_id': msg.sender_id,
                    'read_by': ordered,
                })

            if to_update:
                with transaction.atomic():
                    ChatMessage.objects.bulk_update(to_update, ['read_by'], batch_size=500)
            return snapshot
        except Exception:
            return []

    async def _broadcast_group_read_status_snapshot(self):
        try:
            items = await self._collect_recent_group_read_status()
            active_ids = await database_sync_to_async(
                lambda: list(LocationData.objects.filter(
                    session=LocationSession.objects.get(session_id=self.session_id), is_active=True
                ).values_list('participant_id', flat=True))
            )()
            active_set = set(pid for pid in active_ids if pid)

            batch = []
            for it in items:
                sender = it.get("sender_id")
                read_set = set(pid for pid in (it.get("read_by") or []) if pid)
                recipients = active_set - ({sender} if sender else set())
                if recipients and any(pid not in read_set for pid in recipients):
                    batch.append({
                        "message_id": it.get("message_id"),
                        "sender_id": sender,
                        "read_by": list(read_set),
                    })

            if batch:
                await self.channel_layer.group_send(self.room_group_name, {
                    "type": "read_status_batch_broadcast",
                    "reader_id": "server", "chat_type": "group", "target_id": None,
                    "messages": batch, "timestamp": timezone.now().isoformat(),
                })
        except Exception:
            pass

    async def _mark_messages_as_read_with_retry(self, participant_id: str, chat_type: str, sender_id: Optional[str] = None) -> List[Dict]:
        for attempt in range(3):
            try:
                return await self._mark_messages_as_read_impl(participant_id, chat_type, sender_id)
            except OperationalError:
                if attempt >= 2:
                    return []
                await asyncio.sleep(0.1 * (2 ** (attempt + 1)))
            except Exception:
                return []
        return []

    @database_sync_to_async
    def _mark_messages_as_read_impl(self, participant_id: str, chat_type: str, sender_id: Optional[str] = None) -> List[Dict]:
        """既読マーク処理 - 修正2: アトミック更新"""
        updated = []
        
        with transaction.atomic():
            session = LocationSession.objects.get(session_id=self.session_id)
            cutoff = timezone.now() - timedelta(hours=24)

            if chat_type == "group":
                base_filter = Q(session=session, chat_type="group", timestamp__gte=cutoff)
                base_filter &= ~Q(sender_id=participant_id)
            else:
                base_filter = Q(
                    session=session, chat_type="individual",
                    sender_id=sender_id, target_id=participant_id,
                    timestamp__gte=cutoff
                )

            # SELECT FOR UPDATE でロック取得（nowait=Falseで待機）
            messages = list(ChatMessage.objects.select_for_update(nowait=False).filter(base_filter))

            for msg in messages:
                # ロック取得後に再確認
                current_read_by = list(msg.read_by or [])
                if participant_id not in current_read_by:
                    current_read_by.append(participant_id)
                    msg.read_by = current_read_by
                    # 修正2: 個別にsaveして競合を防止
                    msg.save(update_fields=['read_by'])
                    
                    updated.append({
                        "message_id": msg.client_message_id or str(msg.id),
                        "read_by": current_read_by,
                        "sender_id": msg.sender_id
                    })

        return updated

    @database_sync_to_async
    def _get_unread_counts(self, session_id: str, participant_id: str) -> Dict[str, Any]:
        try:
            session = LocationSession.objects.get(session_id=session_id)
            cutoff = timezone.now() - timedelta(hours=24)

            group_msgs = ChatMessage.objects.filter(
                session=session, chat_type='group', timestamp__gte=cutoff
            ).exclude(message_type='system').exclude(sender_id=participant_id)
            group_unread = sum(1 for m in group_msgs if participant_id not in (m.read_by or []))

            active_senders = set(LocationData.objects.filter(
                session=session, is_active=True
            ).values_list('participant_id', flat=True))

            individual = {}
            ind_msgs = ChatMessage.objects.filter(
                session=session, chat_type='individual',
                target_id=participant_id, timestamp__gte=cutoff
            ).exclude(message_type='system').exclude(sender_id=participant_id)

            for m in ind_msgs:
                if m.sender_id in active_senders and participant_id not in (m.read_by or []):
                    individual[m.sender_id] = individual.get(m.sender_id, 0) + 1

            return {'group': group_unread, 'individual': individual}
        except Exception:
            return {'group': 0, 'individual': {}}

    # -------------------------------------------------------------------------
    # 参加・退出・状態同期
    # -------------------------------------------------------------------------

    async def _handle_immediate_foreground_return(self, data: Dict[str, Any]):
        try:
            participant_id = self._validate_participant_id(data.get("participant_id"))
            participant_name = self._sanitize_participant_name(data.get("participant_name", ""))
            is_sharing = bool(data.get("is_sharing", False))
            self.is_mobile = bool(data.get("is_mobile", False))
            self.participant_name = participant_name or self.participant_name

            await self._cleanup_duplicate_on_return(participant_id, self.participant_name or "")
            status = "sharing" if is_sharing else "waiting"

            await self._update_participant_status(
                participant_id, self.participant_name or "",
                is_online=True, status=status, is_background=False,
                immediate_update=True, priority_online=True,
            )
            await self._broadcast_locations(force_refresh=True)
            await self.send_json({
                "type": "immediate_foreground_confirmed",
                "participant_id": participant_id,
                "is_online": True, "is_background": False, "status": status,
                "server_time": timezone.now().isoformat(),
            })
            await self._broadcast_group_read_status_snapshot()
        except ValidationError as e:
            await self._send_error(str(e))
        except Exception as e:
            logger.error(f"[FG] Error: {e}")

    @database_sync_to_async
    def _cleanup_duplicate_on_return(self, participant_id: str, participant_name: str):
        try:
            session = LocationSession.objects.get(session_id=self.session_id)
            dups = LocationData.objects.filter(
                session=session, is_active=True
            ).filter(Q(participant_id=participant_id) | Q(participant_name__iexact=participant_name)).exclude(
                participant_id=self.participant_id
            )
            for dup in dups:
                if not dup.is_online or (timezone.now() - dup.last_seen_at).total_seconds() > 300:
                    dup.is_active = False
                    dup.save()
        except Exception:
            pass

    @database_sync_to_async
    def _get_participant_by_id(self, participant_id: str) -> Optional[Dict[str, Any]]:
        try:
            session = LocationSession.objects.get(session_id=self.session_id)
            p = LocationData.objects.filter(session=session, participant_id=participant_id).first()
            if p:
                return {
                    'participant_id': p.participant_id,
                    'participant_name': p.participant_name,
                    'is_online': p.is_online,
                    'status': p.status
                }
        except Exception:
            pass
        return None

    @database_sync_to_async
    def _update_persistent_id(self, participant_id: str, persistent_id: str):
        try:
            session = LocationSession.objects.get(session_id=self.session_id)
            LocationData.objects.filter(session=session, participant_id=participant_id).update(
                persistent_participant_id=persistent_id
            )
        except Exception:
            pass

    @database_sync_to_async
    def _get_participant_data_full(self, participant_id: str) -> Optional[Dict[str, Any]]:
        try:
            session = LocationSession.objects.get(session_id=self.session_id)
            p = LocationData.objects.filter(session=session, participant_id=participant_id).first()
            if p:
                return {
                    'participant_id': p.participant_id, 'participant_name': p.participant_name,
                    'is_online': p.is_online, 'status': p.status,
                    'has_shared_before': p.has_shared_before, 'latitude': p.latitude,
                    'longitude': p.longitude, 'accuracy': p.accuracy,
                    'is_background': p.is_background, 'persistent_participant_id': p.persistent_participant_id
                }
        except Exception:
            pass
        return None

    @database_sync_to_async
    def _cleanup_duplicate_names_on_join(self, name: str, participant_id: str):
        try:
            session = LocationSession.objects.get(session_id=self.session_id)
            dups = LocationData.objects.filter(
                session=session, participant_name__iexact=name, is_active=True, is_online=False
            ).exclude(participant_id=participant_id)
            for dup in dups:
                dup.is_active = False
                dup.save()
        except Exception:
            pass

    async def _handle_join(self, data: Dict[str, Any]):
        """参加処理"""
        try:
            if not await self._check_session_valid():
                await self.send_json({"type": "session_expired", "message": "このセッションはすでに終了しています"})
                await self.close(code=4001)
                return

            participant_id = self._validate_participant_id(data.get('participant_id'))
            persistent_id = self._validate_participant_id(data.get('persistent_participant_id', participant_id))
            participant_name = self._sanitize_participant_name(data.get('participant_name', ''))
            session_fingerprint = data.get('session_fingerprint', '')
            is_mobile = bool(data.get('is_mobile', False))
            is_background = bool(data.get('is_background', False))
            initial_status = data.get('initial_status', 'waiting')
            request_existing = bool(data.get('request_existing_check', False))
            selected_id = data.get('selected_participant_id')
            selected_new = bool(data.get('selected_as_new', False))

            self.is_mobile = is_mobile
            self.participant_name = participant_name

            cookie_persistent = data.get('cookie_persistent_id')
            cookie_session = data.get('cookie_session_id')
            enhanced_fp = data.get('enhanced_fingerprint', False)

            if initial_status not in Config.ALLOWED_STATUSES:
                initial_status = 'waiting'

            if participant_name and participant_name.strip():
                await self._cleanup_duplicate_names_on_join(participant_name, participant_id)

            # 新規参加者として選択
            if selected_new and selected_id:
                self.participant_id = selected_id
                await self._cleanup_duplicate_names_on_join(participant_name or f'参加者{self.participant_id[:4]}', self.participant_id)
                await self._update_participant_status(
                    self.participant_id, participant_name or f'参加者{self.participant_id[:4]}',
                    is_online=True, status='waiting', is_background=is_background,
                    persistent_id=persistent_id, session_fingerprint=session_fingerprint
                )
                await self._save_system_message('join', self.participant_id, participant_name or f'参加者{self.participant_id[:4]}')
                await self.send_json({
                    'type': 'participant_confirmed', 'participant_id': self.participant_id,
                    'is_existing': False, 'participant_name': participant_name,
                    'restore_sharing': False, 'restore_status': 'waiting'
                })
                await self._broadcast_locations(force_refresh=True)
                await self._broadcast_group_read_status_snapshot()
                return

            # 選択済み参加者
            if selected_id and not selected_new:
                self.participant_id = selected_id
                existing = await self._get_participant_by_id(selected_id)
                if existing:
                    final_name = existing['participant_name'] or participant_name
                    if final_name:
                        await self._cleanup_duplicate_names_on_join(final_name, selected_id)
                    await self._update_persistent_id(selected_id, persistent_id)
                    restore_status = existing.get('status', 'waiting')
                    reactivated = await self._update_existing_participant(
                        selected_id, existing['participant_name'] or participant_name,
                        is_online=True, status=restore_status, is_background=is_background,
                        update_ip=True, persistent_id=persistent_id
                    )
                    if reactivated:
                        await self._save_system_message('join', selected_id, existing['participant_name'] or participant_name or f'参加者{selected_id[:4]}')
                    await self.send_json({
                        'type': 'participant_confirmed', 'participant_id': selected_id,
                        'is_existing': True, 'participant_name': existing['participant_name'],
                        'from_ip_selection': True, 'restore_sharing': restore_status == 'sharing',
                        'restore_status': restore_status
                    })
                    await self._broadcast_locations(force_refresh=True)
                    await self._broadcast_group_read_status_snapshot()
                    return

            if request_existing and not selected_new:
                existing = await self._find_existing_participant(
                    participant_id, persistent_id, session_fingerprint,
                    cookie_persistent, cookie_session, enhanced_fp
                )
                if existing:
                    if existing.get('match_type') == 'ip_selection_required':
                        await self.send_json({
                            'type': 'ip_match_selection_required',
                            'ip_participants': existing.get('ip_participants', []),
                            'new_participant_name': participant_name,
                        })
                        return

                    self.participant_id = existing['participant_id']
                    final_name = existing['participant_name'] or participant_name
                    if final_name:
                        await self._cleanup_duplicate_names_on_join(final_name, self.participant_id)
                    existing_data = await self._get_participant_data_full(self.participant_id)
                    restore_status = existing_data.get('status', 'waiting') if existing_data else 'waiting'
                    reactivated = await self._update_existing_participant(
                        self.participant_id, existing['participant_name'] or participant_name,
                        is_online=True, status=restore_status, is_background=is_background,
                        update_ip=True, persistent_id=persistent_id
                    )
                    if reactivated:
                        await self._save_system_message('join', self.participant_id, existing['participant_name'] or participant_name or f'参加者{self.participant_id[:4]}')
                    await self.send_json({
                        'type': 'participant_confirmed', 'participant_id': self.participant_id,
                        'is_existing': True, 'participant_name': existing['participant_name'],
                        'restore_sharing': restore_status == 'sharing', 'restore_status': restore_status
                    })
                else:
                    self.participant_id = participant_id
                    if participant_name:
                        await self._cleanup_duplicate_names_on_join(participant_name, self.participant_id)
                    await self._update_participant_status(
                        self.participant_id, participant_name,
                        is_online=True, status='waiting', is_background=is_background,
                        persistent_id=persistent_id, session_fingerprint=session_fingerprint
                    )
                    await self._save_system_message('join', self.participant_id, participant_name or f'参加者{self.participant_id[:4]}')
                    await self.send_json({
                        'type': 'participant_confirmed', 'participant_id': self.participant_id,
                        'is_existing': False, 'restore_sharing': False, 'restore_status': 'waiting'
                    })

            # 修正4: 接続を登録（古い接続があれば切断）
            await self._register_connection()
            
            await self._broadcast_locations(force_refresh=True)
            await self._broadcast_group_read_status_snapshot()
        except ValidationError as e:
            await self._send_error(str(e))

    @database_sync_to_async
    def _save_system_message(self, system_type: str, participant_id: str, participant_name: str):
        try:
            session = LocationSession.objects.get(session_id=self.session_id)
            text = f"{participant_name}が参加しました" if system_type == "join" else f"{participant_name}が退出しました"
            ChatMessage.objects.create(
                session=session, chat_type="group", message_type="system",
                system_type=system_type, sender_id=participant_id, sender_name=participant_name,
                text=text, timestamp=timezone.now(), is_read=True, read_by=[],
            )
        except Exception:
            pass

    @database_sync_to_async
    def _get_leaving_participant_info(self, participant_id: str) -> Optional[Dict[str, Any]]:
        try:
            session = LocationSession.objects.get(session_id=self.session_id)
            p = LocationData.objects.filter(session=session, participant_id=participant_id).first()
            if p:
                return {"participant_id": p.participant_id, "participant_name": p.participant_name}
        except Exception:
            pass
        return None

    @database_sync_to_async
    def _update_existing_participant(self, participant_id: str, participant_name: str,
                                    is_online: bool = True, status: str = None,
                                    is_background: bool = False, **kwargs) -> bool:
        try:
            session = LocationSession.objects.get(session_id=self.session_id)
            loc = LocationData.objects.filter(session=session, participant_id=participant_id).first()
            if not loc:
                return False

            was_active = loc.is_active
            loc.participant_name = participant_name or loc.participant_name
            loc.is_active = True
            loc.is_online = is_online
            loc.is_background = is_background
            if status:
                loc.status = status
            now = timezone.now()
            loc.last_updated = now
            loc.last_seen_at = now

            if is_background and not loc.is_background:
                loc.background_entered_at = now
            elif not is_background and loc.is_background:
                loc.background_entered_at = None

            if kwargs.get("update_ip"):
                loc.ip_address = self.client_ip
            loc.save()
            self._invalidate_cache()
            return not was_active and loc.is_active
        except Exception:
            return False

    @database_sync_to_async
    def _find_existing_participant(self, participant_id: str, persistent_id: str,
                                session_fingerprint: str, cookie_persistent: str = None,
                                cookie_session: str = None, enhanced_fp: bool = False) -> Optional[Dict[str, Any]]:
        """
        既存参加者の検索 - 修正3: 複数識別子のスコアリング判定
        
        スコアリング基準:
        - cookie_persistent_id一致: 100点
        - persistent_participant_id一致: 90点
        - cookie_session_id一致: 80点
        - participant_id一致: 70点
        - session_fingerprint一致: 60点
        - IP一致（追加）: +20点
        
        閾値: 60点以上で同一参加者と判定
        """
        try:
            session = LocationSession.objects.get(session_id=self.session_id)
            cutoff = timezone.now() - timedelta(days=7)
            
            candidates = {}  # participant_id -> {'score': int, 'data': LocationData, 'match_type': str}

            def add_candidate(p, score: int, match_type: str):
                """候補に追加（既存より高スコアなら更新）"""
                if p.participant_id not in candidates or candidates[p.participant_id]['score'] < score:
                    candidates[p.participant_id] = {
                        'score': score,
                        'data': p,
                        'match_type': match_type
                    }

            # 1. Cookie永続ID (100点)
            if cookie_persistent:
                for p in LocationData.objects.filter(
                    session=session, persistent_participant_id=cookie_persistent,
                    first_seen__gte=cutoff
                ):
                    add_candidate(p, 100, 'cookie_persistent')

            # 2. LocalStorage永続ID (90点)
            if persistent_id and persistent_id != cookie_persistent:
                for p in LocationData.objects.filter(
                    session=session, persistent_participant_id=persistent_id,
                    first_seen__gte=cutoff
                ):
                    add_candidate(p, 90, 'persistent_id')

            # 3. CookieセッションID (80点)
            if cookie_session:
                for p in LocationData.objects.filter(
                    session=session, participant_id=cookie_session,
                    first_seen__gte=cutoff
                ):
                    add_candidate(p, 80, 'cookie_session')

            # 4. participant_id (70点)
            if participant_id:
                for p in LocationData.objects.filter(
                    session=session, participant_id=participant_id,
                    first_seen__gte=cutoff
                ):
                    add_candidate(p, 70, 'participant_id')

            # 5. フィンガープリント (60点)
            if session_fingerprint:
                if enhanced_fp and len(session_fingerprint) >= 16:
                    fp_filter = Q(session_fingerprint__startswith=session_fingerprint[:16])
                else:
                    fp_filter = Q(session_fingerprint=session_fingerprint)
                
                for p in LocationData.objects.filter(
                    session=session, first_seen__gte=cutoff
                ).filter(fp_filter):
                    add_candidate(p, 60, 'fingerprint')

            # 6. IP一致（追加スコア +20点、または単独候補）
            ip_only_candidates = []
            for p in LocationData.objects.filter(
                session=session, ip_address=self.client_ip,
                first_seen__gte=cutoff, is_active=True
            ):
                if p.participant_id in candidates:
                    # 既に他の識別子でマッチしている場合はスコア加算
                    candidates[p.participant_id]['score'] += 20
                else:
                    # IP一致のみの候補
                    ip_only_candidates.append(p)

            # 最高スコアの候補を選択（閾値60点以上）
            if candidates:
                best = max(candidates.values(), key=lambda x: x['score'])
                if best['score'] >= 60:
                    p = best['data']
                    return {
                        'participant_id': p.participant_id,
                        'participant_name': p.participant_name,
                        'is_existing': True,
                        'ip_changed': p.ip_address != self.client_ip,
                        'match_type': best['match_type'],
                        'match_score': best['score']
                    }

            # IPのみ一致の候補がある場合は選択を促す
            if ip_only_candidates:
                # 同一IPから複数の参加者がいる場合のみ選択を要求
                if len(ip_only_candidates) > 1:
                    return {
                        'participant_id': None,
                        'participant_name': None,
                        'is_existing': False,
                        'ip_matched': True,
                        'match_type': 'ip_selection_required',
                        'ip_participants': [{
                            'participant_id': p.participant_id,
                            'participant_name': p.participant_name,
                            'last_seen': p.last_seen_at.isoformat() if p.last_seen_at else None,
                            'is_online': p.is_online,
                            'status': p.status
                        } for p in ip_only_candidates[:5]]  # 最大5人まで
                    }
                # 1人のみで最近オンラインだった場合は自動マッチ
                elif len(ip_only_candidates) == 1:
                    p = ip_only_candidates[0]
                    if p.last_seen_at and (timezone.now() - p.last_seen_at).total_seconds() < 3600:
                        return {
                            'participant_id': p.participant_id,
                            'participant_name': p.participant_name,
                            'is_existing': True,
                            'ip_changed': False,
                            'match_type': 'ip_recent',
                            'match_score': 40
                        }
            
            return None
        except Exception as e:
            logger.error(f"[FIND] Error finding participant: {e}")
            return None

    async def _handle_location_update(self, data: Dict[str, Any]):
        """位置情報更新"""
        try:
            participant_id = self._validate_participant_id(data.get("participant_id"))
            participant_name = self._sanitize_participant_name(data.get("participant_name", ""))
            lat, lng = self._validate_coordinates(data.get("latitude"), data.get("longitude"))
            accuracy = self._validate_accuracy(data.get("accuracy"))

            if not await self._check_session_valid():
                await self.send_json({"type": "session_expired", "message": "Session has expired"})
                return

            save_result = await self._save_location_data({
                "participant_id": participant_id, "participant_name": participant_name,
                "latitude": lat, "longitude": lng, "accuracy": accuracy,
                "is_background": bool(data.get("is_background", False)),
                "is_online": True, "status": "sharing", "has_shared_before": True,
            })

            logger.info(f"[共有] 共有開始: {participant_name or f'参加者{participant_id[:4]}'}")
            await self._handle_timer_action(participant_id, save_result.get("timer_action"))

            if save_result.get("should_broadcast", True):
                await self._broadcast_locations(force_refresh=save_result.get("status_changed", False))
        except ValidationError as e:
            await self._send_error(str(e))

    async def _handle_background_status_update(self, data: Dict[str, Any]):
        try:
            participant_id = self._validate_participant_id(data.get("participant_id"))
            current = await self._get_current_participant_info()
            participant_name = current.get("participant_name", "") if current else ""
            self.participant_name = participant_name or self.participant_name

            await self.channel_layer.group_send(self.room_group_name, {
                "type": "direction_indicator_removal",
                "participant_id": participant_id, "timestamp": timezone.now().isoformat(),
            })

            await self._update_participant_status(
                participant_id, self.participant_name or "",
                is_online=True, is_background=True,
                status="sharing" if current and current.get("status") == "sharing" else "waiting",
                immediate_update=True, preserve_name=True,
            )
            await self._broadcast_locations(force_refresh=True)
        except ValidationError as e:
            await self._send_error(str(e))

    async def _handle_stop_sharing(self, data: Dict[str, Any]):
        try:
            participant_id = self._validate_participant_id(data.get("participant_id"))
            participant_name = self._sanitize_participant_name(data.get("participant_name", ""))
            remove_indicator = bool(data.get("remove_direction_indicator", False))

            self._invalidate_cache_with_version()
            await self._atomic_stop_sharing(participant_id, participant_name)
            logger.info(f"[共有] 共有停止: {participant_name or f'参加者{participant_id[:4]}'}")

            if remove_indicator:
                await self.channel_layer.group_send(self.room_group_name, {
                    "type": "direction_indicator_removal",
                    "participant_id": participant_id, "timestamp": timezone.now().isoformat(),
                })

            await self._stop_stay_timer(participant_id)
            self._invalidate_cache_with_version()
            await self._broadcast_locations(force_refresh=True)
        except ValidationError as e:
            await self._send_error(str(e))

    @database_sync_to_async
    def _atomic_stop_sharing(self, participant_id: str, participant_name: str):
        try:
            with transaction.atomic():
                session = LocationSession.objects.select_for_update().get(session_id=self.session_id)
                loc = LocationData.objects.select_for_update().filter(
                    session=session, participant_id=participant_id
                ).first()
                if loc:
                    final_name = participant_name.strip() if participant_name and participant_name.strip() else (loc.participant_name or f"参加者{participant_id[:4]}")
                    now = timezone.now()
                    loc.status = "waiting"
                    loc.is_online = True
                    loc.is_background = False
                    loc.participant_name = final_name
                    loc.last_updated = now
                    loc.last_seen_at = now
                    loc.stay_start_time = None
                    loc.total_stay_minutes = 0
                    loc.save()
                self._invalidate_cache()
        except Exception as e:
            logger.error(f"[STOP] Error: {e}")

    async def direction_indicator_removal(self, event: Dict[str, Any]):
        await self.send_json({"type": "remove_direction_indicator", "participant_id": event["participant_id"]})

    async def _handle_ping(self, data: Dict[str, Any]):
        try:
            participant_id = self._validate_participant_id(data.get("participant_id"))
            is_sharing = bool(data.get("is_sharing", False))
            is_background = bool(data.get("is_background", False))
            has_position = bool(data.get("has_position", False))
            current_speed = float(data.get("current_speed", 0)) if data.get("current_speed") is not None else 0
            is_moving = bool(data.get("is_moving", False))

            self.is_mobile = bool(data.get("is_mobile", False))
            status = "sharing" if is_sharing else "waiting"
            await self._update_participant_last_seen(participant_id, status, is_background, has_position, current_speed, is_moving)

            await self.send_json({
                "type": "pong", "timestamp": data.get("timestamp"),
                "participant_id": participant_id, "server_time": timezone.now().isoformat(),
                "speed_acknowledged": True, "current_speed": current_speed,
            })

            if is_sharing and has_position and is_moving:
                await self._broadcast_locations()
        except ValidationError as e:
            await self._send_error(str(e))

    async def _handle_sync_status(self, data: Dict[str, Any]):
        try:
            participant_id = self._validate_participant_id(data.get("participant_id"))
            participant_name = self._sanitize_participant_name(data.get("participant_name", ""))
            is_sharing = bool(data.get("is_sharing", False))
            status = data.get("status", "waiting")
            if status not in Config.ALLOWED_STATUSES:
                status = "waiting"

            final_status = "sharing" if is_sharing and status == "sharing" else "waiting"
            await self._update_participant_status(
                participant_id, participant_name,
                is_online=True, status=final_status,
                clear_location=not (is_sharing and status == "sharing")
            )
            await self._broadcast_locations(force_refresh=True)
        except ValidationError as e:
            await self._send_error(str(e))

    async def _handle_leave(self, data: Dict[str, Any]):
        try:
            participant_id = self._validate_participant_id(data.get('participant_id'))
            self._is_leaving = True

            info = await self._get_leaving_participant_info(participant_id)
            name = info.get('participant_name', f'参加者{participant_id[:4]}') if info else f'参加者{participant_id[:4]}'
            logger.info(f"[退出] {name}")

            await self._save_system_message('leave', participant_id, name)
            await self.channel_layer.group_send(self.room_group_name, {
                'type': 'direction_indicator_removal',
                'participant_id': participant_id, 'timestamp': timezone.now().isoformat(),
            })

            await self._stop_stay_timer(participant_id)
            await self._deactivate_participant(participant_id)

            await self.channel_layer.group_send(self.room_group_name, {
                "type": "unread_cleared_broadcast",
                "cleared_sender_id": participant_id, "message": f"{name} left",
                "timestamp": timezone.now().isoformat(),
            })

            await self._broadcast_locations(force_refresh=True)
            await self.send_json({'type': 'leave_confirmed', 'participant_id': participant_id})
            await self.close(code=1000, reason='user_leave')
        except ValidationError as e:
            await self._send_error(str(e))

    @database_sync_to_async
    def _deactivate_participant(self, participant_id: str):
        try:
            session = LocationSession.objects.get(session_id=self.session_id)
            loc = LocationData.objects.filter(session=session, participant_id=participant_id).first()
            if loc:
                loc.is_active = False
                loc.is_online = False
                loc.is_background = False
                loc.status = 'waiting'
                loc.stay_start_time = None
                loc.total_stay_minutes = 0
                loc.background_entered_at = None
                loc.last_seen_at = timezone.now()
                loc.save()
                self._invalidate_cache()
        except Exception:
            pass

    async def unread_cleared_broadcast(self, event: Dict[str, Any]):
        await self.send_json({
            "type": "unread_cleared",
            "cleared_sender_id": event["cleared_sender_id"],
            "message": event.get("message", "")
        })

    async def _handle_name_update(self, data: Dict[str, Any]):
        try:
            participant_id = self._validate_participant_id(data.get("participant_id"))
            participant_name = self._sanitize_participant_name(data.get("participant_name", ""))
            await self._cleanup_old_offline_participants(participant_name)
            await self._update_participant_status(participant_id, participant_name, is_online=True)
            await self._broadcast_locations(force_refresh=True)
            self.participant_name = participant_name or self.participant_name
            await self.send_json({
                "type": "name_update_response", "success": True,
                "participant_name": participant_name, "participant_id": participant_id
            })
        except ValidationError as e:
            await self._send_error(str(e))

    @database_sync_to_async
    def _cleanup_old_offline_participants(self, new_name: str) -> int:
        try:
            session = LocationSession.objects.get(session_id=self.session_id)
            old = LocationData.objects.filter(
                session=session, participant_name__iexact=new_name, is_online=False, is_active=True
            ).exclude(participant_id=self.participant_id)
            count = old.count()
            if count > 0:
                old.update(is_active=False)
            return count
        except Exception:
            return 0

    async def _handle_notification(self, data: Dict[str, Any]):
        try:
            participant_id = self._validate_participant_id(data.get("participant_id"))
            participant_name = self._sanitize_participant_name(data.get("participant_name", ""))
            message = self._sanitize_message(data.get("message", ""))
            notification_type = data.get("notification_type", "info")
            if notification_type not in Config.ALLOWED_NOTIFICATION_TYPES:
                notification_type = "info"

            await self.channel_layer.group_send(self.room_group_name, {
                "type": "notification_broadcast",
                "participant_id": participant_id, "participant_name": participant_name,
                "message": message, "notification_type": notification_type,
                "timestamp": timezone.now().isoformat(),
            })
        except ValidationError as e:
            await self._send_error(str(e))

    async def notification_broadcast(self, event: Dict[str, Any]):
        await self.send_json({
            "type": "notification",
            "participant_id": event["participant_id"],
            "participant_name": event["participant_name"],
            "message": event["message"],
            "notification_type": event["notification_type"],
            "timestamp": event["timestamp"],
        })

    # -------------------------------------------------------------------------
    # ブロードキャスト
    # -------------------------------------------------------------------------

    async def _handle_request_locations(self, data: Dict[str, Any]):
        start = time.time()
        requester_id = data.get("participant_id", "unknown")

        try:
            cache_key = f"locations_{self.session_id}"
            cached = cache.get(cache_key)
            if cached:
                await self.send_json({
                    "type": "location_update", "locations": cached,
                    "timestamp": timezone.now().isoformat(), "from_cache": True,
                })
                return

            try:
                locations = await asyncio.wait_for(self._get_all_locations(), timeout=5.0)
            except asyncio.TimeoutError:
                await self.send_json({
                    "type": "location_update", "locations": [],
                    "timestamp": timezone.now().isoformat(), "error": "timeout",
                })
                return

            try:
                cache.set(cache_key, locations, timeout=0.5)
            except Exception:
                pass

            await self.send_json({
                "type": "location_update", "locations": locations,
                "timestamp": timezone.now().isoformat(),
            })
        except Exception as e:
            logger.error(f"[LOC-REQ] Error: {e}")
            await self.send_json({
                "type": "location_update", "locations": [],
                "timestamp": timezone.now().isoformat(),
            })

    async def _broadcast_locations(self, force_refresh: bool = False):
        """位置情報ブロードキャスト - 修正1: 分散ロック付き"""
        try:
            cache_key = f"locations_{self.session_id}"
            ver_key = f"locations_version_{self.session_id}"
            lock_key = f"broadcast_{self.session_id}"
            locations = None

            # 修正1: 分散ロックを使用してキャッシュ操作を保護
            async with distributed_lock(lock_key, timeout=3) as acquired:
                if not acquired:
                    # ロック取得失敗時は直接DBから取得してブロードキャスト
                    logger.debug(f"[BCAST] Lock not acquired, fetching directly")
                    locations = await asyncio.wait_for(self._get_all_locations(), timeout=5.0)
                else:
                    if force_refresh:
                        try:
                            current_ver = cache.get(ver_key, 0) or 0
                            new_ver = current_ver + 1
                            cache.set(ver_key, new_ver, timeout=60)
                            cache.delete(cache_key)
                        except Exception as e:
                            logger.warning(f"[BCAST] Cache version update error: {e}")
                    else:
                        locations = cache.get(cache_key)

                    if not locations:
                        try:
                            locations = await asyncio.wait_for(self._get_all_locations(), timeout=5.0)
                            # キャッシュに保存（ロック内なので競合なし）
                            if not force_refresh:
                                cache.set(cache_key, locations, timeout=2)  # TTLを2秒に延長
                        except asyncio.TimeoutError:
                            logger.warning(f"[BCAST] Timeout getting locations")
                            locations = []

            await self.channel_layer.group_send(self.room_group_name, {
                "type": "location_broadcast",
                "locations": locations or [],
                "timestamp": timezone.now().isoformat(),
            })
        except Exception as e:
            logger.error(f"[BCAST] Error: {e}", exc_info=True)

    async def location_broadcast(self, event: Dict[str, Any]):
        await self.send_json({"type": "location_update", "locations": event["locations"]})

    # -------------------------------------------------------------------------
    # DB操作
    # -------------------------------------------------------------------------

    @database_sync_to_async
    def _check_session_exists(self) -> bool:
        try:
            return LocationSession.objects.filter(session_id=self.session_id).exists()
        except Exception:
            return False

    @database_sync_to_async
    def _check_session_valid(self) -> bool:
        try:
            session = LocationSession.objects.get(session_id=self.session_id)
            return session.is_active and timezone.now() < session.expires_at
        except LocationSession.DoesNotExist:
            return False

    @database_sync_to_async
    def _get_participant_by_ip(self) -> Optional[Dict[str, Any]]:
        try:
            session = LocationSession.objects.get(session_id=self.session_id)
            cutoff = timezone.now() - timedelta(days=7)
            p = LocationData.objects.filter(
                session=session, ip_address=self.client_ip, first_seen__gte=cutoff, is_active=True
            ).order_by("-last_updated").first()
            if p:
                return {"participant_id": p.participant_id, "participant_name": p.participant_name, "is_existing": True}
        except Exception:
            pass
        return None

    @database_sync_to_async
    def _update_participant_status(self, participant_id: str, participant_name: str, *,
                                   is_online: bool = True, status: Optional[str] = None,
                                   is_background: bool = False, clear_location: bool = False,
                                   page_unloading: bool = False, immediate_update: bool = False,
                                   priority_online: bool = False, page_returning: bool = False,
                                   update_ip: bool = False, persistent_id: Optional[str] = None,
                                   session_fingerprint: Optional[str] = None, preserve_name: bool = False,
                                   preserve_has_shared: bool = False):
        """BUG-001 FIX: 全処理をトランザクション内で実行"""
        try:
            with transaction.atomic():
                session = LocationSession.objects.get(session_id=self.session_id)
                existing = LocationData.objects.select_for_update().filter(
                    session=session, participant_id=participant_id
                ).first()

                # BUG-001 FIX: トランザクション内で名前決定
                if preserve_name and existing and existing.participant_name:
                    final_name = existing.participant_name
                elif participant_name and participant_name.strip():
                    final_name = participant_name.strip()
                elif existing and existing.participant_name:
                    final_name = existing.participant_name
                else:
                    final_name = f"参加者{participant_id[:4]}"

                now = timezone.now()
                defaults = {
                    "participant_name": final_name,
                    "is_online": is_online, "is_active": True, "is_background": is_background,
                    "is_mobile": self.is_mobile, "last_updated": now, "last_seen_at": now, "first_seen": now,
                }

                # BUG-001 FIX: existingの参照もトランザクション内
                if existing:
                    if is_background and not existing.is_background:
                        defaults["background_entered_at"] = now
                    elif not is_background and existing.is_background:
                        defaults["background_entered_at"] = None

                if update_ip or not hasattr(self, "_ip_set"):
                    defaults["ip_address"] = self.client_ip
                    self._ip_set = True

                if persistent_id:
                    defaults["persistent_participant_id"] = persistent_id
                if session_fingerprint:
                    defaults["session_fingerprint"] = session_fingerprint
                if status:
                    defaults["status"] = status

                if preserve_has_shared and existing:
                    defaults["has_shared_before"] = existing.has_shared_before
                elif status == "sharing":
                    defaults["has_shared_before"] = True

                if clear_location:
                    defaults.update({"latitude": None, "longitude": None, "accuracy": None})
                elif existing and not clear_location:
                    defaults.update({"latitude": existing.latitude, "longitude": existing.longitude, "accuracy": existing.accuracy})

                if priority_online or page_returning:
                    defaults.update({
                        "is_online": True, "is_background": False,
                        "last_updated": now, "last_seen_at": now, "background_entered_at": None,
                    })

                if immediate_update or page_unloading:
                    if not priority_online:
                        defaults["is_background"] = True
                        if not existing or not existing.is_background:
                            defaults["background_entered_at"] = now
                    if page_unloading and not priority_online:
                        defaults["is_online"] = True

                loc, created = LocationData.objects.update_or_create(
                    session=session, participant_id=participant_id, defaults=defaults
                )

                if not created:
                    if preserve_name or not participant_name:
                        loc.participant_name = final_name
                    elif participant_name and participant_name.strip():
                        loc.participant_name = participant_name.strip()
                    if update_ip:
                        loc.ip_address = self.client_ip
                    if persistent_id:
                        loc.persistent_participant_id = persistent_id
                    if session_fingerprint:
                        loc.session_fingerprint = session_fingerprint
                    if is_background and not loc.is_background:
                        loc.background_entered_at = now
                    elif not is_background and loc.is_background:
                        loc.background_entered_at = None
                    loc.last_seen_at = now
                    loc.save()

            # BUG-001 FIX: キャッシュ無効化はトランザクション外で実行
            self._invalidate_cache()
        except Exception as e:
            logger.error(f"[STATE] Update error: {e}", exc_info=True)

    @database_sync_to_async
    def _update_participant_last_seen(self, participant_id: str, status: str,
                                      is_background: bool, has_position: bool = False,
                                      current_speed: float = 0.0, is_moving: bool = False):
        try:
            session = LocationSession.objects.get(session_id=self.session_id)
            loc = LocationData.objects.filter(session=session, participant_id=participant_id).first()
            if not loc or loc.status == "stopped" or not loc.is_online:
                return

            if loc.stay_start_time and loc.status == "sharing":
                loc.total_stay_minutes = int((timezone.now() - loc.stay_start_time).total_seconds() / 60)

            if hasattr(loc, "current_speed"):
                loc.current_speed = current_speed
            if hasattr(loc, "is_moving"):
                loc.is_moving = is_moving

            loc.last_seen_at = timezone.now()
            if has_position:
                loc.last_updated = timezone.now()
            loc.save()
        except Exception:
            pass

    @database_sync_to_async
    def _save_location_data(self, data: Dict[str, Any]) -> Dict[str, Any]:
        """位置情報保存"""
        try:
            session = LocationSession.objects.get(session_id=self.session_id)
            existing = LocationData.objects.filter(session=session, participant_id=data["participant_id"]).first()

            now = timezone.now()
            new_status = data.get("status", "sharing")
            new_lat = _safe_float(data.get("latitude"))
            new_lng = _safe_float(data.get("longitude"))
            new_acc = _safe_float(data.get("accuracy"))

            distance_m = acc_delta = time_since = None
            status_changed = skip_save = False

            if existing:
                status_changed = existing.status != new_status
                if _has_real_location(existing.latitude, existing.longitude) and _has_real_location(new_lat, new_lng):
                    distance_m = _haversine_m(float(existing.longitude), float(existing.latitude), float(new_lng), float(new_lat))
                if existing.accuracy is not None and new_acc is not None:
                    try:
                        acc_delta = abs(float(existing.accuracy) - float(new_acc))
                    except (TypeError, ValueError):
                        pass
                if existing.last_updated:
                    time_since = (now - existing.last_updated).total_seconds()

                if not status_changed:
                    small_move = distance_m is not None and distance_m < Config.MIN_DISTANCE_METERS
                    short_interval = time_since is not None and time_since < Config.MIN_SAVE_INTERVAL_SECONDS
                    small_acc = acc_delta is None or acc_delta < Config.ACCURACY_SAVE_THRESHOLD
                    fresh = time_since is not None and time_since < Config.FORCE_SAVE_MAX_AGE_SECONDS
                    if small_move and short_interval and small_acc and fresh:
                        skip_save = True

            stay_start = None
            total_stay = 0
            should_broadcast = False
            timer_action = None
            old_stay = existing.total_stay_minutes if existing else 0

            if new_status == "sharing":
                if existing and existing.status == "sharing" and existing.stay_start_time:
                    if distance_m is not None:
                        if distance_m >= Config.STAY_DISTANCE_THRESHOLD:
                            stay_start = now
                            total_stay = 0
                            should_broadcast = True
                            timer_action = "restart"
                            skip_save = False
                        else:
                            stay_start = existing.stay_start_time
                            total_stay = int((now - stay_start).total_seconds() / 60)
                            if total_stay != old_stay:
                                should_broadcast = True
                    else:
                        stay_start = existing.stay_start_time
                        total_stay = int((now - stay_start).total_seconds() / 60)
                        if total_stay != old_stay:
                            should_broadcast = True
                else:
                    stay_start = now
                    total_stay = 0
                    should_broadcast = True
                    timer_action = "start"
                    skip_save = False
            else:
                stay_start = None
                total_stay = 0
                timer_action = "stop"
                if old_stay > 0:
                    should_broadcast = True
                skip_save = False

            if existing and skip_save:
                return {"location": existing, "should_broadcast": False, "timer_action": None, "status_changed": False}

            loc, created = LocationData.objects.update_or_create(
                session=session, participant_id=data["participant_id"],
                defaults={
                    "participant_name": data.get("participant_name", ""),
                    "latitude": data.get("latitude"), "longitude": data.get("longitude"),
                    "accuracy": data.get("accuracy"), "last_updated": now, "last_seen_at": now,
                    "is_active": True, "is_online": data.get("is_online", True),
                    "is_background": data.get("is_background", False),
                    "is_mobile": self.is_mobile, "status": new_status,
                    "ip_address": self.client_ip, "has_shared_before": data.get("has_shared_before", True),
                    "stay_start_time": stay_start, "total_stay_minutes": total_stay,
                },
            )

            if created:
                loc.first_seen = now
                loc.save()
                status_changed = True

            self._invalidate_cache()
            return {"location": loc, "should_broadcast": should_broadcast, "timer_action": timer_action, "status_changed": status_changed}
        except Exception as e:
            logger.error(f"[LOC] Save error: {e}")
            return {"location": None, "should_broadcast": False, "timer_action": None, "status_changed": False}

    @database_sync_to_async
    def _get_all_locations(self) -> List[Dict[str, Any]]:
        """全位置情報取得"""
        try:
            session = LocationSession.objects.get(session_id=self.session_id)
            rows = LocationData.objects.filter(session=session, is_active=True).order_by("-last_updated")

            now = timezone.now()
            result = []
            for loc in rows:
                has_loc = _has_real_location(loc.latitude, loc.longitude)
                if not (getattr(loc, "has_shared_before", False) or loc.is_online or loc.status == "waiting"):
                    continue

                stay_minutes = 0
                if loc.stay_start_time and loc.is_online and loc.status == "sharing":
                    stay_minutes = int((now - loc.stay_start_time).total_seconds() / 60)
                elif loc.total_stay_minutes:
                    stay_minutes = loc.total_stay_minutes

                result.append({
                    "participant_id": loc.participant_id,
                    "participant_name": escape(loc.participant_name or f"参加者{loc.participant_id[:4]}"),
                    "latitude": float(loc.latitude) if has_loc else None,
                    "longitude": float(loc.longitude) if has_loc else None,
                    "accuracy": float(loc.accuracy) if has_loc and loc.accuracy else None,
                    "last_updated": loc.last_updated.isoformat(),
                    "last_seen_at": loc.last_seen_at.isoformat() if loc.last_seen_at else None,
                    "is_background": loc.is_background,
                    "is_online": loc.is_online,
                    "is_mobile": getattr(loc, "is_mobile", False),
                    "status": loc.status,
                    "has_shared_before": getattr(loc, "has_shared_before", False),
                    "stay_minutes": stay_minutes,
                    "current_speed": getattr(loc, "current_speed", 0),
                    "is_moving": getattr(loc, "is_moving", False),
                    "background_entered_at": loc.background_entered_at.isoformat() if loc.background_entered_at else None,
                })
            return result
        except Exception:
            return []

    @database_sync_to_async
    def _get_current_participant_info(self) -> Optional[Dict[str, Any]]:
        try:
            session = LocationSession.objects.get(session_id=self.session_id)
            p = LocationData.objects.filter(session=session, participant_id=self.participant_id, is_active=True).first()
            if p:
                return {
                    "participant_id": p.participant_id, "participant_name": p.participant_name,
                    "status": p.status, "is_background": p.is_background, "is_online": p.is_online,
                }
        except Exception:
            pass
        return None

    # -------------------------------------------------------------------------
    # 検証・サニタイズ
    # -------------------------------------------------------------------------

    def _validate_session_id(self, session_id: str) -> bool:
        return bool(session_id) and _is_uuid(session_id)

    def _validate_participant_id(self, participant_id: str) -> str:
        if not participant_id:
            raise ValidationError("参加者IDが必要です")
        if not _is_uuid(participant_id):
            raise ValidationError("無効な参加者IDです")
        return participant_id

    def _validate_coordinates(self, latitude: Any, longitude: Any) -> Tuple[float, float]:
        try:
            lat = float(latitude) if latitude is not None else None
            lng = float(longitude) if longitude is not None else None
            if lat is None or lng is None:
                raise ValidationError("緯度・経度が必要です")
            if not (-90 <= lat <= 90) or not (-180 <= lng <= 180):
                raise ValidationError("座標が範囲外です")
            return lat, lng
        except (ValueError, TypeError):
            raise ValidationError("無効な座標形式です")

    def _validate_accuracy(self, accuracy: Any) -> Optional[float]:
        if accuracy is None:
            return None
        try:
            return max(0.0, min(float(accuracy), 10000.0))
        except (ValueError, TypeError):
            return None

    def _sanitize_participant_name(self, name: str) -> str:
        if not name:
            return ""
        return escape(name.strip())[:Config.MAX_PARTICIPANT_NAME_LENGTH]

    def _sanitize_message(self, message: str) -> str:
        if not message:
            return ""
        return escape(message.strip().replace("\r\n", "\n").replace("\r", "\n"))

    def _get_client_ip(self) -> str:
        """BUG-004 FIX: IPv4/IPv6両対応の厳密なIPアドレス検証"""
        import ipaddress
        headers = dict(self.scope.get("headers", []))
        for header in (b"x-forwarded-for", b"x-real-ip"):
            val = headers.get(header)
            if val:
                ip = val.decode().split(",")[0].strip()
                try:
                    # IPv4/IPv6両方を検証
                    ipaddress.ip_address(ip)
                    return ip
                except ValueError:
                    continue
        # フォールバック: scope からのクライアントIP
        client_ip = self.scope.get("client", ["127.0.0.1", 0])[0]
        try:
            ipaddress.ip_address(client_ip)
            return client_ip
        except ValueError:
            return "127.0.0.1"

    # async def _check_rate_limit(self) -> bool:
    #     """BUG-008 FIX: セッション単位のレート制限（Redisキャッシュベース）"""
    #     # セッション＋IP単位でレート制限
    #     if not self._rate_limit_key:
    #         self._rate_limit_key = f"rate_limit:{self.session_id}:{self.client_ip}"
        
    #     try:
    #         current_count = cache.get(self._rate_limit_key, 0) or 0
    #         if current_count >= Config.MAX_MESSAGES_PER_MINUTE:
    #             logger.warning(f"[RATE] Rate limit exceeded: {self._rate_limit_key}")
    #             return False
    #         # アトミックなインクリメント（60秒で自動期限切れ）
    #         cache.set(self._rate_limit_key, current_count + 1, timeout=60)
    #         return True
    #     except Exception as e:
    #         # キャッシュエラー時はフォールバックとしてインスタンス変数を使用
    #         logger.warning(f"[RATE] Cache error, using fallback: {e}")
    #         now = timezone.now()
    #         if (now - self.last_message_time).total_seconds() >= 60:
    #             self.message_count = 0
    #             self.last_message_time = now
    #         self.message_count += 1
    #         return self.message_count <= Config.MAX_MESSAGES_PER_MINUTE

    # -------------------------------------------------------------------------
    # 送信ラッパ
    # -------------------------------------------------------------------------

    async def _send_error(self, message: str):
        await self.send_json({"type": "error", "message": escape(message)})

    async def send_json(self, data: Dict[str, Any]):
        try:
            await self.send(text_data=json.dumps(data))
        except Exception:
            pass

    async def session_expired(self, event):
        await self.send_json({
            "type": "session_expired",
            "message": event.get("message", "セッションが終了しました"),
            "reason": event.get("reason", "expired"),
        })

    # -------------------------------------------------------------------------
    # FCM通知
    # -------------------------------------------------------------------------

    async def send_push_notification(self, participant_id: str, title: str, body: str):
        """FCM通知送信"""
        try:
            try:
                firebase_admin = importlib.import_module("firebase_admin")
                messaging = importlib.import_module("firebase_admin.messaging")
            except ImportError:
                return

            if not participant_id:
                return

            tokens = await self._get_fcm_tokens(participant_id)
            if not tokens:
                return

            async def send_to_token(token: str) -> tuple:
                for attempt in range(3):
                    try:
                        message = messaging.Message(
                            notification=messaging.Notification(title=title, body=body),
                            data={
                                'session_id': str(self.session_id),
                                'sender_id': str(self.participant_id) if self.participant_id else '',
                                'timestamp': timezone.now().isoformat(),
                                'type': 'chat_message',
                                'click_action': f'/share/{self.session_id}/',
                                'title': title, 'body': body
                            },
                            token=token,
                            android=messaging.AndroidConfig(
                                priority='high', ttl=timedelta(hours=1),
                                notification=messaging.AndroidNotification(
                                    icon='ic_notification', color='#17a2b8',
                                    sound='default', channel_id='chat_messages'
                                )
                            ),
                            webpush=messaging.WebpushConfig(
                                headers={'Urgency': 'high', 'TTL': '3600'},
                                notification=messaging.WebpushNotification(
                                    title=title, body=body, icon='/static/images/icon-192.png'
                                )
                            ),
                            apns=messaging.APNSConfig(
                                headers={'apns-priority': '10', 'apns-push-type': 'alert'},
                                payload=messaging.APNSPayload(
                                    aps=messaging.Aps(
                                        alert=messaging.ApsAlert(title=title, body=body),
                                        badge=1, sound='default'
                                    )
                                )
                            )
                        )
                        await asyncio.wait_for(
                            database_sync_to_async(messaging.send)(message), timeout=5.0
                        )
                        return (True, token)
                    except asyncio.TimeoutError:
                        if attempt < 2:
                            await asyncio.sleep(0.5 * (2 ** attempt))
                        else:
                            return (False, token)
                    except Exception as e:
                        if any(x in str(e).lower() for x in ['registration-token-not-registered', 'invalid-registration-token', 'invalid-argument']):
                            await self._deactivate_token(token)
                        return (False, token)
                return (False, token)

            batch_size = 10
            for i in range(0, len(tokens), batch_size):
                batch = tokens[i:i + batch_size]
                await asyncio.gather(*[send_to_token(t) for t in batch], return_exceptions=True)
                if i + batch_size < len(tokens):
                    await asyncio.sleep(0.1)

        except Exception as e:
            logger.error(f'[FCM] Error: {e}')

    @database_sync_to_async
    def _get_fcm_tokens(self, participant_id: str):
        try:
            from .models import FCMToken
            return list(FCMToken.objects.filter(
                participant_id=participant_id,
                session__session_id=self.session_id,
                is_active=True
            ).values_list('token', flat=True))
        except Exception:
            return []

    @database_sync_to_async
    def _deactivate_token(self, token: str):
        try:
            from .models import FCMToken
            FCMToken.objects.filter(token=token).update(is_active=False, updated_at=timezone.now())
        except Exception:
            pass