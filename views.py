# tracker/views.py — セキュリティ強化・整理版
"""
ちょこシェアMAP ビュー層

セクション構成:
1. インポート
2. ログ設定・定数
3. ユーティリティ関数
4. 汎用ページビュー
5. セッション作成/共有ページ
6. WebSocket連携ヘルパ
7. REST API群
8. 統計・ポリシー
9. プッシュ通知/FCM関連
10. リンクプレビューAPI
"""
from __future__ import annotations

# =============================================================================
# 標準ライブラリ
# =============================================================================
import json
import logging
import re
import uuid
from datetime import timedelta
from typing import Any, Dict, Iterable, List, Optional, Tuple
from urllib.parse import urljoin, urlparse

# =============================================================================
# サードパーティ
# =============================================================================
import bleach
import requests
from asgiref.sync import async_to_sync
from bs4 import BeautifulSoup
from channels.db import database_sync_to_async
from channels.layers import get_channel_layer

# =============================================================================
# Firebase
# =============================================================================
import firebase_admin
from firebase_admin import credentials, messaging

# =============================================================================
# Django
# =============================================================================
from django.conf import settings
from django.contrib import messages
from django.core.cache import cache
from django.core.exceptions import ValidationError
from django.core.mail import send_mail
from django.core.signing import BadSignature, Signer
from django.core.validators import validate_email
from django.db import transaction
from django.db.models import Q
from django.http import Http404, JsonResponse
from django.middleware.csrf import get_token
from django.shortcuts import get_object_or_404, redirect, render
from django.template.loader import render_to_string
from django.urls import reverse
from django.utils import timezone
from django.utils.crypto import get_random_string
from django.utils.decorators import method_decorator
from django.utils.html import escape, strip_tags
from django.views.decorators.cache import cache_page, never_cache
from django.views.decorators.csrf import csrf_exempt, csrf_protect
from django.views.decorators.gzip import gzip_page
from django.views.decorators.http import require_http_methods
from django.views.decorators.vary import vary_on_headers

# =============================================================================
# ローカル
# =============================================================================
from .models import FCMToken, LocationData, LocationSession, PushSubscription, SessionLog
from tracker.session_cleanup import cleanup_manager


# =============================================================================
# ログ設定
# =============================================================================
logger = logging.getLogger(__name__)


# =============================================================================
# 定数・設定
# =============================================================================
class Config:
    """ビュー層で使う定数群（settings.pyからの上書き可能）"""

    MAX_PARTICIPANT_NAME_LENGTH: int = getattr(settings, "MAX_PARTICIPANT_NAME_LENGTH", 30)
    MAX_MESSAGE_LENGTH: int = getattr(settings, "MAX_MESSAGE_LENGTH", 2000)
    MAX_REQUESTS_PER_MINUTE: int = getattr(settings, "MAX_REQUESTS_PER_MINUTE", 60)
    ALLOWED_DURATION_CHOICES: Iterable[int] = getattr(
        settings, "ALLOWED_DURATION_CHOICES", (15, 30, 60, 120, 240, 480, 720, 876000)
    )


# =============================================================================
# ユーティリティ - JSON レスポンス
# =============================================================================
def json_ok(payload: Dict[str, Any], status: int = 200) -> JsonResponse:
    """成功レスポンス"""
    return JsonResponse(payload, status=status, json_dumps_params={"ensure_ascii": False})


def json_err(message: str, status: int = 400, extra: Optional[Dict[str, Any]] = None) -> JsonResponse:
    """エラーレスポンス"""
    body = {"success": False, "error": message}
    if extra:
        body.update(extra)
    return JsonResponse(body, status=status, json_dumps_params={"ensure_ascii": False})


# =============================================================================
# ユーティリティ - リクエスト処理
# =============================================================================
def get_client_ip(request) -> str:
    """クライアントIPを取得（信頼できるリバプロを前提）"""
    xff = request.META.get("HTTP_X_FORWARDED_FOR")
    if xff:
        ip = xff.split(",")[0].strip()
        if re.match(r"^(?:\d{1,3}\.){3}\d{1,3}$", ip):
            return ip
    xri = request.META.get("HTTP_X_REAL_IP")
    if xri and re.match(r"^(?:\d{1,3}\.){3}\d{1,3}$", xri):
        return xri
    return request.META.get("REMOTE_ADDR", "127.0.0.1")


def parse_json(request) -> Dict[str, Any]:
    """リクエストボディをJSONパース"""
    try:
        return json.loads(request.body or b"{}")
    except json.JSONDecodeError:
        raise ValidationError("無効なJSONデータです")


def is_ajax(request) -> bool:
    """AJAXリクエスト判定"""
    return request.headers.get("X-Requested-With") == "XMLHttpRequest"


# =============================================================================
# ユーティリティ - レート制限
# =============================================================================
def rate_limit_check(request, key_suffix: str = "", limit: Optional[int] = None) -> bool:
    """
    レート制限チェック（1分窓）
    
    Args:
        key_suffix: 同一IPでのキー識別子
        limit: 上限（未指定時は Config.MAX_REQUESTS_PER_MINUTE）
    """
    if limit is None:
        limit = Config.MAX_REQUESTS_PER_MINUTE
    if key_suffix == "ping":
        limit = Config.MAX_REQUESTS_PER_MINUTE * 3

    ip = get_client_ip(request)
    key = f"rate_limit:{ip}:{key_suffix}"
    count = cache.get(key, 0)
    if count >= limit:
        logger.warning("Rate limit exceeded: ip=%s key=%s count=%s limit=%s", ip, key_suffix, count, limit)
        return False
    cache.set(key, count + 1, 60)
    return True


def detect_suspicious_activity(request, participant_id: Optional[str] = None) -> bool:
    """不審なアクティビティを簡易検知（ログ用途）"""
    ip = get_client_ip(request)
    ua = request.META.get("HTTP_USER_AGENT", "")

    suspicious_agents = ("bot", "crawler", "spider", "scraper")
    if any(x in ua.lower() for x in suspicious_agents):
        logger.warning("Suspicious UA: %s from %s", ua, ip)
        return True

    key = f"activity:{ip}:{participant_id or '-'}"
    n = cache.get(key, 0)
    if n > 50:
        logger.warning("High activity: ip=%s count=%s", ip, n)
        return True
    cache.set(key, n + 1, 60)
    return False


# =============================================================================
# ユーティリティ - バリデーション
# =============================================================================
def validate_uuid_like(value: Any, label: str) -> None:
    """UUID形式のバリデーション"""
    if not value:
        raise ValidationError(f"{label}が必要です。")
    if isinstance(value, uuid.UUID):
        return
    try:
        uuid.UUID(str(value))
    except (ValueError, TypeError):
        raise ValidationError(f"無効な{label}です。")


def validate_participant_name(name: str) -> None:
    """参加者名のバリデーション"""
    if not name:
        return
    if len(name) > Config.MAX_PARTICIPANT_NAME_LENGTH:
        raise ValidationError(f"表示名は{Config.MAX_PARTICIPANT_NAME_LENGTH}文字以内で入力してください。")
    cleaned = bleach.clean(name, tags=[], strip=True)
    if cleaned != name:
        raise ValidationError("表示名にHTMLタグは使用できません。")
    if re.search(r"[<>\"']", name):
        raise ValidationError("表示名に不正な文字が含まれています。")


def validate_coordinates(lat: Any, lng: Any) -> Tuple[float, float]:
    """座標のバリデーション"""
    try:
        f_lat = float(lat)
        f_lng = float(lng)
    except (TypeError, ValueError):
        raise ValidationError("座標の値が無効です。")
    if not (-90 <= f_lat <= 90):
        raise ValidationError("緯度の値が範囲外です。")
    if not (-180 <= f_lng <= 180):
        raise ValidationError("経度の値が範囲外です。")
    return f_lat, f_lng


def sanitize_name(name: str) -> str:
    """参加者名のサニタイズ"""
    return bleach.clean(name or "", tags=[], strip=True)[:Config.MAX_PARTICIPANT_NAME_LENGTH]


# =============================================================================
# 汎用ページビュー
# =============================================================================
@never_cache
def home(request):
    """ホームページ"""
    maintenance_mode = getattr(settings, 'MAINTENANCE_MODE', False)
    is_admin = request.user.is_authenticated and (request.user.is_staff or request.user.is_superuser)
    context = {
        "nonce": get_random_string(16),
        "maintenance_mode": maintenance_mode,
        "is_admin": is_admin,
    }
    return render(request, "tracker/home.html", context)


@csrf_protect
@never_cache
@gzip_page
def contact(request):
    """お問い合わせ - CSRF/レート制限/サニタイズ対応"""
    context = {
        "nonce": get_random_string(16),
        "breadcrumbs": [{"name": "お問い合わせ", "url": reverse("tracker:contact")}],
    }

    if request.method != "POST":
        return render(request, "tracker/contact.html", context)

    # レート制限
    if not rate_limit_check(request, "contact"):
        msg = "リクエストが多すぎます。しばらく時間をおいてから再試行してください。"
        if is_ajax(request):
            return json_err(msg, 429)
        messages.error(request, msg)
        return render(request, "tracker/contact.html", context)

    try:
        # フォームデータ取得・サニタイズ
        name = bleach.clean((request.POST.get("name", "").strip()), tags=[], strip=True)
        email = (request.POST.get("email", "").strip()).lower()
        subject_category = request.POST.get("subject_category", "")
        subject = bleach.clean((request.POST.get("subject", "").strip()), tags=[], strip=True)
        message = bleach.clean((request.POST.get("message", "").strip()), tags=[], strip=True)

        user_agent = escape(request.POST.get("user_agent", ""))[:500]
        screen_resolution = escape(request.POST.get("screen_resolution", ""))[:50]
        browser_language = escape(request.POST.get("browser_language", ""))[:20]

        # バリデーション
        errors = []
        if not name:
            errors.append("お名前を入力してください。")
        elif len(name) > 100:
            errors.append("お名前は100文字以内で入力してください。")

        if not email:
            errors.append("メールアドレスを入力してください。")
        else:
            try:
                validate_email(email)
            except ValidationError:
                errors.append("有効なメールアドレスを入力してください。")

        allowed_categories = ["technical", "feature", "bug", "general", "other"]
        if subject_category not in allowed_categories:
            errors.append("無効なお問い合わせ種類です。")

        if not message:
            errors.append("メッセージを入力してください。")
        elif len(message) > Config.MAX_MESSAGE_LENGTH:
            errors.append(f"メッセージは{Config.MAX_MESSAGE_LENGTH}文字以内で入力してください。")

        if subject and len(subject) > 200:
            errors.append("件名は200文字以内で入力してください。")

        if errors:
            if is_ajax(request):
                return json_ok({"success": False, "message": "\n".join(errors)})
            for e in errors:
                messages.error(request, e)
            return render(request, "tracker/contact.html", context)

        # メール送信
        category_map = {
            "technical": "技術的な問題",
            "feature": "機能に関するご要望",
            "bug": "バグ報告",
            "general": "一般的なお問い合わせ",
            "other": "その他",
        }
        category_text = category_map.get(subject_category, "その他")

        email_subject = (
            f"[ちょこシェアMAP] {category_text}: {subject}" if subject else f"[ちょこシェアMAP] {category_text}"
        )

        now = timezone.now()
        email_ctx = {
            "name": escape(name),
            "email": escape(email),
            "category": escape(category_text),
            "subject": escape(subject),
            "message": escape(message),
            "user_agent": user_agent,
            "screen_resolution": screen_resolution,
            "browser_language": browser_language,
            "ip_address": get_client_ip(request),
            "timestamp": now,
            "submitted_at": now,
        }
        auto_reply_ctx = {
            "name": escape(name),
            "email": escape(email),
            "category": escape(category_text),
            "subject": escape(subject),
            "message": escape(message),
            "submitted_at": now,
        }

        html_message = render_to_string("tracker/email/contact_notification.html", email_ctx)
        plain_message = strip_tags(html_message)

        admin_email = getattr(settings, "CONTACT_EMAIL", settings.DEFAULT_FROM_EMAIL)
        try:
            validate_email(admin_email)
        except ValidationError:
            logger.error("Invalid admin email address: %s", admin_email)
            raise RuntimeError("管理者メールアドレスが無効です。")

        send_mail(
            subject=email_subject,
            message=plain_message,
            from_email=settings.DEFAULT_FROM_EMAIL,
            recipient_list=[admin_email],
            html_message=html_message,
            fail_silently=False,
        )
        logger.info("Admin email sent to %s", admin_email)

        # 自動返信
        auto_reply_html = render_to_string("tracker/email/contact_auto_reply.html", auto_reply_ctx)
        auto_reply_plain = strip_tags(auto_reply_html)
        send_mail(
            subject="[ちょこシェアMAP] お問い合わせを受け付けました",
            message=auto_reply_plain,
            from_email=settings.DEFAULT_FROM_EMAIL,
            recipient_list=[email],
            html_message=auto_reply_html,
            fail_silently=True,
        )
        logger.info("Auto-reply sent to %s", email)

        ok_msg = "お問い合わせありがとうございます。メッセージを正常に送信いたしました。内容を確認次第、ご返信させていただきます。"
        if is_ajax(request):
            return json_ok({"success": True, "message": ok_msg})
        messages.success(request, ok_msg)
        return redirect("tracker:contact")

    except Exception as e:
        logger.exception("Contact form error: %s", e)
        msg = "予期しないエラーが発生しました。しばらく時間をおいてから再試行してください。"
        if is_ajax(request):
            return json_ok({"success": False, "message": msg})
        messages.error(request, msg)
        return render(request, "tracker/contact.html", context)


@never_cache
def privacy(request):
    """プライバシーポリシー"""
    context = {
        "nonce": get_random_string(16),
        "breadcrumbs": [{"name": "プライバシーポリシー", "url": reverse("tracker:privacy")}],
    }
    return render(request, "tracker/privacy.html", context)


@never_cache
def terms(request):
    """利用規約"""
    context = {
        "nonce": get_random_string(16),
        "breadcrumbs": [{"name": "利用規約", "url": reverse("tracker:terms")}],
    }
    return render(request, "tracker/terms.html", context)


# =============================================================================
# セッション作成/共有ページ
# =============================================================================
@csrf_protect
@require_http_methods(["POST"])
@never_cache
def create_session(request):
    """セッション作成"""
    # メンテナンスモードチェック
    maintenance_mode = getattr(settings, 'MAINTENANCE_MODE', False)
    if maintenance_mode:
        is_admin = request.user.is_authenticated and (request.user.is_staff or request.user.is_superuser)
        if not is_admin:
            messages.warning(
                request,
                "現在、サービス向上のため新規セッションの作成を一時停止しております。"
                "ご不便をおかけしますが、再開までしばらくお待ちください。"
            )
            return redirect("tracker:home")

    if not rate_limit_check(request, "create_session"):
        messages.error(request, "リクエストが多すぎます。しばらく時間をおいてから再試行してください。")
        return redirect("tracker:home")

    try:
        try:
            duration = int(request.POST.get("duration", 30))
        except (ValueError, TypeError):
            messages.error(request, "無効な時間設定です。")
            return redirect("tracker:home")

        if duration not in set(Config.ALLOWED_DURATION_CHOICES):
            messages.error(request, "無効な時間設定です。")
            return redirect("tracker:home")

        session = LocationSession.objects.create(duration_minutes=duration)
        cleanup_manager.schedule_cleanup(str(session.session_id), session.expires_at)

        SessionLog.objects.create(
            session=session,
            action="created",
            ip_address=get_client_ip(request),
            user_agent=request.META.get("HTTP_USER_AGENT", "")[:500],
            additional_data={"duration_minutes": duration, "cleanup_scheduled": True},
        )
        logger.info("Created session %s cleanup@%s", session.session_id, session.expires_at)
        return redirect("tracker:session_created", session_id=str(session.session_id))

    except Exception as e:
        logger.exception("Session creation error: %s", e)
        messages.error(request, "セッションの作成に失敗しました。")
        return redirect("tracker:home")


@never_cache
def session_created(request, session_id: str):
    """セッション作成完了ページ"""
    try:
        validate_uuid_like(session_id, "セッションID")
    except ValidationError:
        raise Http404("セッションが見つかりません")

    session = get_object_or_404(LocationSession, session_id=session_id)
    if session.is_expired():
        messages.error(request, "このセッションは期限切れです。")
        return redirect("tracker:home")

    share_url = request.build_absolute_uri(f"/share/{str(session.session_id)}")
    context = {
        "session": session,
        "share_url": share_url,
        "expires_at": session.expires_at,
        "session_id_str": str(session.session_id),
        "nonce": get_random_string(16),
    }
    return render(request, "tracker/session_created.html", context)


@never_cache
@vary_on_headers("User-Agent")
@gzip_page
def share_location(request, session_id: str):
    """位置情報共有ページ"""
    try:
        validate_uuid_like(session_id, "セッションID")
    except ValidationError:
        raise Http404("セッションが見つかりません")

    session = get_object_or_404(LocationSession, session_id=session_id)

    # 無効化または期限切れ
    expired_reason = None
    if session.is_expired():
        expired_reason = "expired"
    elif not session.is_active:
        expired_reason = "terminated"

    if expired_reason:
        return render(request, "tracker/expired.html", {
            "session": session,
            "expired_reason": expired_reason,
        })

    # 有効な場合
    participant_key = f"participant_{session_id}"
    participant_id = request.session.get(participant_key)
    if not participant_id:
        participant_id = str(uuid.uuid4())
        request.session[participant_key] = participant_id
        request.session.save()

    ws_scheme = "wss" if request.is_secure() else "ws"
    host = request.get_host()

    # VAPID公開鍵を取得
    vapid_key = getattr(settings, 'VAPID_PUBLIC_KEY', None)
    if not vapid_key:
        webpush_settings = getattr(settings, 'WEBPUSH_SETTINGS', {})
        vapid_key = webpush_settings.get('VAPID_PUBLIC_KEY', '')

    context = {
        "session": session,
        "participant_id": participant_id,
        "expires_at": session.expires_at,
        "websocket_url": f"{ws_scheme}://{host}/ws/location/{session_id}/",
        "csrf_token": get_token(request),
        "nonce": get_random_string(16),
        "vapid_key": vapid_key,
        'google_maps_api_key': settings.GOOGLE_MAPS_API_KEY,
    }
    return render(request, "tracker/share.html", context)


# =============================================================================
# WebSocket連携ヘルパ
# =============================================================================
def notify_location_update(session_id: str, locations_data: Iterable[Dict[str, Any]]) -> None:
    """位置情報更新をWebSocketで通知"""
    try:
        validate_uuid_like(session_id, "セッションID")
    except ValidationError:
        logger.error("Invalid session_id in notify_location_update: %s", session_id)
        return

    channel_layer = get_channel_layer()
    if not channel_layer:
        return
    async_to_sync(channel_layer.group_send)(
        f"location_{session_id}",
        {"type": "location_broadcast", "locations": list(locations_data)}
    )


def get_all_locations_data(session: LocationSession) -> Iterable[Dict[str, Any]]:
    """セッションの全位置情報を取得"""
    qs = LocationData.objects.filter(session=session, is_active=True)
    for loc in qs:
        yield {
            "participant_id": str(loc.participant_id),
            "participant_name": escape(loc.participant_name or f"参加者{str(loc.participant_id)[:8]}"),
            "latitude": float(loc.latitude) if loc.latitude is not None else None,
            "longitude": float(loc.longitude) if loc.longitude is not None else None,
            "accuracy": float(loc.accuracy) if loc.accuracy is not None else None,
            "last_updated": loc.last_updated.isoformat(),
            "is_background": bool(loc.is_background),
        }


# =============================================================================
# REST API - 位置情報
# =============================================================================
@csrf_exempt
@require_http_methods(["POST"])
def api_update_location(request, session_id: str):
    """位置情報更新API"""
    if not rate_limit_check(request, "update_location"):
        return json_err("リクエスト制限に達しました", 429)

    try:
        validate_uuid_like(session_id, "セッションID")
    except ValidationError:
        return json_err("無効なセッションIDです", 400)

    session = get_object_or_404(LocationSession, session_id=session_id)
    if session.is_expired():
        return json_err("セッションが期限切れです", 400)

    try:
        data = parse_json(request)
        participant_id = data.get("participant_id")
        latitude = data.get("latitude")
        longitude = data.get("longitude")
        accuracy = data.get("accuracy")
        participant_name = data.get("participant_name", "")
        is_background = bool(data.get("is_background", False))

        validate_uuid_like(participant_id, "参加者ID")
        validate_participant_name(participant_name)
        lat, lng = validate_coordinates(latitude, longitude)

        # 精度のバリデーション
        acc_f = None
        if accuracy is not None:
            try:
                acc_f = float(accuracy)
                if acc_f < 0 or acc_f > 10000:
                    acc_f = None
            except (TypeError, ValueError):
                pass

        location, created = LocationData.objects.update_or_create(
            session=session,
            participant_id=participant_id,
            defaults={
                "latitude": lat,
                "longitude": lng,
                "accuracy": acc_f,
                "participant_name": sanitize_name(participant_name),
                "is_background": is_background,
                "is_active": True,
                "is_online": True,
                "status": "active",
            },
        )

        if created:
            SessionLog.objects.create(
                session=session,
                action="joined",
                participant_id=participant_id,
                ip_address=get_client_ip(request),
                user_agent=request.META.get("HTTP_USER_AGENT", "")[:500],
            )

        notify_location_update(session_id, get_all_locations_data(session))
        return json_ok({"success": True, "message": "位置情報を更新しました"})

    except ValidationError as e:
        return json_err(str(e), 400)
    except Exception as e:
        logger.exception("Location update error: %s", e)
        return json_err("位置情報の更新に失敗しました", 500)


@require_http_methods(["GET"])
@never_cache
def api_get_locations(request, session_id: str):
    """位置情報取得API"""
    try:
        validate_uuid_like(session_id, "セッションID")
    except ValidationError:
        return json_err("無効なセッションIDです", 400)

    session = get_object_or_404(LocationSession, session_id=session_id)
    if session.is_expired():
        return json_err("セッションが期限切れです", 400)

    data = list(get_all_locations_data(session))
    return json_ok({
        "locations": data,
        "expires_at": session.expires_at.isoformat(),
        "is_expired": session.is_expired(),
    })


@csrf_exempt
@require_http_methods(["POST"])
def api_leave_session(request, session_id: str):
    """セッション退出API"""
    try:
        validate_uuid_like(session_id, "セッションID")
    except ValidationError:
        return json_err("無効なセッションIDです", 400)

    session = get_object_or_404(LocationSession, session_id=session_id)

    try:
        data = parse_json(request)
        participant_id = data.get("participant_id")
        validate_uuid_like(participant_id, "参加者ID")

        LocationData.objects.filter(session=session, participant_id=participant_id).update(is_active=False)

        SessionLog.objects.create(
            session=session,
            action="left",
            participant_id=participant_id,
            ip_address=get_client_ip(request),
            user_agent=request.META.get("HTTP_USER_AGENT", "")[:500],
        )

        notify_location_update(session_id, get_all_locations_data(session))
        return json_ok({"success": True, "message": "セッションから退出しました"})

    except ValidationError as e:
        return json_err(str(e), 400)
    except Exception as e:
        logger.exception("Leave session error: %s", e)
        return json_err("セッション退出に失敗しました", 500)


@csrf_exempt
@require_http_methods(["POST"])
def api_offline_status(request, session_id: str):
    """オフライン状態更新API"""
    if not rate_limit_check(request, "offline_status"):
        return json_err("リクエスト制限に達しました", 429)

    try:
        validate_uuid_like(session_id, "セッションID")
    except ValidationError:
        return json_err("無効なセッションIDです", 400)

    session = get_object_or_404(LocationSession, session_id=session_id)
    if session.is_expired():
        return json_err("セッションが期限切れです", 400)

    try:
        data = parse_json(request)
        participant_id = data.get("participant_id")
        participant_name = data.get("participant_name", "")

        validate_uuid_like(participant_id, "参加者ID")
        validate_participant_name(participant_name)

        LocationData.objects.filter(session=session, participant_id=participant_id).update(
            is_online=False,
            status="offline",
            participant_name=sanitize_name(participant_name),
            last_updated=timezone.now(),
        )

        SessionLog.objects.create(
            session=session,
            action="offline",
            participant_id=participant_id,
            ip_address=get_client_ip(request),
            user_agent=request.META.get("HTTP_USER_AGENT", "")[:500],
        )

        notify_location_update(session_id, get_all_locations_data(session))
        return json_ok({"success": True, "message": "オフライン状態に更新しました"})

    except ValidationError as e:
        return json_err(str(e), 400)
    except Exception as e:
        logger.exception("Offline status update error: %s", e)
        return json_err("オフライン状態の更新に失敗しました", 500)


@csrf_exempt
@require_http_methods(["POST"])
def api_update_name(request, session_id: str):
    """参加者名更新API"""
    if not rate_limit_check(request, "update_name"):
        return json_err("リクエスト制限に達しました", 429)

    try:
        validate_uuid_like(session_id, "セッションID")
    except ValidationError:
        return json_err("無効なセッションIDです", 400)

    session = get_object_or_404(LocationSession, session_id=session_id)
    if session.is_expired():
        return json_err("セッションが期限切れです", 400)

    try:
        data = parse_json(request)
        participant_id = data.get("participant_id")
        participant_name = data.get("participant_name", "")

        validate_uuid_like(participant_id, "参加者ID")
        validate_participant_name(participant_name)

        LocationData.objects.filter(session=session, participant_id=participant_id).update(
            participant_name=sanitize_name(participant_name),
            last_updated=timezone.now(),
        )

        notify_location_update(session_id, get_all_locations_data(session))
        return json_ok({"success": True, "message": "参加者名を更新しました"})

    except ValidationError as e:
        return json_err(str(e), 400)
    except Exception as e:
        logger.exception("Name update error: %s", e)
        return json_err("参加者名の更新に失敗しました", 500)


@require_http_methods(["GET"])
@never_cache
def api_session_status(request, session_id: str):
    """セッションステータス取得API"""
    try:
        validate_uuid_like(session_id, "セッションID")
    except ValidationError:
        return json_err("無効なセッションIDです", 400)

    session = get_object_or_404(LocationSession, session_id=session_id)
    return json_ok({
        "session_id": str(session.session_id),
        "is_expired": session.is_expired(),
        "expires_at": session.expires_at.isoformat(),
        "duration_minutes": session.duration_minutes,
        "created_at": session.created_at.isoformat(),
        "participant_count": LocationData.objects.filter(session=session, is_active=True).count(),
    })


@csrf_exempt
@require_http_methods(["POST"])
def api_ping(request, session_id: str):
    """Ping API（接続維持）"""
    if not rate_limit_check(request, "ping"):
        return json_err("リクエスト制限に達しました", 429)

    try:
        validate_uuid_like(session_id, "セッションID")
    except ValidationError:
        return json_err("無効なセッションIDです", 400)

    session = get_object_or_404(LocationSession, session_id=session_id)
    if session.is_expired():
        return json_err("セッションが期限切れです", 400)

    try:
        data = parse_json(request)
        participant_id = data.get("participant_id")
        timestamp = data.get("timestamp")
        validate_uuid_like(participant_id, "参加者ID")

        LocationData.objects.filter(session=session, participant_id=participant_id).update(
            last_updated=timezone.now(),
            is_online=True
        )

        return json_ok({
            "success": True,
            "pong": True,
            "timestamp": timestamp,
            "server_time": timezone.now().isoformat()
        })

    except ValidationError as e:
        return json_err(str(e), 400)
    except Exception as e:
        logger.exception("Ping error: %s", e)
        return json_err("Ping処理に失敗しました", 500)


@csrf_exempt
@require_http_methods(["POST"])
def api_stop_sharing(request, session_id: str):
    """位置情報共有停止API"""
    if not rate_limit_check(request, "stop_sharing"):
        return json_err("リクエスト制限に達しました", 429)

    try:
        validate_uuid_like(session_id, "セッションID")
    except ValidationError:
        return json_err("無効なセッションIDです", 400)

    session = get_object_or_404(LocationSession, session_id=session_id)
    if session.is_expired():
        return json_err("セッションが期限切れです", 400)

    try:
        data = parse_json(request)
        participant_id = data.get("participant_id")
        participant_name = data.get("participant_name", "")

        validate_uuid_like(participant_id, "参加者ID")
        validate_participant_name(participant_name)

        LocationData.objects.filter(session=session, participant_id=participant_id).update(
            latitude=None,
            longitude=None,
            accuracy=None,
            status="waiting",
            is_online=True,
            participant_name=sanitize_name(participant_name),
            last_updated=timezone.now(),
        )

        SessionLog.objects.create(
            session=session,
            action="stopped_sharing",
            participant_id=participant_id,
            ip_address=get_client_ip(request),
            user_agent=request.META.get("HTTP_USER_AGENT", "")[:500],
        )

        notify_location_update(session_id, get_all_locations_data(session))
        return json_ok({"success": True, "message": "位置情報の共有を停止しました"})

    except ValidationError as e:
        return json_err(str(e), 400)
    except Exception as e:
        logger.exception("Stop sharing error: %s", e)
        return json_err("共有停止処理に失敗しました", 500)


# =============================================================================
# REST API - 統計・セッション管理
# =============================================================================
@require_http_methods(["GET"])
@never_cache
def api_get_stats(request):
    """統計情報取得API"""
    try:
        active_sessions_count = LocationSession.objects.filter(expires_at__gt=timezone.now()).count()
        five_minutes_ago = timezone.now() - timedelta(minutes=5)
        online_participants_count = LocationData.objects.filter(
            session__expires_at__gt=timezone.now(),
            is_active=True,
            is_online=True,
            last_updated__gte=five_minutes_ago,
        ).count()
        return json_ok({
            "success": True,
            "active_sessions_count": active_sessions_count,
            "online_participants_count": online_participants_count,
            "timestamp": timezone.now().isoformat(),
        })
    except Exception as e:
        logger.exception("Error fetching statistics: %s", e)
        return json_err("統計情報の取得に失敗しました", 500, {
            "active_sessions_count": 0,
            "online_participants_count": 0,
        })


@csrf_exempt
@require_http_methods(["POST"])
def api_invalidate_session(request, session_id: str):
    """セッション即時無効化API"""
    try:
        validate_uuid_like(session_id, "セッションID")
    except ValidationError:
        return json_err("無効なセッションIDです", 400)

    try:
        with transaction.atomic():
            session = LocationSession.objects.select_for_update().get(session_id=session_id)
            session.is_active = False
            session.expires_at = timezone.now()
            session.save(update_fields=["is_active"])

        # 即時クリーンアップ
        try:
            cleanup_manager.schedule_cleanup(session_id, timezone.now())
            job = cleanup_manager.scheduler.get_job(f"session_cleanup_{session_id}")
            if job:
                job.func()
        except Exception as ce:
            logger.warning("cleanup 呼び出しで警告（続行）: %s", ce)

        # 参加者全員へ無効化を通知
        channel_layer = get_channel_layer()
        async_to_sync(channel_layer.group_send)(
            f"location_{session_id}",
            {
                "type": "session_expired",
                "message": "このセッションは無効化されました",
                "reason": "invalidated",
            }
        )

        return json_ok({"success": True, "message": "セッションを無効化しました"})

    except LocationSession.DoesNotExist:
        return json_err("セッションが見つかりません", 404)
    except Exception as e:
        logger.exception("セッション無効化エラー: %s", e)
        return json_err("セッション無効化に失敗しました", 500)


# =============================================================================
# プッシュ通知 - VAPID/WebPush
# =============================================================================
@require_http_methods(["GET"])
def api_vapid_public_key(request):
    """VAPID公開鍵取得API"""
    return json_ok({"public_key": settings.VAPID_PUBLIC_KEY})


@csrf_exempt
@require_http_methods(["POST"])
def api_push_subscription(request, session_id):
    """PUSH通知購読情報保存API"""
    try:
        data = json.loads(request.body)
        subscription = data.get('subscription')
        participant_id = data.get('participant_id')

        if not subscription or not participant_id:
            return JsonResponse({'error': 'Missing data'}, status=400)

        session = get_object_or_404(LocationSession, session_id=session_id)

        PushSubscription.objects.update_or_create(
            participant_id=participant_id,
            endpoint=subscription['endpoint'],
            defaults={
                'session': session,
                'p256dh_key': subscription['keys']['p256dh'],
                'auth_key': subscription['keys']['auth'],
                'is_active': True
            }
        )

        logger.info(f'Push subscription saved for participant {participant_id}')
        return JsonResponse({'success': True})

    except Exception as e:
        logger.error(f'Push subscription error: {e}')
        return JsonResponse({'error': str(e)}, status=500)


# =============================================================================
# プッシュ通知 - FCM
# =============================================================================
def is_firebase_initialized() -> bool:
    """Firebase Admin SDKが初期化されているか確認"""
    try:
        return len(firebase_admin._apps) > 0
    except ImportError:
        return False


@csrf_exempt
@require_http_methods(["POST"])
def register_fcm_token(request, session_id):
    """FCMトークン登録API"""
    try:
        # JSONパース
        try:
            data = json.loads(request.body)
        except json.JSONDecodeError as e:
            logger.error(f'[FCM] Invalid JSON: {e}')
            return JsonResponse({'success': False, 'error': 'Invalid JSON format'}, status=400)

        token = data.get('token')
        participant_id = data.get('participant_id')
        device_info = data.get('device_info', {})

        # バリデーション
        if not token:
            logger.error('[FCM] Token is missing')
            return JsonResponse({'success': False, 'error': 'Token is required'}, status=400)

        if not participant_id:
            logger.error('[FCM] Participant ID is missing')
            return JsonResponse({'success': False, 'error': 'Participant ID is required'}, status=400)

        # セッション確認
        try:
            session = LocationSession.objects.get(session_id=session_id)
        except LocationSession.DoesNotExist:
            logger.error(f'[FCM] Session not found: {session_id}')
            return JsonResponse({'success': False, 'error': 'Session not found'}, status=404)

        # Firebase確認（警告のみ）
        if not is_firebase_initialized():
            logger.warning('[FCM] Firebase Admin SDK not initialized - notifications may not work')

        # 別セッション/別参加者の同じトークンを削除
        try:
            deleted, _ = FCMToken.objects.filter(token=token).exclude(
                session=session,
                participant_id=participant_id
            ).delete()
            if deleted > 0:
                logger.info(f'[FCM] Deleted {deleted} old token record(s) from other sessions')
        except Exception as e:
            logger.warning(f'[FCM] Failed to delete old tokens: {e}')

        # トークン作成/更新
        try:
            fcm_token, created = FCMToken.objects.update_or_create(
                session=session,
                participant_id=participant_id,
                defaults={
                    'token': token,
                    'device_info': device_info,
                    'is_active': True,
                    'last_used': timezone.now()
                }
            )
            action = 'created' if created else 'updated'
            logger.info(f'[FCM] Token {action} for participant {participant_id}')

            return JsonResponse({
                'success': True,
                'created': created,
                'message': f'FCM token {action} successfully'
            })

        except Exception as e:
            logger.error(f'[FCM] Database error: {e}', exc_info=True)
            return JsonResponse({'success': False, 'error': 'Database error occurred'}, status=500)

    except Exception as e:
        logger.error(f'[FCM] Unexpected error: {e}', exc_info=True)
        return JsonResponse({'success': False, 'error': 'Internal server error'}, status=500)


@csrf_exempt
@require_http_methods(["POST"])
def unregister_fcm_token(request, session_id):
    """FCMトークン無効化API"""
    try:
        try:
            data = json.loads(request.body)
        except json.JSONDecodeError:
            return JsonResponse({'success': False, 'error': 'Invalid JSON'}, status=400)

        token = data.get('token')
        if not token:
            return JsonResponse({'success': False, 'error': 'Token is required'}, status=400)

        updated = FCMToken.objects.filter(
            session__session_id=session_id,
            token=token
        ).update(
            is_active=False,
            updated_at=timezone.now()
        )

        logger.info(f'[FCM] Unregistered {updated} token(s)')

        return JsonResponse({
            'success': True,
            'updated_count': updated,
            'message': 'FCM token unregistered successfully'
        })

    except Exception as e:
        logger.error(f'[FCM] Unregister error: {e}', exc_info=True)
        return JsonResponse({'success': False, 'error': str(e)}, status=500)


@csrf_exempt
@require_http_methods(["POST"])
def send_test_notification(request, session_id):
    """テスト通知送信API"""
    try:
        if not is_firebase_initialized():
            logger.error('[FCM] Firebase not initialized')
            return JsonResponse({'success': False, 'error': 'Firebase not configured'}, status=500)

        try:
            data = json.loads(request.body)
        except json.JSONDecodeError:
            return JsonResponse({'success': False, 'error': 'Invalid JSON'}, status=400)

        participant_id = data.get('participant_id')
        if not participant_id:
            return JsonResponse({'success': False, 'error': 'Participant ID is required'}, status=400)

        # アクティブなトークンを取得
        tokens = list(FCMToken.objects.filter(
            session__session_id=session_id,
            participant_id=participant_id,
            is_active=True
        ).values_list('token', flat=True))

        if not tokens:
            logger.warning(f'[FCM] No active tokens for participant {participant_id}')
            return JsonResponse({'success': False, 'message': 'No active FCM tokens found'})

        logger.info(f'[FCM] Sending test notification to {len(tokens)} token(s)')

        success_count = 0
        failure_count = 0

        for token in tokens:
            try:
                message = messaging.Message(
                    notification=messaging.Notification(
                        title='通知テスト',
                        body='通知が正常に動作しています!'
                    ),
                    token=token,
                    data={
                        'session_id': str(session_id),
                        'type': 'test',
                        'timestamp': timezone.now().isoformat()
                    },
                    android=messaging.AndroidConfig(
                        priority='high',
                        notification=messaging.AndroidNotification(
                            sound='default',
                            color='#17a2b8'
                        )
                    ),
                    webpush=messaging.WebpushConfig(
                        notification=messaging.WebpushNotification(
                            icon='/static/images/icon-192.png',
                            badge='/static/images/badge-72.png',
                            vibrate=[200, 100, 200]
                        )
                    )
                )

                response = messaging.send(message)
                success_count += 1
                logger.info(f'[FCM] Test notification sent: {response}')

            except Exception as e:
                failure_count += 1
                logger.error(f'[FCM] Failed to send to token: {e}')

                # 無効なトークンを無効化
                if 'registration-token-not-registered' in str(e) or 'invalid-registration-token' in str(e):
                    FCMToken.objects.filter(token=token).update(is_active=False)
                    logger.info('[FCM] Deactivated invalid token')

        return JsonResponse({
            'success': success_count > 0,
            'success_count': success_count,
            'failure_count': failure_count,
            'message': f'Sent {success_count} notifications, {failure_count} failed'
        })

    except Exception as e:
        logger.error(f'[FCM] Test notification error: {e}', exc_info=True)
        return JsonResponse({'success': False, 'error': str(e)}, status=500)


def send_webpush_chat(
    *,
    token: str,
    title: str,
    body: str,
    url: str,
    session_id: str,
    sender_id: str = None,
    message_id: str = None,
    image_url: str = None,
    data_extra: dict = None,
):
    """
    FCM v1 API経由でWebPush通知を送信（Android バックグラウンド対応強化版）

    改善点：
    1. Android向けに高優先度（priority='high'）を明示
    2. TTLを長く設定（24時間）
    3. notification フィールドを必ず含める（SW起動のトリガー）
    4. webpush.headers で Urgency: high を設定
    """
    if not token:
        logger.warning('[FCM] No token provided')
        return None

    try:
        # タグ（重複通知の制御）
        tag = f"msg:{session_id}:{message_id}" if (session_id and message_id) else f"session:{session_id}"

        # dataペイロード（Service Workerで利用）
        data = {
            "session_id": session_id or "",
            "sender_id": sender_id or "",
            "message_id": message_id or "",
            "type": "chat_message",
            "click_action": url or "/",
            "tag": tag,
        }
        if data_extra:
            data.update({k: str(v) for k, v in data_extra.items()})

        # WebPush設定（Chrome/Edge Android向け）
        webpush = messaging.WebpushConfig(
            headers={
                "Urgency": "high",
                "TTL": "86400",
            },
            notification=messaging.WebpushNotification(
                title=title,
                body=body,
                icon="/static/images/icon-192.png",
                badge="/static/images/badge-72.png",
                image=image_url,
                tag=tag,
                renotify=True,
                require_interaction=False,
                vibrate=[200, 100, 200],
                silent=False,
                data=data,
            ),
            fcm_options=messaging.WebpushFCMOptions(
                link=url or "/"
            ),
        )

        # Android設定
        android = messaging.AndroidConfig(
            priority="high",
            ttl=86400,
            notification=messaging.AndroidNotification(
                sound="default",
                tag=tag,
                click_action="FLUTTER_NOTIFICATION_CLICK",
                color="#17a2b8",
                icon="ic_notification",
                priority="high",
                channel_id="chat_messages",
            ),
        )

        # iOS設定
        apns = messaging.APNSConfig(
            headers={
                "apns-priority": "10",
                "apns-push-type": "alert",
            },
            payload=messaging.APNSPayload(
                aps=messaging.Aps(
                    alert=messaging.ApsAlert(
                        title=title,
                        body=body,
                    ),
                    sound="default",
                    badge=1,
                    content_available=True,
                )
            ),
        )

        # メッセージ構築
        message = messaging.Message(
            token=token,
            notification=messaging.Notification(
                title=title,
                body=body,
                image=image_url,
            ),
            data={k: str(v) for k, v in data.items()},
            webpush=webpush,
            android=android,
            apns=apns,
        )

        # 送信
        response = messaging.send(message)
        logger.info(f'[FCM] Message sent successfully: {response}')
        logger.info(f'[FCM] Title: {title}, Body: {body[:50]}..., Token: {token[:20]}...')

        return response

    except messaging.UnregisteredError:
        logger.warning(f'[FCM] Token unregistered: {token[:20]}...')
        FCMToken.objects.filter(token=token).update(is_active=False)
        return None

    except messaging.SenderIdMismatchError:
        logger.error(f'[FCM] Sender ID mismatch for token: {token[:20]}...')
        return None

    except Exception as e:
        logger.error(f'[FCM] Send error: {e}', exc_info=True)
        return None


# =============================================================================
# リンクプレビューAPI
# =============================================================================
@cache_page(60 * 30)  # 30分キャッシュ
@require_http_methods(['GET'])
def api_link_preview(request):
    """URLのプレビュー情報（タイトル、説明、画像）を取得"""
    url = request.GET.get('url')

    if not url:
        return JsonResponse({'error': 'URL required'}, status=400)

    # URLの検証
    try:
        parsed = urlparse(url)
        if parsed.scheme not in ['http', 'https']:
            return JsonResponse({'error': 'Invalid URL scheme'}, status=400)
        if not parsed.netloc:
            return JsonResponse({'error': 'Invalid URL'}, status=400)
    except Exception:
        return JsonResponse({'error': 'Invalid URL'}, status=400)

    # セキュリティ: プライベートIPやローカルホストへのアクセスを禁止
    hostname = parsed.hostname.lower() if parsed.hostname else ''
    private_hosts = ('localhost', '127.0.0.1', '0.0.0.0', '::1')
    private_prefixes = ('192.168.', '10.', '172.16.')

    if hostname in private_hosts or \
       any(hostname.startswith(p) for p in private_prefixes) or \
       hostname.endswith('.local'):
        return JsonResponse({'error': 'Access to private addresses is not allowed'}, status=403)

    try:
        # HTTPリクエスト
        headers = {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
            'Accept-Language': 'ja,en-US;q=0.7,en;q=0.3',
        }
        response = requests.get(url, timeout=5, headers=headers, allow_redirects=True)
        response.raise_for_status()

        # コンテンツタイプチェック
        content_type = response.headers.get('Content-Type', '')
        if 'text/html' not in content_type.lower():
            return JsonResponse({'title': parsed.netloc, 'url': url})

        # HTMLをパース
        soup = BeautifulSoup(response.content, 'html.parser')

        # Open Graph メタデータ
        og_title = soup.find('meta', property='og:title')
        og_description = soup.find('meta', property='og:description')
        og_image = soup.find('meta', property='og:image')
        og_site_name = soup.find('meta', property='og:site_name')

        # Twitter Card メタデータ（フォールバック）
        twitter_title = soup.find('meta', attrs={'name': 'twitter:title'})
        twitter_description = soup.find('meta', attrs={'name': 'twitter:description'})
        twitter_image = soup.find('meta', attrs={'name': 'twitter:image'})

        # 通常のメタタグ（フォールバック）
        meta_description = soup.find('meta', attrs={'name': 'description'})

        # タイトル取得（優先順位: OG > Twitter > title）
        title = None
        if og_title and og_title.get('content'):
            title = og_title['content']
        elif twitter_title and twitter_title.get('content'):
            title = twitter_title['content']
        elif soup.title:
            title = soup.title.string

        # 説明取得（優先順位: OG > Twitter > meta）
        description = None
        if og_description and og_description.get('content'):
            description = og_description['content']
        elif twitter_description and twitter_description.get('content'):
            description = twitter_description['content']
        elif meta_description and meta_description.get('content'):
            description = meta_description['content']

        # 画像取得（優先順位: OG > Twitter）
        image = None
        if og_image and og_image.get('content'):
            image = og_image['content']
        elif twitter_image and twitter_image.get('content'):
            image = twitter_image['content']

        # 相対URLを絶対URLに変換
        if image and not image.startswith('http'):
            image = urljoin(url, image)

        # サイト名取得
        site_name = og_site_name['content'] if og_site_name and og_site_name.get('content') else parsed.netloc

        # 文字列の長さを制限
        if title:
            title = title[:200]
        if description:
            description = description[:500]

        return JsonResponse({
            'title': title,
            'description': description,
            'image': image,
            'site_name': site_name,
            'url': url
        })

    except requests.exceptions.Timeout:
        return JsonResponse({'error': 'Request timeout'}, status=408)
    except requests.exceptions.RequestException as e:
        logger.error(f'Link preview request error: {e}')
        return JsonResponse({'error': 'Failed to fetch URL'}, status=500)
    except Exception as e:
        logger.error(f'Link preview error: {e}', exc_info=True)
        return JsonResponse({'error': 'Internal server error'}, status=500)