//location-sharing.js
// =============================================================================
// 設定・定数
// =============================================================================

// Google Maps初期化コールバック
let googleMapsReady = false;
let googleMapsReadyCallbacks = [];

function initGoogleMaps() {
    googleMapsReady = true;
    console.log('Google Maps API loaded');
    googleMapsReadyCallbacks.forEach(cb => cb());
    googleMapsReadyCallbacks = [];
}

function onGoogleMapsReady(callback) {
    if (googleMapsReady) {
        callback();
    } else {
        googleMapsReadyCallbacks.push(callback);
    }
}

// =============================================================================
// Google Maps用カスタムオーバーレイクラス（マーカー用）
// =============================================================================
class CustomMarkerOverlay extends google.maps.OverlayView {
    constructor(position, content, map, options = {}) {
        super();
        this.position = position;
        this.content = content;
        this.div = null;
        this.clickCallback = options.onClick || null;
        this.backgroundTimestamp = null;
        this._icon = null; // Leaflet互換プロパティ
        this.setMap(map);
    }

    onAdd() {
        this.div = document.createElement('div');
        this.div.className = 'gm-custom-marker';
        this.div.innerHTML = this.content;
        this.div.style.position = 'absolute';
        this.div.style.cursor = 'pointer';
        this._icon = this.div; // Leaflet互換
        
        if (this.clickCallback) {
            this.div.addEventListener('click', (e) => {
                e.stopPropagation();
                this.clickCallback(e);
            });
        }

        const panes = this.getPanes();
        panes.overlayMouseTarget.appendChild(this.div);
    }

    draw() {
        if (!this.div) return;
        
        const overlayProjection = this.getProjection();
        if (!overlayProjection) return;
        
        const pos = overlayProjection.fromLatLngToDivPixel(this.position);
        if (pos) {
            this.div.style.left = pos.x + 'px';
            this.div.style.top = pos.y + 'px';
        }
    }

    onRemove() {
        if (this.div) {
            this.div.parentNode.removeChild(this.div);
            this.div = null;
            this._icon = null;
        }
    }

    setPosition(latLng) {
        this.position = latLng;
        this.draw();
    }
    
    // Leaflet互換メソッド
    setLatLng(latLng) {
        if (Array.isArray(latLng)) {
            this.position = new google.maps.LatLng(latLng[0], latLng[1]);
        } else if (latLng.lat && latLng.lng) {
            this.position = new google.maps.LatLng(
                typeof latLng.lat === 'function' ? latLng.lat() : latLng.lat,
                typeof latLng.lng === 'function' ? latLng.lng() : latLng.lng
            );
        } else {
            this.position = latLng;
        }
        this.draw();
    }

    getPosition() {
        return this.position;
    }
    
    getLatLng() {
        return this.position;
    }

    setContent(content) {
        this.content = content;
        if (this.div) {
            this.div.innerHTML = content;
        }
    }
    
    // Leaflet互換メソッド
    setIcon(iconData) {
        if (iconData && iconData.html) {
            this.setContent(iconData.html);
        } else if (typeof iconData === 'string') {
            this.setContent(iconData);
        }
    }

    getElement() {
        return this.div;
    }
    
    // Leaflet互換メソッド
    bindPopup(content) {
        this._popupContent = content;
        return this;
    }
    
    addTo(map) {
        this.setMap(map);
        return this;
    }
    
    on(event, callback) {
        if (event === 'click' && this.div) {
            this.div.addEventListener('click', callback);
        } else if (event === 'add') {
            // addイベントは即座に実行
            if (this.div) {
                callback();
            } else {
                this._onAddCallback = callback;
            }
        }
        return this;
    }
    
    once(event, callback) {
        if (event === 'add') {
            const wrappedCallback = () => {
                callback();
            };
            if (this.div) {
                wrappedCallback();
            } else {
                const originalOnAdd = this.onAdd.bind(this);
                this.onAdd = () => {
                    originalOnAdd();
                    wrappedCallback();
                };
            }
        }
        return this;
    }
}

const CONFIG = {
    LOCATION_TIMEOUT: 20000, 
    RECONNECT_BASE_DELAY: 1000,
    RECONNECT_MULTIPLIER: 1.5,
    RECONNECT_MAX_DELAY: 30000,
    CONNECTION_CHECK_INTERVAL: 5000,
    BACKGROUND_UPDATE_INTERVAL: 15000,
    BACKGROUND_KEEPALIVE_INTERVAL: 20000,
    PARTICIPANTS_UPDATE: 2000,
    MAX_TIME_WITHOUT_UPDATE: 30000,
    POSITION_CACHE_DURATION: 7 * 24 * 60 * 60 * 1000,
    MOVEMENT_THRESHOLD: 3,
    MIN_TIME_BETWEEN_UPDATES: 1000,
    CLUSTERING_DISTANCE: 30, 
    CLUSTER_OFFSET_RADIUS: 33,
};

// ストレージキー
const STORAGE_KEYS = {
    SESSION_STATE: `locationSharing_${window.djangoData.sessionId}`,
    STAY_TIME_TRACKER: 'stay_time_tracker',
    MAP_TILE_LAYER: 'map_tile_layer' 
};

// スタンプデータ
const STAMP_DATA = Object.freeze([
    // 画像スタンプ - 動物キャラクター
    { type: 'image', src: '/static/stamps/ラブ猫.png', label: 'ラブにゃんこ', name: 'ラブ猫' },
    { type: 'image', src: '/static/stamps/怒にゃんこ.png', label: '怒にゃんこ', name: '怒にゃんこ' },
    { type: 'image', src: '/static/stamps/寝る猫.png', label: '寝にゃんこ', name: '寝る猫' },
    { type: 'image', src: '/static/stamps/了解猫.png', label: '了解にゃんこ', name: '了解猫' },
    { type: 'image', src: '/static/stamps/お礼猫.png', label: 'お礼にゃんこ', name: 'お礼猫' },
    { type: 'image', src: '/static/stamps/いってきハム.png', label: 'いってきハム', name: 'いってきハム' },
    { type: 'image', src: '/static/stamps/おはようハム.png', label: 'おはようハム', name: 'おはようハム' },
    { type: 'image', src: '/static/stamps/お礼ハム.png', label: 'お礼ハム', name: 'お礼ハム' },
    { type: 'image', src: '/static/stamps/しくしくハム.png', label: 'しくしくハム', name: 'しくしくハム' },
    { type: 'image', src: '/static/stamps/回るハム.png', label: '回るハム', name: '回るハム' },
    { type: 'image', src: '/static/stamps/喜ぶハム.png', label: '喜ぶハム', name: '喜ぶハム' },
    { type: 'image', src: '/static/stamps/謝るハム.png', label: '謝るハム', name: '謝るハム' },
    { type: 'image', src: '/static/stamps/怒ハム.png', label: '怒ハム', name: '怒ハム' },
    { type: 'image', src: '/static/stamps/反省ハム.png', label: '反省ハム', name: '反省ハム' },
    { type: 'image', src: '/static/stamps/しくしくカエル.png', label: 'しくしくカエル', name: 'しくしくカエル' },
    { type: 'image', src: '/static/stamps/謝るひよこ.png', label: '謝るひよこ', name: '謝るひよこ' },
    { type: 'image', src: '/static/stamps/困惑うさぎ.png', label: '困惑うさぎ', name: '困惑うさぎ' },
    { type: 'image', src: '/static/stamps/そばにいるひよこ.png', label: 'そばにいるひよこ', name: 'そばにいるひよこ' },
    { type: 'image', src: '/static/stamps/とろけるアザラシ.png', label: 'とろけるアザラシ', name: 'とろけるアザラシ' },
    { type: 'image', src: '/static/stamps/応援ウサギ.png', label: '応援ウサギ', name: '応援ウサギ' },
    { type: 'image', src: '/static/stamps/応援ハム.png', label: '応援ハム', name: '応援ハム' },
    { type: 'image', src: '/static/stamps/応援パンダ.png', label: '応援パンダ', name: '応援パンダ' },
    { type: 'image', src: '/static/stamps/気合ハリネズミ.png', label: '気合ハリネズミ', name: '気合ハリネズミ' },
    { type: 'image', src: '/static/stamps/全力応援ハム.png', label: '全力応援ハム', name: '全力応援ハム' },
    { type: 'image', src: '/static/stamps/最高パンダ.png', label: '最高パンダ', name: '最高パンダ' },
    { type: 'image', src: '/static/stamps/労わるカワウソ.png', label: '労わるカワウソ', name: '労わるカワウソ' },
    { type: 'image', src: '/static/stamps/労わるキツネ.png', label: '労わるキツネ', name: '労わるキツネ' },
    { type: 'image', src: '/static/stamps/労わるナマケモノ.png', label: '労わるナマケモノ', name: '労わるナマケモノ' },
    { type: 'image', src: '/static/stamps/労わるにゃんこ.png', label: '労わるにゃんこ', name: '労わるにゃんこ' },
    { type: 'image', src: '/static/stamps/労わるハム.png', label: '労わるハム', name: '労わるハム' },
    // 画像スタンプ - 表情・アクション
    { type: 'image', src: '/static/stamps/挨拶.png', label: '挨拶', name: '挨拶' },
    { type: 'image', src: '/static/stamps/OK.png', label: 'OK', name: 'OK' },
    { type: 'image', src: '/static/stamps/アイデア.png', label: 'アイデア', name: 'アイデア' },
    { type: 'image', src: '/static/stamps/グッド.png', label: 'グッド', name: 'グッド' },
    { type: 'image', src: '/static/stamps/にやり.png', label: 'にやり', name: 'にやり' },
    { type: 'image', src: '/static/stamps/ほほえみ.png', label: 'ほほえみ', name: 'ほほえみ' },
    { type: 'image', src: '/static/stamps/笑顔.png', label: '笑顔', name: '笑顔' },
    { type: 'image', src: '/static/stamps/大笑い.png', label: '大笑い', name: '大笑い' },
    { type: 'image', src: '/static/stamps/ほろり.png', label: 'ほろり', name: 'ほろり' },
    { type: 'image', src: '/static/stamps/すすり泣き.png', label: 'すすり泣き', name: 'すすり泣き' },
    { type: 'image', src: '/static/stamps/感激.png', label: '感激', name: '感激' },
    { type: 'image', src: '/static/stamps/感動.png', label: '感動', name: '感動' },
    { type: 'image', src: '/static/stamps/気張る.png', label: '気張る', name: '気張る' },
    { type: 'image', src: '/static/stamps/寝起き.png', label: '寝起き', name: '寝起き' },
    { type: 'image', src: '/static/stamps/睡眠.png', label: '睡眠', name: '睡眠' },
    { type: 'image', src: '/static/stamps/真顔.png', label: '真顔', name: '真顔' },
    { type: 'image', src: '/static/stamps/電話.png', label: '電話', name: '電話' },
    // 絵文字スタンプ
    { type: 'emoji', icon: '👍', label: 'いいね' },
    { type: 'emoji', icon: '❤️', label: 'ハート' },
    { type: 'emoji', icon: '😊', label: '笑顔' },
    { type: 'emoji', icon: '😂', label: '爆笑' },
    { type: 'emoji', icon: '😭', label: '泣く' },
    { type: 'emoji', icon: '🎉', label: 'お祝い' },
    { type: 'emoji', icon: '👏', label: '拍手' },
    { type: 'emoji', icon: '🙏', label: 'お願い' },
    { type: 'emoji', icon: '💪', label: 'ガッツ' },
    { type: 'emoji', icon: '✨', label: 'キラキラ' },
    { type: 'emoji', icon: '⭐', label: '星' },
    { type: 'emoji', icon: '🌟', label: '輝き' },
    { type: 'emoji', icon: '💡', label: 'アイデア' },
    { type: 'emoji', icon: '🚀', label: 'ロケット' },
    { type: 'emoji', icon: '☕', label: 'コーヒー' },
    { type: 'emoji', icon: '🍰', label: 'ケーキ' },
    { type: 'emoji', icon: '🎵', label: '音楽' },
    { type: 'emoji', icon: '📢', label: 'お知らせ' },
    { type: 'emoji', icon: '⚠️', label: '注意' },
    { type: 'emoji', icon: '❓', label: '疑問' },
    { type: 'emoji', icon: '💤', label: '眠い' }
]);

// チャット設定
const CHAT_CONFIG = Object.freeze({
    MOBILE_MAX_W: 768,
    TEXTAREA_MIN_H: 40,
    TEXTAREA_MAX_H: 120,
    NEWMSG_INDENT: 50,
    PENDING_CLEAN_MS: 60000,
    HISTORY_TIMEOUT_MS: 10000,
    AUTO_READ_MS: 300,
    RAPID_STATUS_MS: 1000,
    STATUS_MS: 2000,
    TYPING_PING_MS: 10000,
    TYPING_CHECK_MS: 500,
    IMAGE_MAX_BYTES: 50 * 1024 * 1024,
    IMAGE_MAX_W: 1920,
    IMAGE_MAX_H: 1920,
    IMAGE_THUMB_W: 300,
    IMAGE_THUMB_H: 300,
    IMAGE_QUALITY: 0.9,
    IMAGE_THUMB_QUALITY: 0.7,
    IMAGE_PENDING_TIMEOUT_MS: 90000,
    ALLOWED_IMAGE_TYPES: ['image/jpeg', 'image/png', 'image/gif', 'image/webp']
});

// チャットHTML定数
const CHAT_HTML = Object.freeze({
    LOADING: `<div class="chat-welcome"><div class="spinner-border text-primary" role="status" style="width:48px;height:48px"><span class="visually-hidden">Loading...</span></div><p style="color:#999;margin-top:15px;">メッセージ履歴を読み込み中...</p></div>`,
    EMPTY_GROUP: `<div class="chat-welcome"><i class="fas fa-comments" style="font-size:48px;color:#00b300;opacity:.3;"></i><p style="color:#999;margin-top:10px;">グループチャットへようこそ！</p></div>`,
    EMPTY_INDIVIDUAL: `<div class="chat-welcome"><i class="fas fa-comment" style="font-size:48px;color:#00b300;opacity:.3;"></i><p style="color:#999;margin-top:10px;">チャットを開始しましょう！</p></div>`
});


// weatherManager内部セクション（参照用）
const weatherManager = {
    modal: null,
    currentWeather: null,
    lastFetchTime: null,
    isLocationSharing: false,
    currentLocation: null,
    modalElement: null,
    lastWeatherLocation: null, // 最後に天気を取得した位置
    periodicUpdateInterval: null, // 定期更新用のインターバル
    displayUpdateInterval: null, // 表示更新用のインターバル
    DISTANCE_THRESHOLD: 5000, // 5km = 5000m
    UPDATE_INTERVAL: 5 * 60 * 1000, // 5分
    CACHE_DURATION: 3 * 60 * 1000, // 3分（この時間以内はキャッシュを使用）
    DISPLAY_UPDATE_INTERVAL: 60 * 1000, // 1分ごとに表示を更新

    init() {
        this.modalElement = document.getElementById('weather-modal');
        if (this.modalElement && window.bootstrap) {
            this.modal = new bootstrap.Modal(this.modalElement);
        }
        console.log('Weather manager initialized');
    },

    showWeatherPanel() {
        if (!this.modal) {
            this.init();
        }
        
        // モーダルを表示
        if (this.modal) {
            this.modal.show();
        }
        
        // 位置情報共有中で、天気情報がまだ取得されていない、または古い場合は取得
        if (this.isLocationSharing && this.currentLocation) {
            const now = Date.now();
            
            // 天気情報がない、またはキャッシュ期間を超えている場合は再取得
            if (!this.currentWeather || !this.lastFetchTime || (now - this.lastFetchTime > this.CACHE_DURATION)) {
                console.log('Weather: Cache expired or no data, fetching new weather data');
                this.fetchWeather(this.currentLocation.lat, this.currentLocation.lng);
            } else {
                console.log('Weather: Using cached data, last fetch:', Math.round((now - this.lastFetchTime) / 1000), 'seconds ago');
                // キャッシュを使う場合も、現在時刻に基づいて表示を更新
                this.updateDisplay();
            }
        }
    },

    onLocationSharingStarted(lat, lng) {
        console.log('Weather: Location sharing started', lat, lng);
        this.isLocationSharing = true;
        this.currentLocation = { lat, lng };
        this.lastWeatherLocation = { lat, lng };
        
        // 天気情報を取得
        this.fetchWeather(lat, lng);
        
        // 定期更新を開始
        this.startPeriodicUpdate();
        
        // 表示更新を開始
        this.startDisplayUpdate();
    },

    onLocationSharingStopped() {
        console.log('Weather: Location sharing stopped');
        this.isLocationSharing = false;
        
        // 定期更新を停止
        this.stopPeriodicUpdate();
        
        // 表示更新を停止
        this.stopDisplayUpdate();
        
        // 待機画面に戻す
        const waitingEl = document.getElementById('weather-waiting');
        const infoEl = document.getElementById('weather-info');
        const loadingEl = document.getElementById('weather-loading');
        const errorEl = document.getElementById('weather-error');
        
        if (waitingEl) waitingEl.style.display = 'block';
        if (infoEl) infoEl.style.display = 'none';
        if (loadingEl) loadingEl.style.display = 'none';
        if (errorEl) errorEl.style.display = 'none';
    },

    onLocationUpdate(lat, lng) {
        // 位置情報共有中のみチェック
        if (!this.isLocationSharing) return;
        
        this.currentLocation = { lat, lng };
        
        // 最後に天気を取得した位置からの距離を計算
        if (this.lastWeatherLocation) {
            const distance = this.calculateDistance(
                this.lastWeatherLocation.lat,
                this.lastWeatherLocation.lng,
                lat,
                lng
            );
            
            console.log(`Weather: Distance from last update: ${Math.round(distance)}m`);
            
            // 5km以上移動していたら天気情報を更新
            if (distance >= this.DISTANCE_THRESHOLD) {
                console.log('Weather: Distance threshold exceeded, updating weather');
                this.fetchWeather(lat, lng);
            }
        }
    },

    startPeriodicUpdate() {
        // 既存のインターバルがあればクリア
        this.stopPeriodicUpdate();
        
        console.log('Weather: Starting periodic update (5 minutes interval)');
        
        // 5分ごとに天気情報を更新
        this.periodicUpdateInterval = setInterval(() => {
            if (this.isLocationSharing && this.currentLocation) {
                console.log('Weather: Periodic update triggered');
                this.fetchWeather(this.currentLocation.lat, this.currentLocation.lng);
            }
        }, this.UPDATE_INTERVAL);
    },

    stopPeriodicUpdate() {
        if (this.periodicUpdateInterval) {
            console.log('Weather: Stopping periodic update');
            clearInterval(this.periodicUpdateInterval);
            this.periodicUpdateInterval = null;
        }
    },

    startDisplayUpdate() {
        // 既存のインターバルがあればクリア
        this.stopDisplayUpdate();
        
        console.log('Weather: Starting display update (1 minute interval)');
        
        // 1分ごとに表示を更新（データは再取得せず、現在時刻に基づいて表示のみ更新）
        this.displayUpdateInterval = setInterval(() => {
            if (this.isLocationSharing && this.currentWeather) {
                console.log('Weather: Display update triggered');
                this.updateDisplay();
            }
        }, this.DISPLAY_UPDATE_INTERVAL);
    },

    stopDisplayUpdate() {
        if (this.displayUpdateInterval) {
            console.log('Weather: Stopping display update');
            clearInterval(this.displayUpdateInterval);
            this.displayUpdateInterval = null;
        }
    },

    updateDisplay() {
        // 現在の天気データがない場合は何もしない
        if (!this.currentWeather || !this.currentLocation) {
            return;
        }
        
        // 市区町村名を取得（既に取得済みの場合は再利用）
        const cityNameEl = document.querySelector('.city-name span');
        const cityName = cityNameEl ? cityNameEl.textContent : '位置情報取得地点';
        
        console.log('Weather: Updating display with current time');
        this.displayWeather(
            this.currentWeather, 
            this.currentLocation.lat, 
            this.currentLocation.lng, 
            cityName
        );
    },

    calculateDistance(lat1, lng1, lat2, lng2) {
        // Haversine公式を使用して2点間の距離を計算（メートル単位）
        const R = 6371000; // 地球の半径（メートル）
        const dLat = this.toRad(lat2 - lat1);
        const dLng = this.toRad(lng2 - lng1);
        
        const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
                  Math.cos(this.toRad(lat1)) * Math.cos(this.toRad(lat2)) *
                  Math.sin(dLng / 2) * Math.sin(dLng / 2);
        
        const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        const distance = R * c;
        
        return distance;
    },

    toRad(degrees) {
        return degrees * (Math.PI / 180);
    },

    async fetchWeather(lat, lng) {
        console.log('Weather: Fetching weather for', lat, lng);
        
        const waitingEl = document.getElementById('weather-waiting');
        const loadingEl = document.getElementById('weather-loading');
        const infoEl = document.getElementById('weather-info');
        const errorEl = document.getElementById('weather-error');

        // 待機画面を非表示、ローディング表示
        if (waitingEl) waitingEl.style.display = 'none';
        if (loadingEl) loadingEl.style.display = 'block';
        if (infoEl) infoEl.style.display = 'none';
        if (errorEl) errorEl.style.display = 'none';

        try {
            // Open-Meteo API（無料・登録不要）を使用 - 時間ごとの予報を含む
            const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,wind_direction_10m&hourly=temperature_2m,weather_code,precipitation_probability&timezone=Asia/Tokyo&forecast_days=2`;
            
            const response = await fetch(url);
            
            if (!response.ok) {
                throw new Error('天気情報の取得に失敗しました');
            }

            const data = await response.json();
            console.log('Weather: Data received', data);
            
            // 市区町村名を取得（逆ジオコーディング）
            const cityName = await this.getCityName(lat, lng);
            console.log('Weather: City name:', cityName);
            
            this.currentWeather = data;
            this.lastFetchTime = Date.now();
            this.lastWeatherLocation = { lat, lng }; // 天気を取得した位置を記録
            
            this.displayWeather(data, lat, lng, cityName);
        } catch (error) {
            console.error('Weather fetch error:', error);
            this.showError('天気情報の取得に失敗しました。しばらく時間をおいて再度お試しください。');
        } finally {
            if (loadingEl) loadingEl.style.display = 'none';
        }
    },

    async getCityName(lat, lng) {
        try {
            // Nominatim API（OpenStreetMapの逆ジオコーディングサービス）を使用
            const response = await fetch(
                `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=10&accept-language=ja`,
                {
                    headers: {
                        'User-Agent': 'ChocoShareMAP/1.0'
                    }
                }
            );
            
            if (!response.ok) {
                throw new Error('市区町村名の取得に失敗しました');
            }
            
            const data = await response.json();
            const address = data.address;
            
            // 市区町村名を取得（優先順位: city > town > village > county）
            const cityName = address.city || address.town || address.village || 
                           address.county || address.state || '不明な地域';
            
            return cityName;
        } catch (error) {
            console.error('City name fetch error:', error);
            return '位置情報取得地点';
        }
    },

    displayWeather(data, lat, lng, cityName = '位置情報取得地点') {
        const infoEl = document.getElementById('weather-info');
        if (!infoEl) return;

        const current = data.current;
        const weatherCode = current.weather_code;
        const weatherInfo = this.getWeatherInfo(weatherCode);

        // 現在時刻から次の12時間分の予報を取得
        const hourlyForecasts = this.getHourlyForecasts(data.hourly, 12);

        const html = `
            <div class="weather-card">
                <div class="city-name">
                    <i class="fas fa-map-marker-alt"></i>
                    <span>${cityName}</span>
                </div>
                <div class="weather-main">
                    <div>
                        <div class="weather-temp">${Math.round(current.temperature_2m)}°C</div>
                        <div class="weather-description">${weatherInfo.description}</div>
                    </div>
                    <div class="weather-icon">
                        ${weatherInfo.icon}
                    </div>
                </div>
                <div class="weather-details">
                    <div class="weather-detail-item">
                        <div>
                            <i class="fas fa-thermometer-half"></i>
                        </div>
                        <div>
                            <div class="weather-detail-label">体感温度</div>
                            <div class="weather-detail-value">${Math.round(current.apparent_temperature)}°C</div>
                        </div>
                    </div>
                    <div class="weather-detail-item">
                        <div>
                            <i class="fas fa-tint"></i>
                        </div>
                        <div>
                            <div class="weather-detail-label">湿度</div>
                            <div class="weather-detail-value">${current.relative_humidity_2m}%</div>
                        </div>
                    </div>
                    <div class="weather-detail-item">
                        <div>
                            <i class="fas fa-wind"></i>
                        </div>
                        <div>
                            <div class="weather-detail-label">風速</div>
                            <div class="weather-detail-value">${current.wind_speed_10m} km/h</div>
                        </div>
                    </div>
                    <div class="weather-detail-item">
                        <div>
                            <i class="fas fa-compass"></i>
                        </div>
                        <div>
                            <div class="weather-detail-label">風向</div>
                            <div class="weather-detail-value">${this.getWindDirection(current.wind_direction_10m)}</div>
                        </div>
                    </div>
                </div>
                
                <div class="weather-hourly-forecast">
                    <div class="hourly-forecast-title">今後の天気（1時間ごと）</div>
                    <div class="hourly-forecast-scroll">
                        ${hourlyForecasts}
                    </div>
                </div>
                
                <div class="weather-update-time">
                    最終更新: ${new Date(this.lastFetchTime).toLocaleString('ja-JP')}
                </div>
                <div class="weather-location" style="margin-top: 8px;">
                    <i class="fas fa-map-pin"></i>
                    <span style="font-size: 11px;">緯度: ${lat.toFixed(4)}, 経度: ${lng.toFixed(4)}</span>
                </div>
            </div>
        `;

        infoEl.innerHTML = html;
        infoEl.style.display = 'block';
        
        console.log('Weather: Display completed');
    },

    getHourlyForecasts(hourlyData, count) {
        const times = hourlyData.time;
        const now = new Date();
        
        console.log('Weather: Current actual time:', now.toISOString());
        console.log('Weather: Available times from API:', times.slice(0, 5));
        
        // 現在時刻のタイムスタンプ
        const nowTimestamp = now.getTime();
        
        // 現在時刻以降の最初のデータを見つける
        let startIndex = -1;
        for (let i = 0; i < times.length; i++) {
            const timeString = times[i];
            const timeDate = new Date(timeString);
            
            // 現在時刻以降の最初の時刻を見つける
            if (timeDate.getTime() >= nowTimestamp) {
                startIndex = i;
                break;
            }
        }
        
        // 見つからない場合（全て過去の時刻）は最後の方から表示
        if (startIndex === -1) {
            startIndex = Math.max(0, times.length - count);
            console.log('Weather: All times are in the past, using last available data from index', startIndex);
        } else {
            console.log('Weather: Found current/future time at index', startIndex, ':', times[startIndex]);
        }
        
        let forecastHTML = '';
        
        for (let i = 0; i < count && (startIndex + i) < times.length; i++) {
            const index = startIndex + i;
            const timeString = times[index];
            const time = new Date(timeString);
            const hour = time.getHours();
            const temp = Math.round(hourlyData.temperature_2m[index]);
            const weatherCode = hourlyData.weather_code[index];
            const precipProb = hourlyData.precipitation_probability[index] || 0;
            const weatherInfo = this.getWeatherInfo(weatherCode);
            
            // 現在の時間帯かどうかを判定
            // 該当時刻の1時間の範囲内（例：8時のデータは8:00-8:59を表す）
            const timeTimestamp = time.getTime();
            const oneHourLater = timeTimestamp + 3600000; // +1時間
            const isCurrentHour = nowTimestamp >= timeTimestamp && nowTimestamp < oneHourLater;
            
            const timeLabel = isCurrentHour ? '現在' : `${hour}時`;
            
            console.log(`Weather: Index ${index}, Time: ${timeString}, Hour: ${hour}, Label: ${timeLabel}, isCurrent: ${isCurrentHour}`);
            
            forecastHTML += `
                <div class="hourly-item">
                    <div class="hourly-time">${timeLabel}</div>
                    <div class="hourly-icon">${weatherInfo.icon}</div>
                    <div class="hourly-temp">${temp}°C</div>
                    ${precipProb > 0 ? `<div class="hourly-rain">💧${precipProb}%</div>` : '<div class="hourly-rain" style="opacity: 0.3;">💧0%</div>'}
                </div>
            `;
        }
        
        return forecastHTML;
    },

    showError(message) {
        const errorEl = document.getElementById('weather-error');
        const errorMessageEl = document.getElementById('weather-error-message');
        const loadingEl = document.getElementById('weather-loading');
        
        if (loadingEl) loadingEl.style.display = 'none';
        
        if (errorMessageEl) {
            errorMessageEl.textContent = message;
        }
        
        if (errorEl) {
            errorEl.style.display = 'block';
        }
    },

    getWeatherInfo(code) {
        // WMO Weather interpretation codes
        const weatherCodes = {
            0: { description: '快晴', icon: '☀️' },
            1: { description: '晴れ', icon: '🌤️' },
            2: { description: '一部曇り', icon: '⛅' },
            3: { description: '曇り', icon: '☁️' },
            45: { description: '霧', icon: '🌫️' },
            48: { description: '霧氷', icon: '🌫️' },
            51: { description: '小雨', icon: '🌦️' },
            53: { description: '雨', icon: '🌧️' },
            55: { description: '強い雨', icon: '🌧️' },
            56: { description: '凍る小雨', icon: '🌧️' },
            57: { description: '凍る雨', icon: '🌧️' },
            61: { description: '弱い雨', icon: '🌦️' },
            63: { description: '雨', icon: '🌧️' },
            65: { description: '強い雨', icon: '🌧️' },
            66: { description: '凍る雨', icon: '🌧️' },
            67: { description: '凍る雨', icon: '🌧️' },
            71: { description: '弱い雪', icon: '🌨️' },
            73: { description: '雪', icon: '❄️' },
            75: { description: '強い雪', icon: '❄️' },
            77: { description: 'あられ', icon: '🌨️' },
            80: { description: '弱いにわか雨', icon: '🌦️' },
            81: { description: 'にわか雨', icon: '🌧️' },
            82: { description: '強いにわか雨', icon: '🌧️' },
            85: { description: '弱いにわか雪', icon: '🌨️' },
            86: { description: 'にわか雪', icon: '❄️' },
            95: { description: '雷雨', icon: '⛈️' },
            96: { description: 'あられを伴う雷雨', icon: '⛈️' },
            99: { description: '雹を伴う雷雨', icon: '⛈️' }
        };

        return weatherCodes[code] || { description: '不明', icon: '❓' };
    },

    getWindDirection(degrees) {
        const directions = ['北', '北北東', '北東', '東北東', '東', '東南東', '南東', '南南東',
                          '南', '南南西', '南西', '西南西', '西', '西北西', '北西', '北北西'];
        const index = Math.round(degrees / 22.5) % 16;
        return directions[index];
    }
};

// グローバルスコープに明示的に公開
window.weatherManager = weatherManager;

// =============================================================================
// rainRadarManager - 雨雲レーダー管理 (RainViewer API使用)
// =============================================================================
const rainRadarManager = {
    // -------------------------------------------------------------------------
    // プロパティ
    // -------------------------------------------------------------------------
    isActive: false,
    overlay: null,
    button: null,
    radarLayer: null,
    updateInterval: null,
    currentOpacity: 0.7,
    apiData: null,
    allFrames: [],
    currentFrameIndex: 0,
    animationInterval: null,
    isPlaying: false,

    // -------------------------------------------------------------------------
    // 初期化・表示切替
    // -------------------------------------------------------------------------
    init() {
        this.overlay = document.getElementById('rain-radar-overlay');
        this.button = document.getElementById('rain-radar-button');
        console.log('Rain radar manager initialized');
    },

    toggleRadar() {
        if (!this.overlay) {
            this.init();
        }

        this.isActive = !this.isActive;

        if (this.isActive) {
            this.showRadar();
        } else {
            this.hideRadar();
        }
    },

    async showRadar() {
        console.log('Rain radar: Showing');
        
        // オーバーレイを表示
        if (this.overlay) {
            this.overlay.classList.add('active');
        }

        // ボタンをアクティブ状態に
        if (this.button) {
            this.button.classList.add('active');
        }
        
        // 時間スライダーコントロールを表示
        const timeControl = document.getElementById('radar-time-control');
        if (timeControl) {
            timeControl.style.display = 'block';
        }

        // マップが初期化されているか確認
        if (!mapManager || !mapManager.map) {
            console.warn('Rain radar: Map not initialized');
            return;
        }

        try {
            // RainViewer APIからデータを取得
            await this.fetchRadarData();
            
            if (!this.apiData) {
                console.error('Rain radar: No radar data available');
                return;
            }

            // 全フレームを準備
            this.prepareFrames();
            
            // 最初のフレームを表示（未来予測の開始 = 現在に最も近い予測）
            this.currentFrameIndex = 0;
            this.displayFrame(this.currentFrameIndex);
            
            // スライダーを更新
            this.updateSlider();

            // 自動更新を開始
            this.startAutoUpdate();

            console.log('Rain radar: Layer added to map');
        } catch (error) {
            console.error('Rain radar: Error showing radar', error);
        }
    },

    hideRadar() {
        console.log('Rain radar: Hiding');
        
        // オーバーレイを非表示
        if (this.overlay) {
            this.overlay.classList.remove('active');
        }

        // ボタンを通常状態に
        if (this.button) {
            this.button.classList.remove('active');
        }
        
        // 時間スライダーコントロールを非表示
        const timeControl = document.getElementById('radar-time-control');
        if (timeControl) {
            timeControl.style.display = 'none';
        }

        // アニメーションを停止
        this.stopAnimation();

        // 自動更新を停止
        this.stopAutoUpdate();

        // レーダーレイヤーを削除
        if (mapManager && mapManager.map) {
            mapManager.map.overlayMapTypes.clear();
            this.radarLayer = null;
        }
    },

    // -------------------------------------------------------------------------
    // データ取得・フレーム準備
    // -------------------------------------------------------------------------
    async fetchRadarData() {
        try {
            // RainViewer APIから利用可能なレーダー画像のリストを取得
            const response = await fetch('https://api.rainviewer.com/public/weather-maps.json');
            
            if (!response.ok) {
                throw new Error('Failed to fetch radar data');
            }

            this.apiData = await response.json();
            console.log('Rain radar: API data received', this.apiData);
        } catch (error) {
            console.error('Rain radar: Error fetching radar data', error);
            throw error;
        }
    },

    prepareFrames() {
        // 未来のフレーム（予測）のみを使用
        this.allFrames = [];
        
        // 未来のフレーム（予測）
        if (this.apiData.radar.nowcast) {
            this.allFrames = [...this.apiData.radar.nowcast];
        }
        
        console.log('Rain radar: Total frames:', this.allFrames.length);
        console.log('Rain radar: Future frames:', this.allFrames.length);
    },

    displayFrame(frameIndex) {
        if (frameIndex < 0 || frameIndex >= this.allFrames.length) {
            console.error('Rain radar: Invalid frame index', frameIndex);
            return;
        }

        const frame = this.allFrames[frameIndex];
        const radarPath = frame.path;
        
        console.log('Rain radar: Displaying frame', frameIndex, radarPath);

        // 既存のレーダーレイヤーがあれば削除
        if (mapManager && mapManager.map) {
            mapManager.map.overlayMapTypes.clear();
        }

        // Google Maps用のImageMapTypeを作成
        this.radarLayer = new google.maps.ImageMapType({
            getTileUrl: (coord, zoom) => {
                return `https://tilecache.rainviewer.com${radarPath}/256/${zoom}/${coord.x}/${coord.y}/2/1_1.png`;
            },
            tileSize: new google.maps.Size(256, 256),
            opacity: this.currentOpacity,
            name: 'RainViewer'
        });

        // マップに追加
        mapManager.map.overlayMapTypes.push(this.radarLayer);
        
        console.log('Rain radar: Layer added to map');
        
        // 時刻表示を更新
        this.updateTimeDisplay(frame);
    },

    updateTimeDisplay(frame) {
        const timeDisplay = document.getElementById('radar-time-display');
        if (!timeDisplay) return;
        
        const time = new Date(frame.time * 1000);
        
        const hours = time.getHours().toString().padStart(2, '0');
        const minutes = time.getMinutes().toString().padStart(2, '0');
        
        let displayText = `${hours}:${minutes} (予測)`;
        
        timeDisplay.textContent = displayText;
    },

    updateSlider() {
        const slider = document.getElementById('radar-time-slider');
        if (!slider) return;
        
        slider.max = this.allFrames.length - 1;
        slider.value = this.currentFrameIndex;
    },

    onSliderChange(value) {
        this.currentFrameIndex = parseInt(value);
        this.displayFrame(this.currentFrameIndex);
        
        // スライダー操作中はアニメーションを停止
        if (this.isPlaying) {
            this.stopAnimation();
        }
    },

    // -------------------------------------------------------------------------
    // アニメーション制御
    // -------------------------------------------------------------------------
    toggleAnimation() {
        if (this.isPlaying) {
            this.stopAnimation();
        } else {
            this.startAnimation();
        }
    },

    startAnimation() {
        if (this.isPlaying) return;
        
        this.isPlaying = true;
        console.log('Rain radar: Starting animation');
        
        // 再生ボタンのアイコンを変更
        const playButton = document.getElementById('radar-play-button');
        if (playButton) {
            playButton.innerHTML = '<i class="fas fa-pause"></i>';
        }
        
        // 500msごとにフレームを進める
        this.animationInterval = setInterval(() => {
            this.currentFrameIndex++;
            
            // 最後のフレームに達したら最初に戻る
            if (this.currentFrameIndex >= this.allFrames.length) {
                this.currentFrameIndex = 0;
            }
            
            this.displayFrame(this.currentFrameIndex);
            this.updateSlider();
        }, 500);
    },

    stopAnimation() {
        if (!this.isPlaying) return;
        
        this.isPlaying = false;
        console.log('Rain radar: Stopping animation');
        
        // 再生ボタンのアイコンを変更
        const playButton = document.getElementById('radar-play-button');
        if (playButton) {
            playButton.innerHTML = '<i class="fas fa-play"></i>';
        }
        
        if (this.animationInterval) {
            clearInterval(this.animationInterval);
            this.animationInterval = null;
        }
    },

    startAutoUpdate() {
        // 既存のインターバルをクリア
        this.stopAutoUpdate();

        // 5分ごとに更新
        this.updateInterval = setInterval(async () => {
            console.log('Rain radar: Auto updating');
            if (this.isActive) {
                await this.updateRadarData();
            }
        }, 5 * 60 * 1000); // 5分
    },

    stopAutoUpdate() {
        if (this.updateInterval) {
            clearInterval(this.updateInterval);
            this.updateInterval = null;
        }
    },

    async updateRadarData() {
        if (!this.isActive || !mapManager || !mapManager.map) return;

        try {
            // 最新のレーダーデータを取得
            await this.fetchRadarData();
            
            // フレームを再準備
            this.prepareFrames();
            
            // 最初のフレームから開始
            this.currentFrameIndex = 0;
            
            // レーダーを再表示
            this.displayFrame(this.currentFrameIndex);
            
            // スライダーを更新
            this.updateSlider();
            
            console.log('Rain radar: Updated successfully');
        } catch (error) {
            console.error('Rain radar: Error updating radar data', error);
        }
    },

    setOpacity(value) {
        // この関数は削除されましたが、後方互換性のために残します
        console.log('Rain radar: setOpacity is deprecated, opacity is now fixed at 0.7');
    }
};

// グローバルスコープに明示的に公開
window.rainRadarManager = rainRadarManager;

// =============================================================================
// LinkPreviewHelper - URLプレビュー検出・生成ヘルパー
// =============================================================================
class LinkPreviewHelper {
    // -------------------------------------------------------------------------
    // スタイル・初期化
    // -------------------------------------------------------------------------
    static _cssInjected = false;
    static injectStyles() {
        if (this._cssInjected) return;
        this._cssInjected = true;
        const style = document.createElement('style');
        style.textContent = `
            @keyframes spin {
                0% { transform: rotate(0deg); }
                100% { transform: rotate(360deg); }
            }
            .generic-preview-loading {
                animation: spin 1s linear infinite;
            }
            .chat-link {
                color: #1DA1F2;
                text-decoration: none;
                word-break: break-all;
            }
            .chat-link:hover {
                text-decoration: underline;
            }
        `;
        document.head.appendChild(style);
    }

    // -------------------------------------------------------------------------
    // URL解析（YouTube, Vimeo, Twitch, Twitter, Instagram）
    // -------------------------------------------------------------------------
    static getYouTubeVideoId(url) {
        const patterns = [
            /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/)([a-zA-Z0-9_-]{11})/,
            /youtube\.com\/shorts\/([a-zA-Z0-9_-]{11})/
        ];
        for (const pattern of patterns) {
            const match = url.match(pattern);
            if (match) return match[1];
        }
        return null;
    }

    static getVimeoVideoId(url) {
        const match = url.match(/vimeo\.com\/(\d+)/);
        return match ? match[1] : null;
    }

    static getTwitchChannelOrVideo(url) {
        const videoMatch = url.match(/twitch\.tv\/videos\/(\d+)/);
        if (videoMatch) return { type: 'video', id: videoMatch[1] };
        const channelMatch = url.match(/twitch\.tv\/([a-zA-Z0-9_]+)/);
        if (channelMatch) return { type: 'channel', name: channelMatch[1] };
        return null;
    }

    static getTwitterInfo(url) {
        // X (Twitter) の投稿URL
        // https://twitter.com/username/status/1234567890
        // https://x.com/username/status/1234567890
        const patterns = [
            /(?:twitter\.com|x\.com)\/([a-zA-Z0-9_]+)\/status\/(\d+)/,
            /(?:twitter\.com|x\.com)\/i\/web\/status\/(\d+)/
        ];
        
        for (const pattern of patterns) {
            const match = url.match(pattern);
            if (match) {
                if (match[2]) {
                    return { username: match[1], tweetId: match[2], url: url };
                } else {
                    return { username: null, tweetId: match[1], url: url };
                }
            }
        }
        return null;
    }

    static getInstagramInfo(url) {
        // Instagram の投稿URL
        // https://www.instagram.com/p/CODE/
        // https://www.instagram.com/reel/CODE/
        const patterns = [
            /instagram\.com\/p\/([a-zA-Z0-9_-]+)/,
            /instagram\.com\/reel\/([a-zA-Z0-9_-]+)/,
            /instagram\.com\/tv\/([a-zA-Z0-9_-]+)/
        ];
        
        for (const pattern of patterns) {
            const match = url.match(pattern);
            if (match) {
                return { code: match[1], url: url };
            }
        }
        return null;
    }

    static detectLinkType(text) {
        if (!text) return null;
        const urlPattern = /(https?:\/\/[^\s]+)/g;
        const urls = text.match(urlPattern);
        if (!urls || urls.length === 0) return null;
        const url = urls[0];
        
        // YouTube
        const ytId = this.getYouTubeVideoId(url);
        if (ytId) return { type: 'youtube', id: ytId, url: url };
        
        // Vimeo
        const vimeoId = this.getVimeoVideoId(url);
        if (vimeoId) return { type: 'vimeo', id: vimeoId, url: url };
        
        // Twitch
        const twitchInfo = this.getTwitchChannelOrVideo(url);
        if (twitchInfo) return { type: 'twitch', ...twitchInfo, url: url };
        
        // X (Twitter)
        const twitterInfo = this.getTwitterInfo(url);
        if (twitterInfo) return { type: 'twitter', ...twitterInfo };
        
        // Instagram
        const instagramInfo = this.getInstagramInfo(url);
        if (instagramInfo) return { type: 'instagram', ...instagramInfo };
        
        // 一般的なURL（サムネイル取得対象）
        return { type: 'generic', url: url };
    }

    // -------------------------------------------------------------------------
    // プレビューHTML生成
    // -------------------------------------------------------------------------
    static createPreviewHTML(linkInfo) {
        if (!linkInfo) return '';
        switch (linkInfo.type) {
            case 'youtube':
                return `<div class="link-preview youtube-preview"><div class="preview-thumbnail" style="position: relative; padding-bottom: 56.25%; height: 0; overflow: hidden; border-radius: 8px; cursor: pointer; background: #000; pointer-events: auto; z-index: 1;" data-video-id="${linkInfo.id}" data-preview-type="youtube"><img src="https://img.youtube.com/vi/${linkInfo.id}/mqdefault.jpg" alt="YouTube thumbnail" style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; object-fit: cover; pointer-events: none;"><div class="play-button-overlay" style="position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); width: 68px; height: 48px; background: rgba(255,0,0,0.8); border-radius: 12px; display: flex; align-items: center; justify-content: center; transition: all 0.2s; pointer-events: none;"><div style="width: 0; height: 0; border-left: 20px solid white; border-top: 12px solid transparent; border-bottom: 12px solid transparent; margin-left: 5px;"></div></div></div><div class="preview-info" style="margin-top: 6px; font-size: 12px; color: #666; display: flex; align-items: center; justify-content: space-between;"><span><i class="fab fa-youtube" style="color: #FF0000; margin-right: 4px;"></i>YouTube</span><a href="https://www.youtube.com/watch?v=${linkInfo.id}" target="_blank" rel="noopener noreferrer" style="color: #666; text-decoration: none; font-size: 11px; padding: 2px 6px; border: 1px solid #ddd; border-radius: 3px; transition: all 0.2s;" onmouseover="this.style.background='#f0f0f0'" onmouseout="this.style.background='transparent'"><i class="fas fa-external-link-alt" style="font-size: 10px; margin-right: 3px;"></i>YouTubeで見る</a></div></div>`;
            
            case 'vimeo':
                return `<div class="link-preview vimeo-preview"><div class="preview-thumbnail" style="position: relative; padding-bottom: 56.25%; height: 0; overflow: hidden; border-radius: 8px; cursor: pointer; background: #1ab7ea; pointer-events: auto; z-index: 1;" data-video-id="${linkInfo.id}" data-preview-type="vimeo"><div class="play-button-overlay" style="position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); width: 68px; height: 48px; background: rgba(255,255,255,0.9); border-radius: 12px; display: flex; align-items: center; justify-content: center; transition: all 0.2s; pointer-events: none;"><div style="width: 0; height: 0; border-left: 20px solid #1ab7ea; border-top: 12px solid transparent; border-bottom: 12px solid transparent; margin-left: 5px;"></div></div></div><div class="preview-info" style="margin-top: 6px; font-size: 12px; color: #666;"><i class="fab fa-vimeo" style="color: #1ab7ea; margin-right: 4px;"></i>Vimeo</div></div>`;
            
            case 'twitch':
                if (linkInfo.id) {
                    return `<div class="link-preview twitch-preview"><div class="preview-thumbnail" style="position: relative; padding-bottom: 56.25%; height: 0; overflow: hidden; border-radius: 8px; cursor: pointer; background: #9146ff; pointer-events: auto; z-index: 1;" data-video-id="${linkInfo.id}" data-preview-type="twitch-video"><div style="position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); color: white; text-align: center; pointer-events: none;"><i class="fab fa-twitch" style="font-size: 48px;"></i><div style="margin-top: 8px; font-size: 14px;">クリックで再生</div></div></div><div class="preview-info" style="margin-top: 6px; font-size: 12px; color: #666;"><i class="fab fa-twitch" style="color: #9146ff; margin-right: 4px;"></i>Twitch Video</div></div>`;
                } else {
                    return `<div class="link-preview twitch-preview"><div class="preview-thumbnail" style="position: relative; padding-bottom: 56.25%; height: 0; overflow: hidden; border-radius: 8px; cursor: pointer; background: #9146ff; pointer-events: auto; z-index: 1;" data-channel-name="${linkInfo.name}" data-preview-type="twitch-channel"><div style="position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); color: white; text-align: center; pointer-events: none;"><i class="fab fa-twitch" style="font-size: 48px;"></i><div style="margin-top: 8px; font-size: 14px; font-weight: 600;">@${linkInfo.name}</div></div></div><div class="preview-info" style="margin-top: 6px; font-size: 12px; color: #666;"><i class="fab fa-twitch" style="color: #9146ff; margin-right: 4px;"></i>Twitch Channel</div></div>`;
                }
            
            case 'twitter':
                return `<div class="link-preview twitter-preview"><a href="${linkInfo.url}" target="_blank" rel="noopener noreferrer" style="text-decoration: none; display: block; cursor: pointer;"><div style="position: relative; padding: 16px; background: linear-gradient(135deg, #1DA1F2 0%, #0c85d0 100%); border-radius: 12px; box-shadow: 0 2px 8px rgba(29, 161, 242, 0.3); transition: all 0.2s;" onmouseover="this.style.transform='translateY(-2px)'; this.style.boxShadow='0 4px 12px rgba(29, 161, 242, 0.4)'" onmouseout="this.style.transform='translateY(0)'; this.style.boxShadow='0 2px 8px rgba(29, 161, 242, 0.3)'"><div style="display: flex; align-items: center; gap: 12px;"><div style="background: white; border-radius: 12px; width: 48px; height: 48px; display: flex; align-items: center; justify-content: center; flex-shrink: 0;"><i class="fab fa-twitter" style="font-size: 28px; color: #1DA1F2;"></i></div><div style="flex: 1; color: white;"><div style="font-size: 13px; font-weight: 600; margin-bottom: 2px; opacity: 0.9;">X (Twitter) の投稿</div><div style="font-size: 12px; opacity: 0.8;">タップして開く</div></div><i class="fas fa-external-link-alt" style="font-size: 14px; color: white; opacity: 0.9;"></i></div></div></a></div>`;
            
            case 'instagram':
                return `<div class="link-preview instagram-preview"><a href="${linkInfo.url}" target="_blank" rel="noopener noreferrer" style="text-decoration: none; display: block; cursor: pointer;"><div style="position: relative; padding: 16px; background: linear-gradient(135deg, #E1306C 0%, #C13584 50%, #833AB4 100%); border-radius: 12px; box-shadow: 0 2px 8px rgba(225, 48, 108, 0.3); transition: all 0.2s;" onmouseover="this.style.transform='translateY(-2px)'; this.style.boxShadow='0 4px 12px rgba(225, 48, 108, 0.4)'" onmouseout="this.style.transform='translateY(0)'; this.style.boxShadow='0 2px 8px rgba(225, 48, 108, 0.3)'"><div style="display: flex; align-items: center; gap: 12px;"><div style="background: white; border-radius: 12px; width: 48px; height: 48px; display: flex; align-items: center; justify-content: center; flex-shrink: 0;"><i class="fab fa-instagram" style="font-size: 28px; background: linear-gradient(135deg, #E1306C 0%, #C13584 50%, #833AB4 100%); -webkit-background-clip: text; -webkit-text-fill-color: transparent;"></i></div><div style="flex: 1; color: white;"><div style="font-size: 13px; font-weight: 600; margin-bottom: 2px; opacity: 0.9;">Instagram の投稿</div><div style="font-size: 12px; opacity: 0.8;">タップして開く</div></div><i class="fas fa-external-link-alt" style="font-size: 14px; color: white; opacity: 0.9;"></i></div></div></a></div>`;
            
            case 'generic':
                try {
                    const hostname = new URL(linkInfo.url).hostname;
                    return `<div class="link-preview generic-preview" data-url="${linkInfo.url}"><a href="${linkInfo.url}" target="_blank" rel="noopener noreferrer" style="text-decoration: none; display: block; cursor: pointer;"><div style="padding: 12px; background: #fff; border: 1px solid #e1e8ed; border-radius: 8px; transition: all 0.2s;" onmouseover="this.style.background='#f7f9fa'" onmouseout="this.style.background='#fff'"><div style="display: flex; align-items: center; gap: 8px;"><div class="generic-preview-loading" style="width: 16px; height: 16px; border: 2px solid #e1e8ed; border-top-color: #1DA1F2; border-radius: 50%; animation: spin 1s linear infinite;"></div><div style="flex: 1;"><div style="font-size: 13px; color: #0f1419; word-break: break-all;">${hostname}</div><div style="font-size: 11px; color: #657786;">プレビューを読み込み中...</div></div><i class="fas fa-external-link-alt" style="font-size: 12px; color: #536471;"></i></div></div></a></div>`;
                } catch {
                    return `<div class="link-preview generic-preview" data-url="${linkInfo.url}"><a href="${linkInfo.url}" target="_blank" rel="noopener noreferrer" style="text-decoration: none; display: block; cursor: pointer;"><div style="padding: 12px; background: #fff; border: 1px solid #e1e8ed; border-radius: 8px;"><div style="display: flex; align-items: center; gap: 8px;"><i class="fas fa-link" style="font-size: 16px; color: #1DA1F2;"></i><div style="flex: 1; font-size: 13px; color: #0f1419; word-break: break-all;">${linkInfo.url}</div><i class="fas fa-external-link-alt" style="font-size: 12px; color: #536471;"></i></div></div></a></div>`;
                }
            
            default:
                return '';
        }
    }

    static async fetchGenericPreview(url) {
        try {
            const response = await fetch(`/api/link-preview/?url=${encodeURIComponent(url)}`);
            if (!response.ok) throw new Error('Failed to fetch preview');
            const data = await response.json();
            return data;
        } catch (error) {
            console.error('Error fetching preview:', error);
            return null;
        }
    }

    static createGenericPreviewHTML(previewData, url) {
        if (!previewData || (!previewData.title && !previewData.image)) {
            // プレビューデータがない場合はシンプルなリンク表示
            return `<div class="link-preview generic-preview"><a href="${url}" target="_blank" rel="noopener noreferrer" style="text-decoration: none; display: block; cursor: pointer;"><div style="padding: 12px; background: #fff; border: 1px solid #e1e8ed; border-radius: 8px; transition: all 0.2s;" onmouseover="this.style.background='#f7f9fa'" onmouseout="this.style.background='#fff'"><div style="display: flex; align-items: center; gap: 8px;"><i class="fas fa-link" style="font-size: 20px; color: #1DA1F2;"></i><div style="flex: 1;"><div style="font-size: 13px; color: #0f1419; word-break: break-all;">${new URL(url).hostname}</div></div><i class="fas fa-external-link-alt" style="font-size: 12px; color: #536471;"></i></div></div></a></div>`;
        }

        const title = previewData.title || new URL(url).hostname;
        const description = previewData.description || '';
        const image = previewData.image || '';
        const siteName = previewData.site_name || new URL(url).hostname;

        return `<div class="link-preview generic-preview">
            <a href="${url}" target="_blank" rel="noopener noreferrer" style="text-decoration: none; display: block; cursor: pointer;">
                <div style="background: #fff; border: 1px solid #e1e8ed; border-radius: 8px; overflow: hidden; transition: all 0.2s;" onmouseover="this.style.borderColor='#1DA1F2'" onmouseout="this.style.borderColor='#e1e8ed'">
                    ${image ? `<div style="width: 100%; height: 180px; overflow: hidden; background: #f0f0f0;"><img src="${image}" alt="${title}" style="width: 100%; height: 100%; object-fit: cover;" onerror="this.parentElement.style.display='none'"></div>` : ''}
                    <div style="padding: 12px;">
                        <div style="font-size: 14px; font-weight: 600; color: #0f1419; margin-bottom: 4px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;">${title}</div>
                        ${description ? `<div style="font-size: 12px; color: #536471; margin-bottom: 6px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;">${description}</div>` : ''}
                        <div style="display: flex; align-items: center; justify-content: space-between;">
                            <div style="font-size: 11px; color: #657786; display: flex; align-items: center; gap: 4px;">
                                <i class="fas fa-link" style="font-size: 10px;"></i>
                                ${siteName}
                            </div>
                            <i class="fas fa-external-link-alt" style="font-size: 11px; color: #657786;"></i>
                        </div>
                    </div>
                </div>
            </a>
        </div>`;
    }

    // -------------------------------------------------------------------------
    // 埋め込みプレイヤー生成
    // -------------------------------------------------------------------------
    static createPlayerHTML(linkInfo) {
        if (!linkInfo) return '';
        switch (linkInfo.type) {
            case 'youtube':
                return `<div class="video-player-container" style="position: relative; padding-bottom: 56.25%; height: 0; overflow: hidden; border-radius: 8px; background: #000;"><iframe style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; border: 0;" src="https://www.youtube-nocookie.com/embed/${linkInfo.id}?autoplay=1&mute=0&rel=0&modestbranding=1&playsinline=1" title="YouTube video player" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe><button class="close-player-btn" style="position: absolute; top: 8px; right: 8px; background: rgba(0,0,0,0.7); color: white; border: none; border-radius: 50%; width: 32px; height: 32px; cursor: pointer; display: flex; align-items: center; justify-content: center; font-size: 18px; z-index: 10;">×</button></div>`;
            case 'vimeo':
                return `<div class="video-player-container" style="position: relative; padding-bottom: 56.25%; height: 0; overflow: hidden; border-radius: 8px; background: #000;"><iframe style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; border: 0;" src="https://player.vimeo.com/video/${linkInfo.id}?autoplay=1&muted=0" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen></iframe><button class="close-player-btn" style="position: absolute; top: 8px; right: 8px; background: rgba(0,0,0,0.7); color: white; border: none; border-radius: 50%; width: 32px; height: 32px; cursor: pointer; display: flex; align-items: center; justify-content: center; font-size: 18px; z-index: 10;">×</button></div>`;
            case 'twitch':
                if (linkInfo.videoId) {
                    return `<div class="video-player-container" style="position: relative; padding-bottom: 56.25%; height: 0; overflow: hidden; border-radius: 8px; background: #000;"><iframe style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; border: 0;" src="https://player.twitch.tv/?video=v${linkInfo.videoId}&parent=${window.location.hostname}&autoplay=true&muted=false" allowfullscreen></iframe><button class="close-player-btn" style="position: absolute; top: 8px; right: 8px; background: rgba(0,0,0,0.7); color: white; border: none; border-radius: 50%; width: 32px; height: 32px; cursor: pointer; display: flex; align-items: center; justify-content: center; font-size: 18px; z-index: 10;">×</button></div>`;
                } else if (linkInfo.channelName) {
                    return `<div class="video-player-container" style="position: relative; padding-bottom: 56.25%; height: 0; overflow: hidden; border-radius: 8px; background: #000;"><iframe style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; border: 0;" src="https://player.twitch.tv/?channel=${linkInfo.channelName}&parent=${window.location.hostname}&autoplay=true&muted=false" allowfullscreen></iframe><button class="close-player-btn" style="position: absolute; top: 8px; right: 8px; background: rgba(0,0,0,0.7); color: white; border: none; border-radius: 50%; width: 32px; height: 32px; cursor: pointer; display: flex; align-items: center; justify-content: center; font-size: 18px; z-index: 10;">×</button></div>`;
                }
                break;
            default:
                return '';
        }
    }
}

// =============================================================================
// LocationSharingState - アプリケーション状態管理
// =============================================================================
class LocationSharingState {
    /**
     * 基本状態とセッション関連を初期化
     */
    constructor() {
        // =====================
        // 基本状態
        // =====================
        /** @type {boolean} 共有中かどうか */
        this.isSharing = false;

        /** @type {string|null} 一時的な参加者ID（サーバ側付与など） */
        this.participantId = null;

        /** @type {string|null} 永続的な参加者ID（クライアント生成・保存） */
        this.persistentParticipantId = null;

        /** @type {string|null} セッションフィンガープリント（UA等から生成） */
        this.sessionFingerprint = null;

        /** @type {boolean} セッション期限切れフラグ */
        this.sessionExpired = false;

        /** @type {boolean} ユーザー操作があったか */
        this.userInteracted = false;

        /** @type {boolean} 自動フィット有効 */
        this.autoFitEnabled = true;

        /** @type {boolean} バックグラウンド状態か */
        this.isInBackground = false;

        /** @type {string|null} 追従中の参加者ID */
        this.followingParticipantId = null;

        /** @type {string|null} 追従中のグループ（保存項目として既存利用されているため明示化） */
        this.followingGroup = null;

        /** @type {boolean} 退出処理中か */
        this.isLeaving = false;

        /** @type {boolean} 退出処理の多重起動防止 */
        this._leavingProcessStarted = false;
        
        /** @type {boolean} セッション操作可能状態（WebSocket接続＋参加確認完了） */
        this.sessionReady = false;

        // =====================
        // 位置情報
        // =====================
        /** @type {GeolocationPosition|null} 最後に取得した位置 */
        this.lastKnownPosition = null;

        /** @type {GeolocationPosition|null} 最後に送信した位置 */
        this.lastSentPosition = null;

        /** @type {number} 最後に送信したUNIX時刻(ms) */
        this.lastSentTime = 0;

        /** @type {Set<string>} IP照合選択処理中の参加者ID（該当参加者のみ参加を保留） */
        this.pendingIpMatchParticipants = new Set();

        // =====================
        // 接続状態
        // =====================
        /** @type {number} 再接続試行回数 */
        this.reconnectAttempts = 0;

        /** @type {number} 背景時の再接続試行回数 */
        this.backgroundReconnectAttempts = 0;

        /** @type {Date|null} 直近の成功接続時刻 */
        this.lastSuccessfulConnection = null;

        /** @type {boolean} 再接続動作中か */
        this.isReconnecting = false;

        // =====================
        // データ
        // =====================
        /** @type {Array<any>} 参加者一覧（表示・計算用） */
        this.participantsData = [];

        /** @type {Array<string>} 表示順を保持するID配列 */
        this.participantOrder = [];

        /** @type {Record<string,string>} 参加者ID→色のマップ */
        this.participantColors = {};

        /** @type {Map<string, any>} 直前の参加者状態（差分検出用など） */
        this.previousParticipantsState = new Map();

        // =====================
        // セッション情報
        // =====================
        const dj = (typeof window !== 'undefined' && window.djangoData) ? window.djangoData : {};
        /** @type {string|undefined} サーバ側セッションID */
        this.sessionId = dj?.sessionId;

        /** @type {Date} セッション有効期限 */
        this.expiresAt = new Date(dj?.expiresAt || Date.now());

        // 永続IDとフィンガープリントの生成
        this.initPersistentIds();

        // 前回保存状態の復元
        this.load();
    }

    // ======================================================================
    // 永続ID / フィンガープリント生成
    // ======================================================================

    /**
     * 永続的な参加者IDとセッションフィンガープリントを初期化
     * - localStorage から取得できなければ生成して保存
     */
    initPersistentIds() {
        // Cookie関連のユーティリティ
        const cookieUtils = {
            set(name, value, days = 365) {
                const expires = new Date(Date.now() + days * 864e5).toUTCString();
                document.cookie = `${name}=${encodeURIComponent(value)}; expires=${expires}; path=/; SameSite=Lax`;
            },
            get(name) {
                const value = `; ${document.cookie}`;
                const parts = value.split(`; ${name}=`);
                if (parts.length === 2) {
                    return decodeURIComponent(parts.pop().split(';').shift());
                }
                return null;
            },
            delete(name) {
                document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:01 GMT; path=/`;
            }
        };

        // 永続的な参加者IDを生成/取得（LocalStorage + Cookie）
        try {
            // まずCookieから取得を試みる
            let persistentId = cookieUtils.get('persistent_participant_id');
            
            // Cookieに無ければLocalStorageから
            if (!persistentId) {
                persistentId = this._safeLocalStorageGetItem('persistent_participant_id');
            }
            
            // どこにも無ければ新規生成
            if (!persistentId) {
                persistentId = this.generateUUID();
            }
            
            this.persistentParticipantId = persistentId;
            
            // 両方に保存（冗長性確保）
            this._safeLocalStorageSetItem('persistent_participant_id', persistentId);
            cookieUtils.set('persistent_participant_id', persistentId, 365);
            
            // セッション固有のIDも復元
            const sessionKey = `participant_id_${this.sessionId}`;
            let sessionParticipantId = cookieUtils.get(sessionKey);
            if (!sessionParticipantId) {
                sessionParticipantId = this._safeLocalStorageGetItem(`last_participant_id_${this.sessionId}`);
            }
            if (sessionParticipantId && !this.participantId) {
                this.participantId = sessionParticipantId;
                // 両方に保存
                cookieUtils.set(sessionKey, sessionParticipantId, 7);
                this._safeLocalStorageSetItem(`last_participant_id_${this.sessionId}`, sessionParticipantId);
            }
        } catch (e) {
            console.warn('永続ID初期化エラー:', e);
            this.persistentParticipantId = this.generateUUID();
        }

        // 強化版セッションフィンガープリントを生成
        this.sessionFingerprint = this.generateEnhancedFingerprint();
    }

        /**
     * 強化版フィンガープリント生成
     */
    generateEnhancedFingerprint() {
        const components = [];

        // 1. 基本的なブラウザ情報
        components.push(navigator.userAgent || 'unknown');
        components.push(navigator.language || 'unknown');
        components.push(navigator.platform || 'unknown');
        components.push(navigator.hardwareConcurrency || 0);
        components.push(screen.width + 'x' + screen.height);
        components.push(screen.colorDepth || 24);
        components.push(new Date().getTimezoneOffset());
        
        // 2. Canvas Fingerprinting
        let canvasForFingerprint = null;
        try {
            canvasForFingerprint = document.createElement('canvas');
            const ctx = canvasForFingerprint.getContext('2d');
            canvasForFingerprint.width = 200;
            canvasForFingerprint.height = 50;
            
            // 描画処理
            ctx.textBaseline = 'top';
            ctx.font = '14px "Arial"';
            ctx.textBaseline = 'alphabetic';
            ctx.fillStyle = '#f60';
            ctx.fillRect(125, 1, 62, 20);
            ctx.fillStyle = '#069';
            ctx.fillText('Canvas fingerprint 🚀', 2, 15);
            ctx.fillStyle = 'rgba(102, 204, 0, 0.7)';
            ctx.fillText('BrowserID', 4, 17);
            
            ctx.beginPath();
            ctx.arc(50, 25, 20, 0, Math.PI * 2, true);
            ctx.closePath();
            ctx.fill();
            
            const canvasData = canvasForFingerprint.toDataURL();
            components.push(canvasData);
        } catch (e) {
            components.push('canvas-error');
        } finally {
            if (canvasForFingerprint) {
                canvasForFingerprint.width = 0;
                canvasForFingerprint.height = 0;
                canvasForFingerprint = null;
            }
        }

        // 3. WebGL Fingerprinting
        let canvasForWebGL = null;
        try {
            canvasForWebGL = document.createElement('canvas');
            const gl = canvasForWebGL.getContext('webgl') || canvasForWebGL.getContext('experimental-webgl');
            
            if (gl) {
                const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
                if (debugInfo) {
                    const vendor = gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL);
                    const renderer = gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL);
                    components.push(vendor);
                    components.push(renderer);
                } else {
                    components.push(gl.getParameter(gl.VENDOR));
                    components.push(gl.getParameter(gl.RENDERER));
                }
                components.push(gl.getParameter(gl.VERSION));
                
                const extensions = gl.getSupportedExtensions() || [];
                components.push(extensions.length);
                components.push(extensions.slice(0, 5).join(','));
                
                // WebGLコンテキストを解放
                const loseContext = gl.getExtension('WEBGL_lose_context');
                if (loseContext) {
                    loseContext.loseContext();
                }
            } else {
                components.push('webgl-unavailable');
            }
        } catch (e) {
            components.push('webgl-error');
        } finally {
            if (canvasForWebGL) {
                canvasForWebGL.width = 0;
                canvasForWebGL.height = 0;
                canvasForWebGL = null;
            }
        }

        // 4. フォント検出（簡易版）
        let canvasForFont = null;
        try {
            const testFonts = [
                'Arial', 'Verdana', 'Times New Roman', 'Courier New',
                'Georgia', 'Palatino', 'Garamond', 'Bookman',
                'Comic Sans MS', 'Trebuchet MS', 'Arial Black', 'Impact',
                'Lucida Sans', 'Tahoma', 'Lucida Console', 'Monaco'
            ];
            
            canvasForFont = document.createElement('canvas');
            const context = canvasForFont.getContext('2d');
            const testString = 'mmmmmmmmmmlli';
            const baselineSize = 100;
            
            context.font = `${baselineSize}px monospace`;
            const baselineWidth = context.measureText(testString).width;
            
            const detectedFonts = [];
            for (const font of testFonts) {
                context.font = `${baselineSize}px '${font}', monospace`;
                const width = context.measureText(testString).width;
                if (Math.abs(width - baselineWidth) > 2) {
                    detectedFonts.push(font);
                }
            }
            components.push(detectedFonts.length);
            components.push(detectedFonts.slice(0, 3).join(','));
        } catch (e) {
            components.push('font-error');
        } finally {
            if (canvasForFont) {
                canvasForFont.width = 0;
                canvasForFont.height = 0;
                canvasForFont = null;
            }
        }

        // 5. Audio Context - BUG-002 FIX: 確実なリソース解放
        let audioContext = null;
        try {
            const AudioContext = window.AudioContext || window.webkitAudioContext;
            if (AudioContext) {
                audioContext = new AudioContext();
                const oscillator = audioContext.createOscillator();
                const analyser = audioContext.createAnalyser();
                const gain = audioContext.createGain();
                const scriptProcessor = audioContext.createScriptProcessor(4096, 1, 1);
                
                gain.gain.value = 0;
                oscillator.type = 'triangle';
                oscillator.connect(analyser);
                analyser.connect(scriptProcessor);
                scriptProcessor.connect(gain);
                gain.connect(audioContext.destination);
                
                oscillator.start(0);
                
                // BUG-002 FIX: 同期的にフィンガープリントを取得
                const dataArray = new Float32Array(analyser.frequencyBinCount);
                analyser.getFloatFrequencyData(dataArray);
                let sum = 0;
                for (let i = 0; i < Math.min(dataArray.length, 100); i++) {
                    sum += Math.abs(dataArray[i]);
                }
                components.push(sum || 'audio-default');
                
                // BUG-002 FIX: 即座にクリーンアップ
                oscillator.stop();
                scriptProcessor.disconnect();
                analyser.disconnect();
                gain.disconnect();
                oscillator.disconnect();
            }
        } catch (e) {
            components.push('audio-error');
        } finally {
            // BUG-002 FIX: finallyで確実にクローズ
            if (audioContext) {
                try {
                    audioContext.close().catch(() => {});
                } catch (e) {
                    // close() が同期的に失敗した場合も無視
                }
                audioContext = null;
            }
        }

        // 6. タッチサポート
        components.push('ontouchstart' in window ? 1 : 0);
        components.push(navigator.maxTouchPoints || 0);

        // 7. プラグイン情報（利用可能な場合）
        if (navigator.plugins) {
            const plugins = [];
            for (let i = 0; i < Math.min(navigator.plugins.length, 10); i++) {
                plugins.push(navigator.plugins[i].name);
            }
            components.push(plugins.join(','));
        }

        // 8. MediaDevices
        if (navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) {
            navigator.mediaDevices.enumerateDevices()
                .then(devices => {
                    const deviceTypes = {};
                    devices.forEach(device => {
                        deviceTypes[device.kind] = (deviceTypes[device.kind] || 0) + 1;
                    });
                    components.push(JSON.stringify(deviceTypes));
                })
                .catch(() => {
                    components.push('media-error');
                });
        }

        // 9. バッテリー状態（利用可能な場合）
        if ('getBattery' in navigator) {
            navigator.getBattery().then(battery => {
                components.push(battery.charging ? 1 : 0);
                components.push(Math.round(battery.level * 100));
            }).catch(() => {
                components.push('battery-error');
            });
        }

        // 10. メモリ情報（Chrome限定）
        if (performance && performance.memory) {
            components.push(performance.memory.jsHeapSizeLimit);
        }

        // 全コンポーネントを結合してハッシュ化
        const fingerprint = this.hashComponents(components);
        
        return fingerprint;
    }

    /**
     * コンポーネント配列をハッシュ化
     */
    hashComponents(components) {
        const str = components.map(c => String(c)).join('|');
        
        // FNV-1a ハッシュ（より高速で衝突が少ない）
        let hash = 2166136261;
        for (let i = 0; i < str.length; i++) {
            hash ^= str.charCodeAt(i);
            hash = (hash * 16777619) >>> 0;
        }
        
        // さらにSHA-256風の処理を追加（簡易版）
        let hash2 = 0;
        for (let i = 0; i < str.length; i++) {
            const char = str.charCodeAt(i);
            hash2 = ((hash2 << 5) - hash2) + char;
            hash2 = hash2 & hash2;
        }
        
        // 2つのハッシュを組み合わせて16進数文字列に
        const combined = Math.abs(hash).toString(16).padStart(8, '0') + 
                        Math.abs(hash2).toString(16).padStart(8, '0');
        
        return combined;
    }

    /**
     * RFC4122 v4風のUUIDを生成
     */
    generateUUID() {
        // 可能なら Web Crypto API を使用
        if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
            const buf = new Uint8Array(16);
            crypto.getRandomValues(buf);
            // RFC4122 variant & version
            buf[6] = (buf[6] & 0x0f) | 0x40; // version 4
            buf[8] = (buf[8] & 0x3f) | 0x80; // variant 10
            const toHex = (n) => n.toString(16).padStart(2, '0');
            const hex = Array.from(buf, toHex).join('');
            return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
        }

        // フォールバック（元の実装）
        // eslint-disable-next-line no-bitwise
        return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
            // eslint-disable-next-line no-bitwise
            const r = Math.random() * 16 | 0;
            // eslint-disable-next-line no-bitwise
            const v = c === 'x' ? r : (r & 0x3) | 0x8;
            return v.toString(16);
        });
    }

    // ======================================================================
    // 状態の保存 / 復元 / クリア
    // ======================================================================

    /**
     * 現在状態の一部を localStorage に保存
     */
    save() {
        try {
            const stateToSave = {
                isSharing: this.isSharing,
                participantName: this.getParticipantName(),
                lastPosition: this.lastKnownPosition ? {
                    latitude: this.lastKnownPosition.coords.latitude,
                    longitude: this.lastKnownPosition.coords.longitude,
                    accuracy: this.lastKnownPosition.coords.accuracy,
                    timestamp: Date.now()
                } : null,
                savedAt: Date.now(),
                // 参加者管理データも保存（既存維持）
                participantOrder: this.participantOrder || [],
                participantColors: this.participantColors || {},
                followingParticipantId: this.followingParticipantId || null,
                followingGroup: this.followingGroup || null
            };

            this._safeLocalStorageSetItem(STORAGE_KEYS.SESSION_STATE, JSON.stringify(stateToSave));
        } catch (error) {
            console.warn('状態保存に失敗:', error);
        }
    }

    /**
     * 保存済み状態の読み込み
     * - 参加者管理データの復元も行う
     * @returns {any|undefined} 復元した state オブジェクト（あれば）
     */
    load() {
        try {
            const savedStateStr = this._safeLocalStorageGetItem(STORAGE_KEYS.SESSION_STATE);
            if (!savedStateStr) return;

            const state = JSON.parse(savedStateStr);

            // 参加者管理データを復元（既存維持）
            if (state.participantOrder) {
                this.participantOrder = state.participantOrder;
            }
            if (state.participantColors) {
                this.participantColors = state.participantColors;
            }
            if (state.followingParticipantId) {
                this.followingParticipantId = state.followingParticipantId;
            }
            if (state.followingGroup) {
                this.followingGroup = state.followingGroup;
            }

            return state;
        } catch (error) {
            console.warn('状態読み込みに失敗:', error);
            this.clear();
        }
    }

    /**
     * 保存情報のクリア
     * - localStorage と sessionStorage（locationSharing_ で始まるキー）を削除
     */
    clear() {
        try {
            // LocalStorage をクリア
            this._safeLocalStorageRemoveItem(STORAGE_KEYS.SESSION_STATE);
            this._safeLocalStorageRemoveItem(STORAGE_KEYS.STAY_TIME_TRACKER);

            // セッションストレージもクリア
            if (typeof sessionStorage !== 'undefined') {
                const keysToRemove = [];
                for (let i = 0; i < sessionStorage.length; i++) {
                    const key = sessionStorage.key(i);
                    if (key && key.startsWith('locationSharing_')) {
                        keysToRemove.push(key);
                    }
                }
                keysToRemove.forEach(key => {
                    try {
                        sessionStorage.removeItem(key);
                    } catch (e) {
                        // 1件失敗しても他は続行
                    }
                });
            }

        } catch (error) {
            console.warn('状態クリアに失敗:', error);
        }
    }

    // ======================================================================
    // ユーティリティ
    // ======================================================================

    /**
     * 参加者名を UI から取得（既存の参照先を維持）
     * @returns {string}
     */
    getParticipantName() {
        // ui.elements.participantName が未定義でも落ちないようガード
        try {
            // 既存の optional chaining 参照を維持
            return ui?.elements?.participantName?.value || '';
        } catch {
            return '';
        }
    }

    /**
     * localStorage.setItem の安全版
     * - 例外（容量超過/プライベートモードなど）で落ちないようにする
     */
    _safeLocalStorageSetItem(key, value) {
        try {
            if (typeof localStorage !== 'undefined') {
                localStorage.setItem(key, value);
            }
        } catch {
            // 何もしない（永続化できない環境を許容）
        }
    }

    /**
     * localStorage.getItem の安全版
     * @returns {string|null}
     */
    _safeLocalStorageGetItem(key) {
        try {
            if (typeof localStorage !== 'undefined') {
                return localStorage.getItem(key);
            }
        } catch {
            // noop
        }
        return null;
    }

    /**
     * localStorage.removeItem の安全版
     */
    _safeLocalStorageRemoveItem(key) {
        try {
            if (typeof localStorage !== 'undefined') {
                localStorage.removeItem(key);
            }
        } catch {
            // noop
        }
    }
}


// UI設定定数
const UI_CONFIG = Object.freeze({
    // 通知スタイル
    NOTIF_START_TOP: 20,
    NOTIF_STACK_OFFSET: 80,
    NOTIF_RIGHT: 20,
    NOTIF_ZINDEX: 9999,
    NOTIF_MIN_WIDTH: 300,
    NOTIF_MAX_WIDTH: 400,
    NOTIF_LIFETIME_MS: 5000,
    // WebSocketステータス
    WS_DEBOUNCE_MS: 1000
});

// WebSocketステータス設定
const WS_STATUS_CONFIG = Object.freeze({
    connected:    { class: 'bg-success', indicator: 'connection-good' },
    reconnecting: { class: 'bg-warning', indicator: 'connection-poor' },
    error:        { class: 'bg-danger',  indicator: 'connection-bad' },
    disconnected: { class: 'bg-danger',  indicator: 'connection-bad' }
});

// =============================================================================
// UIManager - UI管理
// =============================================================================
class UIManager {
    constructor() {
        /** @type {Record<string, HTMLElement|null>} */
        this.elements = {};
        /** @type {Array<{element: EventTarget, event: string, handler: any, options?: AddEventListenerOptions|boolean}>} */
        this.eventListeners = [];
        /** @type {Record<string, number>} 重複通知の抑制用 */
        this.lastNotificationTime = {};
        /** @type {'connected'|'reconnecting'|'error'|'disconnected'|null} */
        this.lastWebSocketStatus = null;
        /** @type {number|null} */
        this.statusChangeTimeout = null;
        /** @type {string} 参加者HTMLの現在値（差分検出などに活用可能） */
        this.currentParticipantsHtml = '';

        this.initElements();
    }

    // ============================================================
    // 初期化
    // ============================================================

    /**
     * 主要DOM要素のキャッシュ
     */
    initElements() {
        this.elements = {
            wsStatus: document.getElementById('websocket-status'),
            locationStatus: document.getElementById('location-status'),
            participantsList: document.getElementById('participants-list'),
            countdown: document.getElementById('countdown'),
            participantName: document.getElementById('participant-name'),
            toggleSharing: document.getElementById('toggle-sharing'),
            sessionStatus: document.getElementById('session-status'),
            lastCommunication: document.getElementById('last-communication')
        };
        
        // 参加者リストのスクロールバーちらつき防止スタイルを設定
        if (this.elements.participantsList) {
            this.elements.participantsList.style.overflowY = 'scroll';
        }
    }

    // ============================================================
    // ステータス更新
    // ============================================================

    /**
     * 各種ステータス表示の更新
     * @param {'ws'|'location'|'visibility'} type
     * @param {'connected'|'reconnecting'|'error'|'disconnected'|'ok'|'warn'|'bad'} status
     * @param {string} message
     */
    updateStatus(type, status, message) {
        const element = this.elements[type + 'Status'];
        if (!element) return;

        switch (type) {
            case 'ws':
                this._updateWebSocketStatus(element, status, message);
                break;
            case 'location':
            case 'visibility':
                element.textContent = message ?? '';
                element.className = `status-${status}`;
                break;
        }
    }

    /**
     * WebSocket ステータスの表示（デバウンス付き）
     * @private
     */
    _updateWebSocketStatus(element, status, message) {
        if (this.statusChangeTimeout) {
            clearTimeout(this.statusChangeTimeout);
        }
        if (this.lastWebSocketStatus === status) return;

        this.statusChangeTimeout = setTimeout(() => {
            this.lastWebSocketStatus = status;

            const config = WS_STATUS_CONFIG[status] || { class: 'bg-secondary', indicator: '' };
            element.innerHTML = `
                <span class="connection-indicator ${config.indicator}"></span>
                <span class="badge ${config.class}">${message ?? ''}</span>
            `;

            this.statusChangeTimeout = null;
        }, UI_CONFIG.WS_DEBOUNCE_MS);
    }

    // ============================================================
    // 通知
    // ============================================================

    /**
     * トースト通知の表示（同一メッセージの連投抑制）
     * @param {string} message
     * @param {'info'|'primary'|'secondary'|'success'|'warning'|'danger'|'light'|'dark'} [type='info']
     * @param {string|null} icon FontAwesome等のクラス
     * @param {boolean} [preventDuplicates=true]
     */
    showNotification(message, type = 'info', icon = null, preventDuplicates = true) {
        if (!message) return;

        if (preventDuplicates) {
            const now = Date.now();
            const lastTime = this.lastNotificationTime[message] || 0;
            if (now - lastTime < UI_CONFIG.NOTIF_LIFETIME_MS) return;
            this.lastNotificationTime[message] = now;
        }

        const alertDiv = this._createNotificationElement(message, type, icon);
        this._positionNotification(alertDiv);
        document.body.appendChild(alertDiv);

        setTimeout(() => this._removeNotification(alertDiv), UI_CONFIG.NOTIF_LIFETIME_MS);
    }

    /**
     * 通知DOMを生成
     * @private
     */
    _createNotificationElement(message, type, icon) {
        const alertDiv = document.createElement('div');
        alertDiv.className = `alert alert-${type} alert-dismissible fade show realtime-notification`;
        alertDiv.setAttribute('role', 'alert');

        if (icon) {
            const iconElement = document.createElement('i');
            iconElement.className = `${icon} me-2`;
            alertDiv.appendChild(iconElement);
        }

        const messageSpan = document.createElement('span');
        messageSpan.textContent = message;
        alertDiv.appendChild(messageSpan);

        const closeButton = document.createElement('button');
        closeButton.type = 'button';
        closeButton.className = 'btn-close';
        closeButton.setAttribute('aria-label', 'Close');
        closeButton.setAttribute('data-bs-dismiss', 'alert');
        alertDiv.appendChild(closeButton);

        return alertDiv;
    }

    /**
     * 画面右上に通知を積み上げ表示
     * @private
     */
    _positionNotification(alertDiv) {
        const existingNotifications = document.querySelectorAll('.realtime-notification');
        existingNotifications.forEach((notification) => {
            const currentTop = parseInt(notification.style.top) || UI_CONFIG.NOTIF_START_TOP;
            notification.style.top = (currentTop + UI_CONFIG.NOTIF_STACK_OFFSET) + 'px';
        });

        Object.assign(alertDiv.style, {
            position: 'fixed',
            top: UI_CONFIG.NOTIF_START_TOP + 'px',
            right: UI_CONFIG.NOTIF_RIGHT + 'px',
            zIndex: String(UI_CONFIG.NOTIF_ZINDEX),
            minWidth: UI_CONFIG.NOTIF_MIN_WIDTH + 'px',
            maxWidth: UI_CONFIG.NOTIF_MAX_WIDTH + 'px'
        });
    }

    /**
     * 通知を削除し、残りを詰める
     * @private
     */
    _removeNotification(alertDiv) {
        if (!alertDiv?.parentNode) return;
        
        alertDiv.remove();

        const remainingNotifications = document.querySelectorAll('.realtime-notification');
        remainingNotifications.forEach((notification) => {
            const currentTop = parseInt(notification.style.top) || (UI_CONFIG.NOTIF_START_TOP + UI_CONFIG.NOTIF_STACK_OFFSET);
            if (currentTop > UI_CONFIG.NOTIF_START_TOP) {
                notification.style.top = (currentTop - UI_CONFIG.NOTIF_STACK_OFFSET) + 'px';
            }
        });
    }

    // ============================================================
    // UI更新
    // ============================================================

    /**
     * 共有トグルボタンの文言と色を更新
     */
    updateSharingButton() {
        const btn = this.elements.toggleSharing;
        if (!btn) return;

        const isSharing = (typeof state !== 'undefined' && !!state.isSharing);

        if (isSharing) {
            btn.innerHTML = '<i class="fas fa-pause"></i> 共有停止';
            btn.className = 'btn btn-warning';
        } else {
            btn.innerHTML = '<i class="fas fa-play"></i> 共有開始';
            btn.className = 'btn btn-success';
        }
    }

    /**
     * 残り時間のカウントダウン表示
     */
    updateCountdown() {
        const el = this.elements.countdown;
        if (!el) return;

        const expiresAt = (typeof state !== 'undefined' && state.expiresAt instanceof Date)
            ? state.expiresAt
            : null;

        if (!expiresAt) {
            el.textContent = '';
            return;
        }

        const timeLeft = +expiresAt - Date.now();

        if (!Number.isFinite(timeLeft)) {
            el.textContent = '';
            return;
        }

        if (timeLeft <= 0) {
            el.textContent = '期限切れ';
            this._handleSessionExpired();
            return;
        }

        el.textContent = this._formatTimeLeft(timeLeft);
    }

    // ============================================================
    // イベントリスナー管理
    // ============================================================

    /**
     * addEventListener 登録と同時にクリーンアップリストへ格納
     */
    addEventListener(element, event, handler, options = {}) {
        if (!element?.addEventListener) return;
        element.addEventListener(event, handler, options);
        this.eventListeners.push({ element, event, handler, options });
    }

    /**
     * 登録済みのイベントリスナーを一括解除
     */
    cleanup() {
        this.eventListeners.forEach(({ element, event, handler, options }) => {
            try {
                element?.removeEventListener?.(event, handler, options);
            } catch (_) {
                // 1件失敗しても他は続行
            }
        });
        this.eventListeners = [];
    }

    // ============================================================
    // ヘルパーメソッド
    // ============================================================

    /**
     * ミリ秒を時:分:秒形式にフォーマット
     * @param {number} ms ミリ秒
     * @returns {string} "HH:MM:SS"形式
     * @private
     */
    _formatTimeLeft(ms) {
        const { hours, minutes, seconds } = this._getTimeComponents(ms);
        return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
    }

    /**
     * ミリ秒を時・分・秒に分解
     * @param {number} ms ミリ秒
     * @returns {{hours: number, minutes: number, seconds: number}}
     * @private
     */
    _getTimeComponents(ms) {
        const totalSeconds = Math.floor(ms / 1000);
        return {
            hours: Math.floor(totalSeconds / 3600),
            minutes: Math.floor((totalSeconds % 3600) / 60),
            seconds: totalSeconds % 60
        };
    }

    /**
     * セッション期限切れ時の処理
     * @private
     */
    _handleSessionExpired() {
        try {
            if (typeof sessionManager !== 'undefined' && sessionManager?.handleExpired) {
                sessionManager.handleExpired();
            }
        } catch (_) {
            // 失敗してもUI更新は継続
        }
    }
}


// =============================================================================
// WebSocketManager - WebSocket接続管理
// =============================================================================
class WebSocketManager {
    // ========================================
    // 初期化
    // ========================================
    
    constructor() {
        this.websocket = null;
        this.connectionInterval = null;
        this._reinitTimer = null;  // ★ 追加: 再初期化タイマー
        this._initInProgress = false;  // ★ 追加: 初期化中フラグ
        this.shouldReconnect = true;  // ★ 追加: 再接続許可フラグ
        this.reconnectTimer = null;  // ★ 追加: 再接続タイマー
        this._errorResetTimer = null;  // ★ BUG-WS-007 FIX: エラーリセットタイマー

        // 修正4: 接続追跡用（再接続時の重複対策）
        this._connectionId = this._generateConnectionId();
        this._isForceDisconnected = false;
        this._duplicateConnectionWarningShown = false;

        this.conn = new ConnectionState();
        this.singleFlight = new SingleFlight();
        this.errorCount = 0;
        this.messageQueue = new MessageQueue((message) => this.processMessage(message));
        this.CONST = {
            REINIT_DELAY_MS: 100,
            OPEN_HISTORY_REQUEST_DELAY_MS: 500,
            INIT_RETRY_DELAY_MS: 2000,
            ERROR_PAUSE_AFTER_COUNT: 5,
            ERROR_PAUSE_MS: 10000
        };
    }

    // 修正4: ユニークな接続IDを生成
    _generateConnectionId() {
        return Math.random().toString(36).substring(2, 10);
    }

    // ★ BUG-WS-004 FIX: 統一された状態チェックメソッド
    isInBackground() {
        // state.isInBackgroundを優先し、document.hiddenをフォールバックとして使用
        if (typeof state !== 'undefined' && state.isInBackground !== undefined) {
            return state.isInBackground;
        }
        return document.hidden;
    }

    async processMessage(data) {
        // 修正4: 強制切断メッセージの処理
        if (data.type === 'force_disconnect') {
            this._handleForceDisconnect(data);
            return;
        }
        
        // messageHandlerがあればそれを使用
        if (messageHandler?.handle) {
            messageHandler.handle(data);
        }
    }

    // 修正4: サーバーからの強制切断メッセージを処理
    _handleForceDisconnect(data) {
        console.warn('[WS] Force disconnect received:', data.reason);
        
        // 再接続を無効化
        this._isForceDisconnected = true;
        this.shouldReconnect = false;
        
        // 既存の再接続タイマーをクリア
        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }
        if (this._reinitTimer) {
            clearTimeout(this._reinitTimer);
            this._reinitTimer = null;
        }
        
        // ユーザーに通知（一度だけ）
        if (!this._duplicateConnectionWarningShown) {
            this._duplicateConnectionWarningShown = true;
            
            if (window.notificationManager) {
                notificationManager.showNotification({
                    title: '接続が切り替わりました',
                    body: data.message || '別のタブまたはデバイスから接続されました',
                    type: 'warning',
                    duration: 10000,
                    vibrate: [200, 100, 200, 100, 200]
                });
            }
            
            // 確認ダイアログを表示
            setTimeout(() => {
                if (confirm('別のタブまたはデバイスから接続されました。\nこのタブで再接続しますか？')) {
                    this._reconnectAfterForceDisconnect();
                }
            }, 500);
        }
    }

    // 修正4: 強制切断後の再接続
    _reconnectAfterForceDisconnect() {
        this._connectionId = this._generateConnectionId();
        this._isForceDisconnected = false;
        this._duplicateConnectionWarningShown = false;
        this.shouldReconnect = true;
        this.reconnectCount = 0;
        this.init();
    }

    init() {
        if (typeof state === 'undefined') {
            console.warn('state が未定義のため WebSocket 初期化をスキップ');
            return;
        }
        if (state.isLeaving || state.sessionExpired) return;

        // 修正4: 強制切断された場合は初期化しない
        if (this._isForceDisconnected) {
            console.log('[WS] Force disconnected - not initializing');
            return;
        }

        // BUG-003 FIX: 再初期化タイマーが存在する場合も早期リターン
        if (this._reinitTimer) {
            console.log('WebSocket再初期化がスケジュール済みです');
            return;
        }

        // BUG-003 FIX: 既に初期化中なら何もしない
        if (this._initInProgress) {
            console.log('WebSocket初期化が既に進行中です');
            return;
        }

        // 既存接続がいればクリーンアップしてから1回だけ再初期化
        if (this.websocket) {
            // BUG-003 FIX: フラグを先に立てて競合を防止
            this._initInProgress = true;
            
            this.websocket.onopen = this.websocket.onmessage = this.websocket.onclose = this.websocket.onerror = null;
            try {
                if (this.websocket.readyState === WebSocket.CONNECTING || this.websocket.readyState === WebSocket.OPEN) {
                    this.websocket.close(1000, 'reinitializing');
                }
            } catch (e) { console.warn('WebSocket close error during reinit:', e); }
            if (this.messageQueue) {
                this.messageQueue.clear();
            }
            this.websocket = null;

            this._reinitTimer = setTimeout(() => {
                this._reinitTimer = null;
                this._initInProgress = false;  // BUG-003 FIX: タイマー実行時にフラグをリセット
                this.initWebSocketConnection();
            }, this.CONST.REINIT_DELAY_MS);
            return;
        }

        this.initWebSocketConnection();
    }

    // 実際のWebSocket接続処理
    initWebSocketConnection() {
        // 退出・期限切れは開始しない
        if (state?.isLeaving || state?.sessionExpired) return;

        // sessionId ガード
        const sessionId = state?.sessionId || window?.djangoData?.sessionId;
        if (!sessionId) {
            console.warn('sessionId が未設定のため WebSocket 接続を開始できません');
            return;
        }

        // BUG-003 FIX: 初期化中フラグを設定
        this._initInProgress = true;

        // single-flight で“同時開始”を物理的に1本に絞る
        this.singleFlight.do(async () => {
            try {
                // すでに接続済みなら何もしない
                // ★ BUG-WS-005 FIX: 接続中または接続済みなら何もしない
                if (this.websocket && 
                    (this.websocket.readyState === WebSocket.OPEN || 
                     this.websocket.readyState === WebSocket.CONNECTING)) {
                    return;
                }
                
                // ★ 既存の接続があればクリーンアップ
                if (this.websocket) {
                    this.websocket.onopen = this.websocket.onmessage = 
                        this.websocket.onclose = this.websocket.onerror = null;
                    this.websocket = null;
                }

                // 状態を connecting / reconnecting に集約
                this.conn.set(this.conn.status === 'disconnected' ? 'connecting' : 'reconnecting');
                try { ui?.updateStatus?.('ws', this.conn.status, this.conn.status === 'connecting' ? '接続中...' : '再接続中...'); } catch {}

                const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
                const wsUrl = `${protocol}//${location.host}/ws/location/${sessionId}/`;

                // 実接続
                this.websocket = new WebSocket(wsUrl);
                this.setupEventHandlers();
            } finally {
                // BUG-003 FIX: 初期化完了後にフラグをリセット
                this._initInProgress = false;
            }
        });
    }

    // ========================================
    // イベントハンドラ
    // ========================================

    setupEventHandlers() {
        if (!this.websocket) return;
        this.websocket.onopen = (event) => this.handleOpen(event);
        this.websocket.onmessage = (event) => this.handleMessage(event);
        this.websocket.onclose = (event) => this.handleClose(event);
        this.websocket.onerror = (error) => this.handleError(error);
    }

    handleOpen(event) {
        // leaving フラグ再確認
        const leavingFlag = (() => { try { return localStorage.getItem(`leaving_${state.sessionId}`); } catch { return null; } })();
        if (state.isLeaving || state.sessionExpired || leavingFlag === 'true') {
            try { this.websocket?.close(); } catch {}
            return;
        }

        state.reconnectAttempts = 0;
        state.backgroundReconnectAttempts = 0;
        state.lastSuccessfulConnection = Date.now();
        this.errorCount = 0;

        this.conn.set('connected');
        try { ui?.updateStatus?.('ws', 'connected', '接続中'); } catch {}

        // ★ 追加: WebSocket接続成功時点でローディングを非表示
        if (typeof hideConnectionLoading === 'function') {
            hideConnectionLoading();
        }

        this.startConnectionManagement();
        this.sendJoinMessage();
        // 最新の参加者位置情報を取得（リトライ機能付き）
        const requestLocationsWithRetry = (attempt = 1, maxAttempts = 3) => {
            // ★ BUG-WS-002 FIX: 既存のタイムアウトをクリア
            if (this._locationRequestTimeout) {
                clearTimeout(this._locationRequestTimeout);
                this._locationRequestTimeout = null;
            }
            
            this.send({
                type: 'request_locations',
                participant_id: state.participantId
            });
            
            // タイムアウト処理 - 読み込み中表示をクリアするだけ
            this._locationRequestTimeout = setTimeout(() => {
                this._locationRequestTimeout = null;  // ★ 参照をクリア
                if (ui?.elements?.participantsList) {
                    const currentContent = ui.elements.participantsList.innerHTML;
                    if (currentContent.includes('読み込み中')) {
                        if (!state.participantsData || state.participantsData.length === 0) {
                            if (attempt < maxAttempts) {
                                // リトライ
                                console.log(`[WS] 参加者データ取得リトライ (${attempt + 1}/${maxAttempts})`);
                                requestLocationsWithRetry(attempt + 1, maxAttempts);
                            }
                            // ★ 最終的にも「読み込み中」のままにする（「参加者はいません」は表示しない）
                        }
                    }
                }
            }, 3000); // 3秒ごとにリトライ
        };
        
        setTimeout(() => {
            requestLocationsWithRetry();
        }, 200);

        if (window.chatManager) {
            setTimeout(() => {
                const participantId = state.participantId || window.djangoData?.participantId;
                (window.wsManager || this).send({
                    type: 'request_chat_history',
                    session_id: state.sessionId,
                    participant_id: participantId
                });
            }, this.CONST.OPEN_HISTORY_REQUEST_DELAY_MS);
        }
    }

    handleMessage(event) {
        try {
            const data = JSON.parse(event.data);
            
            // 同一IP選択要求の処理（即座に処理）
            if (data.type === 'ip_match_selection_required') {
                this.handleIpMatchSelection(data);
                return;
            }
            
            // メッセージをキューに追加（順序保証）
            this.messageQueue.addMessage(data);
            state.lastSuccessfulConnection = Date.now();
            
        } catch (error) {
            console.error('メッセージ解析エラー:', error);
        }
    }

    // ========================================
    // IP一致処理（参加者識別）
    // ========================================

handleIpMatchSelection(data) {
    // チュートリアル実行中なら保留
    if (window.isTutorialRunning) {
        // チュートリアル終了後に実行するよう保存
        window.pendingIpMatchSelection = () => {
            this.handleIpMatchSelection(data);
        };
        return;
    }

    const currentParticipantId = state.persistentParticipantId || state.participantId;
    if (currentParticipantId) {
        state.pendingIpMatchParticipants.add(currentParticipantId);
    }

    const participants = data.ip_participants || [];
    const newName = data.new_participant_name || '';
    
    // 選択モーダルを作成
    const modalHtml = `
        <div class="modal fade" id="ip-selection-modal" tabindex="-1" data-bs-backdrop="static">
            <div class="modal-dialog modal-dialog-centered">
                <div class="modal-content">
                    <div class="modal-header bg-info text-white">
                        <h5 class="modal-title">
                            <i class="fas fa-users"></i> 参加者の確認
                        </h5>
                    </div>
                    <div class="modal-body">
                        <div class="alert alert-info">
                            <i class="fas fa-info-circle"></i> 
                            同じ接続元から既に参加している可能性があります。
                            参加者を選択するか、新しい参加者として参加してください。
                        </div>
                        
                        <div class="participant-selection-list">
                            ${participants.map(p => `
                                <div class="participant-option mb-2">
                                    <button class="btn btn-outline-primary w-100 text-start select-existing-participant" 
                                            data-participant-id="${p.participant_id}"
                                            data-participant-name="${p.participant_name || ''}">
                                        <div class="d-flex justify-content-between align-items-center">
                                            <div>
                                                <strong>${p.participant_name || '名前未設定'}</strong>
                                                <br>
                                                <small class="text-muted">
                                                    ${p.is_online ? 
                                                        '<span class="badge bg-success">オンライン</span>' : 
                                                        '<span class="badge bg-secondary">オフライン</span>'}
                                                    ${p.status === 'sharing' ? 
                                                        '<span class="badge bg-info ms-1">共有中</span>' : ''}
                                                    ${p.last_seen ? `最終: ${new Date(p.last_seen).toLocaleString()}` : ''}
                                                </small>
                                            </div>
                                            <i class="fas fa-chevron-right"></i>
                                        </div>
                                    </button>
                                </div>
                            `).join('')}
                        </div>
                        
                        <hr class="my-3">
                        
                        <div class="d-grid">
                            <button class="btn btn-success" id="select-new-participant">
                                <i class="fas fa-plus"></i> 
                                新しい参加者として参加
                                ${newName ? `（${newName}）` : ''}
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    `;
    
    // 既存のモーダルを削除
    document.getElementById('ip-selection-modal')?.remove();
    
    // モーダルを追加
    document.body.insertAdjacentHTML('beforeend', modalHtml);
    const modal = new bootstrap.Modal(document.getElementById('ip-selection-modal'));
    modal.show();
    
    // イベントリスナーを設定
    document.querySelectorAll('.select-existing-participant').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const selectedId = e.currentTarget.dataset.participantId;
            const selectedName = e.currentTarget.dataset.participantName;
            
            // 選択された参加者の情報をUIに反映
            if (selectedName && ui?.elements?.participantName) {
                ui.elements.participantName.value = selectedName;
            }
            
            modal.hide();
            
            // モーダルが完全に閉じてから処理
            setTimeout(() => {
                this.confirmExistingParticipant(selectedId);
            }, 300);
        });
    });
    
    document.getElementById('select-new-participant')?.addEventListener('click', () => {
        modal.hide();
        
        // モーダルが完全に閉じてから処理
        setTimeout(() => {
            this.confirmNewParticipant();
        }, 300);
    });
}

confirmExistingParticipant(participantId) {
    // 選択された参加者IDを state に設定
    state.participantId = participantId;
    
    // ローカルストレージにも保存
    try {
        state._safeLocalStorageSetItem(`last_participant_id_${state.sessionId}`, participantId);
    } catch {}

    const currentParticipantId = state.persistentParticipantId || state.participantId;
    if (currentParticipantId) {
        state.pendingIpMatchParticipants.delete(currentParticipantId);
    }

    // 既存参加者として再送信
    const joinMessage = {
        type: 'join',
        participant_id: participantId, // 選択されたIDを使用
        selected_participant_id: participantId, // 明示的に選択されたIDを指定
        selected_as_new: false, // 既存として明示
        persistent_participant_id: state.persistentParticipantId,
        session_fingerprint: state.sessionFingerprint,
        participant_name: state.getParticipantName?.(),
        is_sharing: state.isSharing,
        initial_status: state.isSharing ? 'sharing' : 'waiting',
        is_background: state.isInBackground,
        is_mobile: this.isMobileDevice(),
        request_existing_check: false, // false に変更（既に選択済み）
        skip_duplicate_check: true // 重複チェックをスキップ
    };
    
    const sent = this.send(joinMessage);
    
    if (sent) {
    } else {
        console.error('既存参加メッセージ送信失敗');
        // 送信失敗時のリトライ
        setTimeout(() => {
            if (wsManager?.websocket?.readyState === WebSocket.OPEN) {
                wsManager.send(joinMessage);
            }
        }, 500);
    }
}

confirmNewParticipant() {
    // 新規の場合は新しいUUIDを生成
    const newParticipantId = state.generateUUID();
    state.participantId = newParticipantId;
    
    // ローカルストレージにも保存
    try {
        state._safeLocalStorageSetItem(`last_participant_id_${state.sessionId}`, newParticipantId);
    } catch {}

    const currentParticipantId = state.persistentParticipantId || state.participantId;
    if (currentParticipantId) {
        state.pendingIpMatchParticipants.delete(currentParticipantId);
    }

    // 新規参加者として再送信
    const joinMessage = {
        type: 'join',
        participant_id: newParticipantId, // 新しいIDを使用
        selected_participant_id: newParticipantId, // 選択されたIDとして新規IDを明示
        selected_as_new: true, // 新規として明示
        persistent_participant_id: state.persistentParticipantId,
        session_fingerprint: state.sessionFingerprint,
        participant_name: state.getParticipantName?.(),
        is_sharing: state.isSharing,
        initial_status: state.isSharing ? 'sharing' : 'waiting',
        is_background: state.isInBackground,
        is_mobile: this.isMobileDevice(),
        request_existing_check: false, // false に変更（既に選択済み）
        force_new: true, // 強制的に新規として扱う
        skip_duplicate_check: true // 重複チェックをスキップ
    };
    
    const sent = this.send(joinMessage);
    
    if (sent) {
    } else {
        console.error('新規参加メッセージ送信失敗');
        // 送信失敗時のリトライ
        setTimeout(() => {
            if (wsManager?.websocket?.readyState === WebSocket.OPEN) {
                wsManager.send(joinMessage);
            }
        }, 500);
    }
}

    // ========================================
    // 接続状態ハンドリング
    // ========================================

    handleClose(event) {
        this.stopConnectionManagement();
        this.conn.set('disconnected');   // ← 一括で切断状態に
        
        // セッション操作可能状態をリセット
        if (typeof state !== 'undefined') {
            state.sessionReady = false;
        }
        
        if (this.messageQueue) {
            this.messageQueue.clear();
        }
        if (state.isLeaving || state.sessionExpired) {
            try { ui?.updateStatus?.('ws', 'disconnected', '切断'); } catch {}
            // ローディングを非表示
            if (typeof hideConnectionLoading === 'function') {
                hideConnectionLoading();
            }
            this.websocket = null;
            return;
        }

        const isPageUnloading = !!(typeof backgroundManager !== 'undefined' && backgroundManager?.isPageUnloading);
        if (event.code === 1000 && (event.reason === 'page_unload' || event.reason === 'user_leave' || isPageUnloading)) {
            try { ui?.updateStatus?.('ws', 'disconnected', '切断'); } catch {}
            return;
        }
        
        // ★ wasCleanでも、フォアグラウンドなら再接続する
        if (event.wasClean) {
            console.log('[WS] Clean close, code:', event.code, 'reason:', event.reason);
            // フォアグラウンドで接続が閉じられた場合は再接続
            // ★ BUG-WS-004 FIX: 統一メソッドを使用
            if (!this.isInBackground()) {
                console.log('[WS] Foreground clean close - reconnecting');
                this.handleReconnect();
                return;
            }
            try { ui?.updateStatus?.('ws', 'disconnected', '切断'); } catch {}
            return;
        }

        this.handleReconnect();
    }

    handleError(error) {
        console.error('WebSocketエラー:', error);
        // “接続試行中”のままにせず、いったん切断へ落として再試行ポリシーに委ねる
        this.conn.set('disconnected');
        if (this.messageQueue) {
            this.messageQueue.clear();
        }
        this.errorCount = (this.errorCount || 0) + 1;
        if (this.errorCount > this.CONST.ERROR_PAUSE_AFTER_COUNT) {
            console.warn('WebSocketエラー頻発のため一時停止');
            try { ui?.updateStatus?.('ws', 'error', '接続エラー（一時停止中）'); } catch {}
            // ★ BUG-WS-007 FIX: 既存のリセットタイマーをクリア
            if (this._errorResetTimer) {
                clearTimeout(this._errorResetTimer);
            }
            
            this._errorResetTimer = setTimeout(() => {
                this._errorResetTimer = null;
                // ★ 既に接続済みの場合はリセットしない
                if (this.websocket && this.websocket.readyState === WebSocket.OPEN) {
                    return;
                }
                this.errorCount = 0;
                if (!state.isLeaving && !state.sessionExpired) this.init();
            }, this.CONST.ERROR_PAUSE_MS);
            return;
        }

        // ★ BUG-WS-004 FIX: 統一メソッドを使用
        if (!this.isInBackground()) {
            setTimeout(() => {
                if (!this.websocket || this.websocket.readyState !== WebSocket.OPEN) {
                    try { ui?.updateStatus?.('ws', 'error', 'エラー'); } catch {}
                }
            }, 1000);
        }
    }

    handleReconnect() {
        // 修正4: 強制切断された場合は再接続しない
        if (this._isForceDisconnected) {
            console.log('[WS] Force disconnected - not reconnecting');
            return;
        }
        
        if (state.sessionExpired || state.isLeaving) return;
        
        // ★ 再接続が許可されていない場合は何もしない
        if (!this.shouldReconnect) {
            console.log('再接続が無効化されています');
            return;
        }
        
        // 再接続中のローディングを表示
        if (typeof showConnectionLoading === 'function') {
            showConnectionLoading('再接続中...');
        }

        const RECONNECT_BASE_DELAY = (typeof CONFIG !== 'undefined' && CONFIG?.RECONNECT_BASE_DELAY) ? CONFIG.RECONNECT_BASE_DELAY : 1000;
        const RECONNECT_MAX_DELAY  = (typeof CONFIG !== 'undefined' && CONFIG?.RECONNECT_MAX_DELAY)  ? CONFIG.RECONNECT_MAX_DELAY  : 15000;
        // ★ BUG-WS-004 FIX: 統一メソッドを使用
        const isBackground = this.isInBackground();
        const maxAttempts = isBackground ? 50 : 10;
        const attempts = isBackground ? (state.backgroundReconnectAttempts ||= 0) : (state.reconnectAttempts ||= 0);

        // 修正4: 再接続時に新しい接続IDを生成
        this._connectionId = this._generateConnectionId();

        if (attempts < maxAttempts) {
            if (isBackground) state.backgroundReconnectAttempts++; else state.reconnectAttempts++;
            this.conn.set('reconnecting');

            // ★ フォアグラウンドでは即座に再接続（遅延なし〜最小遅延）
            let delay;
            if (!isBackground) {
                // フォアグラウンド: 初回は即座、2回目以降は短い遅延
                delay = attempts === 0 ? 0 : Math.min(500 * attempts, 3000);
            } else {
                // バックグラウンド: 通常の遅延
                const baseDelay = 3000;
                delay = Math.min(baseDelay * Math.pow(1.2, attempts), 15000);
            }

            // ★ 既存のタイマーをクリア
            if (this.reconnectTimer) {
                clearTimeout(this.reconnectTimer);
            }
            
            if (delay === 0) {
                // 即座に再接続
                this.reconnectTimer = null;
                if (!state.isLeaving && !state.sessionExpired && this.shouldReconnect && !this._isForceDisconnected) {
                    try {
                        this.initWebSocketConnection();
                    } catch (e) {
                        console.error('[WS] Immediate reconnect failed:', e);
                        // 失敗時は遅延付きで再試行
                        this.reconnectTimer = setTimeout(() => {
                            this.reconnectTimer = null;
                            if (!state.isLeaving && !state.sessionExpired && this.shouldReconnect && !this._isForceDisconnected) {
                                this.handleReconnect();
                            }
                        }, 1000);
                    }
                }
            } else {
                this.reconnectTimer = setTimeout(() => {
                    this.reconnectTimer = null;
                    if (!state.isLeaving && !state.sessionExpired && this.shouldReconnect && !this._isForceDisconnected) {
                        this.initWebSocketConnection();
                    }
                }, delay);
            }
        } else {
            // これ以上は再接続しない
            this.conn.set('disconnected');
            try { ui?.updateStatus?.('ws', 'disconnected', '切断'); } catch {}
            
            // ローディングを非表示
            if (typeof hideConnectionLoading === 'function') {
                hideConnectionLoading();
            }
        }
    }

    // ========================================
    // 送信
    // ========================================

    send(data) {
        if (this.websocket && this.websocket.readyState === WebSocket.OPEN) {
            try {
                this.websocket.send(JSON.stringify(data));
                return true;
            } catch (error) {
                console.error('メッセージ送信エラー:', error);
                return false;
            }
        }
        return false;
    }

    /**
     * WebSocket接続が確立されているかチェック
     * @returns {boolean} 接続済みならtrue
     */
    isConnected() {
        return this.websocket && this.websocket.readyState === WebSocket.OPEN;
    }

    /**
     * WebSocket接続を確認し、未接続の場合は警告を表示
     * @param {string} actionName - 実行しようとしている操作名（例: 'メッセージ送信', '位置共有開始'）
     * @param {boolean} showAlert - アラートダイアログも表示するか（デフォルト: false）
     * @returns {boolean} 接続済みで操作可能ならtrue、未接続ならfalse
     */
    checkConnectionForAction(actionName, showAlert = false) {
        const wsState = this.websocket?.readyState;
        const isWsOpen = wsState === WebSocket.OPEN;
        const isConnecting = this.isConnecting || state?.isReconnecting;

        if (isWsOpen) {
            return true;
        }

        // 接続状態に応じたメッセージを生成
        let message = `セッションへの接続が完了していないため、${actionName}ができません。\n\n`;
        
        if (isConnecting) {
            message += '現在接続中です。しばらくお待ちください。';
        } else if (wsState === WebSocket.CONNECTING) {
            message += '接続確立中です。しばらくお待ちください。';
        } else if (wsState === WebSocket.CLOSING || wsState === WebSocket.CLOSED) {
            message += '接続が切断されています。ページを再読み込みしてください。';
        } else {
            message += '接続が確立されていません。ページを再読み込みしてください。';
        }

        // 通知を表示
        if (window.notificationManager) {
            notificationManager.showNotification({
                title: `${actionName}ができません`,
                body: '接続を確認してください',
                type: 'warning',
                duration: 4000,
                vibrate: [200, 100, 200]
            });
        }

        // 必要に応じてアラートも表示
        if (showAlert) {
            alert(message);
        }

        console.warn(`[WS] Action blocked: ${actionName} - WebSocket not connected (state: ${wsState})`);
        return false;
    }

sendJoinMessage() {
    // Cookie情報も収集
    const getCookieValue = (name) => {
        const value = `; ${document.cookie}`;
        const parts = value.split(`; ${name}=`);
        return parts.length === 2 ? decodeURIComponent(parts.pop().split(';').shift()) : null;
    };

    const cookiePersistentId = getCookieValue('persistent_participant_id');
    const cookieSessionId = getCookieValue(`participant_id_${state.sessionId}`);

    if (!state.participantId) {
        state.participantId = cookieSessionId || window.djangoData?.participantId;
    }

    const currentParticipantId = state.persistentParticipantId || state.participantId;
    if (currentParticipantId && state.pendingIpMatchParticipants.has(currentParticipantId)) {
        console.log(`IP照合選択処理中のため参加を保留します (participant: ${currentParticipantId})`);
        return;
    }

    const currentSharing = state.isSharing;

    const joinMessage = {
        type: 'join',
        participant_id: state.participantId,
        persistent_participant_id: state.persistentParticipantId,
        cookie_persistent_id: cookiePersistentId,  
        cookie_session_id: cookieSessionId,        
        session_fingerprint: state.sessionFingerprint,
        enhanced_fingerprint: true,                // 強化版フラグ
        participant_name: state.getParticipantName?.() ?? '',
        is_sharing: currentSharing,
        has_cached_position: !!state.lastKnownPosition,
        initial_status: currentSharing ? 'sharing' : 'waiting',
        is_background: state.isInBackground,
        is_mobile: this.isMobileDevice(),
        request_existing_check: true,
        page_returning: (typeof backgroundManager !== 'undefined') ? (backgroundManager?.isPageUnloading === false) : true,
        immediate_online: !state.isInBackground,
        priority_connection: !state.isInBackground,
        deduplicate: true,
        request_participant_list: true,
        // 修正4: 接続IDを追加
        connection_id: this._connectionId
    };

    this.send(joinMessage);
    
    setTimeout(() => {
        if (this.websocket?.readyState === WebSocket.OPEN) {
            this.send({
                type: 'request_participant_list',
                participant_id: state.participantId,
                timestamp: new Date().toISOString()
            });
        }
    }, 500);
}

    // ========================================
    // 接続管理
    // ========================================

    startConnectionManagement() {
        if (this.connectionInterval) clearInterval(this.connectionInterval);

        // CONFIGガード＋デフォルト
        const BACKGROUND_KEEPALIVE_INTERVAL = (typeof CONFIG !== 'undefined' && CONFIG?.BACKGROUND_KEEPALIVE_INTERVAL) ? CONFIG.BACKGROUND_KEEPALIVE_INTERVAL : 60000;
        const pingInterval = state.isInBackground ? BACKGROUND_KEEPALIVE_INTERVAL : 60000;

        this.connectionInterval = setInterval(() => {
            if (!this.websocket || this.websocket.readyState !== WebSocket.OPEN) {
                if (!state.isReconnecting) {
                    console.warn('WebSocket接続が無効 - 再接続試行');
                    this.init();
                }
                return;
            }

            // 現在の移動速度を計算して含める
            let currentSpeed = 0;
            let isMoving = false;

            // MapManagerから現在の速度情報を取得（ガード付き）
            try {
                if (state.participantId && typeof mapManager !== 'undefined' &&
                    mapManager.speedHistory && mapManager.speedHistory[state.participantId]) {
                    const speeds = mapManager.speedHistory[state.participantId];
                    if (Array.isArray(speeds) && speeds.length > 0) {
                        currentSpeed = speeds[speeds.length - 1]; // 最新の速度
                        isMoving = currentSpeed >= 3; // 3km/h以上で移動中と判定
                    }
                }
            } catch (e) {
                // 速度情報取得失敗は無視（UIや接続に影響させない）
            }

            // Pingデータ送信（速度情報を追加）
            const pingData = {
                type: 'ping',
                participant_id: state.participantId,
                timestamp: Date.now(),
                is_sharing: state.isSharing,
                has_position: !!state.lastKnownPosition,
                is_background: state.isInBackground,
                is_mobile: this.isMobileDevice(),
                keep_connection: true,
                status: state.isSharing ? 'sharing' : 'waiting',
                // 速度情報
                current_speed: currentSpeed,
                is_moving: isMoving
            };

            this.send(pingData);
        }, pingInterval);
    }

    stopConnectionManagement() {
        if (this.connectionInterval) {
            clearInterval(this.connectionInterval);
            this.connectionInterval = null;
        }
    }

    isMobileDevice() {
        try {
            return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
        } catch {
            return false;
        }
    }
}

// =============================================================================
// SingleFlight / ConnectionState - WebSocket補助クラス
// =============================================================================

class SingleFlight {
    constructor() { this._inflight = null; }
    async do(fn) {
        if (this._inflight) return this._inflight;           // 進行中ならそれを返す（多重開始を防止）
        this._inflight = (async () => {
            try { return await fn(); }
            finally { this._inflight = null; }               // 正常/失敗に関わらず解除
        })();
        return this._inflight;
    }
}

class ConnectionState {
    constructor() {
        /** 'disconnected' | 'connecting' | 'connected' | 'reconnecting' */
        this.status = 'disconnected';
        this.lastChange = Date.now();
    }
    set(status) {
        if (this.status !== status) {
            this.status = status;
            this.lastChange = Date.now();
        }
    }
    isActive() { return this.status === 'connecting' || this.status === 'reconnecting' || this.status === 'connected'; }
}


// メッセージハンドラ設定
const MESSAGE_HANDLER_CONFIG = Object.freeze({
    NOTIFICATION_DEBOUNCE_MS: 3000  // 重複通知防止の間隔
});

// =============================================================================
// MessageHandler - メッセージ処理
// =============================================================================
class MessageHandler {
    constructor() {
        /** @type {Map<string, number>} 通知デバウンス用 */
        this._lastNotificationTime = new Map();
    }

    // ============================================================
    // メッセージディスパッチ
    // ============================================================

    /**
     * 受信データのディスパッチ
     * @param {any} data
     */
    handle(data) {
        if (!data || typeof data.type !== 'string') return;
        
        switch (data.type) {
            // 位置情報関連
            case 'location_update':
                this.handleLocationUpdate(data);
                break;
            case 'single_participant_update':
                this.handleSingleParticipantUpdate(data);
                break;
            case 'remove_direction_indicator':
                this._handleRemoveDirectionIndicator(data);
                break;
            
            // セッション関連
            case 'session_expired':
                this._handleSessionExpired(data);
                break;
            case 'participant_confirmed':
                this.handleParticipantConfirmed(data);
                break;
            case 'name_update_response':
                this._handleNameUpdateResponse(data);
                break;
            
            // チャット関連
            case 'chat_message':
                this._safeCall(() => chatManager?.handleIncomingMessage?.(data));
                break;
            case 'typing_indicator':
                this._safeCall(() => chatManager?.handleTypingIndicator?.(data));
                break;
            case 'chat_history':
                this._safeCall(() => chatManager?.handleChatHistory?.(data));
                break;
            case 'participant_status_update':
                this._safeCall(() => chatManager?.handleParticipantStatusUpdate?.(data));
                break;
            case 'unread_cleared':
                this._handleUnreadCleared(data);
                break;
            case 'read_status_update':
                this._safeCall(() => chatManager?.handleReadStatusUpdate?.(data));
                break;
            case 'read_status_batch_update':
                this._safeCall(() => chatManager?.handleReadStatusBatchUpdate?.(data));
                break;
            case 'read_confirmation':
                this._safeCall(() => chatManager?.handleReadConfirmation?.(data));
                break;
            case 'message_deleted':
                this._safeCall(() => chatManager?.handleMessageDeleted?.(data));
                break;
            
            // その他
            case 'notification':
                this._handleNotification(data);
                break;
            case 'error':
                this._handleError(data);
                break;
            case 'pong':
                this._handlePong(data);
                break;
            // 修正4: 強制切断（WebSocketManagerで処理済みだが念のため）
            case 'force_disconnect':
                console.log('[MSG] Force disconnect handled by WebSocketManager');
                break;
        }
    }

    // ============================================================
    // 位置情報ハンドラ
    // ============================================================

    handleLocationUpdate(data) {
        // タイムアウトをクリア
        if (wsManager?._locationRequestTimeout) {
            clearTimeout(wsManager._locationRequestTimeout);
            wsManager._locationRequestTimeout = null;
        }
        
        if (!data?.locations) return;

        let processedLocations = data.locations;
        try {
            processedLocations = participantManager?.processLocationsForDuplicates?.(data.locations) || data.locations;
        } catch (e) {
            console.warn('processLocationsForDuplicates で例外:', e);
        }

        // 初回の位置情報更新時に previousParticipantsState を初期化
        this._initPreviousParticipantsState(processedLocations);

        // 状態変化を検出
        this.detectStateChanges(processedLocations);

        // マーカーと参加者リストを更新
        this._safeCall(() => mapManager?.updateMarkers?.(processedLocations));
        this._safeCall(() => participantManager?.updateListAfterProcessing?.(processedLocations));

        // グループチャットのヘッダーを更新
        this._updateGroupChatHeader();

        // 未読再配分を実施
        this._safeCall(() => chatManager?.handleParticipantStatusUpdate?.());
    }

    handleSingleParticipantUpdate(data) {
        if (!data?.participant_data) {
            console.warn('参加者データが空です');
            return;
        }
        if (typeof state === 'undefined') return;

        const participantData = data.participant_data;
        const isOwnUpdate = participantData.participant_id === state.participantId;

        // 直前状態（復帰検知用）
        const previousParticipant = state.participantsData.find(
            p => p.participant_id === participantData.participant_id
        );
        const wasBackground = !!previousParticipant?.is_background;
        const becameForeground = wasBackground && (participantData.is_background === false);

        // バックグラウンド状態の即時反映
        this._updateBackgroundState(participantData, previousParticipant);

        // 参加者データの更新/追加
        this._updateParticipantData(participantData, isOwnUpdate);

        // 滞在時間更新時のマーカー即更新
        this._updateStayTimeMarker(participantData);

        // マーカーと参加者リストを更新
        this._safeCall(() => mapManager?.updateSingleMarkerOnly?.(participantData));
        this._safeCall(() => participantManager?.updateSingleParticipant?.(participantData));

        // 通知は detectStateChanges に任せる
        this.detectStateChanges(state.participantsData);

        // 単体更新でも未読再配分を即時実行
        this._safeCall(() => chatManager?.handleParticipantStatusUpdate?.());

        // 自分の位置更新後のフォーカス処理
        if (isOwnUpdate && state.followingParticipantId === state.participantId) {
            this._focusOnOwnPosition(participantData);
        }

        // 自分がバックグラウンドから復帰した瞬間に即時既読を送る
        if (isOwnUpdate && becameForeground) {
            this._triggerAutoReadOnResume();
        }
    }

    /**
     * 方向円アニメの色・状態更新（mapManagerに委譲）
     */
    updateParticipantCircleAnimation(participantId, isBackground) {
        if (typeof mapManager === 'undefined') return;

        try {
            if (typeof mapManager.updateParticipantCircleAnimation === 'function') {
                mapManager.updateParticipantCircleAnimation(participantId, isBackground);
                return;
            }
        } catch (e) {
            console.warn(e);
        }

        // フォールバック（色更新のみ）
        this._safeCall(() => {
            const color = isBackground ? '#6c757d' : mapManager.getParticipantColor?.(participantId);
            if (mapManager.accuracyCircles?.[participantId]) {
                mapManager.accuracyCircles[participantId].setStyle?.({
                    color,
                    fillColor: color,
                    fillOpacity: 0.1,
                    opacity: 0.3,
                    weight: 2
                });
            }
        });
    }

    // ============================================================
    // 参加者状態検出
    // ============================================================

    detectStateChanges(newLocations) {
        if (typeof state === 'undefined' || state.isLeaving || state.sessionExpired) return;
        if (!Array.isArray(newLocations)) return;

        const currentState = new Map();
        const myId = state.participantId || window.djangoData?.participantId;
        const now = Date.now();

        // 現在の状態をマップに格納
        newLocations.forEach(location => {
            if (!location?.participant_id) return;
            currentState.set(location.participant_id, this._createParticipantState(location));
        });

        // 退出した参加者を検出
        state.previousParticipantsState?.forEach((previous, participant_id) => {
            if (participant_id === myId) return;
            if (!currentState.has(participant_id)) {
                this._notifyParticipantLeft(participant_id, previous, now);
            }
        });

        // 新規参加と状態変化を検出
        currentState.forEach((current, participant_id) => {
            if (participant_id === myId) return;
            const previous = state.previousParticipantsState?.get(participant_id);
            
            if (!previous) {
                this._notifyParticipantJoined(participant_id, current, now);
            } else {
                this._notifySharingStateChange(participant_id, previous, current, now);
            }
        });

        state.previousParticipantsState = new Map(currentState);
    }

    // ============================================================
    // セッション・認証ハンドラ
    // ============================================================

    handleParticipantConfirmed(data) {
        if (!data?.participant_id || typeof state === 'undefined') return;

        // participant_idを常に更新
        state.participantId = data.participant_id;
        state.sessionReady = true;
        
        // 接続ローディングを非表示
        if (typeof hideConnectionLoading === 'function') {
            hideConnectionLoading();
        }
        
        // persistentParticipantIdも保存
        this._safeCall(() => {
            state._safeLocalStorageSetItem('persistent_participant_id', state.persistentParticipantId);
            state._safeLocalStorageSetItem(`last_participant_id_${state.sessionId}`, data.participant_id);
        });

        try {
            if (data.is_existing && data.participant_name) {
                this._handleExistingParticipant(data);
            }
            
            // 参加者データの即座リクエスト（既存参加者の場合）
            if (data.is_existing) {
                this._requestSyncStatus(data);
            }
            
            // 参加確認後に位置情報を再リクエスト
            this._requestLocationsAfterConfirm();
            
            // FCMトークンを再登録
            this._reregisterFCMToken();
            
        } catch (e) {
            console.warn(e);
        }
    }

    // ============================================================
    // チャット関連ハンドラ
    // ============================================================

    /**
     * 未読クリア処理
     * @private
     */
    _handleUnreadCleared(data) {
        if (typeof chatManager === 'undefined') return;
        const clearedSenderId = data?.cleared_sender_id;
        if (!clearedSenderId) return;

        // DM 未読のみクリア
        if (chatManager.unreadCounts?.individual?.[clearedSenderId] != null) {
            delete chatManager.unreadCounts.individual[clearedSenderId];
        }

        // DM メッセージのローカル既読フラグを更新
        const dmArr = chatManager.messages?.individual?.[clearedSenderId];
        if (Array.isArray(dmArr)) {
            dmArr.forEach(msg => { msg.is_read = true; });
        }

        // バッジ更新
        this._safeCall(() => chatManager.updateBadge?.());

        // 参加者リスト表示中なら更新
        this._safeCall(() => {
            if (chatManager.chatModal?.style.display !== 'none' &&
                document.getElementById('participants-screen')?.classList.contains('active')) {
                chatManager.updateParticipantsList?.();
            }
        });

        // 個別チャット画面を開いている場合のみ再描画
        this._safeCall(() => {
            const activeIndividualChat = document
                .getElementById('individual-chat-screen')
                ?.classList.contains('active');
            if (activeIndividualChat && chatManager.currentChatTarget === clearedSenderId) {
                chatManager.renderIndividualMessages?.(clearedSenderId);
            }
        });
    }

    /**
     * グループチャットにシステムメッセージを追加
     */
    addSystemMessageToGroupChat(text, type) {
        const systemMessage = {
            type: 'system',
            text: text,
            timestamp: new Date().toISOString(),
            system_type: type
        };

        if (!window.chatManager) return;

        this._safeCall(() => {
            chatManager.messages = chatManager.messages || {};
            chatManager.messages.group = chatManager.messages.group || [];
            chatManager.messages.group.push(systemMessage);
        });

        // グループチャットが開いている場合は即座に表示
        this._safeCall(() => {
            const groupChatScreen = document.getElementById('group-chat-screen');
            if (groupChatScreen?.classList.contains('active')) {
                const container = document.getElementById('group-messages');
                if (container) {
                    const wasScrolledToBottom = chatManager.isScrolledToBottom?.(container);

                    const systemDiv = document.createElement('div');
                    systemDiv.className = 'system-message';
                    systemDiv.textContent = text;
                    container.appendChild(systemDiv);

                    if (wasScrolledToBottom) {
                        container.scrollTop = container.scrollHeight;
                    }
                }
            }
        });
    }

    // ============================================================
    // その他のハンドラ
    // ============================================================

    /**
     * @private
     */
    _handleSessionExpired(data) {
        const reason = data.reason || 'expired';
        if (window.sessionManager?.handleExpired) {
            sessionManager.handleExpired(reason);
        }
    }

    /**
     * @private
     */
    _handleNameUpdateResponse(data) {
        const success = !!data?.success;

        if (success) {
            if (ui?.elements?.participantName) {
                ui.elements.participantName.classList.remove('is-invalid');
                ui.elements.participantName.classList.add('is-valid');
                setTimeout(() => {
                    this._safeCall(() => ui.elements.participantName.classList.remove('is-valid'));
                }, 2000);
            }

            if (data.show_notification) {
                const name = (data.participant_name || '').substring(0, 20);
                ui?.showNotification?.(`名前を「${name}」に更新しました`, 'success', 'fas fa-user-check');
            }
        } else {
            const errMsg = data?.error || '名前の更新に失敗しました';
            console.warn(`名前更新失敗: ${errMsg}`);

            if (ui?.elements?.participantName) {
                ui.elements.participantName.classList.add('is-invalid');
                this._safeCall(() => {
                    eventHandlerManager?.showNameDuplicateWarning?.(
                        ui.elements.participantName,
                        data?.attempted_name || '名前'
                    );
                });
            }

            ui?.showNotification?.(errMsg, 'error', 'fas fa-user-times');

            if (data?.current_name && ui?.elements?.participantName) {
                ui.elements.participantName.value = data.current_name;
            }
        }
    }

    /**
     * @private
     */
    _handleRemoveDirectionIndicator(data) {
        const participantId = data?.participant_id;
        if (!participantId || typeof mapManager === 'undefined') return;

        // 方向指示を削除
        this._safeCall(() => {
            if (mapManager.directionIndicators?.[participantId]) {
                if (mapManager.map?.hasLayer(mapManager.directionIndicators[participantId])) {
                    mapManager.map.removeLayer(mapManager.directionIndicators[participantId]);
                }
                delete mapManager.directionIndicators[participantId];
            }
        });

        // 移動アニメを停止
        this._safeCall(() => {
            if (mapManager.movementTrackers?.[participantId]) {
                const tracker = mapManager.movementTrackers[participantId];
                if (tracker.animationId) cancelAnimationFrame(tracker.animationId);
                delete mapManager.movementTrackers[participantId];
            }
        });
    }

    /**
     * @private
     */
    _handleNotification(data) {
        if (!data) return;
        if (data.exclude_self && data.participant_id === state?.participantId) return;
        ui?.showNotification?.(data.message, data.notification_type, data.icon);
    }

    /**
     * @private
     */
    _handleError(data) {
        const msg = data?.message || '';
        if (msg.includes?.('期限切れ')) {
            this._safeCall(() => sessionManager?.handleExpired?.());
        }
    }

    /**
     * @private
     */
    _handlePong(_data) {
        this._safeCall(() => {
            if (ui?.elements?.lastCommunication) {
                ui.elements.lastCommunication.textContent = new Date().toLocaleTimeString() + ' (pong)';
            }
        });
    }

    // ============================================================
    // ヘルパーメソッド
    // ============================================================

    /**
     * 安全な関数呼び出し
     * @private
     */
    _safeCall(fn) {
        try { fn(); } catch (e) { console.warn(e); }
    }

    /**
     * デバウンス付き通知チェック
     * @private
     */
    _canNotify(key) {
        const now = Date.now();
        const lastNotify = this._lastNotificationTime.get(key) || 0;
        if (now - lastNotify < MESSAGE_HANDLER_CONFIG.NOTIFICATION_DEBOUNCE_MS) return false;
        this._lastNotificationTime.set(key, now);
        return true;
    }

    /**
     * 参加者状態オブジェクトを生成
     * @private
     */
    _createParticipantState(location) {
        const hasValidLocation =
            location.latitude !== null && location.longitude !== null &&
            location.latitude !== 999.0 && location.longitude !== 999.0;

        return {
            name: (location.participant_name || `参加者${String(location.participant_id).substring(0, 4)}`).substring(0, 30),
            status: location.status,
            is_background: location.is_background,
            is_online: location.is_online,
            hasValidLocation
        };
    }

    /**
     * previousParticipantsStateの初期化
     * @private
     */
    _initPreviousParticipantsState(processedLocations) {
        if (state.previousParticipantsState?.size > 0) return;
        
        if (!state.previousParticipantsState) {
            state.previousParticipantsState = new Map();
        }
        
        processedLocations.forEach(location => {
            if (!location?.participant_id) return;
            state.previousParticipantsState.set(
                location.participant_id,
                this._createParticipantState(location)
            );
        });
    }

    /**
     * グループチャットヘッダーを更新
     * @private
     */
    _updateGroupChatHeader() {
        if (typeof state === 'undefined') return;

        const groupChatScreen = document.getElementById('group-chat-screen');
        if (groupChatScreen?.classList.contains('active')) {
            const activeParticipants = (state.participantsData || []).filter(p => p.is_online).length;
            const groupHeader = document.querySelector('#group-chat-screen .chat-header h5');
            if (groupHeader) {
                groupHeader.innerHTML = `<i class="fas fa-users"></i> グループチャット (${activeParticipants}人)`;
            }
        }
    }

    /**
     * バックグラウンド状態を更新
     * @private
     */
    _updateBackgroundState(participantData, previousParticipant) {
        if (typeof participantData.is_background === 'undefined') return;
        if (typeof mapManager === 'undefined' || !mapManager.updateParticipantCircleAnimation) return;
        
        if (previousParticipant && previousParticipant.is_background !== participantData.is_background) {
            mapManager.updateParticipantCircleAnimation(
                participantData.participant_id,
                participantData.is_background
            );
        }
    }

    /**
     * 参加者データを更新/追加
     * @private
     */
    _updateParticipantData(participantData, isOwnUpdate) {
        const existingIndex = state.participantsData.findIndex(
            p => p.participant_id === participantData.participant_id
        );
        
        if (existingIndex !== -1) {
            state.participantsData[existingIndex] = participantData;
        } else if (!isOwnUpdate) {
            state.participantsData.push(participantData);
        } else {
            const myIndex = state.participantsData.findIndex(p => p.participant_id === state.participantId);
            if (myIndex !== -1) {
                state.participantsData[myIndex] = participantData;
            } else {
                state.participantsData.push(participantData);
            }
        }
    }

    /**
     * 滞在時間マーカーを更新
     * @private
     */
    _updateStayTimeMarker(participantData) {
        if (typeof participantData.stay_minutes === 'undefined') return;
        if (typeof mapManager === 'undefined') return;

        this._safeCall(() => {
            const marker = mapManager.markers?.[participantData.participant_id];
            if (!marker) return;

            const color = mapManager.getParticipantColor?.(participantData.participant_id);
            const name = (participantData.participant_name || `参加者${participantData.participant_id.substring(0, 4)}`).substring(0, 30);

            marker.setIcon(mapManager.createCustomMarker(
                name, color,
                participantData.is_background || false,
                participantData.stay_minutes,
                false, 1, 0,
                !participantData.is_online,
                0, false
            ));

            const popup = marker.getPopup?.();
            if (popup?.isOpen?.()) {
                const newPopupContent = mapManager.createPopupContent?.(
                    participantData, name, color,
                    participantData.stay_minutes,
                    participantData.is_background || false,
                    false, 1, 0, false
                );
                if (newPopupContent) popup.setContent(newPopupContent);
            }
        });
    }

    /**
     * 自分の位置にフォーカス
     * @private
     */
    _focusOnOwnPosition(participantData) {
        if (typeof mapManager === 'undefined') return;

        this._safeCall(() => {
            const clusterInfo = mapManager.getCurrentClusterInfo?.(participantData.participant_id);
            if (clusterInfo) {
                const sortedParticipants = [...clusterInfo.participants].sort((a, b) =>
                    a.participant_id.localeCompare(b.participant_id)
                );
                const participantIndex = sortedParticipants.findIndex(p =>
                    p.participant_id === participantData.participant_id
                );
                if (participantIndex !== -1) {
                    const angle = (2 * Math.PI * participantIndex) / sortedParticipants.length;
                    const radius = CONFIG?.CLUSTER_OFFSET_RADIUS || 10;
                    const clusterLat = clusterInfo.clusterCenter.lat + (radius * 0.00001) * Math.cos(angle);
                    const clusterLng = clusterInfo.clusterCenter.lng + (radius * 0.00001) * Math.sin(angle);
                    mapManager.focusOnPosition?.(clusterLat, clusterLng);
                }
            } else {
                mapManager.focusOnPosition?.(participantData.latitude, participantData.longitude);
            }
        });
    }

    /**
     * バックグラウンドからの復帰時に自動既読を送信
     * @private
     */
    _triggerAutoReadOnResume() {
        this._safeCall(() => {
            if (typeof chatManager?.maybeAutoReadOnResume === 'function') {
                chatManager.maybeAutoReadOnResume();
            } else {
                const groupOpen = document.getElementById('group-chat-screen')?.classList.contains('active');
                const indivOpen = document.getElementById('individual-chat-screen')?.classList.contains('active');
                if (groupOpen) {
                    chatManager?.markAsReadImmediately?.('group');
                } else if (indivOpen && chatManager?.currentChatTarget) {
                    chatManager?.markAsReadImmediately?.('individual', chatManager.currentChatTarget);
                }
            }
        });
    }

    /**
     * 退出通知
     * @private
     */
    _notifyParticipantLeft(participant_id, previous, now) {
        if (!this._canNotify(`${participant_id}_leave`)) return;

        if (window.notificationManager) {
            notificationManager.showNotification({
                title: '参加者が退出しました',
                body: `${String(previous.name).substring(0, 30)}が退出しました`,
                type: 'warning',
                duration: 4000,
                vibrate: [100, 50, 100]
            });
        }

        this._safeCall(() => {
            if (mapManager?.markers?.[participant_id]) {
                mapManager.removeMarker?.(participant_id);
            }
        });

        this.addSystemMessageToGroupChat(
            `${String(previous.name).substring(0, 30)}が退出しました`,
            'leave'
        );
        this._updateGroupChatHeader();
    }

    /**
     * 参加通知
     * @private
     */
    _notifyParticipantJoined(participant_id, current, now) {
        if (!this._canNotify(`${participant_id}_join`)) return;

        if (window.notificationManager) {
            notificationManager.showNotification({
                title: '新しい参加者',
                body: `${current.name.substring(0, 30)}が参加しました`,
                type: 'success',
                duration: 4000,
                vibrate: [200, 100, 200]
            });
        }

        this.addSystemMessageToGroupChat(
            `${current.name.substring(0, 30)}が参加しました`,
            'join'
        );
        this._updateGroupChatHeader();
    }

    /**
     * 共有状態変化通知
     * @private
     */
    _notifySharingStateChange(participant_id, previous, current, now) {
        // マップ上で可視（sharing かつ 有効な位置情報あり）かどうか
        const wasVisibleOnMap = previous.status === 'sharing' && previous.hasValidLocation;
        const isVisibleOnMap = current.status === 'sharing' && current.hasValidLocation;

        // 共有開始通知 - マップ上でマーカーが表示されるタイミングで通知
        if (!wasVisibleOnMap && isVisibleOnMap) {
            if (!this._canNotify(`${participant_id}_sharing_start`)) return;
            if (window.notificationManager) {
                notificationManager.showNotification({
                    title: '位置共有開始',
                    body: `${current.name.substring(0, 30)}が位置情報を共有しました`,
                    type: 'info',
                    duration: 3000,
                    vibrate: [100]
                });
            }
        // 共有停止通知 - マップ上からマーカーが消えるタイミングで通知
        } else if (wasVisibleOnMap && !isVisibleOnMap) {
            if (!this._canNotify(`${participant_id}_sharing_stop`)) return;
            if (window.notificationManager) {
                notificationManager.showNotification({
                    title: '位置共有停止',
                    body: `${current.name.substring(0, 30)}が共有を停止しました`,
                    type: 'warning',
                    duration: 3000,
                    vibrate: [100]
                });
            }
        }
    }

    /**
     * 既存参加者の復帰処理
     * @private
     */
    _handleExistingParticipant(data) {
        if (ui?.elements?.participantName) {
            ui.elements.participantName.value = data.participant_name;
        }
        
        // 共有状態を即座に反映
        if (data.restore_sharing || data.restore_status === 'sharing') {
            this._handleSharingRestore(data);
        }
        
        // セッション復帰通知
        if (window.notificationManager) {
            notificationManager.showNotification({
                title: 'セッションに復帰しました',
                body: '前回の状態から継続します',
                type: 'success',
                duration: 4000,
                vibrate: [200, 100, 200]
            });
        }
    }

    /**
     * 共有状態の復元処理
     * @private
     */
    _handleSharingRestore(data) {
        // 直近に共有停止していないかチェック（競合防止）
        const stopKey = `stop_sharing_${state.sessionId}_${state.participantId}`;
        let recentlyStopped = false;
        
        try {
            const stopTime = parseInt(localStorage.getItem(stopKey) || '0', 10);
            recentlyStopped = (Date.now() - stopTime) < 5000;
        } catch (e) {
            console.warn('[JOIN] Failed to check stop flag:', e);
        }
        
        if (recentlyStopped) {
            console.log('[JOIN] Ignoring restore_sharing due to recent stop_sharing');
            this._safeCall(() => localStorage.removeItem(stopKey));
            
            // サーバーに状態を再同期（waitingとして）
            setTimeout(() => {
                if (wsManager?.websocket?.readyState === WebSocket.OPEN) {
                    wsManager.send({
                        type: 'sync_status',
                        participant_id: state.participantId,
                        participant_name: state.getParticipantName?.(),
                        is_sharing: false,
                        status: 'waiting',
                        force_update: true,
                        timestamp: new Date().toISOString()
                    });
                }
            }, 100);
        } else {
            // 通常の共有復元処理
            state.isSharing = true;
            ui?.updateSharingButton?.();
            
            if (data.restore_status === 'sharing') {
                if (window.notificationManager) {
                    notificationManager.showNotification({
                        title: '共有状態を復元しました',
                        body: '位置情報の共有が再開されました',
                        type: 'info',
                        duration: 4000,
                        vibrate: [200, 100, 200]
                    });
                }
                
                if (!locationManager.watchId) {
                    setTimeout(() => {
                        locationManager.startSharing({ isRestore: true });
                    }, 500);
                }
            }
        }
    }

    /**
     * 状態同期リクエスト
     * @private
     */
    _requestSyncStatus(data) {
        setTimeout(() => {
            if (wsManager?.websocket?.readyState === WebSocket.OPEN) {
                wsManager.send({
                    type: 'sync_status',
                    participant_id: state.participantId,
                    participant_name: data.participant_name,
                    is_sharing: data.restore_sharing || data.restore_status === 'sharing',
                    status: data.restore_status || 'waiting',
                    request_locations: true,
                    timestamp: new Date().toISOString()
                });
            }
        }, 100);
    }

    /**
     * 参加確認後に位置情報をリクエスト
     * @private
     */
    _requestLocationsAfterConfirm() {
        setTimeout(() => {
            if (wsManager?.websocket?.readyState === WebSocket.OPEN) {
                console.log('[WS] participant_confirmed後に位置情報リクエスト');
                wsManager.send({
                    type: 'request_locations',
                    participant_id: state.participantId
                });
            }
        }, 300);
    }

    /**
     * FCMトークンを再登録
     * @private
     */
    _reregisterFCMToken() {
        if (!window.notificationManager?.fcmToken) return;
        
        setTimeout(async () => {
            try {
                const sent = await notificationManager.sendFCMTokenToServer(notificationManager.fcmToken);
                if (sent) {
                    console.log('[FCM] Token re-registered for new session');
                }
            } catch (e) {
                console.warn('[FCM] Token re-registration failed:', e);
            }
        }, 500);
    }
}

// =============================================================================
// MessageQueue - メッセージキュー・バッチ処理
// =============================================================================
class MessageQueue {
    constructor(messageHandler) {
        this.queue = [];
        this.processing = false;
        this.messageHandler = messageHandler;
        
        // ★ 高頻度メッセージの間引き設定
        this.locationUpdateThrottle = 100;  // 100ms間隔に間引き
        this.lastLocationUpdate = 0;
        this.pendingLocationUpdate = null;
        
        // ★ バッチ処理設定
        this.batchSize = 10;  // 一度に処理する最大メッセージ数
        this.batchDelay = 16; // 約60fps相当（16ms）
    }
    
    async addMessage(message) {
        // ★ location_update は間引き処理
        if (message.type === 'location_update') {
            const now = Date.now();
            if (now - this.lastLocationUpdate < this.locationUpdateThrottle) {
                // 保留して次回処理
                this.pendingLocationUpdate = message;
                return;
            }
            this.lastLocationUpdate = now;
            this.pendingLocationUpdate = null;
        }
        
        // ★ チャットメッセージは優先処理（キューの先頭に）
        if (message.type === 'chat_message') {
            this.queue.unshift(message);
        } else {
            this.queue.push(message);
        }
        
        // ★ ソートを削除 - サーバーからの順序を信頼
        // 以前: this.queue.sort(...) ← 毎回O(n log n)で重かった
        
        this.scheduleProcessing();
    }
    
    scheduleProcessing() {
        if (this.processing) return;
        
        // requestAnimationFrame で次のフレームで処理
        if (typeof requestAnimationFrame !== 'undefined') {
            requestAnimationFrame(() => this.processQueue());
        } else {
            setTimeout(() => this.processQueue(), this.batchDelay);
        }
    }
    
    async processQueue() {
        if (this.processing || this.queue.length === 0) return;
        this.processing = true;
        
        // ★ バッチ処理：一度に複数メッセージを処理
        const batch = this.queue.splice(0, this.batchSize);
        
        // 保留中のlocation_updateがあれば追加
        if (this.pendingLocationUpdate && !batch.some(m => m.type === 'location_update')) {
            batch.push(this.pendingLocationUpdate);
            this.pendingLocationUpdate = null;
        }
        
        // ★ 同じタイプのメッセージをグループ化して効率化
        const locationUpdates = batch.filter(m => m.type === 'location_update');
        const otherMessages = batch.filter(m => m.type !== 'location_update');
        
        try {
            // チャットなど重要なメッセージを先に処理
            for (const message of otherMessages) {
                try {
                    await this.messageHandler(message);
                } catch (error) {
                    console.error('メッセージ処理エラー:', error, message?.type);
                }
            }
            
            // location_updateは最新のものだけ処理
            if (locationUpdates.length > 0) {
                const latestLocation = locationUpdates[locationUpdates.length - 1];
                try {
                    await this.messageHandler(latestLocation);
                } catch (error) {
                    console.error('位置更新処理エラー:', error);
                }
            }
        } finally {
            this.processing = false;
        }
        
        // まだキューにメッセージがあれば次のバッチを処理
        if (this.queue.length > 0) {
            this.scheduleProcessing();
        }
    }
    
    clear() {
        // ★ BUG-WS-008 FIX: 重要なメッセージを保存
        const importantMessages = this.queue.filter(m => 
            m.type === 'chat_message' || 
            m.type === 'participant_confirmed' ||
            m.type === 'session_expired' ||
            m.type === 'leave_confirmed'
        );
        
        this.queue = [];
        this.pendingLocationUpdate = null;
        
        // 処理中フラグは維持（処理完了を待つ）
        // this.processing = false; ← 削除
        
        // 重要なメッセージを復元
        if (importantMessages.length > 0) {
            console.log(`[MessageQueue] Preserved ${importantMessages.length} important message(s)`);
            this.queue = importantMessages;
            // 処理が終わったらスケジュール
            if (!this.processing) {
                this.scheduleProcessing();
            }
        }
    }
    
    // ★ BUG-WS-008 FIX: 強制クリア（完全にキューを空にする）
    forceClear() {
        this.queue = [];
        this.processing = false;
        this.pendingLocationUpdate = null;
    }
    
    // デバッグ用：キューの状態を取得
    getStats() {
        return {
            queueLength: this.queue.length,
            isProcessing: this.processing,
            hasPendingLocation: !!this.pendingLocationUpdate
        };
    }
}

// =============================================================================
// LocationManager - 位置情報管理
// =============================================================================
class LocationManager {
    // ========================================
    // 初期化
    // ========================================
    
    constructor() {
        this.watchId = null;
        this.locationInterval = null;
        this.backgroundLocationUpdate = null;
        this.forcedUpdateTimeout = null;
        this.initialPositionTimeout = null;

        // === 共有開始時刻（速度表示の安定化用） ===
        this.sharingStartTime = null;
        this.SPEED_DISPLAY_DELAY_MS = 3000; // 共有開始後3秒間は速度を非表示
        
        // === 共有開始通知フラグ（マーカー表示後に通知） ===
        this.sharingNotificationShown = false;
        
        // === マーカー表示待ちフラグ（ローディング表示用） ===
        this.waitingForMarker = false;
        
        // === 共有開始処理中フラグ（停止操作のブロック用） ===
        this.isStartingShare = false;

        // === 方位・速度 ===
        this.stableBearing = null; // 基本方位（内部用）
        this.smoothedBearing = null; // 表示用の平滑化方位
        this.smoothedSpeed = 0; // 直近点からの速度

        // アウトライヤ制御用
        this._pendingBearingOutlier = null; // {bearing, firstSeenAt}
        this._lastBearingUpdateAt = 0;

        // 滞在時間追跡
        this.stayTracker = {
            basePosition: null,
            stayStartTime: null,
            lastResetNotifiedAt: null,
        };

        // 更新設定（コメント整備）
        this.UPDATE_CONFIG = {
            MOVEMENT_THRESHOLD: 3, // 3m以上で送信（既存互換）
            MOVEMENT_THRESHOLD_SEND: 3, // 送信判定：3m
            MOVEMENT_THRESHOLD_DISPLAY: 1, // マーカー表示更新閾値
            MIN_INTERVAL: 500, // 最小0.5秒間隔
            MAX_INTERVAL: 5000, // 最大5秒間隔
            STATIONARY_SPEED_THRESHOLD: 0.6, // m/s 未満を静止とみなす
            STATIONARY_TIME_MS: 3000, // 静止状態判定時間
            MOVEMENT_PERSIST_TIME_MS: 2000, // 移動状態維持時間
            STAY_RESET_DISTANCE: 30, // stay判定リセット距離（m）
            STAY_RESET_COOLDOWN_MS: 10000, // stay reset通知の最短間隔
            POSITION_BUFFER_SIZE: 5, // 位置履歴（増やして安定化）
            MIN_ACCEPTABLE_ACCURACY: 0, // 0ならaccuracy無視

            // --- 方位安定化パラメータ ---
            MIN_DIST_FOR_BEARING: 2, // 角度算出に必要な最小移動量(m)
            ALPHA_BEARING_EMA: 0.25, // 方位の指数移動平均の係数
            OUTLIER_DEG: 60, // これ以上の急な方位差は一旦疑う
            OUTLIER_CONFIRM_MS: 800, // 継続したら採用
            MAX_TURN_RATE_DEG_PER_S: 90, // 1秒あたりの最大回頭角
            LONG_BASE_WEIGHT: 0.4, // 古→新ベクトル（長基線）の寄与
        };

        // 位置履歴バッファ
        this.positionBuffer = [];

        // 最後の有意な移動時刻（表示制御で使用）
        this.lastSignificantMovement = null;

        // 表示用フラグ
        this.displayMoving = false;
        this.displayMovingSince = null;

        // 停止処理中フラグ
        this.isStopping = false;

        // watchPosition成功フラグ
        this.watchSuccessful = false;

        // 小さな定数群（既存維持）
        this.CONST = {
            DIRECTION_IND_MIN_MS: 2000,
            STOP_DIRECTION_HIDE_DELAY_MS: 5000
        };
    }

    // ========================================
    // ユーティリティ
    // ========================================
    
    _canUseGeolocation() {
        try {
            return typeof navigator !== 'undefined' && !!navigator.geolocation;
        } catch {
            return false;
        }
    }
    _clearTimeoutSafe(idKey) {
        if (this[idKey]) {
            clearTimeout(this[idKey]);
            this[idKey] = null;
        }
    }
    _clearIntervalSafe(idKey) {
        if (this[idKey]) {
            clearInterval(this[idKey]);
            this[idKey] = null;
        }
    }

    // --- 角度計算 ---
    _normDeg(a) {
        a %= 360;
        return a < 0 ? a + 360 : a;
    }
    _angleDiff(a, b) { // returns signed shortest diff in [-180,180]
        let d = (a - b + 540) % 360 - 180;
        return d;
    }
    _angleEMA(prev, next, alpha) {
        if (prev === null || prev === undefined) return this._normDeg(next);
        const diff = this._angleDiff(next, prev);
        return this._normDeg(prev + alpha * diff);
    }
    _angleBlend(a, b, wB = 0.5) {
        // 円周平均: ベクトル合成
        const ra = a * Math.PI / 180,
            rb = b * Math.PI / 180;
        const x = (1 - wB) * Math.cos(ra) + wB * Math.cos(rb);
        const y = (1 - wB) * Math.sin(ra) + wB * Math.sin(rb);
        const deg = Math.atan2(y, x) * 180 / Math.PI;
        return this._normDeg(deg);
    }
    _clampTurnRate(prev, next, dtSec, maxRateDegPerS) {
        if (prev === null || prev === undefined) return next;
        const maxDelta = Math.max(0, maxRateDegPerS) * (dtSec || 0);
        const diff = this._angleDiff(next, prev);
        const clamped = Math.abs(diff) > maxDelta ? prev + Math.sign(diff) * maxDelta : next;
        return this._normDeg(clamped);
    }

    // ========================================
    // 共有制御
    // ========================================

startSharing(startOptions = {}) {
    const { isRestore = false } = startOptions;
    
    // ★ 共有停止フラグをクリア（リロード時の競合防止）
    try {
        const stopKey = `stop_sharing_${state.sessionId}_${state.participantId}`;
        localStorage.removeItem(stopKey);
    } catch {}
    
    // 復元時以外はチェックを実行
    if (!isRestore) {
        // WebSocket接続チェック
        if (!wsManager?.checkConnectionForAction?.('位置共有開始', true)) {
            return;
        }
        
        // セッション操作可能状態のチェック
        if (!state?.sessionReady) {
            if (window.notificationManager) {
                notificationManager.showNotification({
                    title: '共有開始ができません',
                    body: 'セッションへの接続が完了するまでお待ちください',
                    type: 'warning',
                    duration: 3000,
                    vibrate: [100]
                });
            }
            console.warn('[startSharing] Session not ready yet');
            return;
        }
    }

    if (this.isStopping) {
        if (window.notificationManager) {
            notificationManager.showNotification({
                title: '処理中です',
                body: 'しばらくお待ちください',
                type: 'warning',
                duration: 3000
            });
        }
        return;
    }

    if (state.isSharing && this.watchId) {
        return;
    }

    if (!this._canUseGeolocation()) {
        try {
            ui?.updateStatus?.('location', 'error', 'このブラウザでは位置情報がサポートされていません');
        } catch {}
        return;
    }

    const wasSharing = state.isSharing;
    state.isSharing = true;
    state.lastSentPosition = null;
    state.lastSentTime = 0;

    // 共有開始時刻を記録（速度表示の安定化用）
    this.sharingStartTime = Date.now();
    
    // 共有開始処理中フラグをセット
    this.isStartingShare = true;
    
    // マーカー表示待ちフラグをセット（ローディング表示用）
    // ただし、既に自分のマーカーが存在する場合（復元時など）はスキップ
    const alreadyHasMarker = mapManager?.markers?.[state.participantId];
    if (!alreadyHasMarker) {
        this.waitingForMarker = true;
        this.showMarkerLoadingIndicator();
    } else {
        // 既にマーカーがある場合は共有開始処理を即完了扱い
        this.isStartingShare = false;
    }

    this._clearTimeoutSafe('forcedUpdateTimeout');

    // 共有開始時に速度履歴をクリア（GPS安定化のため）
    if (mapManager?.speedHistory && state.participantId) {
        mapManager.speedHistory[state.participantId] = [];
    }
    if (mapManager?.positionHistory && state.participantId) {
        mapManager.positionHistory[state.participantId] = [];
    }

    try {
        ui?.updateStatus?.('location', 'waiting', '位置情報を取得中...');
        ui?.updateSharingButton?.();
    } catch {}

    if (state.participantId && wsManager?.websocket?.readyState === WebSocket.OPEN) {
        wsManager.send({
            type: 'sync_status',
            participant_id: state.participantId,
            participant_name: state.getParticipantName?.(),
            is_sharing: true,
            status: 'sharing',
            force_update: true,
            timestamp: new Date().toISOString()
        });
    }

    const options = {
        enableHighAccuracy: true,
        timeout: (typeof CONFIG !== 'undefined' && CONFIG?.LOCATION_TIMEOUT) ? CONFIG.LOCATION_TIMEOUT : 10000,
        maximumAge: 2000
    };

    navigator.geolocation.getCurrentPosition(
        (position) => {
            this.handleInitialPosition(position);
            // 通知はマーカーが表示されてから表示する（mapManager.updateLocation内で処理）
        },
        (error) => {
            if (error.code === 1) {
                try {
                    ui?.updateStatus?.('location', 'error', '位置情報の利用が拒否されました');
                    state.isSharing = false;
                    ui?.updateSharingButton?.();
                    this.showLocationPermissionHint();
                    
                    // エラー通知
                    if (window.notificationManager) {
                        notificationManager.showNotification({
                            title: '位置情報が拒否されました',
                            body: 'ブラウザの設定を確認してください',
                            type: 'error',
                            duration: 5000
                        });
                    }
                } catch {}
            } else {
                state.isSharing = wasSharing;
                ui?.updateSharingButton?.();
                this.handleLocationError(error);
            }
        },
        options
    );
}

stopSharing() {
    // WebSocket接続チェック
    if (!wsManager?.checkConnectionForAction?.('位置共有停止', true)) {
        return;
    }
    
    // セッション操作可能状態のチェック
    if (!state?.sessionReady) {
        if (window.notificationManager) {
            notificationManager.showNotification({
                title: '共有停止ができません',
                body: 'セッションへの接続が完了するまでお待ちください',
                type: 'warning',
                duration: 3000,
                vibrate: [100]
            });
        }
        console.warn('[stopSharing] Session not ready yet');
        return;
    }
    
    // 共有開始処理中の場合はキャンセル処理を行う
    const isCancelling = this.isStartingShare;
    if (isCancelling) {
        console.log('[stopSharing] Cancelling share start in progress');
    }

    if (this.isStopping) return;
    this.isStopping = true;
    
    // 先にサーバーへ送信を試行（状態変更前）
    const stopSharingData = {
        type: 'stop_sharing',
        participant_id: state.participantId,
        participant_name: state.getParticipantName?.(),
        is_background: state.isInBackground,
        clear_location: true,
        remove_marker: true,
        remove_direction_indicator: true,
        clear_stay_time: true,
        is_cancel: isCancelling,  // キャンセルフラグを追加
        timestamp: new Date().toISOString()
    };
    
    // 送信を試行
    let sendSuccess = false;
    try {
        // 送信直前に再度接続状態を確認
        if (wsManager?.websocket?.readyState === WebSocket.OPEN) {
            sendSuccess = wsManager.send(stopSharingData);
        }
    } catch (e) {
        console.error('stopSharing send error:', e);
        sendSuccess = false;
    }
    
    // 送信失敗時はロールバック
    if (!sendSuccess) {
        this.isStopping = false;
        
        if (window.notificationManager) {
            notificationManager.showNotification({
                title: isCancelling ? 'キャンセルに失敗しました' : '共有停止に失敗しました',
                body: '接続を確認して再度お試しください',
                type: 'error',
                duration: 4000,
                vibrate: [200, 100, 200]
            });
        }
        
        console.warn('[stopSharing] Failed to send stop_sharing message');
        return;
    }
    
    // キャンセルの場合は専用の通知を表示
    if (isCancelling) {
        if (window.notificationManager) {
            notificationManager.showNotification({
                title: 'キャンセルしました',
                body: '位置情報の共有開始をキャンセルしました',
                type: 'info',
                duration: 3000,
                vibrate: [100]
            });
        }
        console.log('[stopSharing] Share start cancelled successfully');
    }
    
    // 送信成功後にローカル状態を更新
    state.isSharing = false;

    // ★ 共有停止をlocalStorageに記録（リロード時の競合防止）
    try {
        const stopKey = `stop_sharing_${state.sessionId}_${state.participantId}`;
        localStorage.setItem(stopKey, Date.now().toString());
    } catch (e) {
        console.warn('[stopSharing] Failed to save stop flag:', e);
    }

    // 共有開始時刻をリセット
    this.sharingStartTime = null;
    
    // 共有開始通知フラグをリセット
    this.sharingNotificationShown = false;
    
    // マーカー表示待ちフラグをリセット
    this.waitingForMarker = false;
    this.isStartingShare = false;
    this.hideMarkerLoadingIndicator();

    this._clearTimeoutSafe('initialPositionTimeout');
    this._clearIntervalSafe('locationInterval');
    this._clearTimeoutSafe('forcedUpdateTimeout');

    if (this.watchId) {
        try {
            navigator.geolocation.clearWatch(this.watchId);
        } catch {}
        this.watchId = null;
    }

    this.stayTracker = {
        basePosition: null,
        stayStartTime: null,
        lastResetNotifiedAt: null
    };

    state.lastSentPosition = null;
    
    // 天気情報マネージャーに通知
    if (window.weatherManager) {
        weatherManager.onLocationSharingStopped();
    }

    try {
        if (mapManager?.directionIndicators?.[state.participantId]) {
            if (mapManager.map?.hasLayer(mapManager.directionIndicators[state.participantId])) {
                mapManager.map.removeLayer(mapManager.directionIndicators[state.participantId]);
            }
            delete mapManager.directionIndicators[state.participantId];
        }
    } catch {}

    try {
        if (mapManager?.movementTrackers?.[state.participantId]) {
            const tr = mapManager.movementTrackers[state.participantId];
            if (tr.animationId) cancelAnimationFrame(tr.animationId);
            delete mapManager.movementTrackers[state.participantId];
        }
    } catch {}

    try {
        if (mapManager?.movementStopTimers?.[state.participantId]) {
            delete mapManager.movementStopTimers[state.participantId];
        }
    } catch {}

    // マーカー削除を確実に実行
    this._ensureMarkerRemoved();

    try {
        state.participantsData = (state.participantsData || []).map(p => {
            if (p.participant_id === state.participantId) {
                return {
                    ...p,
                    latitude: null,
                    longitude: null,
                    accuracy: null,
                    status: 'waiting',
                    is_online: true,
                    has_shared_before: false,
                    stay_minutes: 0
                };
            }
            return p;
        });
    } catch {}

    // サーバー送信は上部で既に実行済み

    try {
        ui?.updateSharingButton?.();
        this.updateLocationStatus();
        state.save?.();
    } catch {}

    // セッション期限切れの場合は通知を送らない
    if (!state.sessionExpired && window.notificationManager) {
        notificationManager.showNotification({
            title: '位置共有を停止しました',
            body: '他の参加者にあなたの位置は表示されません',
            type: 'info',
            duration: 4000,
            vibrate: [200]
        });
    }

    setTimeout(() => {
        this.isStopping = false;
    }, 3000);
}

    // ========================================
    // 位置追跡
    // ========================================

    handleInitialPosition(position) {
        console.log('handleInitialPosition called', position);
        state.lastKnownPosition = position;

        // 滞在追跡の基準位置を設定
        this.stayTracker.basePosition = {
            lat: position.coords.latitude,
            lng: position.coords.longitude
        };
        this.stayTracker.stayStartTime = Date.now();
        this.stayTracker.lastResetNotifiedAt = null;

        // position bufferを初期化
        this.positionBuffer = [];
        this._pushPositionToBuffer(position);

        // 方位状態初期化
        this.stableBearing = null;
        this.smoothedBearing = null;
        this._pendingBearingOutlier = null;
        this._lastBearingUpdateAt = Date.now();

        state.lastSentPosition = position;
        state.lastSentTime = Date.now();

        this.updateLocationStatus();

        // watchPosition開始
        this.startTracking();
        
        // 天気情報を取得
        console.log('Checking weatherManager:', typeof weatherManager, window.weatherManager);
        if (typeof weatherManager !== 'undefined') {
            console.log('Calling weatherManager.onLocationSharingStarted');
            weatherManager.onLocationSharingStarted(
                position.coords.latitude,
                position.coords.longitude
            );
        } else {
            console.error('weatherManager is not defined!');
        }

        // ★ 即座にサーバーに送信（遅延なし）
        if (state.isSharing && state.lastKnownPosition) {
            this._maybeSendLocation(state.lastKnownPosition, {
                force: true
            });
        }

        // 自分の位置にフォーカス（少し遅延して地図の準備を待つ）
        this._clearTimeoutSafe('initialPositionTimeout');
        this.initialPositionTimeout = setTimeout(() => {
            try {
                if (mapManager?.isInitialized?.() && state.lastKnownPosition) {
                    mapManager.focusOnPosition(
                        state.lastKnownPosition.coords.latitude,
                        state.lastKnownPosition.coords.longitude
                    );
                    state.followingParticipantId = state.participantId;
                }
            } catch {}
        }, 200);

        try {
            state.save?.();
        } catch {}
    }

    startTracking() {
        if (!this._canUseGeolocation()) return;

        if (this.watchId) {
            try {
                navigator.geolocation.clearWatch(this.watchId);
            } catch {}
        }

        this.lastSignificantMovement = Date.now();
        this.watchSuccessful = false;

        this.watchId = navigator.geolocation.watchPosition(
            (position) => {
                if (!this.watchSuccessful) {
                    this.watchSuccessful = true;

                    if (this.initialPositionTimeout) {
                        clearTimeout(this.initialPositionTimeout);
                        this.initialPositionTimeout = null;

                        this._maybeSendLocation(position, {
                            force: true
                        });

                        try {
                            if (mapManager?.isInitialized?.() && position) {
                                mapManager.focusOnPosition(
                                    position.coords.latitude,
                                    position.coords.longitude
                                );
                                state.followingParticipantId = state.participantId;
                            }
                        } catch {}
                    }
                }

                this.handlePositionUpdate(position);
            },
            (error) => {
                console.warn('位置情報監視エラー:', error);
                this._clearTimeoutSafe('initialPositionTimeout');

                if (error.code === 1) { // PERMISSION_DENIED

                    state.isSharing = false;
                    try {
                        ui?.updateSharingButton?.();
                        ui?.updateStatus?.('location', 'error', '位置情報の利用が拒否されました');
                    } catch {}

                    try {
                        if (mapManager?.markers?.[state.participantId]) {
                            mapManager.removeOwnMarker?.();
                        }
                    } catch {}

                    try {
                        if (wsManager?.websocket && wsManager.websocket.readyState === WebSocket.OPEN) {
                            wsManager.send({
                                type: 'stop_sharing',
                                participant_id: state.participantId,
                                participant_name: state.getParticipantName?.(),
                                clear_location: true,
                                remove_marker: true,
                                timestamp: new Date().toISOString()
                            });
                        }
                    } catch {}

                    this.showLocationPermissionHint();

                    if (this.watchId) {
                        try {
                            navigator.geolocation.clearWatch(this.watchId);
                        } catch {}
                        this.watchId = null;
                    }
                }
            }, {
                enableHighAccuracy: true,
                timeout: 5000,
                maximumAge: 500
            }
        );
    }

    handlePositionUpdate(position) {

        state.lastKnownPosition = position;
        this.updateLocationStatus();

        this._pushPositionToBuffer(position);
        this._recalculateMotionFromBuffer(); // ★スパイク抑制付き

        this.updateStayTime(position);

        this._maybeSendLocation(position, {});

        this._updateDisplayState(position);
        
        // 天気情報マネージャーに位置更新を通知
        if (typeof weatherManager !== 'undefined' && weatherManager.onLocationUpdate) {
            weatherManager.onLocationUpdate(
                position.coords.latitude,
                position.coords.longitude
            );
        }

        try {
            state.save?.();
        } catch {}
    }

    // --- 位置履歴・速度・方位計算 ---
    _pushPositionToBuffer(position) {
        const item = {
            lat: position.coords.latitude,
            lng: position.coords.longitude,
            accuracy: position.coords.accuracy || null,
            t: Date.now()
        };
        this.positionBuffer.push(item);
        const max = this.UPDATE_CONFIG.POSITION_BUFFER_SIZE;
        if (this.positionBuffer.length > max) {
            this.positionBuffer.shift();
        }
    }

    _recalculateMotionFromBuffer() {
        const buf = this.positionBuffer;
        const n = buf.length;
        if (n < 2) {
            this.smoothedSpeed = 0;
            return;
        }

        // 速度は直近2点
        const a = buf[n - 2];
        const b = buf[n - 1];
        const dt = (b.t - a.t) / 1000.0;
        if (dt <= 0) {
            this.smoothedSpeed = 0;
        } else {
            const distAB = this.calculateDistance(a.lat, a.lng, b.lat, b.lng);
            let speed = distAB / dt;
            const maxReasonableSpeed = 333; // 333km/h
            if (speed > maxReasonableSpeed) speed = maxReasonableSpeed;
            this.smoothedSpeed = speed;
        }

        // 方位は「直近短基線」と「全体長基線」のブレンドで安定化
        let candidateBearing = null;
        const distAB = this.calculateDistance(a.lat, a.lng, b.lat, b.lng);
        if (distAB >= this.UPDATE_CONFIG.MIN_DIST_FOR_BEARING) {
            const brShort = this.calculateBearing(a.lat, a.lng, b.lat, b.lng);

            if (n >= 3) {
                const first = buf[0];
                const distLong = this.calculateDistance(first.lat, first.lng, b.lat, b.lng);
                if (distLong >= this.UPDATE_CONFIG.MIN_DIST_FOR_BEARING * 2) {
                    const brLong = this.calculateBearing(first.lat, first.lng, b.lat, b.lng);
                    candidateBearing = this._angleBlend(
                        brShort,
                        brLong,
                        this.UPDATE_CONFIG.LONG_BASE_WEIGHT
                    );
                } else {
                    candidateBearing = brShort;
                }
            } else {
                candidateBearing = brShort;
            }
        }

        if (candidateBearing == null) {
            // 小移動なら角度更新しない（前回値維持）
            return;
        }

        // --- アウトライヤ抑制（瞬間的な逆向きを排除） ---
        const now = Date.now();
        const prevSmooth = this.smoothedBearing;
        const diffFromSmooth = (prevSmooth == null) ? 0 : Math.abs(this._angleDiff(candidateBearing, prevSmooth));

        if (prevSmooth != null && diffFromSmooth >= this.UPDATE_CONFIG.OUTLIER_DEG) {
            // まず一旦保留し、一定時間継続したら採用
            if (!this._pendingBearingOutlier ||
                Math.abs(this._angleDiff(this._pendingBearingOutlier.bearing, candidateBearing)) >= 10) {
                this._pendingBearingOutlier = {
                    bearing: candidateBearing,
                    firstSeenAt: now
                };
                // 採用せず終了（現状のsmoothedBearingを維持）
                candidateBearing = prevSmooth;
            } else {
                const elapsed = now - this._pendingBearingOutlier.firstSeenAt;
                if (elapsed < this.UPDATE_CONFIG.OUTLIER_CONFIRM_MS) {
                    candidateBearing = prevSmooth; // まだ採用しない
                } else {
                    // 継続したので真の向きと判断
                    this._pendingBearingOutlier = null;
                    // candidateBearing はそのまま採用へ
                }
            }
        } else {
            // 連続していないので保留をクリア
            this._pendingBearingOutlier = null;
        }

        // --- 回頭速度制限（角度の時間変化をなめらかに） ---
        const dtSince = Math.max(0.001, (now - (this._lastBearingUpdateAt || now)) / 1000);
        const rateLimited = this._clampTurnRate(
            prevSmooth,
            candidateBearing,
            dtSince,
            this.UPDATE_CONFIG.MAX_TURN_RATE_DEG_PER_S
        );

        // --- 角度の指数移動平均（円周対応） ---
        const ema = this._angleEMA(prevSmooth, rateLimited, this.UPDATE_CONFIG.ALPHA_BEARING_EMA);

        // 更新
        this.stableBearing = this._normDeg(candidateBearing);
        this.smoothedBearing = ema;
        this._lastBearingUpdateAt = now;
    }

    // --- 表示状態更新 ---
    _updateDisplayState(position) {
        // 自分の方向表示はサーバからのデータ（location.motion）で統一するため、
        // ここでは一切、方向インジケータを生成・削除しない。
        return;
    }

    // ========================================
    // 位置送信
    // ========================================
    
    _maybeSendLocation(position, opts = {}) {
        const now = Date.now();

        if (!state?.participantId) {
            console.warn('participant_id が未設定のため送信をスキップ');
            return false;
        }

        if (!opts.force && (now - (state.lastSentTime || 0)) < this.UPDATE_CONFIG.MIN_INTERVAL) {
            if ((now - (state.lastSentTime || 0)) < this.UPDATE_CONFIG.MAX_INTERVAL) {
                return false;
            }
        }

        // 距離チェック
        let distance = Infinity;
        if (state.lastSentPosition) {
            distance = this.calculateDistance(
                state.lastSentPosition.coords.latitude,
                state.lastSentPosition.coords.longitude,
                position.coords.latitude,
                position.coords.longitude
            );
        }

        const movedEnough = distance >= this.UPDATE_CONFIG.MOVEMENT_THRESHOLD_SEND;
        const timeSinceLast = now - (state.lastSentTime || 0);

        if (opts.force || movedEnough || timeSinceLast >= this.UPDATE_CONFIG.MAX_INTERVAL || !state.lastSentPosition) {
            this.sendLocationUpdate(position);
            state.lastSentPosition = position;
            state.lastSentTime = now;

            this._clearTimeoutSafe('forcedUpdateTimeout');
            this.forcedUpdateTimeout = setTimeout(() => {
                this.forcedUpdateTimeout = null;
                if (state.isSharing && state.lastKnownPosition) {
                    this._maybeSendLocation(state.lastKnownPosition, {
                        force: true
                    });
                }
            }, this.UPDATE_CONFIG.MAX_INTERVAL + 100);

            return true;
        } else {
            return false;
        }
    }

    sendLocationUpdate(position) {
        if (!state?.participantId) {
            console.error('sendLocationUpdate: participant_id が未設定');
            return;
        }

        let currentClusterInfo = null;
        try {
            currentClusterInfo = mapManager?.getCurrentClusterInfo?.(state.participantId);
        } catch {}

        const locationData = {
            type: 'single_participant_update',
            participant_id: state.participantId,
            participant_name: state.getParticipantName?.(),
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            accuracy: this.validateAccuracy(position.coords.accuracy),
            timestamp: new Date().toISOString(),
            is_background: state.isInBackground,
            status: 'sharing',
            in_cluster: !!currentClusterInfo,
            cluster_id: currentClusterInfo ? currentClusterInfo.clusterId : null,
            motion: {
                speed_m_s: Math.round((this.smoothedSpeed || 0) * 100) / 100,
                bearing_deg: this.smoothedBearing !== null ? Math.round(this.smoothedBearing) : null,
                display_moving: !!this.displayMoving
            }
        };

        try {
            if (wsManager?.websocket && wsManager.websocket.readyState === WebSocket.OPEN) {
                wsManager.send(locationData);
            } else {
                console.warn('WebSocket未接続のため位置情報送信をスキップ');
            }
        } catch (e) {
            console.warn('位置情報送信中に例外:', e);
        }
    }

    validateAccuracy(accuracy) {
        if (!accuracy || accuracy <= 0 || accuracy > 1000) return null;
        return Math.round(accuracy);
    }

    // --- 滞在時間更新 ---
    updateStayTime(position) {
        if (!state?.isSharing) {
            return;
        }

        if (!this.stayTracker.basePosition) {
            this.stayTracker.basePosition = {
                lat: position.coords.latitude,
                lng: position.coords.longitude
            };
            this.stayTracker.stayStartTime = Date.now();
            return;
        }

        const distance = this.calculateDistance(
            this.stayTracker.basePosition.lat,
            this.stayTracker.basePosition.lng,
            position.coords.latitude,
            position.coords.longitude
        );

        if (distance >= this.UPDATE_CONFIG.STAY_RESET_DISTANCE) {
            const now = Date.now();
            const cooldown = this.UPDATE_CONFIG.STAY_RESET_COOLDOWN_MS;
            if (!this.stayTracker.lastResetNotifiedAt ||
                (now - this.stayTracker.lastResetNotifiedAt) >= cooldown) {
                this.stayTracker.basePosition = {
                    lat: position.coords.latitude,
                    lng: position.coords.longitude
                };
                this.stayTracker.stayStartTime = now;
                this.stayTracker.lastResetNotifiedAt = now;
                this.sendStayResetNotification();
            }
        }
    }

    sendStayResetNotification() {
        try {
            if (wsManager?.websocket && wsManager.websocket.readyState === WebSocket.OPEN) {
                const resetData = {
                    type: 'stay_reset',
                    participant_id: state?.participantId,
                    timestamp: new Date().toISOString()
                };
                const sent = wsManager.send(resetData);
            }
        } catch (e) {
            console.warn('滞在時間リセット通知で例外:', e);
        }
    }

    // ========================================
    // エラー処理
    // ========================================

    handleLocationError(error) {
        let message = '';
        switch (error.code) {
            case error.PERMISSION_DENIED:
                message = '位置情報の利用が拒否されました';
                try {
                    ui?.updateStatus?.('location', 'error', message);
                    state.isSharing = false;
                    ui?.updateSharingButton?.();
                    this.showLocationPermissionHint();
                } catch {}
                break;
            case error.POSITION_UNAVAILABLE:
                message = '位置情報が取得できませんでした';
                try {
                    ui?.updateStatus?.('location', 'error', message);
                    ui?.showNotification?.('位置情報が取得できません。設定を確認してください', 'warning', 'fas fa-exclamation-triangle');
                } catch {}
                break;
            case error.TIMEOUT:
                message = '位置情報の取得がタイムアウトしました';
                try {
                    ui?.updateStatus?.('location', 'waiting', message + ' - 再試行中...');
                } catch {}
                setTimeout(() => {
                    if (state?.isSharing && !state?.sessionExpired) {
                        this.startSharing({ isRestore: true });
                    }
                }, 3000);
                break;
            default:
                message = '位置情報の取得中にエラーが発生しました';
                try {
                    ui?.updateStatus?.('location', 'error', message);
                } catch {}
                break;
        }
        console.warn('位置情報エラー:', message, error);
    }

    showLocationPermissionHint() {
        const existingModal = document.getElementById('location-hint-modal');
        if (existingModal) {
            try {
                const bsModal = bootstrap?.Modal?.getInstance?.(existingModal);
                if (bsModal) bsModal.dispose();
            } catch {}
            existingModal.remove();
        }

        const ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent.toLowerCase() : '';
        const isIOS = /iphone|ipad|ipod/.test(ua);
        const isAndroid = /android/.test(ua);
        const isChrome = /chrome/.test(ua) && !/edg/.test(ua);
        const isFirefox = /firefox/.test(ua);
        const isSafari = /safari/.test(ua) && !/chrome/.test(ua);
        const isEdge = /edg/.test(ua);

        let instructions = '';

        if (isIOS) {
            if (isSafari) {
                instructions = `
                    <h6><i class="fas fa-mobile-alt"></i> iPhone/iPadで位置情報を有効にする方法</h6>
                    <ol class="text-start small">
                        <li><strong>設定アプリ</strong>を開く</li>
                        <li><strong>プライバシーとセキュリティ</strong>をタップ</li>
                        <li><strong>位置情報サービス</strong>をタップ</li>
                        <li>位置情報サービスを<strong>オン</strong>にする</li>
                        <li>下にスクロールして<strong>Safari</strong>を探す</li>
                        <li><strong>このAppの使用中のみ許可</strong>を選択</li>
                        <li>このページを再読み込みして、もう一度「共有開始」をタップ</li>
                    </ol>
                    <div class="alert alert-info mt-2">
                        <small><i class="fas fa-info-circle"></i> Safari設定で「位置情報へのアクセス」も確認してください</small>
                    </div>
                `;
            } else {
                instructions = `
                    <h6><i class="fas fa-mobile-alt"></i> iPhone/iPadで位置情報を有効にする方法</h6>
                    <ol class="text-start small">
                        <li><strong>設定アプリ</strong>を開く</li>
                        <li><strong>プライバシーとセキュリティ</strong>をタップ</li>
                        <li><strong>位置情報サービス</strong>をタップ</li>
                        <li>お使いのブラウザ（Chrome/Firefox等）を探す</li>
                        <li><strong>このAppの使用中のみ許可</strong>を選択</li>
                        <li>このページを再読み込みして、もう一度「共有開始」をタップ</li>
                    </ol>
                `;
            }
        } else if (isAndroid) {
            instructions = `
                <h6><i class="fas fa-mobile-alt"></i> Androidで位置情報を有効にする方法</h6>
                <ol class="text-start small">
                    <li>ブラウザのアドレスバー左側の<strong>鍵アイコン</strong>または<strong>ⓘアイコン</strong>をタップ</li>
                    <li><strong>サイトの設定</strong>または<strong>権限</strong>をタップ</li>
                    <li><strong>位置情報</strong>を探してタップ</li>
                    <li><strong>許可</strong>を選択</li>
                    <li>ページを再読み込みして、もう一度「共有開始」をタップ</li>
                </ol>
                <div class="alert alert-secondary mt-2">
                    <small><strong>または端末の設定から：</strong></small>
                    <ol class="mb-0 small">
                        <li>設定 → アプリ → ブラウザアプリを選択</li>
                        <li>権限 → 位置情報 → 許可</li>
                    </ol>
                </div>
            `;
        } else if (isChrome) {
            instructions = `
                <h6><i class="fab fa-chrome"></i> Google Chromeで位置情報を有効にする方法</h6>
                <ol class="text-start small">
                    <li>アドレスバーの左側にある<strong>鍵アイコン</strong>をクリック</li>
                    <li><strong>サイトの設定</strong>をクリック</li>
                    <li><strong>位置情報</strong>の項目を<strong>許可</strong>に変更</li>
                    <li>ページを再読み込み（F5キー）</li>
                    <li>もう一度「共有開始」ボタンをクリック</li>
                </ol>
                <div class="alert alert-info mt-2">
                    <small><i class="fas fa-lightbulb"></i> ヒント: chrome://settings/content/location でも設定できます</small>
                </div>
            `;
        } else if (isFirefox) {
            instructions = `
                <h6><i class="fab fa-firefox"></i> Firefoxで位置情報を有効にする方法</h6>
                <ol class="text-start small">
                    <li>アドレスバーの左側にある<strong>鍵アイコン</strong>をクリック</li>
                    <li><strong>安全でない接続</strong>または<strong>接続は安全です</strong>の横の<strong>></strong>をクリック</li>
                    <li><strong>詳細を表示</strong>をクリック</li>
                    <li><strong>サイト別設定</strong>タブを選択</li>
                    <li><strong>位置情報の取得</strong>を<strong>許可</strong>に変更</li>
                    <li>ページを再読み込み（F5キー）</li>
                </ol>
            `;
        } else if (isSafari) {
            instructions = `
                <h6><i class="fab fa-safari"></i> Safariで位置情報を有効にする方法</h6>
                <ol class="text-start small">
                    <li>メニューバーの<strong>Safari</strong>をクリック</li>
                    <li><strong>設定</strong>（または環境設定）を選択</li>
                    <li><strong>Webサイト</strong>タブをクリック</li>
                    <li>左側のリストから<strong>位置情報</strong>を選択</li>
                    <li>このサイトを探して<strong>許可</strong>に変更</li>
                    <li>ページを再読み込み（Command + R）</li>
                </ol>
            `;
        } else if (isEdge) {
            instructions = `
                <h6><i class="fab fa-edge"></i> Microsoft Edgeで位置情報を有効にする方法</h6>
                <ol class="text-start small">
                    <li>アドレスバーの左側にある<strong>鍵アイコン</strong>をクリック</li>
                    <li><strong>このサイトのアクセス許可</strong>をクリック</li>
                    <li><strong>場所</strong>を<strong>許可</strong>に変更</li>
                    <li>ページを再読み込み（F5キー）</li>
                    <li>もう一度「共有開始」ボタンをクリック</li>
                </ol>
            `;
        } else {
            instructions = `
                <h6><i class="fas fa-map-marker-alt"></i> 位置情報を有効にする方法</h6>
                <ol class="text-start small">
                    <li>ブラウザのアドレスバー付近にある<strong>位置情報アイコン</strong>を探す</li>
                    <li>このサイトに対して位置情報を<strong>許可</strong>する</li>
                    <li>ページを再読み込みする</li>
                    <li>もう一度「共有開始」ボタンをクリック</li>
                </ol>
                <div class="alert alert-warning mt-2">
                    <small><i class="fas fa-exclamation-triangle"></i> お使いのブラウザの設定メニューから位置情報の権限を確認してください</small>
                </div>
            `;
        }

        const modalDiv = document.createElement('div');
        modalDiv.className = 'modal fade';
        modalDiv.style.zIndex = '10001';
        modalDiv.id = 'location-hint-modal';
        modalDiv.setAttribute('tabindex', '-1');
        modalDiv.setAttribute('data-bs-backdrop', 'static');
        modalDiv.innerHTML = `
            <div class="modal-dialog modal-dialog-centered modal-lg">
                <div class="modal-content">
                    <div class="modal-header bg-warning">
                        <h5 class="modal-title">
                            <i class="fas fa-location-arrow"></i> 位置情報の設定方法
                        </h5>
                        <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
                    </div>
                    <div class="modal-body">
                        <div class="alert alert-warning mb-3">
                            <i class="fas fa-exclamation-circle"></i> 
                            位置情報の共有には、ブラウザの位置情報許可が必要です
                        </div>
                        ${instructions}
                        <div class="mt-3 p-3 bg-light rounded">
                            <h6 class="text-muted mb-2"><i class="fas fa-shield-alt"></i> プライバシー保護について</h6>
                            <small class="text-muted">
                                • 位置情報は本セッション内でのみ共有されます<br>
                                • 位置情報の共有はいつでも停止できます
                            </small>
                        </div>
                    </div>
                    <div class="modal-footer">
                        <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">
                            閉じる
                        </button>
                        <button type="button" class="btn btn-primary" onclick="location.reload()">
                            <i class="fas fa-redo"></i> ページを再読み込み
                        </button>
                    </div>
                </div>
            </div>
        `;

        document.body.appendChild(modalDiv);
        try {
            const modal = new bootstrap.Modal(modalDiv);
            modal.show();
        } catch (error) {
            console.error('Failed to show modal:', error);
        }

        try {
            ui?.showNotification?.('位置情報が拒否されました。設定方法を確認してください', 'warning', 'fas fa-map-marker-alt');
        } catch {}
    }

    // ========================================
    // UI更新
    // ========================================

    updateLocationStatus() {
        if (!ui?.elements?.locationStatus) return;

        if (!state?.isSharing) {
            ui.updateStatus('location', 'waiting', '参加中（未共有）');
            return;
        }

        const pos = state.lastKnownPosition;
        const hasValidLocation =
            pos && pos.coords &&
            pos.coords.latitude !== null &&
            pos.coords.longitude !== null &&
            !isNaN(pos.coords.latitude) &&
            !isNaN(pos.coords.longitude);

        if (!hasValidLocation) {
            ui.updateStatus('location', 'waiting', '状態確認中');
            return;
        }

        if (state.isInBackground) {
            ui.updateStatus('location', 'background', 'バックグラウンド');
        } else {
            ui.updateStatus('location', 'active', 'オンライン');
        }
    }

    // --- 計算ユーティリティ ---
    calculateDistance(lat1, lon1, lat2, lon2) {
        const R = 6371000;
        const dLat = (lat2 - lat1) * Math.PI / 180;
        const dLon = (lon2 - lon1) * Math.PI / 180;
        const a = Math.sin(dLat / 2) ** 2 +
            Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
            Math.sin(dLon / 2) ** 2;
        const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        return R * c;
    }

    calculateBearing(lat1, lon1, lat2, lon2) {
        const toRad = (d) => d * Math.PI / 180;
        const toDeg = (r) => r * 180 / Math.PI;
        const φ1 = toRad(lat1);
        const φ2 = toRad(lat2);
        const λ1 = toRad(lon1);
        const λ2 = toRad(lon2);
        const y = Math.sin(λ2 - λ1) * Math.cos(φ2);
        const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(λ2 - λ1);
        let brng = toDeg(Math.atan2(y, x));
        brng = (brng + 360) % 360;
        return brng;
    }

    // --- マーカー表示制御 ---
    showMarkerLoadingIndicator() {
        // 既存のインジケータがあれば削除
        this.hideMarkerLoadingIndicator();
        
        const mapContainer = document.getElementById('map');
        if (!mapContainer) return;
        
        const indicator = document.createElement('div');
        indicator.id = 'marker-loading-indicator';
        indicator.innerHTML = `
            <div class="spinner-border spinner-border-sm text-primary" role="status">
                <span class="visually-hidden">Loading...</span>
            </div>
            <span class="ms-2">位置を共有中...</span>
        `;
        indicator.style.cssText = `
            position: absolute;
            bottom: 80px;
            left: 50%;
            transform: translateX(-50%);
            background: rgba(255, 255, 255, 0.95);
            padding: 8px 16px;
            border-radius: 20px;
            box-shadow: 0 2px 8px rgba(0,0,0,0.15);
            z-index: 1000;
            display: flex;
            align-items: center;
            font-size: 13px;
            color: #333;
        `;
        mapContainer.appendChild(indicator);
    }
    
    hideMarkerLoadingIndicator() {
        const indicator = document.getElementById('marker-loading-indicator');
        if (indicator) {
            indicator.remove();
        }
    }
    
    _ensureMarkerRemoved() {
        const participantId = state?.participantId;
        if (!participantId) return;
        
        // 即座に削除を試行
        try {
            if (mapManager?.removeOwnMarker) {
                mapManager.removeOwnMarker();
            }
        } catch (e) {
            console.warn('[stopSharing] removeOwnMarker error:', e);
        }
        
        // マーカーが残っていないか確認し、残っていれば再度削除
        if (mapManager?.markers?.[participantId]) {
            console.warn('[stopSharing] Marker still exists, forcing removal');
            try {
                mapManager.removeMarker(participantId);
            } catch (e) {
                console.warn('[stopSharing] Force removeMarker error:', e);
            }
        }
        
        // 100ms後に再確認（サーバー応答による再作成対策）
        setTimeout(() => {
            if (!state?.isSharing && mapManager?.markers?.[participantId]) {
                console.warn('[stopSharing] Marker recreated, removing again');
                try {
                    mapManager.removeMarker(participantId);
                } catch (e) {
                    console.warn('[stopSharing] Delayed removeMarker error:', e);
                }
            }
        }, 100);
        
        // 500ms後に最終確認
        setTimeout(() => {
            if (!state?.isSharing && mapManager?.markers?.[participantId]) {
                console.warn('[stopSharing] Marker still exists after 500ms, final removal');
                try {
                    mapManager.removeMarker(participantId);
                } catch (e) {
                    console.warn('[stopSharing] Final removeMarker error:', e);
                }
            }
        }, 500);
    }
}


// =============================================================================
// MapManager - マップ管理
// =============================================================================
class MapManager {
    constructor() {
        this.map = null;

        // レイヤ管理
        this.markers = {};
        this.accuracyCircles = {};
        this.animationCircles = {};
        this.directionIndicators = {};
        this.clusterConnections = {};
        this.openClusterPopups = new Map();
        this.infoWindow = null; // Google Maps InfoWindow

        // 状態
        this.mapInitialized = false;
        this.markerUpdateQueue = new Map();
        this.clusters = new Map();
        this.currentClusters = new Map();
        this.pulseAnimations = {};
        this.movementTrackers = {};
        this.previousPositions = {};
        this.lastUpdateTimes = {};
        this.originalPositions = {};
        this.movementStopTimers = {};
        this.speedHistory = {};
        this.lastSignificantMove = {};
        this.positionHistory = {};
        this.stationaryCount = {};
        this.notMovingCount = {};
        this.persistentClusterIds = new Map();
        this.clusterMemberHistory = new Map();
        this.nextClusterId = 1;
        this.preferredZoomByParticipant = new Map();

        // アニメ用
        this.rippleAnimationFrames = {};

        // Google Maps用（Leaflet PANEの代替）
        this.currentMapType = 'roadmap';
        this.PANES = {
            tile: 'tilePane',
            accuracy: 'accuracyPane',
            connection: 'connectionPane',
            direction: 'directionPane',
            marker: 'customMarkerPane',
            clusterCenter: 'clusterCenterPane'
        };
        this.Z = {
            accuracy: 400,
            connection: 450,
            direction: 580,
            marker: 600,
            clusterCenter: 680
        };
    }

    // ========================================
    // 初期化
    // ========================================
    init() {
        const mapElement = document.getElementById('map');
        if (!mapElement) {
            console.error('Map element not found');
            return;
        }

        // Google Mapsの初期化
        this.map = new google.maps.Map(mapElement, {
            center: { lat: 35.6762, lng: 139.6503 },
            zoom: 13,
            maxZoom: 22,
            minZoom: 0,
            zoomControl: true,
            zoomControlOptions: {
                position: google.maps.ControlPosition.LEFT_TOP
            },
            mapTypeControl: false,
            streetViewControl: false,
            fullscreenControl: false,
            gestureHandling: 'greedy'
        });

        // 保存された設定を読み込み
        const savedLayer = this.loadMapTileSetting();
        this.currentLayer = savedLayer || 'street';

        // 保存された設定に応じてマップタイプを設定
        if (this.currentLayer === 'satellite') {
            this.map.setMapTypeId('satellite');
            this.currentMapType = 'satellite';
        } else {
            this.map.setMapTypeId('roadmap');
            this.currentMapType = 'roadmap';
        }

        // InfoWindowの初期化
        this.infoWindow = new google.maps.InfoWindow();

        // カスタムコントロールを追加
        this.addMapTypeControl();
        this.addCustomFullscreenControl();
        this.addRadarTimeControl();
        this.setupEventHandlers();
        this.mapInitialized = true;
        
        console.log('Google Maps initialized');
    }

    // --- マップタイプコントロール ---
addMapTypeControl() {
    const controlDiv = document.createElement('div');
    controlDiv.className = 'gm-control-container';
    controlDiv.style.margin = '10px';
    
    controlDiv.innerHTML = `
        <div class="gm-control-button" id="map-type-control">
            <i class="fas fa-map" id="map-type-icon"></i>
            <span id="map-type-text">標準</span>
        </div>
    `;

    controlDiv.addEventListener('click', () => {
        this.toggleMapType();
    });

    this.map.controls[google.maps.ControlPosition.TOP_RIGHT].push(controlDiv);
    this.updateMapTypeButton();
}

    // --- 雨雲レーダーコントロール ---
addRadarTimeControl() {
    const controlDiv = document.createElement('div');
    controlDiv.id = 'radar-time-control';
    controlDiv.style.cssText = `
        background: white;
        border-radius: 8px;
        box-shadow: 0 2px 8px rgba(0,0,0,0.15);
        padding: 10px 12px;
        margin: 10px;
        display: none;
        min-width: 200px;
    `;
    
    controlDiv.innerHTML = `
        <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px;">
            <span id="radar-time-display" style="color: #17a2b8; font-size: 13px; font-weight: 500;">
                <i class="fas fa-clock" style="margin-right: 4px;"></i>
                --:--
            </span>
            <button id="radar-play-button" style="
                background: #17a2b8;
                border: none;
                color: white;
                width: 28px;
                height: 28px;
                border-radius: 4px;
                cursor: pointer;
                display: flex;
                align-items: center;
                justify-content: center;
            ">
                <i class="fas fa-play"></i>
            </button>
        </div>
        <div style="display: flex; align-items: center; gap: 8px;">
            <span style="font-size: 11px; color: #999;">現在</span>
            <input type="range" id="radar-time-slider" class="time-slider" min="0" max="100" value="0" style="flex: 1;">
            <span style="font-size: 11px; color: #999;">未来</span>
        </div>
    `;

    // イベントリスナーを設定
    controlDiv.querySelector('#radar-time-slider').addEventListener('input', (e) => {
        if (window.rainRadarManager) {
            rainRadarManager.onSliderChange(e.target.value);
        }
    });

    controlDiv.querySelector('#radar-play-button').addEventListener('click', (e) => {
        e.stopPropagation();
        if (window.rainRadarManager) {
            rainRadarManager.toggleAnimation();
        }
    });

    this.map.controls[google.maps.ControlPosition.BOTTOM_RIGHT].push(controlDiv);
}

    // --- マップタイプ切り替え ---
toggleMapType() {
    const icon = document.getElementById('map-type-icon');
    const text = document.getElementById('map-type-text');
    
    if (this.currentMapType === 'roadmap') {
        // 衛星画像に切り替え
        this.map.setMapTypeId('satellite');
        this.currentMapType = 'satellite';
        this.currentLayer = 'satellite';
        
        if (icon) icon.className = 'fas fa-satellite';
        if (text) text.textContent = '衛星';
        
        this.saveMapTileSetting('satellite');
    } else {
        // 標準地図に切り替え
        this.map.setMapTypeId('roadmap');
        this.currentMapType = 'roadmap';
        this.currentLayer = 'street';
        
        if (icon) icon.className = 'fas fa-map';
        if (text) text.textContent = '標準';
        
        this.saveMapTileSetting('street');
    }
}
updateMapTypeButton() {
    const icon = document.getElementById('map-type-icon');
    const text = document.getElementById('map-type-text');
    
    if (this.currentMapType === 'satellite') {
        if (icon) icon.className = 'fas fa-satellite';
        if (text) text.textContent = '衛星';
    } else {
        if (icon) icon.className = 'fas fa-map';
        if (text) text.textContent = '標準';
    }
}

// 地図タイル設定の保存
saveMapTileSetting(layer) {
    try {
        localStorage.setItem(STORAGE_KEYS.MAP_TILE_LAYER, layer);
    } catch (e) {
        console.warn('地図タイル設定の保存に失敗しました:', e);
    }
}

// 地図タイル設定の読み込み
loadMapTileSetting() {
    try {
        const saved = localStorage.getItem(STORAGE_KEYS.MAP_TILE_LAYER);
        if (saved === 'street' || saved === 'satellite') {
            return saved;
        }
    } catch (e) {
        console.warn('地図タイル設定の読み込みに失敗しました:', e);
    }
    return null;
}

    // --- 全画面コントロール ---
    addCustomFullscreenControl() {
        const controlDiv = document.createElement('div');
        controlDiv.className = 'gm-control-container';
        controlDiv.style.margin = '10px';
        
        controlDiv.innerHTML = `
            <div class="gm-control-button" id="fullscreen-control">
                <i class="fas fa-expand" id="fullscreen-icon"></i>
            </div>
        `;

        controlDiv.addEventListener('click', () => {
            this.toggleFullscreen();
        });

        this.map.controls[google.maps.ControlPosition.TOP_RIGHT].push(controlDiv);
        
        // 全画面状態変更リスナー
        document.addEventListener('fullscreenchange', () => {
            const icon = document.getElementById('fullscreen-icon');
            if (document.fullscreenElement) {
                if (icon) icon.className = 'fas fa-compress';
            } else {
                if (icon) icon.className = 'fas fa-expand';
            }
            google.maps.event.trigger(this.map, 'resize');
        });
    }
    
    toggleFullscreen() {
        const mapContainer = document.getElementById('map');
        const icon = document.getElementById('fullscreen-icon');
        
        if (!document.fullscreenElement) {
            const requestFS = mapContainer.requestFullscreen || mapContainer.webkitRequestFullscreen || mapContainer.mozRequestFullScreen || mapContainer.msRequestFullscreen;
            if (requestFS) {
                requestFS.call(mapContainer).then(() => {
                    if (icon) icon.className = 'fas fa-compress';
                }).catch(err => {
                    console.error('Fullscreen error:', err);
                });
            }
        } else {
            const exitFS = document.exitFullscreen || document.webkitExitFullscreen || document.mozCancelFullScreen || document.msExitFullscreen;
            if (exitFS) {
                exitFS.call(document).then(() => {
                    if (icon) icon.className = 'fas fa-expand';
                });
            }
        }
    }

    getPreferredZoom(id) {
        return this.preferredZoomByParticipant.get(id) ?? 16;
    }

    // ========================================
    // クラスター処理
    // ========================================
    detectAndHandleClusters(locations) {
        const clusters = new Map(),
            processed = new Set(),
            tmp = [];
        locations.forEach((loc, i) => {
            if (processed.has(loc.participant_id)) return;
            const cluster = [loc];
            processed.add(loc.participant_id);
            locations.forEach((o, j) => {
                if (i === j || processed.has(o.participant_id)) return;
                const d = this.calculateDistance(loc.latitude, loc.longitude, o.latitude, o.longitude);
                if (d <= CONFIG.CLUSTERING_DISTANCE) {
                    cluster.push(o);
                    processed.add(o.participant_id);
                }
            });
            if (cluster.length > 1) {
                tmp.push(cluster);
            } else {
                clusters.set(loc.participant_id, {
                    participants: [loc],
                    centerLat: loc.latitude,
                    centerLng: loc.longitude,
                    isCluster: false
                });
            }
        });
        tmp.forEach(cluster => {
            const centerLat = cluster.reduce((s, p) => s + p.latitude, 0) / cluster.length;
            const centerLng = cluster.reduce((s, p) => s + p.longitude, 0) / cluster.length;
            const persistentId = this.getOrCreatePersistentClusterId(cluster);
            const onlineCount = cluster.filter(p => p.is_online === true && p.status === 'sharing').length;
            const offlineCount = cluster.filter(p => p.is_online === false || p.status === 'stopped').length;
            clusters.set(persistentId, {
                participants: cluster,
                centerLat,
                centerLng,
                isCluster: true,
                onlineCount,
                offlineCount,
                persistentId
            });
        });
        return clusters;
    }

    getOrCreatePersistentClusterId(members) {
        const memberIds = members.map(m => m.participant_id).sort();
        for (const [cid, history] of this.clusterMemberHistory) {
            const common = memberIds.filter(id => history.has(id));
            const threshold = Math.max(1, Math.floor(Math.min(memberIds.length, history.size) * 0.5));
            if (common.length >= threshold) {
                memberIds.forEach(id => history.add(id));
                const cur = new Set(memberIds);
                [...history].forEach(id => {
                    const p = state.participantsData.find(x => x.participant_id === id);
                    if (!cur.has(id) && (!p || p.status !== 'sharing')) history.delete(id);
                });
                return cid;
            }
        }
        const newId = `cluster_${this.nextClusterId++}`;
        this.clusterMemberHistory.set(newId, new Set(memberIds));
        this.persistentClusterIds.set(newId, memberIds);
        return newId;
    }

    // --- 距離・方位計算 ---
    calculateDistance(lat1, lon1, lat2, lon2) {
        const R = 6371000,
            dLat = (lat2 - lat1) * Math.PI / 180,
            dLon = (lon2 - lon1) * Math.PI / 180;
        const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
        return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }
    calculateBearing(lat1, lon1, lat2, lon2) {
        const dLon = (lon2 - lon1) * Math.PI / 180,
            la1 = lat1 * Math.PI / 180,
            la2 = lat2 * Math.PI / 180;
        const y = Math.sin(dLon) * Math.cos(la2);
        const x = Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(dLon);
        return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
    }

    // --- イベントハンドラ ---
    setupEventHandlers() {
        // ドラッグ開始時
        this.map.addListener('dragstart', () => {
            state.userInteracted = true;
            state.autoFitEnabled = false;
            if (state.followingParticipantId) state.followingParticipantId = null;
            if (state.followingGroup) {
                state.followingGroup = null;
                this.stopGroupFollowingTimer();
            }
        });
        
        // ズーム変更時
        this.map.addListener('zoom_changed', () => {
            state.userInteracted = true;
            state.autoFitEnabled = false;
            
            // 方向インジケーターの更新
            Object.keys(this.directionIndicators).forEach(pid => {
                const ind = this.directionIndicators[pid];
                if (!ind) return;
                const participant = state.participantsData.find(p => p.participant_id === pid);
                const marker = this.markers[pid];
                const pos = marker ? marker.getPosition() : ind.getPosition();
                if (!participant || !pos) return;
                const inCluster = !!this.getCurrentClusterInfo(pid);
                const stopped = (participant.is_online === false) || (participant.status !== 'sharing');
                const bg = !!participant.is_background;
                if (inCluster || stopped || bg) {
                    if (ind.setMap) ind.setMap(null);
                    delete this.directionIndicators[pid];
                    return;
                }
            });
        });
        
        // マップクリック時
        this.map.addListener('click', () => {
            if (this.infoWindow) {
                this.infoWindow.close();
            }
            if (state.followingParticipantId) state.followingParticipantId = null;
            if (state.followingGroup) {
                state.followingGroup = null;
                this.stopGroupFollowingTimer();
            }
        });
    }

    isInitialized() {
        return this.mapInitialized;
    }

    focusOnPosition(lat, lng, zoom = null) {
        if (!this.mapInitialized) return;
        if (typeof zoom === 'number') {
            this.map.setCenter({ lat, lng });
            this.map.setZoom(zoom);
        } else {
            this.map.panTo({ lat, lng });
        }
    }

    // ========================================
    // マーカー管理
    // ========================================
    updateMarkers(locations) {
        if (!this.mapInitialized) return;

        const currentMarkerIds = new Set(Object.keys(this.markers));
        const valid = locations.filter(loc => {
            const ok = loc.latitude !== null && loc.longitude !== null && loc.latitude !== 999.0 && loc.longitude !== 999.0 && !isNaN(loc.latitude) && !isNaN(loc.longitude);
            
            // 自分のマーカーで共有停止中なら除外
            if (loc.participant_id === state?.participantId && !state?.isSharing) {
                return false;
            }
            
            return ok && loc.status === 'sharing';
        });

        // backgroundTimestampの処理はupdateSingleMarker内で行うため、ここでは不要

        const validIds = new Set(valid.map(l => l.participant_id));
        [...currentMarkerIds].filter(id => !validIds.has(id)).forEach(id => this.removeMarker(id));

        const clusters = this.detectAndHandleClusters(valid);

        // クラスタ追従：解散したら停止（個人追従へ移行しない）
        if (state.followingGroup && state.followingGroup.length > 0) {
            let next = null,
                max = 0;
            clusters.forEach((c, cid) => {
                if (!c.isCluster) return;
                const ids = c.participants.map(p => p.participant_id);
                const overlap = state.followingGroup.filter(id => ids.includes(id)).length;
                const th = Math.max(2, Math.ceil(state.followingGroup.length * 0.5));
                if (overlap >= th && overlap > max) {
                    max = overlap;
                    next = cid;
                }
            });
            if (next) {
                const c = clusters.get(next);
                const mem = c.participants.map(p => p.participant_id);
                if (!(state.followingGroup.length === mem.length && state.followingGroup.every(id => mem.includes(id)))) {
                    /* log */ }
                state.followingGroup = mem;
            } else {
                this.stopGroupFollowingTimer();
                state.followingGroup = null;
                state.followingParticipantId = null;
                state.autoFitEnabled = false;
            }
        }

        this.currentClusters = clusters;

        this.clearAllClusterConnections();

        const clusteredIds = new Set();
        clusters.forEach((cluster, cid) => {
            if (cluster.isCluster) {
                cluster.participants.forEach(p => clusteredIds.add(p.participant_id));
                this.updateClusterMarkers(cluster, cid);
            } else {
                const p = cluster.participants[0];
                const markerLoc = {
                    ...p,
                    isOffline: false,
                    is_online: true,
                    isInCluster: false,
                    clusterSize: 1,
                    isSingleUpdate: false
                };
                this.updateSingleMarker(markerLoc);
            }
        });

        this.validateMarkerStates(locations);
    }

    // --- マーカー状態検証 ---
    validateMarkerStates(locations) {
        const markerCount = Object.keys(this.markers).length;
        const locationCount = locations.filter(loc => {
            const ok = loc.latitude !== null && loc.longitude !== null && loc.latitude !== 999.0 && loc.longitude !== 999.0 && !isNaN(loc.latitude) && !isNaN(loc.longitude);
            const show = (loc.is_online && loc.status === 'sharing') || (!loc.is_online && loc.has_shared_before);
            return ok && show;
        }).length;
        if (markerCount !== locationCount) {
            console.warn(`マーカー数不整合: 表示 ${markerCount} ≠ 期待 ${locationCount}`);
        }
    }

    // --- クラスターマーカー描画 ---
    updateClusterMarkers(cluster, clusterId) {
        const parts = cluster.participants,
            centerLat = cluster.centerLat,
            centerLng = cluster.centerLng;

        let shouldAutoReopen = false;
        if (this.pendingClusterReopens) shouldAutoReopen = this.pendingClusterReopens.has(clusterId);

        this.drawClusterConnections(cluster, clusterId);

        const sorted = [...parts].sort((a, b) => a.participant_id.localeCompare(b.participant_id));
        sorted.forEach((p, idx) => {
            const angle = 2 * Math.PI * idx / sorted.length,
                r = CONFIG.CLUSTER_OFFSET_RADIUS;
            const lat = centerLat + (r * 0.00001) * Math.cos(angle);
            const lng = centerLng + (r * 0.00001) * Math.sin(angle);
            const isOffline = p.is_online === false || p.status === 'stopped';

            if (this.movementTrackers?.[p.participant_id]) this.stopMovementAnimation(p.participant_id);
            if (this.directionIndicators?.[p.participant_id]) {
                if (this.map.hasLayer(this.directionIndicators[p.participant_id])) this.map.removeLayer(this.directionIndicators[p.participant_id]);
                delete this.directionIndicators[p.participant_id];
            }
            const offsetP = {
                ...p,
                latitude: lat,
                longitude: lng,
                isInCluster: true,
                clusterSize: sorted.length,
                clusterIndex: idx,
                clusterCenter: {
                    lat: centerLat,
                    lng: centerLng
                },
                isOffline,
                is_online: p.is_online,
                forceShowClusterBadge: true
            };
            this.updateSingleMarker(offsetP);
        });

        if (shouldAutoReopen) {
            const grp = this.clusterConnections[clusterId];
            if (grp) {
                grp.eachLayer(layer => {
                    if (layer instanceof L.Marker) this.processPendingClusterReopens(clusterId, layer, parts);
                });
            }
        }
    }

    drawClusterConnections(cluster, clusterId) {
        if (this.clusterConnections[clusterId]) this.map.removeLayer(this.clusterConnections[clusterId]);

        const parts = cluster.participants;
        if (parts.length < 2) return;

        // クラスタ内の方向指示は全削除
        parts.forEach(p => {
            if (this.directionIndicators?.[p.participant_id]) {
                if (this.map.hasLayer(this.directionIndicators[p.participant_id])) this.map.removeLayer(this.directionIndicators[p.participant_id]);
                delete this.directionIndicators[p.participant_id];
            }
        });

        const centerLat = cluster.centerLat,
            centerLng = cluster.centerLng;
        const sorted = [...parts].sort((a, b) => a.participant_id.localeCompare(b.participant_id));

        const connectionGroup = L.layerGroup();
        sorted.forEach((p, idx) => {
            const angle = 2 * Math.PI * idx / sorted.length,
                r = CONFIG.CLUSTER_OFFSET_RADIUS;
            const lat = centerLat + (r * 0.00001) * Math.cos(angle);
            const lng = centerLng + (r * 0.00001) * Math.sin(angle);
            const isOffline = p.is_online === false || p.status === 'stopped';
            const color = isOffline ? '#6c757d' : this.getParticipantColor(p.participant_id);
            const line = L.polyline([
                [centerLat, centerLng],
                [lat, lng]
            ], {
                color,
                weight: isOffline ? 2 : 3,
                opacity: isOffline ? 0.3 : 0.5,
                dashArray: isOffline ? '3,8' : '5,10',
                className: `cluster-connection-line ${isOffline?'offline-line':'online-line'}`,
                interactive: false,
                bubblingMouseEvents: false,
                pane: this.PANES.connection
            });
            connectionGroup.addLayer(line);
        });

        // 中心ピン（アニメ無し・Paneで最前面に）
        const centerPinIcon = this.createClusterCenterPin(parts);
        const centerMarker = L.marker([centerLat, centerLng], {
            icon: centerPinIcon,
            pane: this.PANES.clusterCenter
        });
        const popupContent = this.createClusterCenterPopup(parts, centerLat, centerLng);
        centerMarker.bindPopup(popupContent, {
            closeButton: true,
            autoClose: false,
            closeOnClick: false,
            closeOnEscapeKey: true,
            keepInView: true,
            autoPan: false,
            maxWidth: 300,
            offset: [0, -15]
        });

        const wasOpen = this.isClusterPopupOpen(clusterId);
        centerMarker.on('click', (e) => {
            centerMarker.openPopup();
            this.trackOpenClusterPopup(clusterId, centerMarker, parts);
            L.DomEvent.stopPropagation(e);
        });
        centerMarker.on('popupclose', () => {
            this.untrackClusterPopup(clusterId);
            this.manuallyClosedClusters = this.manuallyClosedClusters || new Set();
            this.manuallyClosedClusters.add(clusterId);
            setTimeout(() => {
                if (this.manuallyClosedClusters) this.manuallyClosedClusters.delete(clusterId);
            }, 5000);
        });

        connectionGroup.addLayer(centerMarker);
        this.clusterConnections[clusterId] = connectionGroup;
        connectionGroup.addTo(this.map);

        if (wasOpen && !this.isManuallyClosedCluster(clusterId)) {
            setTimeout(() => {
                if (this.map.hasLayer(centerMarker)) {
                    centerMarker.openPopup();
                    this.trackOpenClusterPopup(clusterId, centerMarker, parts);
                }
            }, 200);
        }
    }

    isManuallyClosedCluster(clusterId) {
        return (this.manuallyClosedClusters && this.manuallyClosedClusters.has(clusterId)) || false;
    }
    isClusterPopupOpen(clusterId) {
        const t = this.openClusterPopups.get(clusterId);
        if (!t) return false;
        if (t.marker && this.map.hasLayer(t.marker)) {
            const pop = t.marker.getPopup();
            return pop && this.map.hasLayer(pop);
        }
        return false;
    }
    trackOpenClusterPopup(clusterId, marker, parts) {
        this.openClusterPopups.set(clusterId, {
            marker,
            participants: parts.map(p => ({
                id: p.participant_id,
                name: p.participant_name || `参加者${p.participant_id.substring(0,4)}`
            })),
            openedAt: Date.now(),
            clusterId,
            centerLat: marker.getLatLng().lat,
            centerLng: marker.getLatLng().lng
        });
    }
    untrackClusterPopup(clusterId) {
        if (this.openClusterPopups.get(clusterId)) this.openClusterPopups.delete(clusterId);
    }

    clearAllClusterConnections() {
        const open = new Map();
        this.openClusterPopups.forEach((info, cid) => {
            if (this.isClusterPopupOpen(cid)) open.set(cid, {
                participants: info.participants,
                openedAt: info.openedAt
            });
        });
        Object.keys(this.clusterConnections).forEach(cid => {
            if (this.clusterConnections[cid]) this.map.removeLayer(this.clusterConnections[cid]);
        });
        this.clusterConnections = {};
        this.openClusterPopups.clear();
        this.pendingClusterReopens = open;
    }
    processPendingClusterReopens(clusterId, marker, parts) {
        if (!this.pendingClusterReopens) return false;
        const pending = this.pendingClusterReopens.get(clusterId);
        if (!pending) return false;
        const cur = parts.map(p => p.participant_id).sort();
        const pen = pending.participants.map(p => p.id).sort();
        const same = cur.length === pen.length && cur.every((id, i) => id === pen[i]);
        if (same) {
            setTimeout(() => {
                if (this.map.hasLayer(marker)) {
                    marker.openPopup();
                    this.trackOpenClusterPopup(clusterId, marker, parts);
                }
            }, 150);
            this.pendingClusterReopens.delete(clusterId);
            return true;
        }
        this.pendingClusterReopens.delete(clusterId);
        return false;
    }

    // --- クラスター中心ピン ---
    createClusterCenterPin(participants) {
        const memberCount = participants.length;
        const baseColor = '#FFD700';
        const pinHtml = `
    <div style="position:relative;width:48px;height:48px;display:flex;align-items:center;justify-content:center;">
      <svg width="48" height="48" viewBox="0 0 24 24" style="filter:drop-shadow(0 4px 8px rgba(0,0,0,.3));">
        <path fill="${baseColor}" stroke="white" stroke-width="2" d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z"/>
        <circle cx="12" cy="9" r="2.5" fill="white"/>
      </svg>
      <div style="position:absolute;top:-8px;right:-8px;background:#ee5a52;color:#fff;font-size:12px;font-weight:700;padding:4px 6px;border-radius:50%;min-width:24px;height:24px;display:flex;align-items:center;justify-content:center;border:2px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.2);">${memberCount}</div>
    </div>`;
        return L.divIcon({
            html: pinHtml,
            className: 'cluster-center-pin-icon',
            iconSize: [48, 48],
            iconAnchor: [24, 48],
            popupAnchor: [0, -48]
        });
    }

    // createClusterCenterPopup
    createClusterCenterPopup(participants, centerLat, centerLng) {
        const popupDiv = document.createElement('div');
        popupDiv.style.minWidth = '200px';
        popupDiv.style.maxWidth = '400px';

        const onlineCount = participants.filter(p => p.is_online === true && p.status === 'sharing').length;
        const offlineCount = participants.filter(p => p.is_online === false || p.status === 'stopped').length;

        const headerDiv = document.createElement('div');
        headerDiv.style.cssText = `
        background: linear-gradient(135deg, #ffa646ff 0%, #ff8400ff 100%);
        color: white;
        padding: 8px 12px;
        margin: -9px -12px 12px -12px;
        border-radius: 8px 8px 0 0;
        font-weight: bold;
        text-align: center;
    `;
        let headerText = `<i class="fas fa-users"></i> グループ集合地点 (${participants.length}人)`;
        if (offlineCount > 0) {
            headerText += `<br><small style="font-weight: normal;">オンライン: ${onlineCount}人 / オフライン: ${offlineCount}人</small>`;
        }
        headerDiv.innerHTML = headerText;
        popupDiv.appendChild(headerDiv);

        const locationDiv = document.createElement('div');
        locationDiv.style.cssText = 'margin-bottom: 12px; font-size: 12px; color: #666;';
        locationDiv.innerHTML = `
        📍 ${centerLat.toFixed(6)}, ${centerLng.toFixed(6)}<br>
        <small>※ メンバーの中心座標</small>
    `;
        popupDiv.appendChild(locationDiv);

        const membersDiv = document.createElement('div');
        membersDiv.innerHTML = '<strong style="color: #333;">📝 メンバー:</strong>';
        popupDiv.appendChild(membersDiv);

        const membersList = document.createElement('ul');
        membersList.style.cssText = `
        margin: 8px 0 0 0;
        padding-left: 16px;
        max-height: ${participants.length > 5 ? '120px' : 'auto'};
        overflow-y: ${participants.length > 5 ? 'auto' : 'visible'};
    `;

        // 自分→名前昇順（固定）
        const selfId = state.participantId;
        const displayName = (p) => (p.participant_name || `参加者${p.participant_id.substring(0, 4)}`);
        const sortedByName = [...participants].sort((a, b) =>
            displayName(a).localeCompare(displayName(b), 'ja')
        );
        const orderedMembers = [
            ...sortedByName.filter(p => p.participant_id === selfId),
            ...sortedByName.filter(p => p.participant_id !== selfId),
        ];

        orderedMembers.forEach((participant) => {
            const li = document.createElement('li');
            const color = this.getParticipantColor(participant.participant_id);
            const name = displayName(participant).substring(0, 25);
            const isOffline = participant.is_online === false || participant.status === 'stopped';

            li.style.cssText = 'margin-bottom: 4px; font-size: 13px;';
            li.innerHTML = `
            <span style="
                display: inline-block;
                width: 12px;
                height: 12px;
                background: ${isOffline ? '#6c757d' : color};
                border-radius: 50%;
                margin-right: 6px;
                vertical-align: middle;
                opacity: ${isOffline ? '0.6' : '1'};
            "></span>
            <strong style="color: ${isOffline ? '#6c757d' : color};">
                ${name}
                ${isOffline ? ' <span style="font-weight: normal; font-size: 11px;">(オフライン)</span>' : ''}
            </strong>
            ${participant.participant_id === selfId ? '<span style="color: #007bff; font-size: 11px;">(自分)</span>' : ''}
        `;
            membersList.appendChild(li);
        });

        popupDiv.appendChild(membersList);

        const actionsDiv = document.createElement('div');
        actionsDiv.style.cssText = `
        margin-top: 12px;
        display: flex;
        flex-direction: column;
        gap: 8px;
        align-items: stretch;
    `;

        const topButtonsDiv = document.createElement('div');
        topButtonsDiv.style.cssText = `
        display: flex;
        gap: 6px;
        align-items: stretch;
    `;

        const focusButton = document.createElement('button');
        focusButton.className = 'btn btn-sm btn-primary';
        focusButton.innerHTML = '<i class="fas fa-crosshairs"></i> 追従';
        focusButton.style.cssText = `
        flex: 1;
        min-height: 32px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        transition: all 0.2s ease;
        font-size: 12px;
    `;

        const resetButton = document.createElement('button');
        resetButton.className = 'btn btn-sm btn-outline-secondary';
        resetButton.innerHTML = '<i class="fas fa-expand-arrows-alt"></i> 全体';
        resetButton.style.cssText = `
        flex: 1;
        min-height: 32px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        transition: all 0.2s ease;
        font-size: 12px;
    `;

        const navigationButton = document.createElement('button');
        navigationButton.className = 'btn btn-sm btn-success';
        navigationButton.innerHTML = '<i class="fas fa-route"></i> Google Mapsで集合地点に案内';
        navigationButton.style.cssText = `
        width: 100%;
        min-height: 34px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        transition: all 0.2s ease;
        font-size: 13px;
        font-weight: 500;
    `;

        const updateButtonStates = () => {
            const isFollowingGroup = state.followingGroup &&
                state.followingGroup.some(id => participants.map(p => p.participant_id).includes(id));

            resetButton.innerHTML = '<i class="fas fa-expand-arrows-alt"></i> 全体';
            resetButton.className = 'btn btn-sm btn-outline-secondary';
            resetButton.disabled = false;
            resetButton.style.cssText = `
            flex: 1;
            min-height: 32px;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
            transition: all 0.2s ease;
            font-size: 12px;
            opacity: 1;
            cursor: pointer;
        `;

            actionsDiv.style.display = 'none';
            actionsDiv.offsetHeight;
            actionsDiv.style.display = 'flex';
        };

        focusButton.onclick = () => {
            this.startGroupFollowing(participants);
            focusButton.style.transform = 'scale(0.95)';
            setTimeout(() => {
                updateButtonStates();
                focusButton.style.transform = 'scale(1)';
            }, 100);
            this.map.closePopup();
        };

        resetButton.onclick = () => {
            this.focusOnGroupOnly(participants);
            resetButton.innerHTML = '<i class="fas fa-check"></i> ✓';
            resetButton.className = 'btn btn-sm btn-success';
            resetButton.disabled = true;
            resetButton.style.cssText = `
            flex: 1;
            min-height: 32px;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
            transition: all 0.2s ease;
            font-size: 12px;
            opacity: 0.8;
            cursor: not-allowed;
        `;
            actionsDiv.style.display = 'none';
            actionsDiv.offsetHeight;
            actionsDiv.style.display = 'flex';
            setTimeout(() => {
                updateButtonStates();
            }, 1000);
            this.map.closePopup();
        };

        navigationButton.onclick = () => {
            this.openGoogleMapsNavigationToClusterCenter(centerLat, centerLng, participants);
            navigationButton.innerHTML = '<i class="fas fa-check"></i> 案内を開始しました';
            navigationButton.className = 'btn btn-sm btn-success';
            navigationButton.disabled = true;
            navigationButton.style.opacity = '0.8';
            setTimeout(() => {
                navigationButton.innerHTML = '<i class="fas fa-route"></i> Google Mapsで集合地点に案内';
                navigationButton.className = 'btn btn-sm btn-success';
                navigationButton.disabled = false;
                navigationButton.style.opacity = '1';
            }, 2000);
            setTimeout(() => {
                this.map.closePopup();
            }, 1500);
        };

        navigationButton.onmouseenter = () => {
            if (!navigationButton.disabled) {
                navigationButton.style.transform = 'scale(1.02)';
                navigationButton.style.boxShadow = '0 4px 12px rgba(40, 167, 69, 0.3)';
            }
        };
        navigationButton.onmouseleave = () => {
            navigationButton.style.transform = 'scale(1)';
            navigationButton.style.boxShadow = 'none';
        };

        const buttonUpdateInterval = setInterval(() => {
            if (popupDiv.closest('.leaflet-popup-content')) {
                const previousFollowingState = focusButton.disabled;
                updateButtonStates();
                if (previousFollowingState !== focusButton.disabled) {
                    /* no-op */
                }
            } else {
                clearInterval(buttonUpdateInterval);
            }
        }, 1000);

        updateButtonStates();

        topButtonsDiv.appendChild(focusButton);
        topButtonsDiv.appendChild(resetButton);
        actionsDiv.appendChild(topButtonsDiv);
        actionsDiv.appendChild(navigationButton);
        popupDiv.appendChild(actionsDiv);

        popupDiv.style.cssText = `
        min-width: 200px;
        max-width: 300px;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif;
        line-height: 1.4;
        overflow: visible;
    `;

        return popupDiv;
    }

    // --- ナビゲーション ---
    openGoogleMapsNavigationToClusterCenter(lat, lng, parts) {
        const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
        const url = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=walking`;
        const opened = window.open(url, '_blank', 'noopener,noreferrer');
        if (opened) {
            if (window.notificationManager) {
                notificationManager.showNotification({
                    title: `${parts.length}人の集合地点への案内を開始しました`,
                    body: '',
                    type: 'success',
                    duration: 4000,
                    vibrate: [200, 100, 200]
                });
            }
        }
    }

    // --- グループフォーカス ---
    focusOnGroupOnly(parts) {
        if (!parts || !parts.length) return;
        const ms = parts.map(p => this.markers[p.participant_id]).filter(Boolean);
        if (!ms.length) return;
        const g = new L.featureGroup(ms),
            b = g.getBounds();
        if (b.isValid()) this.map.fitBounds(b.pad(0.15));
        state.followingParticipantId = null;
        state.followingGroup = null;
        this.stopGroupFollowingTimer();
        state.autoFitEnabled = false;
    }

    // --- グループ追従 ---
    startGroupFollowing(parts) {
        state.followingGroup = parts.map(p => p.participant_id);
        state.followingParticipantId = null;
        this.followGroupWithCurrentZoom(parts);
        this.startGroupFollowingTimer();
    }
    startGroupFollowingTimer() {
        if (this.groupFollowingTimer) {
            clearInterval(this.groupFollowingTimer);
            this.groupFollowingTimer = null;
        }
        this.groupFollowingTimer = setInterval(() => {
            if (!state.followingGroup || !state.followingGroup.length) {
                this.stopGroupFollowingTimer();
                return;
            }
            const active = state.participantsData.filter(p => state.followingGroup.includes(p.participant_id) && p.status === 'sharing' && p.latitude != null && p.longitude != null);
            if (!active.length) {
                this.stopGroupFollowingTimer();
                return;
            }
            let target = null;
            if (this.currentClusters) {
                for (const [cid, c] of this.currentClusters) {
                    if (!c.isCluster) continue;
                    const ids = c.participants.map(p => p.participant_id);
                    const overlap = active.filter(m => ids.includes(m.participant_id)).length;
                    const th = Math.max(2, Math.ceil(active.length * 0.5));
                    if (overlap >= th) {
                        target = c;
                        break;
                    }
                }
            }
            if (target) {
                const ids = target.participants.map(p => p.participant_id);
                if (state.followingGroup.length !== ids.length || !state.followingGroup.every(id => ids.includes(id))) {
                    /* log */ }
                state.followingGroup = ids;
                this.followGroupWithCurrentZoom(target.participants);
            } else {
                this.stopGroupFollowingTimer();
                return;
            }
        }, 1000);
    }
    followGroupWithCurrentZoom(parts) {
        if (!parts || !parts.length) return;
        const lat = parts.reduce((s, p) => s + p.latitude, 0) / parts.length;
        const lng = parts.reduce((s, p) => s + p.longitude, 0) / parts.length;
        const z = this.map.getZoom();
        this.map.setView([lat, lng], z);
    }
    stopGroupFollowingTimer() {
        if (this.groupFollowingTimer) {
            clearInterval(this.groupFollowingTimer);
            this.groupFollowingTimer = null;
        }
        state.followingGroup = null;
        state.followingParticipantId = null;
    }

    // --- マーカー削除 ---
    removeMarker(id) {
        this.stopRegularAnimation(id);
        this.stopMovementAnimation(id);
        if (this.directionIndicators?.[id]) {
            if (this.directionIndicators[id].setMap) this.directionIndicators[id].setMap(null);
            delete this.directionIndicators[id];
        }
        if (this.rippleAnimationFrames?.[id]) {
            cancelAnimationFrame(this.rippleAnimationFrames[id]);
            delete this.rippleAnimationFrames[id];
        }
        delete this.previousPositions[id];
        delete this.originalPositions[id];
        delete this.lastUpdateTimes[id];
        delete this.lastSignificantMove[id];
        delete this.positionHistory[id];
        delete this.speedHistory[id];
        if (this.stationaryCount?.[id]) delete this.stationaryCount[id];
        if (this.notMovingCount?.[id]) delete this.notMovingCount[id];
        if (this.movementStopTimers?.[id]) delete this.movementStopTimers[id];
        if (this.markers[id]) {
            if (this.markers[id].setMap) this.markers[id].setMap(null);
            delete this.markers[id];
        }
        if (this.accuracyCircles[id]) {
            if (this.accuracyCircles[id].setMap) this.accuracyCircles[id].setMap(null);
            delete this.accuracyCircles[id];
        }
        if (this.animationCircles[id]) {
            if (this.animationCircles[id].setMap) this.animationCircles[id].setMap(null);
            delete this.animationCircles[id];
        }

        Object.keys(this.clusterConnections).forEach(cid => {
            if (cid.includes(id)) {
                if (this.clusterConnections[cid].setMap) this.clusterConnections[cid].setMap(null);
                delete this.clusterConnections[cid];
            }
        });
        Object.keys(this.pulseAnimations).forEach(pid => {
            if (pid.includes(id)) {
                clearInterval(this.pulseAnimations[pid].interval);
                if (this.pulseAnimations[pid].circle && this.pulseAnimations[pid].circle.setMap) {
                    this.pulseAnimations[pid].circle.setMap(null);
                }
                delete this.pulseAnimations[pid];
            }
        });
    }

    // --- 自分のマーカー除去 ---
    removeOwnMarker() {
        this.removeMarker(state.participantId);
        state.participantsData = state.participantsData.map(p => p.participant_id === state.participantId ? {
            ...p,
            latitude: null,
            longitude: null,
            accuracy: null,
            status: 'waiting',
            is_online: true
        } : p);
        participantManager.updateList(state.participantsData);
    }

    // --- クラスタ情報取得 ---
    getCurrentClusterInfo(pid) {
        if (!this.currentClusters) return null;
        for (const [cid, cluster] of this.currentClusters) {
            if (!cluster.isCluster) continue;
            const f = cluster.participants.find(p => p.participant_id === pid);
            if (f) return {
                clusterId: cid,
                clusterCenter: {
                    lat: cluster.centerLat,
                    lng: cluster.centerLng
                },
                participants: cluster.participants,
                participantIndex: cluster.participants.findIndex(p => p.participant_id === pid)
            };
        }
        return null;
    }

    // --- 単一マーカー更新 ---
    updateSingleMarker(location) {
        // 自分のマーカーで共有停止中なら作成/更新しない
        if (location.participant_id === state?.participantId && !state?.isSharing) {
            // 既存のマーカーがあれば削除
            if (this.markers[location.participant_id]) {
                console.log('[updateSingleMarker] Removing own marker because sharing stopped');
                this.removeMarker(location.participant_id);
            }
            return;
        }
        
        const originalName = location.participant_name || `参加者${location.participant_id.substring(0,4)}`;
        const name = originalName.substring(0, 30);
        const color = this.getParticipantColor(location.participant_id);
        const isBackground = location.is_background || false;
        const stayMinutes = location.stay_minutes || 0;
        const isInCluster = location.isInCluster || false;
        const clusterSize = location.clusterSize || 1;
        const isOffline = location.isOffline || (!location.is_online && location.has_shared_before);

        const clusterInfo = this.getCurrentClusterInfo(location.participant_id);
        let actualLat = location.latitude,
            actualLng = location.longitude;
        if (clusterInfo) {
            const sorted = [...clusterInfo.participants].sort((a, b) => a.participant_id.localeCompare(b.participant_id));
            const idx = sorted.findIndex(p => p.participant_id === location.participant_id);
            if (idx !== -1) {
                const ang = 2 * Math.PI * idx / sorted.length,
                    r = CONFIG.CLUSTER_OFFSET_RADIUS;
                actualLat = clusterInfo.clusterCenter.lat + (r * 0.00001) * Math.cos(ang);
                actualLng = clusterInfo.clusterCenter.lng + (r * 0.00001) * Math.sin(ang);
            }
        }

        let movementSpeed = 0,
            speedReliable = false,
            isMoving = false;
        const prev = this.previousPositions[location.participant_id];
        const cur = [actualLat, actualLng];

        if (!this.lastUpdateTimes) this.lastUpdateTimes = {};
        if (!this.positionHistory) this.positionHistory = {};
        if (!this.speedHistory) this.speedHistory = {};
        if (!this.lastSignificantMove) this.lastSignificantMove = {};
        if (!this.movementStopTimers) this.movementStopTimers = {};
        if (!this.positionHistory[location.participant_id]) this.positionHistory[location.participant_id] = [];

        const now = Date.now();
        const entry = {
            position: cur,
            time: now,
            accuracy: location.accuracy || 50
        };
        const first = !prev;

        let actualMoveDist = 0;
        if (!first && prev && !clusterInfo && !isInCluster) {
            actualMoveDist = this.calculateDistance(prev[0], prev[1], cur[0], cur[1]);
        } else if (!first && (clusterInfo || isInCluster)) {
            const p0 = this.originalPositions?.[location.participant_id];
            if (p0) {
                actualMoveDist = this.calculateDistance(p0[0], p0[1], location.latitude, location.longitude);
            }
        }

        if (isBackground || clusterInfo || isInCluster) {
            isMoving = false;
            movementSpeed = 0;
            speedReliable = false;
            if (this.directionIndicators[location.participant_id]) {
                if (this.map.hasLayer(this.directionIndicators[location.participant_id])) this.map.removeLayer(this.directionIndicators[location.participant_id]);
                delete this.directionIndicators[location.participant_id];
            }
            if (this.movementTrackers?.[location.participant_id]) {
                if (this.movementTrackers[location.participant_id].animationId) cancelAnimationFrame(this.movementTrackers[location.participant_id].animationId);
                delete this.movementTrackers[location.participant_id];
            }
            if (!isOffline && location.is_online && location.status === 'sharing') {
                const p0 = this.originalPositions?.[location.participant_id];
                if (p0 && actualMoveDist >= 1) {
                    const dt = (now - (this.lastUpdateTimes[location.participant_id] || now)) / 1000;
                    if (dt >= 1) {
                        const raw = (actualMoveDist / dt) * 3.6;
                        if (raw >= 3 && raw < 200) movementSpeed = Math.round(raw * 10) / 10;
                    }
                }
            }
        } else if (!first && prev && actualMoveDist < CONFIG.MOVEMENT_THRESHOLD) {
            if (this.markers[location.participant_id]) {
                const marker = this.markers[location.participant_id];
                marker.setLatLng(cur);

                if (!location.isSingleUpdate && this.speedHistory?.[location.participant_id]?.length > 0) {
                    const last = this.speedHistory[location.participant_id].slice(-1)[0];
                    const t = now - (this.lastSignificantMove[location.participant_id] || 0);
                    if (t < 3000) {
                        movementSpeed = last;
                        speedReliable = false;
                    } else {
                        movementSpeed = 0;
                        this.speedHistory[location.participant_id] = [];
                    }
                }

                marker.setIcon(this.createCustomMarker(name, color, isBackground, stayMinutes, isInCluster, clusterSize, 0, isOffline, movementSpeed, speedReliable, location.participant_id));
                marker.bindPopup(this.createPopupContent(location, name, color, stayMinutes, isBackground, isInCluster, clusterSize, movementSpeed, speedReliable));

                // 速度が表示されている間は方向円を維持する
                if (movementSpeed > 0 && this.directionIndicators[location.participant_id]) {
                    // 速度表示中は方向円を維持（位置のみ更新）
                    const ind = this.directionIndicators[location.participant_id];
                    ind.setLatLng(cur);
                } else if (movementSpeed <= 0 && this.directionIndicators[location.participant_id]) {
                    // 速度が0になったら方向円を削除
                    this.map.removeLayer(this.directionIndicators[location.participant_id]);
                    delete this.directionIndicators[location.participant_id];
                }

                if (!isOffline && location.status === 'sharing' && !clusterInfo && !isInCluster) {
                    const circleColor = isBackground ? '#6c757d' : color;
                    if (location.isSingleUpdate) {
                        this.stopRegularAnimation(location.participant_id);
                        if (this.accuracyCircles[location.participant_id]) {
                            this.map.removeLayer(this.accuracyCircles[location.participant_id]);
                            delete this.accuracyCircles[location.participant_id];
                        }
                        if (this.animationCircles[location.participant_id]) {
                            this.map.removeLayer(this.animationCircles[location.participant_id]);
                            delete this.animationCircles[location.participant_id];
                        }
                        this.updateAccuracyCircle(location.participant_id, actualLat, actualLng, location.accuracy, circleColor);
                    } else {
                        if (this.accuracyCircles[location.participant_id]) {
                            this.map.removeLayer(this.accuracyCircles[location.participant_id]);
                            delete this.accuracyCircles[location.participant_id];
                        }
                        this.updateAccuracyCircle(location.participant_id, actualLat, actualLng, location.accuracy, circleColor);
                    }
                } else {
                    this.stopRegularAnimation(location.participant_id);
                    if (this.accuracyCircles[location.participant_id]) {
                        this.map.removeLayer(this.accuracyCircles[location.participant_id]);
                        delete this.accuracyCircles[location.participant_id];
                    }
                    if (this.animationCircles[location.participant_id]) {
                        this.map.removeLayer(this.animationCircles[location.participant_id]);
                        delete this.animationCircles[location.participant_id];
                    }
                }

                this.previousPositions[location.participant_id] = cur;
                if (!this.originalPositions) this.originalPositions = {};
                this.originalPositions[location.participant_id] = [location.latitude, location.longitude];
            }
            return;
        }

        if (!location.isSingleUpdate && this.speedHistory?.[location.participant_id]?.length > 0) {
            const last = this.speedHistory[location.participant_id].slice(-1)[0];
            const t = now - (this.lastSignificantMove[location.participant_id] || 0);
            if (t < 10000) {
                movementSpeed = last;
                speedReliable = false;
            }
        }

        if (location.isSingleUpdate && location.is_online && location.status === 'sharing' && !clusterInfo && !isInCluster && !isBackground) {
            this.positionHistory[location.participant_id].push(entry);
            const cut = now - 5000;  // 10秒→5秒に短縮
            this.positionHistory[location.participant_id] = this.positionHistory[location.participant_id].filter(e => e.time > cut);
            const hist = this.positionHistory[location.participant_id];
            let stationary = first;
            if (!first) {
                const t2 = now - 1500;
                const recent = hist.filter(e => e.time > t2);
                if (recent.length >= 2) {
                    const a = recent[0],
                        b = recent[recent.length - 1];
                    const d = this.calculateDistance(a.position[0], a.position[1], b.position[0], b.position[1]);
                    if (d < 2) {
                        stationary = true;
                        // 即座に消さず、カウンターで管理
                        if (!this.stationaryCount) this.stationaryCount = {};
                        this.stationaryCount[location.participant_id] = (this.stationaryCount[location.participant_id] || 0) + 1;
                        // 方向円の削除は後の処理（速度確定後）に委ねる
                    } else {
                        if (this.stationaryCount) this.stationaryCount[location.participant_id] = 0;
                    }
                }
            }
            if (!first && prev && !stationary && actualMoveDist >= CONFIG.MOVEMENT_THRESHOLD) {
                this.lastSignificantMove[location.participant_id] = now;
                isMoving = true;
                // 移動中はカウンターリセット
                if (this.notMovingCount) this.notMovingCount[location.participant_id] = 0;
            } else {
                // 即座にisMoving=falseにせず、カウンターで管理
                if (!this.notMovingCount) this.notMovingCount = {};
                this.notMovingCount[location.participant_id] = (this.notMovingCount[location.participant_id] || 0) + 1;
                // 3回連続で条件を満たさない場合のみfalseに
                if (this.notMovingCount[location.participant_id] >= 3) {
                    isMoving = false;
                    // 方向円の削除は後の処理（速度確定後）に委ねる
                } else {
                    // まだ猶予中、前の状態を維持
                    isMoving = this.lastSignificantMove[location.participant_id] && 
                               (now - this.lastSignificantMove[location.participant_id]) < 3000;
                }
            }
            // isMovingに関係なく、履歴があれば常に速度計算を行う
            if (hist.length >= 2) {
                // 直近3秒のデータを優先
                const recentCut = now - 3000;
                const recentHist = hist.filter(e => e.time > recentCut);
                const calcHist = recentHist.length >= 2 ? recentHist : hist;
                
                const a = calcHist[0],
                    b = calcHist[calcHist.length - 1];
                const d = this.calculateDistance(a.position[0], a.position[1], b.position[0], b.position[1]);
                const dt = (b.time - a.time) / 1000;
                if (dt >= 0.5) {  // 1秒→0.5秒に短縮
                    const raw = (d / dt) * 3.6;
                    const avgAcc = (a.accuracy + b.accuracy) / 2;
                    const accF = Math.max(0.5, Math.min(1, 50 / avgAcc));
                    if (raw < 200) {
                        let v = raw * accF;
                        speedReliable = dt >= 3 && avgAcc <= 50;
                        
                        // 自分自身の場合、共有開始から3秒未満は速度を表示しない
                        const isSelf = location.participant_id === state.participantId;
                        const timeSinceStart = isSelf && locationManager?.sharingStartTime 
                            ? (now - locationManager.sharingStartTime) 
                            : Infinity;
                        const delayMs = locationManager?.SPEED_DISPLAY_DELAY_MS || 3000;
                        
                        if (isSelf && timeSinceStart < delayMs) {
                            speedReliable = false;
                            v = 0; // 速度を0にして表示させない
                        }
                        
                        if (!this.speedHistory[location.participant_id]) this.speedHistory[location.participant_id] = [];
                        // 共有開始直後は速度履歴に追加しない
                        if (!isSelf || timeSinceStart >= delayMs) {
                            this.speedHistory[location.participant_id].push(v);
                            if (this.speedHistory[location.participant_id].length > 2) this.speedHistory[location.participant_id].shift();  // 3→2に
                        }
                        const avg = this.speedHistory[location.participant_id].length > 0 
                            ? this.speedHistory[location.participant_id].reduce((a, b) => a + b, 0) / this.speedHistory[location.participant_id].length
                            : 0;
                        movementSpeed = Math.round(avg * 10) / 10;
                        if (movementSpeed < 1) movementSpeed = 0;
                    }
                }
            }
            if (stationary || !isMoving) {
                // 上で計算したmovementSpeedをそのまま使う
                // ただし停止時は早めにクリア
                const t = now - (this.lastSignificantMove[location.participant_id] || 0);
                if (t > 3000 && movementSpeed < 3) {  // 3秒以上動きがなく、速度も3km/h未満なら完全停止
                    movementSpeed = 0;
                    speedReliable = false;
                    isMoving = false;
                    if (this.speedHistory[location.participant_id]) this.speedHistory[location.participant_id] = [];
                } else {
                    speedReliable = false;
                }
                this.startMovementStopTimer(location.participant_id);
            } else this.clearMovementStopTimer(location.participant_id);
            this.lastUpdateTimes[location.participant_id] = now;
        } else if (!location.is_online || location.status !== 'sharing' || isOffline) {
            if (this.positionHistory[location.participant_id]) this.positionHistory[location.participant_id] = [];
            if (this.speedHistory[location.participant_id]) this.speedHistory[location.participant_id] = [];
            if (this.lastSignificantMove[location.participant_id]) delete this.lastSignificantMove[location.participant_id];
            isMoving = false;
            this.clearMovementStopTimer(location.participant_id);
        }

        const popup = this.createPopupContent(location, name, color, stayMinutes, isBackground, isInCluster, clusterSize, movementSpeed, speedReliable);

        if (this.markers[location.participant_id]) {
            const marker = this.markers[location.participant_id];
            
            // バックグラウンドタイムスタンプの更新
            if (isBackground) {
                if (location.background_entered_at) {
                    marker.backgroundTimestamp = location.background_entered_at;
                } else if (!marker.backgroundTimestamp) {
                    marker.backgroundTimestamp = location.last_updated;
                }
            } else {
                // フォアグラウンドに戻ったらクリア
                marker.backgroundTimestamp = null;
            }
            
            if (clusterInfo || isInCluster) {
                marker.setLatLng(cur);
                this.stopMovementAnimation(location.participant_id);
                if (this.directionIndicators[location.participant_id]) {
                    if (this.map.hasLayer(this.directionIndicators[location.participant_id])) this.map.removeLayer(this.directionIndicators[location.participant_id]);
                    delete this.directionIndicators[location.participant_id];
                }
            } else if (!first && prev && !isOffline && isMoving && actualMoveDist >= CONFIG.MOVEMENT_THRESHOLD) {
                const bearing = this.calculateBearing(prev[0], prev[1], cur[0], cur[1]);
                this.animateMarkerMovement(location.participant_id, marker, prev, cur, bearing, color, true);
            } else {
                marker.setLatLng(cur);
                // 速度が表示されている間は方向円を維持する
                const displayedSpeed = isMoving ? movementSpeed : 0;
                if (displayedSpeed > 0 && this.directionIndicators[location.participant_id]) {
                    // 速度表示中は方向円を維持（位置のみ更新）
                    const ind = this.directionIndicators[location.participant_id];
                    ind.setLatLng(cur);
                } else if (displayedSpeed <= 0 && this.directionIndicators[location.participant_id]) {
                    // 速度が0になったら方向円を削除
                    this.map.removeLayer(this.directionIndicators[location.participant_id]);
                    delete this.directionIndicators[location.participant_id];
                }
                this.stopMovementAnimation(location.participant_id);
            }
            marker.setIcon(this.createCustomMarker(name, color, isBackground, stayMinutes, isInCluster, clusterSize, 0, isOffline, isMoving ? movementSpeed : 0, speedReliable, location.participant_id));
            marker.bindPopup(popup);
            
            // 自分のマーカーが更新された場合、ローディングを非表示に
            if (location.participant_id === state.participantId && 
                window.locationManager && 
                locationManager.waitingForMarker) {
                locationManager.waitingForMarker = false;
                locationManager.isStartingShare = false;
                locationManager.hideMarkerLoadingIndicator();
                
                // 通知がまだなら表示（マーカーがDOMに存在することを確認）
                if (!locationManager.sharingNotificationShown && marker._icon) {
                    locationManager.sharingNotificationShown = true;
                    if (window.notificationManager) {
                        notificationManager.showNotification({
                            title: '位置共有を開始しました',
                            body: '他の参加者にあなたの位置が共有されています',
                            type: 'success',
                            duration: 4000,
                            vibrate: [200, 100, 200]
                        });
                    }
                }
            }
            
            if (state.followingParticipantId === location.participant_id) {
                this.map.panTo({ lat: cur[0], lng: cur[1] });
            }
        } else {
            // ★ 先に仮のマーカーを作成して登録
            const iconData = this.createCustomMarker(name, color, isBackground, stayMinutes, isInCluster, clusterSize, 0, isOffline, isMoving ? movementSpeed : 0, speedReliable, location.participant_id);
            
            const marker = new CustomMarkerOverlay(
                new google.maps.LatLng(cur[0], cur[1]),
                iconData.html,
                this.map,
                {
                    onClick: () => {
                        if (isOffline) return;
                        state.followingParticipantId = location.participant_id;
                        const pos = marker.getPosition();
                        const desired = this.getPreferredZoom(location.participant_id);
                        const next = Math.max(this.map.getZoom(), desired);
                        this.map.setCenter(pos);
                        this.map.setZoom(next);
                        
                        // InfoWindow表示
                        if (this.infoWindow) {
                            this.infoWindow.setContent(popup);
                            this.infoWindow.setPosition(pos);
                            this.infoWindow.open(this.map);
                        }
                    }
                }
            );
            
            // ★ backgroundTimestampを設定
            if (isBackground && location.background_entered_at) {
                marker.backgroundTimestamp = location.background_entered_at;
            }
            
            // ★ this.markersに先に登録
            this.markers[location.participant_id] = marker;
            marker._popupContent = popup;
            
            // 自分のマーカーが新規作成される場合、通知を表示
            if (location.participant_id === state.participantId && 
                window.locationManager && 
                !locationManager.sharingNotificationShown) {
                
                // Google Maps版: 少し遅延してから通知表示
                setTimeout(() => {
                    if (marker.getElement()) {
                        locationManager.sharingNotificationShown = true;
                        locationManager.waitingForMarker = false;
                        locationManager.isStartingShare = false;
                        locationManager.hideMarkerLoadingIndicator();
                        
                        if (window.notificationManager) {
                            notificationManager.showNotification({
                                title: '位置共有を開始しました',
                                body: '他の参加者にあなたの位置が共有されています',
                                type: 'success',
                                duration: 4000,
                                vibrate: [200, 100, 200]
                            });
                        }
                    }
                }, 100);
            }
            
            this.lastUpdateTimes[location.participant_id] = now;
            this.lastSignificantMove[location.participant_id] = now;
            isMoving = false;
        }

        this.previousPositions[location.participant_id] = cur;
        if (!this.originalPositions) this.originalPositions = {};
        this.originalPositions[location.participant_id] = [location.latitude, location.longitude];

        // 円
        if (location.status === 'sharing' && !clusterInfo && !isInCluster && !isOffline) {
            const circleColor = isBackground ? '#6c757d' : color;
            if (location.isSingleUpdate) {
                const isNowMoving = isMoving && actualMoveDist >= CONFIG.MOVEMENT_THRESHOLD;
                if (isNowMoving) {
                    this.stopRegularAnimation(location.participant_id);
                    if (this.accuracyCircles[location.participant_id]) {
                        this.map.removeLayer(this.accuracyCircles[location.participant_id]);
                        delete this.accuracyCircles[location.participant_id];
                    }
                    this.updateAccuracyCircle(location.participant_id, actualLat, actualLng, location.accuracy, circleColor);
                    this.createRippleAnimation(location.participant_id, actualLat, actualLng, circleColor, location.accuracy);
                } else {
                    this.stopRegularAnimation(location.participant_id);
                    if (!this.accuracyCircles[location.participant_id]) {
                        this.updateAccuracyCircle(location.participant_id, actualLat, actualLng, location.accuracy, circleColor);
                    } else {
                        this.accuracyCircles[location.participant_id].setLatLng([actualLat, actualLng]);
                    }
                }
            } else {
                if (!this.accuracyCircles[location.participant_id]) {
                    this.updateAccuracyCircle(location.participant_id, actualLat, actualLng, location.accuracy, circleColor);
                } else {
                    this.accuracyCircles[location.participant_id].setLatLng([actualLat, actualLng]);
                    this.accuracyCircles[location.participant_id].setStyle({
                        color: circleColor,
                        fillColor: circleColor
                    });
                }
            }
        } else {
            this.stopRegularAnimation(location.participant_id);
            if (this.accuracyCircles[location.participant_id]) {
                this.map.removeLayer(this.accuracyCircles[location.participant_id]);
                delete this.accuracyCircles[location.participant_id];
            }
            if (this.animationCircles[location.participant_id]) {
                this.map.removeLayer(this.animationCircles[location.participant_id]);
                delete this.animationCircles[location.participant_id];
            }
        }
    }

    // ========================================
    // アニメーション
    // ========================================
    startMovementStopTimer(id) {
        this.clearMovementStopTimer(id);
        if (!this.directionIndicators[id]) return;
        this.movementStopTimers[id] = {
            startTime: Date.now(),
            stopped: true
        };
    }
    clearMovementStopTimer(id) {
        if (!this.movementStopTimers) return;
        if (this.movementStopTimers[id]) delete this.movementStopTimers[id];
    }

    // --- マーカー移動アニメーション ---
    animateMarkerMovement(pid, marker, fromPos, toPos, bearing, color, isMoving = false) {
        const participant = state.participantsData.find(p => p.participant_id === pid);
        if (participant && participant.isInCluster) {
            marker.setLatLng(toPos);
            return;
        }

        const dist = this.calculateDistance(fromPos[0], fromPos[1], toPos[0], toPos[1]);
        if (dist < 2) {
            marker.setLatLng(toPos);
            if (isMoving) {
                if (!this.directionIndicators[pid]) this.createDirectionIndicator(pid, toPos, bearing, color);
                else {
                    const ind = this.directionIndicators[pid];
                    ind.setLatLng(toPos);
                    const el = ind.getElement();
                    if (el) {
                        const r = el.querySelector('.arrow-rotation-container');
                        if (r) {
                            r.style.transition = 'none';
                            r.style.transform = `rotate(${bearing}deg)`;
                        }
                    }
                }
            }
            return;
        }
        if (this.movementTrackers[pid]) cancelAnimationFrame(this.movementTrackers[pid].animationId);
        if (isMoving && !this.directionIndicators[pid]) this.createDirectionIndicator(pid, fromPos, bearing, color);

        const duration = 1000,
            start = Date.now();
        const animate = () => {
            const t = Date.now() - start,
                p = Math.min(t / duration, 1),
                e = 1 - Math.pow(1 - p, 3);
            const lat = fromPos[0] + (toPos[0] - fromPos[0]) * e,
                lng = fromPos[1] + (toPos[1] - fromPos[1]) * e;
            marker.setLatLng([lat, lng]);
            if (isMoving && this.directionIndicators[pid]) {
                const ind = this.directionIndicators[pid];
                ind.setLatLng([lat, lng]);
                const el = ind.getElement();
                if (el) {
                    const r = el.querySelector('.arrow-rotation-container');
                    if (r) {
                        r.style.transition = 'none';
                        r.style.transform = `rotate(${bearing}deg)`;
                    }
                }
            }
            if (p < 1) {
                this.movementTrackers[pid] = {
                    animationId: requestAnimationFrame(animate),
                    isMoving
                };
            } else {
                if (!isMoving && this.movementStopTimers[pid]) this.stopMovementAnimation(pid);
            }
        };
        this.movementTrackers[pid] = {
            animationId: requestAnimationFrame(animate),
            isMoving
        };
    }

    // --- 方向インジケーター ---
    createDirectionIndicator(pid, position, bearing, colorOrOptions) {
        // === 色決定：基本は青、60km/h を超えたら赤（明示color優先） ===
        const speed = (locationManager?.smoothedSpeed ?? 0);
        const speedKmh = speed * 3.6;
        const autoColor = (speedKmh > 60) ? '#ff4444' : '#007bff';
        const explicitColor =
            (typeof colorOrOptions === 'string') ? colorOrOptions :
            (colorOrOptions && colorOrOptions.color) ? colorOrOptions.color :
            null;
        const fillColor = explicitColor || autoColor;

        // === CSSを一度だけ注入 ===
        if (!document.getElementById('direction-fairy-style')) {
            const style = document.createElement('style');
            style.id = 'direction-fairy-style';
            style.textContent = `
        /* --- Direction "fairy light" styles --- */
        .direction-fairy .fairy-core{
        background: radial-gradient(circle, rgba(255,255,255,.95) 0%, currentColor 45%, rgba(255,255,255,0) 72%);
        border-radius: 999px;
        box-shadow:
            0 0 6px currentColor,
            0 0 12px currentColor,
            0 0 24px currentColor,
            0 0 32px rgba(255,255,255,.35);
        animation: fairyPulse 1.6s ease-in-out infinite, fairyFlicker 2.2s ease-in-out infinite;
        will-change: transform, filter, opacity;
        }

        .direction-fairy .fairy-trail{
        background: linear-gradient(to bottom, currentColor 0%, rgba(0,0,0,0) 100%);
        border-radius: 999px;
        filter: blur(0.6px);
        opacity: .85;
        animation: trailWave 1.8s ease-in-out infinite;
        will-change: transform, opacity;
        }

        @keyframes fairyPulse{
        0%,100% { transform: scale(1);   opacity: .95; }
        50%     { transform: scale(1.24); opacity: 1;   }
        }

        @keyframes fairyFlicker{
        0%,100% { filter: drop-shadow(0 0 4px currentColor) drop-shadow(0 0 10px currentColor); }
        50%     { filter: drop-shadow(0 0 6px currentColor) drop-shadow(0 0 16px currentColor); }
        }

        @keyframes trailWave{
        0%,100% { opacity: .85; transform: translateX(-50%) scaleY(1); }
        50%     { opacity: .60; transform: translateX(-50%) scaleY(.86); }
        }
        `.trim();
            document.head.appendChild(style);
        }

        // === 既存インジケータ（位置・向き・色）更新 ===
        if (this.directionIndicators[pid]) {
            const ind = this.directionIndicators[pid];
            ind.setLatLng(position);
            const el = ind.getElement();
            if (el) {
                const r = el.querySelector('.arrow-rotation-container');
                if (r) {
                    r.style.transition = 'none';
                    r.style.transform = `rotate(${bearing}deg)`;
                    r.style.color = fillColor; // currentColor で全体の色を反映
                }
            }
            return;
        }

        // === 表示サイズは固定（停止時サイズ） ===
        const wrapSize = 90; // ラッパ
        const circleSize = 70; // 方向円
        const border = 2; // 方向円の線幅

        // “妖精の光”パーツの寸法
        const coreSize = 14; // 発光コア
        const tailWidth = 8; // 尻尾の幅
        const tailLen = 22; // 尻尾の長さ

        // さらに外周寄りに（marginを小さく）
        const margin = -4; // px: 外周との余白（0〜1で微調整）

        // 方向円の内側・外周寄りに配置（bearing 0°で上方向、回転で方位追従）
        const radius = (circleSize / 2) - border - (coreSize / 2) - margin; // 中心からの距離を最大寄りに
        const topPx = (wrapSize / 2) - radius - (coreSize / 2);

        const html = `
    <div class="direction-indicator-wrapper direction-fairy"
         style="position:relative;width:${wrapSize}px;height:${wrapSize}px;display:flex;align-items:center;justify-content:center;pointer-events:none;">
      <!-- 方向円 -->
      <div style="position:absolute;width:${circleSize}px;height:${circleSize}px;border:${border}px solid white;border-radius:50%;
                  opacity:.9;box-shadow:0 0 10px rgba(0,0,0,.2);"></div>

      <!-- bearingで回転（currentColorで色が決まる） -->
      <div class="arrow-rotation-container"
           style="position:absolute;width:100%;height:100%;transform:rotate(${bearing}deg);
                  transform-origin:center center;will-change:transform;color:${fillColor};">
        <!-- 妖精の光（外周寄り） -->
        <div class="fairy"
             style="position:absolute;left:50%;top:${topPx}px;width:${coreSize}px;height:${coreSize}px;transform:translateX(-50%);">
          <!-- 尻尾（中心側へ伸びる） -->
          <div class="fairy-trail"
               style="position:absolute;left:50%;top:${coreSize/2}px;width:${tailWidth}px;height:${tailLen}px;transform:translateX(-50%);"></div>
          <!-- 発光コア -->
          <div class="fairy-core"
               style="position:absolute;left:0;top:0;width:100%;height:100%;"></div>
        </div>
      </div>
    </div>`;

        const icon = L.divIcon({
            html,
            className: 'direction-indicator direction-fairy',
            iconSize: [wrapSize, wrapSize],
            iconAnchor: [45, 65]
        });

        const m = L.marker(position, {
            icon,
            interactive: false,
            pane: this.PANES.direction
        });
        m.addTo(this.map);
        this.directionIndicators[pid] = m;
    }

    // --- アニメーション停止 ---
    stopMovementAnimation(id) {
        if (this.movementTrackers?.[id]) {
            if (this.movementTrackers[id].animationId) cancelAnimationFrame(this.movementTrackers[id].animationId);
            delete this.movementTrackers[id];
        }
        this.clearMovementStopTimer(id);
    }

    // ========================================
    // ポップアップ・マーカー描画
    // ========================================
createPopupContent(location, name, color, stay, isBG, isInCluster = false, clusterSize = 1, spd = 0, rel = false) {
    const d = document.createElement('div');
    const isOffline = this._isOffline(location);
    
    // 名前表示
    const nameDiv = document.createElement('div');
    nameDiv.style.color = color;
    nameDiv.style.fontWeight = 'bold';
    if (isOffline) nameDiv.innerHTML = `${name} <span style="color:#dc3545;font-size:12px;">[オフライン]</span>`;
    else nameDiv.textContent = name;
    d.appendChild(nameDiv);

    // クラスタ表示
    if (isInCluster && clusterSize > 1 && location.is_online) {
        const c = document.createElement('div');
        c.style.cssText = 'color:#dc3545;font-weight:bold;font-size:12px;';
        c.innerHTML = '<i class="fas fa-users"></i> 近くにメンバーがいます';
        d.appendChild(c);
    }

    // 時間表示
    const timeDiv = document.createElement('div');
    if (isOffline) {
        const elapsed = this._formatElapsedTime(location.last_seen_at || location.last_updated);
        timeDiv.innerHTML = `<span style="color:#dc3545;">最終確認: ${elapsed || '不明'}</span>`;
    } else if (isBG) {
        const elapsed = this._formatElapsedTime(location.background_entered_at || location.last_updated);
        timeDiv.textContent = elapsed || 'バックグラウンド';
    } else {
        timeDiv.textContent = `最終更新: ${new Date(location.last_updated).toLocaleTimeString()}`;
    }
    d.appendChild(timeDiv);

    // 精度表示
    const acc = document.createElement('div');
    let txt = '';
    if (isOffline) {
        txt = 'オフライン（最後の位置）';
        acc.style.color = '#dc3545';
        acc.style.fontStyle = 'italic';
    } else if (location.status === 'waiting') {
        txt = location.participant_id === state.participantId ? '位置共有を開始してください' : '位置共有待ち';
    } else if (!location.accuracy || location.accuracy <= 0) {
        txt = '精度: 不明';
    } else if (location.accuracy > 1000) {
        txt = '精度: 低精度';
    } else {
        txt = `精度: ${Math.round(location.accuracy)}m`;
    }
    acc.textContent = txt;
    d.appendChild(acc);

    if (!isOffline && !isBG) {
        if (spd >= 3) {
            const s = document.createElement('div');
            s.style.color = '#2196F3';
            s.style.fontWeight = 'bold';
            const display = Math.round(spd);
            const t = (spd >= 40) ? `${display}km/h` : ((!rel && spd < 5) ? `${display}km/h` : `約${display}km/h`);
            s.textContent = `移動中 ${t}`;
            d.appendChild(s);
        } else if (stay >= 1) {
            const s = document.createElement('div');
            s.style.color = '#ff9800';
            s.style.fontWeight = 'bold';
            if (stay >= 60) {
                const h = Math.floor(stay / 60),
                    m = stay % 60;
                s.textContent = m > 0 ? `${h}時間${m}分滞在中` : `${h}時間滞在中`;
            } else s.textContent = `${stay}分滞在中`;
            d.appendChild(s);
        }
    }
    if (isBG && !isOffline) {
        const b = document.createElement('div');
        b.style.cssText = 'color:#6c757d;font-style:italic;';
        b.innerHTML = '<i class="fas fa-mobile-alt"></i> バックグラウンド';
        d.appendChild(b);
    }

    if (location.latitude != null && location.longitude != null && location.latitude !== 999.0 && location.longitude !== 999.0 && !isNaN(location.latitude) && !isNaN(location.longitude)) {
        const hr = document.createElement('div');
        hr.style.marginTop = '10px';
        hr.style.marginBottom = '5px';
        hr.style.borderTop = '1px solid #eee';
        d.appendChild(hr);
        const btn = document.createElement('button');
        btn.className = 'btn btn-primary btn-sm';
        btn.style.cssText = 'width:100%;margin-bottom:5px;display:flex;align-items:center;justify-content:center;gap:6px;font-size:13px;padding:6px 12px;border-radius:6px;transition:.2s;';
        btn.innerHTML = '<i class="fas fa-route"></i> Google Mapsで案内';
        btn.onclick = () => this.openGoogleMapsNavigation(location);
        btn.onmouseenter = () => {
            btn.style.transform = 'scale(1.02)';
            btn.style.boxShadow = '0 4px 12px rgba(0,123,255,.3)';
        };
        btn.onmouseleave = () => {
            btn.style.transform = 'scale(1)';
            btn.style.boxShadow = 'none';
        };
        d.appendChild(btn);
    }
    return d;
}

    openGoogleMapsNavigation(location) {
        const lat = location.latitude,
            lng = location.longitude;
        const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
        const url = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=walking`;
        const opened = window.open(url, '_blank', 'noopener,noreferrer');
        if (opened) this.map.closePopup();
    }

createCustomMarker(name, color, isBackground = false, stayMinutes = 0, isInCluster = false, clusterSize = 1, clusterIndex = 0, isOffline = false, movementSpeed = 0, speedReliable = false, participantId = null) {
    const initials = this.getInitials(name);

    let markerStyle = '';
    let backgroundIndicator = '';
    let clusterStyle = '';
    let clusterAnimation = '';

    if (isBackground) {
        markerStyle = `
            background-color: ${color};
            opacity: 0.7;
            position: relative;
        `;
        
        // バックグラウンド開始時刻を取得
        let bgTimestamp = null;
        if (participantId && this.markers[participantId]) {
            bgTimestamp = this.markers[participantId].backgroundTimestamp;
        }
        if (!bgTimestamp) {
            const participant = state.participantsData.find(p => p.participant_id === participantId);
            if (participant && participant.background_entered_at) {
                bgTimestamp = participant.background_entered_at;
            }
        }
        
        // 経過時間を計算
        const timeText = this._formatElapsedTime(bgTimestamp) || '0分前';
        
        backgroundIndicator = `
            <div style="
                position: absolute;
                top: -25px;
                left: 50%;
                transform: translateX(-50%);
                background: rgba(108, 117, 125, 0.9);
                color: white;
                font-size: 10px;
                padding: 2px 6px;
                border-radius: 8px;
                white-space: nowrap;
                font-weight: 500;
                border: 1px solid rgba(255, 255, 255, 0.3);
                box-shadow: 0 2px 4px rgba(0,0,0,0.3);
                z-index: 1000;
            ">${timeText}</div>
        `;
    } else if (isInCluster && clusterSize > 1) {
        const hueRotation = (clusterIndex * 60) % 360;
        clusterStyle = `
            background: linear-gradient(45deg, ${color}, ${this.lightenColor(color, 20)});
            border: 3px solid transparent;
            background-clip: padding-box;
            box-shadow:
                0 0 20px rgba(${this.hexToRgb(color)}, 0.6),
                inset 0 0 20px rgba(255, 255, 255, 0.1);
            position: relative;
            overflow: visible;
        `;
        clusterAnimation = `animation: clusterGlow 2s infinite alternate;`;
        markerStyle = clusterStyle;
    } else {
        markerStyle = `
            background-color: ${color};
            position: relative;
        `;
    }

    let statusIndicator = '';
    if (!isBackground) {
        if (movementSpeed >= 3) {
            let speedIcon = '🚶';
            let bgGradient = 'linear-gradient(135deg, #4CAF50 0%, #66BB6A 100%)';
            let displaySpeed = Math.round(movementSpeed);

            if (movementSpeed >= 130) {
                speedIcon = '  ';
                bgGradient = 'linear-gradient(135deg, #363ff4ff 0%, #50afefff 100%)';
            } else if (movementSpeed >= 40) {
                speedIcon = '🚗';
                bgGradient = 'linear-gradient(135deg, #FF5722 0%, #FF7043 100%)';
            } else if (movementSpeed >= 20) {
                speedIcon = '🚲';
                bgGradient = 'linear-gradient(135deg, #1da037ff 0%, #22a616ff 100%)';
            } else if (movementSpeed >= 10) {
                speedIcon = '🏃';
                bgGradient = 'linear-gradient(135deg, #FFC107 0%, #FFD54F 100%)';
            }

            const speedText = (movementSpeed >= 40) ?
                `${displaySpeed}km/h` :
                ((!speedReliable && movementSpeed < 5) ? `約${displaySpeed}km/h` : `${displaySpeed}km/h`);

            statusIndicator = `
                <div style="
                    position: absolute;
                    top: -37px;
                    left: 50%;
                    transform: translateX(-50%);
                    background: ${bgGradient};
                    color: white;
                    font-size: ${movementSpeed >= 60 ? '11px' : '10px'};
                    padding: 4px 8px;
                    border-radius: 12px;
                    white-space: nowrap;
                    font-weight: 600;
                    border: 1px solid rgba(255, 255, 255, 0.3);
                    box-shadow: 0 4px 15px rgba(0,0,0,0.2);
                    z-index: 1001;
                    backdrop-filter: blur(10px);
                    animation: ${movementSpeed >= 60 ? 'speedPulseFast' : 'speedPulse'} 1.5s infinite ease-in-out;
                ">${speedIcon} ${speedText}</div>
            `;
        } else if (stayMinutes >= 1) {
            let stayText = '';
            if (stayMinutes >= 60) {
                const hours = Math.floor(stayMinutes / 60);
                const minutes = stayMinutes % 60;
                stayText = minutes > 0 ? `⏰ ${hours}時間${minutes}分滞在` : `⏰ ${hours}時間滞在`;
            } else {
                stayText = `⏰ ${stayMinutes}分滞在`;
            }
            statusIndicator = `
                <div style="
                    position: absolute;
                    top: -37px;
                    left: 50%;
                    transform: translateX(-50%);
                    background: linear-gradient(135deg, #ff9a9e 0%, #fecfef 50%, #fecfef 100%);
                    color: #333;
                    font-size: 10px;
                    padding: 4px 8px;
                    border-radius: 12px;
                    white-space: nowrap;
                    font-weight: 600;
                    border: 1px solid rgba(255, 255, 255, 0.3);
                    box-shadow: 0 4px 15px rgba(0,0,0,0.2);
                    z-index: 1001;
                    backdrop-filter: blur(10px);
                    animation: stayTimePulse 2s infinite ease-in-out;
                ">${stayText}</div>
            `;
        }
    }

    let clusterIndicator = '';
    if (isInCluster && clusterSize > 1) {
        clusterIndicator = `
            <div style="
                position: absolute;
                top: -8px;
                right: -8px;
                background: linear-gradient(135deg, #ff6b6b, #ee5a52);
                color: white;
                font-size: 10px;
                padding: 0;
                width: 24px;
                height: 24px;
                border-radius: 50%;
                font-weight: bold;
                display: flex;
                align-items: center;
                justify-content: center;
                border: 2px solid white;
                box-shadow: 0 2px 10px rgba(0, 0, 0, 0.3);
                z-index: 1002;
                animation: bounce 1s infinite;
            ">
                ${clusterSize}
            </div>
        `;
    }

    let sparkleEffect = '';
    if (isInCluster) {
        sparkleEffect = `
            <div class="sparkle-container" style="
                position: absolute;
                top: -6px; left: -6px; right: -6px; bottom: -6px;
                pointer-events: none;
                z-index: 999;
            ">
                <div class="sparkle" style="position:absolute; top:10%; left:18%;  animation: sparkle 1.5s infinite;">✨</div>
                <div class="sparkle" style="position:absolute; top:65%; right:10%; animation: sparkle 1.8s infinite 0.3s;">⭐</div>
                <div class="sparkle" style="position:absolute; bottom:15%; left:60%; animation: sparkle 1.2s infinite 0.6s;">💫</div>
            </div>
        `;
    }

    const markerHtml = `
        <div class="custom-marker" style="${markerStyle} ${clusterAnimation} transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1); transform-style: preserve-3d;">
            ${initials}
            ${backgroundIndicator}
            ${statusIndicator}
            ${clusterIndicator}
            ${sparkleEffect}
        </div>
        <style>
            @keyframes speedPulse {
                0%, 100% { transform: translateX(-50%) scale(1); opacity: 0.95; }
                50%      { transform: translateX(-50%) scale(1.05); opacity: 1; }
            }
            @keyframes speedPulseFast {
                0%, 100% { transform: translateX(-50%) scale(1); opacity: 0.95; }
                50%      { transform: translateX(-50%) scale(1.08); opacity: 1; }
            }
            @keyframes stayTimePulse {
                0%, 100% { transform: translateX(-50%) scale(1); opacity: 0.9; }
                50%      { transform: translateX(-50%) scale(1.05); opacity: 1; }
            }
            @keyframes clusterGlow {
                0%   { box-shadow: 0 0 20px rgba(${this.hexToRgb(color)}, 0.6), inset 0 0 20px rgba(255, 255, 255, 0.1); }
                100% { box-shadow: 0 0 30px rgba(${this.hexToRgb(color)}, 0.9), inset 0 0 25px rgba(255, 255, 255, 0.2); }
            }
            @keyframes bounce {
                0%, 100% { transform: scale(1); }
                50%      { transform: scale(1.1); }
            }
            @keyframes sparkle {
                0%, 100% { opacity: 0; transform: scale(0.5) rotate(0deg); }
                50%      { opacity: 1; transform: scale(1) rotate(180deg); }
            }
        </style>
    `;

    // Google Maps用: HTML文字列を含むオブジェクトを返す
    return {
        html: markerHtml,
        className: 'custom-div-icon',
        iconSize: [40, 40],
        iconAnchor: [20, 45],
        popupAnchor: [0, -40]
    };
}

    // --- 精度円 ---
    updateAccuracyCircle(pid, lat, lng, acc, color) {
        if (this.accuracyCircles[pid]) {
            this.accuracyCircles[pid].setMap(null);
            delete this.accuracyCircles[pid];
        }
        if (!acc || acc <= 0 || acc > 1000) return;

        const clusterInfo = this.getCurrentClusterInfo(pid);
        let aLat = lat,
            aLng = lng;
        if (clusterInfo) {
            const sorted = [...clusterInfo.participants].sort((a, b) => a.participant_id.localeCompare(b.participant_id));
            const idx = sorted.findIndex(p => p.participant_id === pid);
            if (idx !== -1) {
                const ang = 2 * Math.PI * idx / sorted.length,
                    r = CONFIG.CLUSTER_OFFSET_RADIUS;
                aLat = clusterInfo.clusterCenter.lat + (r * 0.00001) * Math.cos(ang);
                aLng = clusterInfo.clusterCenter.lng + (r * 0.00001) * Math.sin(ang);
            }
        }
        this.accuracyCircles[pid] = new google.maps.Circle({
            map: this.map,
            center: { lat: aLat, lng: aLng },
            radius: acc,
            strokeColor: color,
            strokeOpacity: 0.5,
            strokeWeight: 2,
            fillColor: color,
            fillOpacity: 0.18,
            clickable: false
        });
    }

    // --- リップルアニメーション ---
    createRippleAnimation(pid, lat, lng, color, acc) {
        this.stopRegularAnimation(pid);

        const clusterInfo = this.getCurrentClusterInfo(pid);
        let aLat = lat,
            aLng = lng;
        if (clusterInfo) {
            const sorted = [...clusterInfo.participants].sort((a, b) => a.participant_id.localeCompare(b.participant_id));
            const idx = sorted.findIndex(p => p.participant_id === pid);
            if (idx !== -1) {
                const ang = 2 * Math.PI * idx / sorted.length,
                    r = CONFIG.CLUSTER_OFFSET_RADIUS;
                aLat = clusterInfo.clusterCenter.lat + (r * 0.00001) * Math.cos(ang);
                aLng = clusterInfo.clusterCenter.lng + (r * 0.00001) * Math.sin(ang);
            }
        }
        const maxR = (!acc || acc <= 0 || acc > 1000) ? 50 : acc;
        
        // Google Mapsの円を作成
        const c = new google.maps.Circle({
            map: this.map,
            center: { lat: aLat, lng: aLng },
            radius: 8,
            strokeColor: color,
            strokeOpacity: 0.8,
            strokeWeight: 3,
            fillColor: color,
            fillOpacity: 0.3,
            clickable: false
        });
        this.animationCircles[pid] = c;

        const duration = 1500,
            start = Date.now(),
            r0 = 8;
        if (this.rippleAnimationFrames?.[pid]) {
            cancelAnimationFrame(this.rippleAnimationFrames[pid]);
            delete this.rippleAnimationFrames[pid];
        }
        if (!this.rippleAnimationFrames) this.rippleAnimationFrames = {};
        const step = () => {
            const t = Date.now() - start,
                p = t / duration;
            if (p >= 1) {
                c.setRadius(maxR);
                c.setOptions({
                    strokeOpacity: 0.2,
                    fillOpacity: 0.05,
                    strokeWeight: 2
                });
                delete this.rippleAnimationFrames[pid];
                return;
            }
            const e = 1 - Math.pow(1 - p, 3),
                r = r0 + (maxR - r0) * e,
                op = 0.8 * (1 - p * 0.75),
                fop = 0.3 * (1 - p * 0.83);
            c.setRadius(r);
            c.setOptions({
                strokeOpacity: op,
                fillOpacity: fop,
                strokeWeight: Math.max(2, 3 * (1 - p * 0.33))
            });
            this.rippleAnimationFrames[pid] = requestAnimationFrame(step);
        };
        this.rippleAnimationFrames[pid] = requestAnimationFrame(step);
    }
    stopRegularAnimation(pid) {
        if (this.animationCircles[pid]) {
            this.animationCircles[pid].setMap(null);
            delete this.animationCircles[pid];
        }
        if (this.rippleAnimationFrames?.[pid]) {
            cancelAnimationFrame(this.rippleAnimationFrames[pid]);
            delete this.rippleAnimationFrames[pid];
        }
    }

    // --- オートフィット ---
    resetAutoFit() {
        state.userInteracted = false;
        state.autoFitEnabled = true;
        state.followingParticipantId = null;
        if (state.followingGroup) {
            state.followingGroup = null;
            this.stopGroupFollowingTimer();
        }
        
        const markerList = Object.values(this.markers).filter(Boolean);
        if (markerList.length > 0) {
            if (markerList.length === 1) {
                const m = markerList[0];
                const pos = m.getPosition();
                this.map.setCenter({ lat: pos.lat(), lng: pos.lng() });
                this.map.setZoom(15);
            } else {
                const bounds = new google.maps.LatLngBounds();
                markerList.forEach(m => {
                    const pos = m.getPosition();
                    if (pos) bounds.extend(pos);
                });
                Object.values(this.accuracyCircles).forEach(c => {
                    if (c && c.getCenter) bounds.extend(c.getCenter());
                });
                this.map.fitBounds(bounds, { top: 50, right: 50, bottom: 50, left: 50 });
            }
        }
    }

    // --- 単一マーカーラッパー ---
    updateSingleMarkerOnly(location) {
        if (!this.mapInitialized) {
            console.warn('マップ未初期化');
            return;
        }
        const ok = location.latitude !== null && location.longitude !== null && location.latitude !== 999.0 && location.longitude !== 999.0 && !isNaN(location.latitude) && !isNaN(location.longitude);
        if (!ok) {
            this.removeMarker(location.participant_id);
            return;
        }
        const clusterInfo = this.getCurrentClusterInfo(location.participant_id);
        const isOffline = location.is_online === false || location.status === 'stopped';
        const markerLocation = {
            ...location,
            isOffline,
            isInCluster: !!clusterInfo,
            clusterSize: clusterInfo ? clusterInfo.participants.length : 1,
            isSingleUpdate: true
        };
        this.updateSingleMarker(markerLocation);
    }

    // ========================================
    // ユーティリティ
    // ========================================
    
    // オフライン状態判定
    _isOffline(location) {
        return location.isOffline || !location.is_online || location.status === 'stopped';
    }
    
    // 経過時間のフォーマット
    _formatElapsedTime(timestamp) {
        if (!timestamp) return null;
        try {
            const diff = Math.floor((Date.now() - new Date(timestamp)) / 60000);
            if (diff < 60) return `${diff}分前`;
            const hours = Math.floor(diff / 60);
            const minutes = diff % 60;
            if (diff < 1440) {
                return minutes > 0 ? `${hours}時間${minutes}分前` : `${hours}時間前`;
            }
            return `${Math.floor(diff / 1440)}日前`;
        } catch (e) {
            return null;
        }
    }

    // === 色/ラベル ===
    lightenColor(hex, percent) {
        const num = parseInt(hex.replace('#', ''), 16),
            amt = Math.round(2.55 * percent);
        const R = (num >> 16) + amt,
            G = (num >> 8 & 0x00FF) + amt,
            B = (num & 0x0000FF) + amt;
        return "#" + (0x1000000 + (R < 255 ? R < 1 ? 0 : R : 255) * 0x10000 + (G < 255 ? G < 1 ? 0 : G : 255) * 0x100 + (B < 255 ? B < 1 ? 0 : B : 255)).toString(16).slice(1);
    }
    hexToRgb(hex) {
        const r = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
        return r ? `${parseInt(r[1],16)}, ${parseInt(r[2],16)}, ${parseInt(r[3],16)}` : '255, 107, 107';
    }
    getInitials(name) {
        if (!name) return 'UN';
        const n = name.substring(0, 30);
        return n.substring(0, 2).toUpperCase();
    }
    getParticipantColor(id) {
        if (!state.participantColors[id]) state.participantColors[id] = this.getDeterministicColor(id);
        return state.participantColors[id];
    }
    
    /**
     * 参加者IDから決定的に色を生成（全端末で同じIDは同じ色）
     * 色相環を使用して近しい色が隣接しないように配置
     */
    getDeterministicColor(id) {
        // 色相環ベースで視覚的に離れた色を配置（96色）
        // 色相を均等に分散させることで、隣接インデックスでも色が大きく異なる
        const colors = [
            // 赤系 (0°)
            '#FF6B6B', '#DC143C', '#E74C3C', '#C0392B', '#B22222', '#D63031',
            // オレンジ系 (30°)
            '#FF8C00', '#FF7F50', '#FF6347', '#E17055', '#E67E22', '#F39C12',
            // 黄色系 (60°)
            '#FFD700', '#FFEAA7', '#FDCB6E', '#F0E68C', '#FFE600', '#FFA500',
            // 黄緑系 (90°)
            '#B8FF00', '#32CD32', '#00FA9A', '#3CB371', '#2E8B57', '#00B894',
            // 緑系 (120°)
            '#00FF7F', '#96CEB4', '#99B898', '#55EFC4', '#1ABC9C', '#16A085',
            // 青緑系 (150°)
            '#20B2AA', '#48D1CC', '#40E0D0', '#00CED1', '#00D9FF', '#81ECEC',
            // シアン系 (180°)
            '#4ECDC4', '#00BFFF', '#00E5FF', '#45B7D1', '#85C1E2', '#74B9FF',
            // 青系 (210°)
            '#1E90FF', '#4169E1', '#3498DB', '#2980B9', '#0984E3', '#4682B4',
            // 濃青系 (240°)
            '#6A5ACD', '#7B68EE', '#6C5CE7', '#8A2BE2', '#9370DB', '#8E44AD',
            // 紫系 (270°)
            '#9932CC', '#BA55D3', '#DDA0DD', '#EE82EE', '#9B59B6', '#BB8FCE',
            // 赤紫系 (300°)
            '#FF69B4', '#FF1493', '#FF00BF', '#FF5FA2', '#E84393', '#FD79A8',
            // ピンク系 (330°)
            '#FFB6C1', '#FF6EB4', '#FFA07A', '#FA8072', '#FF7675', '#F67280',
            // 追加の中間色（さらに多様性を確保）
            '#F8B195', '#C06C84', '#6C5B7B', '#355C7D', '#E84A5F', '#FF847C',
            '#98D8C8', '#F7DC6F', '#A29BFE', '#DFE6E9', '#B2BEC3', '#2C3E50',
            '#00BFFF', '#5F9EA0', '#FF00FF', '#2A363B', '#6B00FF', '#FF9E00',
            '#34495E', '#FF4500', '#00CED1', '#FF3E96', '#A29BFE', '#E84A5F'
        ];
        
        // IDから複数のハッシュ値を生成
        let hash1 = 0;
        let hash2 = 0;
        
        for (let i = 0; i < id.length; i++) {
            const c = id.charCodeAt(i);
            // 第1ハッシュ
            hash1 = ((hash1 << 5) - hash1) + c;
            hash1 = hash1 & hash1;
            // 第2ハッシュ（異なるアルゴリズム）
            hash2 = ((hash2 << 3) + hash2) ^ c;
        }
        
        // 2つのハッシュを組み合わせて色インデックスを決定
        const combinedHash = Math.abs(hash1 ^ hash2);
        
        // ステップ幅を使って色相環を跳び跳びに選択（近い色を避ける）
        // 黄金比に基づく分散で、連続するハッシュ値でも色が大きく離れる
        const goldenRatioStep = 37; // 素数を使用して均等分散
        const colorIndex = (combinedHash * goldenRatioStep) % colors.length;
        
        return colors[colorIndex];
    }
}

// =============================================================================
// ParticipantManager - 参加者管理
// =============================================================================
class ParticipantManager {
    // ========================================
    // プロパティ
    // ========================================
    
    // スクロール状態管理用プロパティ
    _isUserScrolling = false;
    _scrollListenerAttached = false;
    _pendingFullUpdate = false;

    // ========================================
    // リスト管理
    // ========================================

    updateList(locations) {
        if (!ui?.elements?.participantsList) return;

        // 自分が退出中の場合は参加者リスト更新をスキップ
        if (state.isLeaving) {
            return;
        }

        if (!Array.isArray(locations) || locations.length === 0) {
            const emptyHtml = '<div class="text-center text-muted" style="min-height: 60px; display: flex; align-items: center; justify-content: center;">参加者がいません</div>';
            if (ui.currentParticipantsHtml !== emptyHtml) {
                ui.elements.participantsList.innerHTML = emptyHtml;
                ui.currentParticipantsHtml = emptyHtml;
            }
            return;
        }

        // 自分を除外した参加者リストを作成（退出中の場合）
        const filteredLocations = state.isLeaving ?
            locations.filter(l => l.participant_id !== state.participantId) :
            locations;

        // 重複参加者を処理
        const processedLocations = this.removeDuplicateParticipants(filteredLocations);

        // 新規参加者を順序リストに追加
        processedLocations.forEach(location => {
            if (!state.participantOrder.includes(location.participant_id)) {
                state.participantOrder.push(location.participant_id);
            }
        });

        // 退出した参加者を順序リストから削除
        state.participantOrder = state.participantOrder.filter(id =>
            processedLocations.some(location => location.participant_id === id)
        );

        state.participantsData = processedLocations;
        this.updateDisplay();
    }

    // ========================================
    // 重複参加者処理
    // ========================================

    removeDuplicateParticipants(locations) {
        const nameGroups = new Map();

        // 参加者名でグループ化
        locations.forEach(location => {
            const name = (location.participant_name || '').trim().toLowerCase();
            if (!name) return; // 名前が空の場合はスキップ
            if (!nameGroups.has(name)) {
                nameGroups.set(name, []);
            }
            nameGroups.get(name).push(location);
        });

        const processedLocations = [];
        const removedParticipantIds = [];

        // 各名前グループを処理
        nameGroups.forEach(group => {
            if (group.length === 1) {
                // 重複なし
                processedLocations.push(group[0]);
                return;
            }

            // 重複あり - オンラインの参加者を優先
            // 自分が含まれている場合は自分を最優先
            const selfParticipant = group.find(p => p.participant_id === state.participantId);
            if (selfParticipant) {
                processedLocations.push(selfParticipant);
                group
                    .filter(p => p.participant_id !== state.participantId)
                    .forEach(p => removedParticipantIds.push(p.participant_id));
                return;
            }

            // 自分以外の場合は、オンライン > 共有中 > 最新更新 の順で優先
            const sortedGroup = group.sort((a, b) => {
                // オンライン状態で比較
                if (a.is_online !== b.is_online) {
                    return b.is_online ? 1 : -1;
                }
                // 共有状態で比較
                if (a.status !== b.status) {
                    return b.status === 'sharing' ? 1 : -1;
                }
                // 最新更新時刻で比較
                return new Date(b.last_updated) - new Date(a.last_updated);
            });

            // 最優先の参加者を採用
            processedLocations.push(sortedGroup[0]);
            sortedGroup.slice(1).forEach(p => removedParticipantIds.push(p.participant_id));
        });

        // 名前が空の参加者も追加（重複チェック対象外）
        locations
            .filter(location => !(location.participant_name || '').trim())
            .forEach(location => processedLocations.push(location));

        // 除去された参加者のマーカーとデータをクリーンアップ
        if (removedParticipantIds.length > 0) {
            this.cleanupRemovedParticipants(removedParticipantIds);

            // サーバーに削除通知を送信
            this.notifyServerOfRemovedDuplicates(removedParticipantIds);

            // ：削除された参加者の通知を抑制
            this.suppressNotificationsForRemovedParticipants(removedParticipantIds);
        }

        return processedLocations;
    }

    // --- 通知抑制 ---
    suppressNotificationsForRemovedParticipants(removedParticipantIds) {
        // 削除された参加者を前回状態からも除去（通知が表示されないようにする）
        removedParticipantIds.forEach(participantId => {
            if (state.previousParticipantsState.has(participantId)) {
                state.previousParticipantsState.delete(participantId);
            }
        });
    }

    // --- サーバー通知 ---
    notifyServerOfRemovedDuplicates(removedParticipantIds) {
        if (!wsManager?.websocket || wsManager.websocket.readyState !== WebSocket.OPEN) {
            console.warn('WebSocket未接続のため重複削除通知をスキップ');
            return;
        }

        const duplicateRemovalData = {
            type: 'duplicate_participants_removed',
            removed_participant_ids: removedParticipantIds,
            reporter_participant_id: state.participantId,
            timestamp: new Date().toISOString(),
            session_id: state.sessionId,
            cleanup_request: true // サーバー側でも削除処理を要求
        };

        const sent = wsManager.send(duplicateRemovalData);
        if (sent) {
            // 送信成功時の追加処理があればここに
        } else {
            console.warn('重複削除通知の送信に失敗');
        }
    }

    // --- クリーンアップ ---
    cleanupRemovedParticipants(removedParticipantIds) {
        removedParticipantIds.forEach(participantId => {
            // 1. マーカーとマップ要素を削除
            if (mapManager?.markers?.[participantId]) {
                mapManager.removeMarker(participantId);
            }

            // 2. 参加者順序から削除
            const orderIndex = state.participantOrder.indexOf(participantId);
            if (orderIndex !== -1) {
                state.participantOrder.splice(orderIndex, 1);
            }

            // 3. 参加者色設定から削除
            if (state.participantColors?.[participantId]) {
                delete state.participantColors[participantId];
            }

            // 4. 以前の状態履歴から削除
            if (state.previousParticipantsState.has(participantId)) {
                state.previousParticipantsState.delete(participantId);
            }

            // 5. 追従設定から削除
            if (state.followingParticipantId === participantId) {
                state.followingParticipantId = null;
                mapManager?.resetAutoFit?.();
            }

            // 6. グループ追従から除外
            if (state.followingGroup && state.followingGroup.includes(participantId)) {
                state.followingGroup = state.followingGroup.filter(id => id !== participantId);
                if (state.followingGroup.length === 0) {
                    state.followingGroup = null;
                    mapManager?.stopGroupFollowingTimer?.();
                }
            }

            // 7. participantsData から完全除去
            state.participantsData = state.participantsData.filter(p => p.participant_id !== participantId);

            // 8. アニメーション関連のクリーンアップ
            if (mapManager?.regularAnimationIntervals?.[participantId]) {
                clearInterval(mapManager.regularAnimationIntervals[participantId]);
                delete mapManager.regularAnimationIntervals[participantId];
            }

            // 9. クラスター関連のクリーンアップ
            if (mapManager?.clusterConnections) {
                Object.keys(mapManager.clusterConnections).forEach(clusterId => {
                    if (clusterId.includes(participantId)) {
                        if (mapManager.clusterConnections[clusterId]) {
                            mapManager.map?.removeLayer?.(mapManager.clusterConnections[clusterId]);
                        }
                        delete mapManager.clusterConnections[clusterId];
                    }
                });
            }

            // 10. パルスアニメーションのクリーンアップ
            if (mapManager?.pulseAnimations) {
                Object.keys(mapManager.pulseAnimations).forEach(pulseId => {
                    if (pulseId.includes(participantId)) {
                        const pa = mapManager.pulseAnimations[pulseId];
                        if (pa?.interval) clearInterval(pa.interval);
                        if (pa?.circle) mapManager.map?.removeLayer?.(pa.circle);
                        delete mapManager.pulseAnimations[pulseId];
                    }
                });
            }
        });

        // 状態を保存して永続化
        state.save?.();
    }

    // ========================================
    // UI表示
    // ========================================

    updateDisplay() {
        if (!ui?.elements?.participantsList || !Array.isArray(state.participantsData) || state.participantsData.length === 0) return;

        const listEl = ui.elements.participantsList;
        
        // スクロール中は全体更新をスキップ（リアルタイム更新でスクロールが中断するのを防止）
        if (this._isUserScrolling) {
            this._pendingFullUpdate = true;
            return;
        }
        
        // スクロール位置を保存（復元用）
        const savedScrollTop = listEl.scrollTop;
        const wasScrolled = savedScrollTop > 0;
        
        // ちらつき防止：現在の高さを一時的に固定
        const currentHeight = listEl.offsetHeight;
        if (currentHeight > 0 && !listEl.innerHTML.includes('読み込み中')) {
            listEl.style.minHeight = currentHeight + 'px';
        }
        
        // 既存のスクロールインジケーターを削除（重複防止）
        const existingIndicator = listEl.querySelector('.scroll-indicator');
        if (existingIndicator) {
            existingIndicator.remove();
        }
        
        listEl.innerHTML = '';

        const sortedLocations = state.participantOrder
            .map(id => state.participantsData.find(loc => loc.participant_id === id))
            .filter(Boolean);

        sortedLocations.forEach(location => {
            const participantDiv = this.createParticipantElement(location);
            participantDiv.dataset.participantId = location.participant_id;
            listEl.appendChild(participantDiv);
        });

        // スクロールインジケーターを追加（5人以上の場合）
        if (sortedLocations.length >= 5) {
            this._addScrollIndicator(listEl, sortedLocations.length);
        }
        
        // スクロール位置の復元とminHeight解除
        requestAnimationFrame(() => {
            listEl.style.minHeight = '';
            
            // スクロール位置を復元（上部の余白問題を防止）
            if (wasScrolled && savedScrollTop > 0) {
                const maxScroll = Math.max(0, listEl.scrollHeight - listEl.clientHeight);
                listEl.scrollTop = Math.min(savedScrollTop, maxScroll);
            }
        });
    }
    
    // --- スクロールインジケーター ---
    _addScrollIndicator(listEl, participantCount) {
        const indicator = document.createElement('div');
        indicator.className = 'scroll-indicator';
        indicator.innerHTML = `
            <i class="fas fa-chevron-down" style="animation: bounce 1s infinite;"></i>
            <br>
            <small>${participantCount}人の参加者</small>
        `;
        listEl.appendChild(indicator);
        
        // イベントリスナーは初回のみ設定（重複防止）
        if (!this._scrollListenerAttached) {
            this._scrollListenerAttached = true;
            
            let scrollEndTimer = null;
            
            listEl.addEventListener('scroll', () => {
                // スクロール中フラグを立てる
                this._isUserScrolling = true;
                
                // スクロール終了を検知（150ms操作がなければ終了）
                if (scrollEndTimer) clearTimeout(scrollEndTimer);
                scrollEndTimer = setTimeout(() => {
                    this._isUserScrolling = false;
                    
                    // 保留中の更新があれば実行
                    if (this._pendingFullUpdate) {
                        this._pendingFullUpdate = false;
                        this.updateDisplay();
                    }
                }, 150);
                
                // インジケーターの表示/非表示
                const ind = listEl.querySelector('.scroll-indicator');
                if (ind) {
                    if (listEl.scrollTop <= 0) {
                        ind.classList.add('show');
                    } else {
                        ind.classList.remove('show');
                    }
                }
            }, { passive: true });
        }
        
        // 初期表示
        if (listEl.scrollTop <= 0) {
            indicator.classList.add('show');
        }
    }

    // --- 参加者要素生成 ---
    createParticipantElement(location) {
        const isMe = location.participant_id === state.participantId;
        const isFollowing = state.followingParticipantId === location.participant_id;
        const lastUpdated = new Date(location.last_updated);
        const timeDiff = Math.floor((new Date() - lastUpdated) / 1000);

        const canShowFollowing =
            isFollowing &&
            location.is_online &&
            location.status === 'sharing' &&
            location.latitude !== null &&
            location.longitude !== null;

        const {
            statusClass,
            statusText
        } = this.getParticipantStatus(location, isMe, timeDiff);
        const color = mapManager.getParticipantColor(location.participant_id);
        const originalName = location.participant_name || `参加者${location.participant_id.substring(0, 4)}`;
        const name = originalName.substring(0, 30);

        const participantDiv = document.createElement('div');
        participantDiv.className = `participant-item ${canShowFollowing ? 'following-participant' : ''}`;

        // data-participant-id属性を設定
        participantDiv.dataset.participantId = location.participant_id;

        const statusDot = document.createElement('div');
        statusDot.className = `status-dot ${statusClass}`;

        const contentDiv = document.createElement('div');
        contentDiv.className = 'flex-grow-1';

        const nameStrong = document.createElement('strong');
        nameStrong.style.color = color;
        nameStrong.textContent = name;
        contentDiv.appendChild(nameStrong);

        if (isMe) {
            const selfBadge = document.createElement('span');
            selfBadge.className = 'badge bg-primary ms-1';
            selfBadge.textContent = '自分';
            contentDiv.appendChild(selfBadge);
        }

        if (canShowFollowing) {
            const followingBadge = document.createElement('span');
            followingBadge.className = 'badge bg-info ms-1';
            followingBadge.innerHTML = '<i class="fas fa-crosshairs"></i> 追従中';
            contentDiv.appendChild(followingBadge);
        }

        contentDiv.appendChild(document.createElement('br'));

        const statusSmall = document.createElement('small');
        statusSmall.className = 'text-muted';
        statusSmall.textContent = statusText;
        contentDiv.appendChild(statusSmall);

        // === 精度表示の追加 ===
        if (
            location.status === 'sharing' &&
            location.is_online &&
            location.latitude !== null &&
            location.longitude !== null
        ) {
            contentDiv.appendChild(document.createElement('br'));

            const accuracySpan = document.createElement('small');
            accuracySpan.className = 'text-muted';

            let accuracyText = '';
            let accuracyClass = '';

            if (!location.accuracy || location.accuracy <= 0) {
                accuracyText = '精度: 不明';
                accuracyClass = 'text-secondary';
            } else if (location.accuracy <= 20) {
                accuracyText = `精度: ${Math.round(location.accuracy)}m (高精度)`;
                accuracyClass = 'text-success';
            } else if (location.accuracy <= 50) {
                accuracyText = `精度: ${Math.round(location.accuracy)}m (中精度)`;
                accuracyClass = 'text-warning';
            } else if (location.accuracy <= 200) {
                accuracyText = `精度: ${Math.round(location.accuracy)}m (低精度)`;
                accuracyClass = 'text-danger';
            } else {
                accuracyText = `精度: ${Math.round(location.accuracy)}m (非常に低い)`;
                accuracyClass = 'text-danger';
            }

            accuracySpan.innerHTML = `<i class="fas fa-bullseye me-1"></i>${accuracyText}`;
            accuracySpan.className = `${accuracyClass} fw-bold`;
            contentDiv.appendChild(accuracySpan);

            // 精度アイコンの色も変更
            const icon = accuracySpan.querySelector('i');
            if (icon) {
                icon.className = `fas fa-bullseye me-1 ${accuracyClass}`;
            }
        }

        participantDiv.appendChild(statusDot);
        participantDiv.appendChild(contentDiv);

        return participantDiv;
    }

    // --- ステータス判定 ---
    getParticipantStatus(location, isMe, timeDiff) {
        const hasValidLocation =
            location.latitude !== null &&
            location.longitude !== null &&
            location.latitude !== 999.0 &&
            location.longitude !== 999.0 &&
            !isNaN(location.latitude) &&
            !isNaN(location.longitude);

        // バックグラウンド状態の判定を最初に行う
        if (location.is_background && location.status === 'sharing' && hasValidLocation) {
            return {
                statusClass: 'status-background',
                statusText: 'バックグラウンド'
            };
        }

        // 未共有（waiting）状態の判定
        if (location.status === 'waiting') {
            // 最終更新からの経過時間をチェック
            const lastSeenTime = location.last_seen_at || location.last_updated;
            if (lastSeenTime) {
                const lastSeenDate = new Date(lastSeenTime);
                const now = new Date();
                const diffMinutes = Math.floor((now - lastSeenDate) / (1000 * 60));

                // 5分以上更新がない場合は接続確認中と表示
                if (diffMinutes >= 5) {
                    return {
                        statusClass: 'status-waiting',
                        statusText: isMe ? '接続確認中...' : `参加中（最終接続${diffMinutes}分前）`
                    };
                }
            }

            return {
                statusClass: 'status-waiting',
                statusText: isMe ? '共有待機中' : '参加中（未共有）'
            };
        }

        // 共有中（オンライン）状態
        if (location.status === 'sharing' && hasValidLocation && !location.is_background) {
            return {
                statusClass: 'status-online',
                statusText: 'オンライン'
            };
        }

        // デフォルト（状態不明）
        return {
            statusClass: 'status-waiting',
            statusText: isMe ? '状態確認中' : '状態不明'
        };
    }

    // ========================================
    // 外部インターフェース
    // ========================================

    processLocationsForDuplicates(locations) {
        // 退出中の場合は自分を除外
        const filteredLocations = state.isLeaving ?
            locations.filter(location => location.participant_id !== state.participantId) :
            locations;

        // 重複参加者を処理
        return this.removeDuplicateParticipants(filteredLocations);
    }

    updateListAfterProcessing(processedLocations) {
        if (!ui?.elements?.participantsList) return;

        if (!processedLocations || processedLocations.length === 0) {
            const emptyHtml = '<div class="text-center text-muted" style="min-height: 60px; display: flex; align-items: center; justify-content: center;">参加者がいません</div>';
            if (ui.currentParticipantsHtml !== emptyHtml) {
                ui.elements.participantsList.innerHTML = emptyHtml;
                ui.currentParticipantsHtml = emptyHtml;
            }
            return;
        }

        // 新規参加者を順序リストに追加
        processedLocations.forEach(location => {
            if (!state.participantOrder.includes(location.participant_id)) {
                state.participantOrder.push(location.participant_id);
            }
        });

        // 退出した参加者を順序リストから削除
        state.participantOrder = state.participantOrder.filter(id =>
            processedLocations.some(location => location.participant_id === id)
        );

        state.participantsData = processedLocations;
        this.updateDisplay();
    }

    updateSingleParticipant(participantData) {

        if (!ui?.elements?.participantsList) return;

        // 既存の参加者要素を検索（セレクタを使用）
        const existingElement = ui.elements.participantsList.querySelector(
            `[data-participant-id="${participantData.participant_id}"]`
        );

        if (existingElement) {
            // 既存要素を置き換え
            const newElement = this.createParticipantElement(participantData);
            newElement.dataset.participantId = participantData.participant_id;
            existingElement.replaceWith(newElement);
        } else {
            // 新規参加者の場合は追加
            const newElement = this.createParticipantElement(participantData);
            newElement.dataset.participantId = participantData.participant_id;
            ui.elements.participantsList.appendChild(newElement);
        }
    }
}

// =============================================================================
// ChatManager - チャット管理
// =============================================================================
class ChatManager {
    // 定数は外部のCHAT_CONFIGを参照
    static C = CHAT_CONFIG;

constructor() {
        if (!window.state || !state.sessionId || !state.participantId) {
        console.warn('State not initialized, waiting...');
        setTimeout(() => {
            this.draftMessages = this.loadDrafts();
        }, 500);
    } else {
        // 下書きをlocalStorageから復元
        this.draftMessages = this.loadDrafts();
    }
    // 状態
    this.currentChatTarget = null;
    this.messages = { group: [], individual: {} };
    this.unreadCounts = { group: 0, individual: {} };
    this.messageReadStatus = { group: {}, individual: {} };
    this.readByInfo = { group: {}, individual: {} };
    this.typingStates = {};
    this.typingCheckIntervals = {};
    this.typingTimeouts = {};
    this.pendingMessages = new Map();
    this.pendingTimeouts = {};
    this.messageIdCounter = 0;
    this.isTransitioning = false;
    this.lastTapTime = 0;
    this.scrollPosition = 0;
    this.messagesLoading = false;
    this.loadingTimeout = null;
    this.isScrolling = false;
    this._lastScrollToBottomTime = 0;  // 最後にスクロールを開始した時刻
    this._onViewportResizeBound = null;
    this.autoReadInterval = null;
    this.participantStatusInterval = null;
    this.rapidStatusInterval = null;

    // 下書きをlocalStorageから復元
    this.draftMessages = this.loadDrafts();

    // 端末
    this.isMobile = (() => {
        try {
            const touch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
            const narrow = window.matchMedia && window.matchMedia(`(max-width:${ChatManager.C.MOBILE_MAX_W}px)`).matches;
            return touch && narrow;
        } catch {
            return false;
        }
    })();

    // 画像ビューア
    this.currentZoom = 1;
    this.minZoom = 0.5;
    this.maxZoom = 5;
    this.zoomStep = 0.25;
    this.isDragging = false;
    this.dragStartX = 0;
    this.dragStartY = 0;
    this.imageX = 0;
    this.imageY = 0;
    this.touches = new Map();
    this.lastDistance = 0;
    this.baseZoom = 1;
    this.viewingImage = null;
    this.pendingImage = null;

    // 許可MIME（外部定数を参照）
    this.ALLOWED_IMAGE_TYPES = CHAT_CONFIG.ALLOWED_IMAGE_TYPES;

    // リプライ状態
    this.replyTarget = null; // { chatType, messageId, senderName, text, messageType, stampLabel, stampIcon, stampImage }

    // スタンプデータ（外部定数を参照）
    this.stamps = STAMP_DATA;

    // イベント管理
    this._wmHandlers = new WeakMap();
    
    // BUG-CHAT-002 fix: ユーザー操作トラッキング初期化
    this._lastUserInteraction = Date.now();

    // 初期化
    this.initElements();
    this.startStatusUpdateTimer();
    this.loadMessages();

    // モーダル外クリック閉じ
    this.chatModal?.addEventListener('click', (e) => {
        if (e.target === this.chatModal) this.closeChat();
    });

    // === グローバルリスナ（参照保持）
    this._visHandler = () => {
        // ★ BUG-CHAT-002 fix: visibility変更時刻を記録
        this._lastVisibilityChange = Date.now();
        
        if (!document.hidden) {
            this.cleanupPendingMessages();
            this.maybeAutoReadOnResume();
        }
    };
    this._onlineHandler = () => {
        setTimeout(() => {
            this.cleanupPendingMessages();
            this.maybeAutoReadOnResume();
        }, 2000);
    };
    
    // リサイズ時にスタンプピッカー位置を再調整
    this._resizeHandler = () => {
        this.repositionStampPickers();
    };
    
    // BUG-CHAT-002 fix: ユーザー操作トラッキング
    this._interactionHandler = () => this._trackUserInteraction();
    
    document.addEventListener('visibilitychange', this._visHandler);
    window.addEventListener('online', this._onlineHandler);
    window.addEventListener('resize', this._resizeHandler);
    window.addEventListener('orientationchange', this._resizeHandler);
    document.addEventListener('click', this._interactionHandler, { passive: true });
    document.addEventListener('keydown', this._interactionHandler, { passive: true });
    document.addEventListener('touchstart', this._interactionHandler, { passive: true });
    document.addEventListener('scroll', this._interactionHandler, { passive: true });
    
    // リプライ機能のCSSスタイルを初期化
    this.addReplyStyles();
}

    // ========================================
    // 下書き管理
    // ========================================
    
loadDrafts() {
    // stateが未定義の場合のフォールバック
    const sessionId = state?.sessionId || window.djangoData?.sessionId || 'unknown';
    const participantId = state?.participantId || window.djangoData?.participantId || 'unknown';
    const key = `drafts_${sessionId}_${participantId}`;
    
    try {
        const saved = localStorage.getItem(key);
        if (saved) {
            return JSON.parse(saved);
        }
    } catch (e) {
        console.warn('下書き読み込み失敗:', e);
    }
    return {
        group: '',
        individual: {}
    };
}

saveDrafts() {
    // stateが未定義の場合のフォールバック
    const sessionId = state?.sessionId || window.djangoData?.sessionId || 'unknown';
    const participantId = state?.participantId || window.djangoData?.participantId || 'unknown';
    const key = `drafts_${sessionId}_${participantId}`;
    
    try {
        localStorage.setItem(key, JSON.stringify(this.draftMessages));
    } catch (e) {
        console.warn('下書き保存失敗:', e);
    }
}

clearDrafts() {
    // stateが未定義の場合のフォールバック
    const sessionId = state?.sessionId || window.djangoData?.sessionId || 'unknown';
    const participantId = state?.participantId || window.djangoData?.participantId || 'unknown';
    const key = `drafts_${sessionId}_${participantId}`;
    
    try {
        localStorage.removeItem(key);
    } catch (e) {
        console.warn('下書きクリア失敗:', e);
    }
    this.draftMessages = {
        group: '',
        individual: {}
    };
}


    // ========================================
    // DOM/イベントユーティリティ
    // ========================================
    
    _on(el, type, handler, opts) {
        if (!el) return;
        el.addEventListener(type, handler, opts);
        const arr = this._wmHandlers.get(el) || [];
        arr.push({
            type,
            handler,
            opts
        });
        this._wmHandlers.set(el, arr);
    }
    _off(el) {
        const arr = this._wmHandlers.get(el);
        if (arr) {
            arr.forEach(({
                type,
                handler,
                opts
            }) => el.removeEventListener(type, handler, opts));
            this._wmHandlers.delete(el);
        }
    }
    _qs(sel, root = document) {
        return root.querySelector(sel);
    }
    _qsa(sel, root = document) {
        return Array.from(root.querySelectorAll(sel));
    }

    // ========================================
    // UI初期化
    // ========================================
    
initElements() {
    this.chatButton = this._qs('#chat-button');
    this.chatBadge  = this._qs('#chat-badge');
    this.chatModal  = this._qs('#chat-modal');

    // ボタンとクローズ
    this._on(this.chatButton, 'click', () => this.openChat());
    this._qsa('.close-btn').forEach(btn => {
        const handler = (e) => { e.preventDefault(); e.stopPropagation(); this.closeChat(); };
        this._on(btn, 'touchstart', (e) => { e.preventDefault(); e.stopPropagation(); this.closeChat(); }, { passive: false });
        this._on(btn, 'click', handler);
    });

    // hover style（既存維持）
    if (!document.getElementById('chat-hover-fix-styles')) {
        const styleSheet = document.createElement('style');
        styleSheet.id = 'chat-hover-fix-styles';
        styleSheet.textContent = `
        .chat-participant-item{transition:none!important;background:#fff;border-left:3px solid transparent}
        .chat-participant-item.group:hover{background:rgba(0,179,0,.05)!important;transition:none!important}
        .chat-participant-item:not(.group):hover{border-left:3px solid #9c27b0!important;background:rgba(156,39,176,.05)!important;transition:none!important}
        .chat-participant-item:not(:hover){background:#fff!important;border-left:3px solid transparent!important;transition:none!important}
        .chat-participant-item:active{opacity:.8}
        .chat-participant-item{pointer-events:auto;cursor:pointer}
        @media(hover:none){.chat-participant-item:hover{background:#fff!important;border-left:3px solid transparent!important}.chat-participant-item:active{background:#f0f0f0!important}}`;
        document.head.appendChild(styleSheet);
    }

    // === hover のイベントスコープを参加者リスト内に限定 ===
    const listRoot = this._qs('#chat-participant-list') || document;
    this._on(listRoot, 'mouseover', (e) => {
        const item = e.target.closest('.chat-participant-item');
        if (item) item.classList.add('hover-state');
    });
    this._on(listRoot, 'mouseout', (e) => {
        const item = e.target.closest('.chat-participant-item');
        if (item) item.classList.remove('hover-state');
    });

    // === デスクトップ用のクリックイベント委譲を追加 ===
    const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    if (!isTouch && listRoot) {
        this._on(listRoot, 'click', (e) => {
            const item = e.target.closest('.chat-participant-item');
            if (!item) return;
            
            e.preventDefault();
            e.stopPropagation();
            
            const participantId = item.dataset.participantId;
            if (participantId === 'group') {
                this.openGroupChat();
            } else if (participantId) {
                const nameEl = item.querySelector('.participant-name');
                const name = nameEl ? nameEl.textContent : `参加者${participantId.substring(0,4)}`;
                this.openIndividualChat(participantId, name);
            }
        });
    }

    // 画像選択
    const groupImageInput = this._qs('#group-image-input');
    const individualImageInput = this._qs('#individual-image-input');
    if (groupImageInput) this._on(groupImageInput, 'change', (e) => this.handleImageSelection(e, 'group'));
    if (individualImageInput) this._on(individualImageInput, 'change', (e) => this.handleImageSelection(e, 'individual'));
    this.createImagePreviewModal();

    // 入力中表示
    const groupInput = this._qs('#group-input');
    const individualInput = this._qs('#individual-input');
    if (groupInput) {
        this._on(groupInput, 'input', () => this.handleTypingStart('group', groupInput));
        this._on(groupInput, 'blur',  () => this.handleTypingEnd('group'));
    }
    if (individualInput) {
        this._on(individualInput, 'input', () => {
            if (this.currentChatTarget) this.handleTypingStart(this.currentChatTarget, individualInput);
        });
        this._on(individualInput, 'blur', () => {
            if (this.currentChatTarget) this.handleTypingEnd(this.currentChatTarget);
        });
    }

    // テキストエリア統合
    this.setupTextarea('#group-input', 'group');
    this.setupTextarea('#individual-input', 'individual');

    // iOSズーム抑止（既存）
    this._qsa('.chat-input, #participant-name').forEach(input => {
        this._on(input, 'focus', (e) => {
            if (/iPhone|iPad|iPod/.test(navigator.userAgent)) {
                e.preventDefault();
                e.target.style.fontSize = '16px';
                setTimeout(() => { try { e.target.setSelectionRange(e.target.value.length, e.target.value.length); } catch {} }, 0);
            }
        });
        let lastTouchEnd = 0;
        this._on(input, 'touchend', (e) => {
            const now = Date.now();
            if (now - lastTouchEnd <= 300) e.preventDefault();
            lastTouchEnd = now;
        });
    });

    // === クリックイベントの統合処理 ===
    const delegateClick = (e) => {
        console.log('Click event fired:', e.target);
        
        // プレビュークリックを最優先で処理
        const preview = e.target.closest('.preview-thumbnail');
        if (preview) {
            console.log('Preview clicked:', preview);
            e.preventDefault();
            e.stopPropagation();
            
            const previewType = preview.getAttribute('data-preview-type');
            const videoId = preview.getAttribute('data-video-id');
            const channelName = preview.getAttribute('data-channel-name');
            
            console.log('Preview data:', { previewType, videoId, channelName });
            
            if (!previewType) {
                console.warn('No preview type found');
                return;
            }
            
            let linkInfo = { type: previewType };
            
            if (previewType === 'youtube') {
                linkInfo.id = videoId;
            } else if (previewType === 'vimeo') {
                linkInfo.id = videoId;
            } else if (previewType === 'twitch-video') {
                linkInfo.videoId = videoId;
            } else if (previewType === 'twitch-channel') {
                linkInfo.channelName = channelName;
            }
            
            console.log('Calling showVideoPlayer with:', linkInfo);
            this.showVideoPlayer(preview, linkInfo);
            return;
        }
        
        // プレビューでなければ画像クリックを処理
        const img = e.target.closest('.chat-image');
        if (img && !img.classList.contains('loading')) {
            console.log('Image clicked:', img);
            const data = img.getAttribute('data-image');
            const mime = img.getAttribute('data-mime') || 'image/jpeg';
            if (data) this.showImageViewer(data, mime);
        }
    };
    
    const gm = this._qs('#group-messages');
    const im = this._qs('#individual-messages');
    console.log('Attaching click handlers to:', { gm, im });
    if (gm) this._on(gm, 'click', delegateClick);
    if (im) this._on(im, 'click', delegateClick);

    // === ユーザーによる手動スクロール検出 ===
    this.setupScrollDetection('#group-messages');
    this.setupScrollDetection('#individual-messages');
}


    // --- テキストエリア設定 ---
setupTextarea(sel, chatType) {
    const input = this._qs(sel);
    if (!input) return;
    const S = ChatManager.C;
    Object.assign(input.style, {
        minHeight: `${S.TEXTAREA_MIN_H}px`,
        maxHeight: `${S.TEXTAREA_MAX_H}px`,
        overflowY: 'auto',
        overflowX: 'hidden',
        resize: 'none',
        lineHeight: '1.5',
        webkitOverflowScrolling: 'touch',
        whiteSpace: 'pre-wrap',
        wordWrap: 'break-word',
        wordBreak: 'break-word'
    });
    if (!document.getElementById('textarea-scrollbar-hide-style')) {
        const st = document.createElement('style');
        st.id = 'textarea-scrollbar-hide-style';
        st.textContent = `${sel}::-webkit-scrollbar{display:none} #group-input::-webkit-scrollbar{display:none} #individual-input::-webkit-scrollbar{display:none}`;
        document.head.appendChild(st);
    }
    
    // キーボード表示時の余白修正処理
    const chatInputArea = input.closest('.chat-input-area');
    if (chatInputArea && this.isMobile) {
        const fixKeyboardGap = () => {
            // chat-input-areaを確実にbottom: 0に固定
            if (chatInputArea) {
                chatInputArea.style.position = 'sticky';
                chatInputArea.style.bottom = '0';
                chatInputArea.style.zIndex = '1000';
            }
        };
        
        // フォーカス時とリサイズ時に実行
        this._on(input, 'focus', () => {
            setTimeout(fixKeyboardGap, 100);
            setTimeout(fixKeyboardGap, 300);
        });
        
        // ビジュアルビューポート対応（iOS Safari等）
        if (window.visualViewport) {
            let lastViewportHeight = window.visualViewport.height;
            const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
            
            const handleViewportResize = () => {
                fixKeyboardGap();
                
                // ★ iOS Safari: キーボードが閉じた時のUI位置リセット
                // チャットモーダルが開いている時のみ実行
                const chatModal = document.getElementById('chat-modal');
                const isChatOpen = chatModal && chatModal.style.display !== 'none' && chatModal.classList.contains('open');
                
                if (isIOS && isChatOpen) {
                    const currentHeight = window.visualViewport.height;
                    const screenHeight = window.screen.height;
                    
                    // キーボードが閉じた（viewportが大きくなった）場合
                    if (currentHeight > lastViewportHeight && currentHeight > screenHeight * 0.7) {
                        setTimeout(() => {
                            // スクロールオフセットをリセット
                            if (window.visualViewport.offsetTop > 0) {
                                window.scrollTo(0, 0);
                            }
                            document.body.scrollTop = 0;
                            document.documentElement.scrollTop = 0;
                        }, 50);
                    }
                }
                lastViewportHeight = window.visualViewport.height;
            };
            window.visualViewport.addEventListener('resize', handleViewportResize);
            window.visualViewport.addEventListener('scroll', handleViewportResize);
        }
        
        // 即座に実行
        fixKeyboardGap();
    }
    const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
    const isAndroid = /Android/i.test(navigator.userAgent);
    let isComposing = false;
    
    const adjustHeight = () => {
        const containerId = chatType === 'group' ? 'group-messages' : 'individual-messages';
        const mc = this._qs(`#${containerId}`);
        let wasAtBottom = false;
        if (mc) wasAtBottom = mc.scrollHeight - mc.scrollTop - mc.clientHeight < 50;

        if (!input.value) {
            input.style.height = `${S.TEXTAREA_MIN_H}px`;
            input.style.overflowY = 'hidden';
        } else {
            const keep = input.scrollTop;
            input.style.height = `${S.TEXTAREA_MIN_H}px`;
            const h = input.scrollHeight;
            if (h > S.TEXTAREA_MAX_H) {
                input.style.height = `${S.TEXTAREA_MAX_H}px`;
                input.style.overflowY = 'auto';
                setTimeout(() => {
                    input.scrollTop = keep;
                }, 0);
            } else if (h > S.TEXTAREA_MIN_H) {
                input.style.height = `${h}px`;
                input.style.overflowY = 'hidden';
            } else {
                input.style.height = `${S.TEXTAREA_MIN_H}px`;
                input.style.overflowY = 'hidden';
            }
        }
        if (wasAtBottom && mc) requestAnimationFrame(() => {
            mc.scrollTop = mc.scrollHeight;
        });
    };
    
    // 下書き保存（this参照を正しくする）
    const saveDraft = () => {
        if (chatType === 'group') {
            this.draftMessages.group = input.value;
        } else if (chatType === 'individual') {
            // 現在のchatTargetを確認してから保存
            const currentTarget = this.currentChatTarget;
            if (currentTarget) {
                if (!this.draftMessages.individual) {
                    this.draftMessages.individual = {};
                }
                this.draftMessages.individual[currentTarget] = input.value;
            }
        }
        this.saveDrafts(); // localStorageに保存
    };
    
    if (isAndroid) {
        let touchStartY = 0,
            lastTouchY = 0,
            isTextareaTouching = false;
        this._on(input, 'touchstart', (e) => {
            const can = input.scrollHeight > input.clientHeight;
            if (can) {
                touchStartY = e.touches[0].pageY;
                lastTouchY = touchStartY;
                isTextareaTouching = true;
            }
        }, {
            passive: true
        });
        this._on(input, 'touchmove', (e) => {
            if (!isTextareaTouching) return;
            const can = input.scrollHeight > input.clientHeight;
            if (!can) return;
            const t = e.touches[0],
                cur = t.pageY,
                dy = lastTouchY - cur;
            const newTop = input.scrollTop + dy,
                max = input.scrollHeight - input.clientHeight;
            if (newTop >= 0 && newTop <= max) {
                input.scrollTop = newTop;
                lastTouchY = cur;
                e.preventDefault();
                e.stopPropagation();
            } else if (newTop < 0) {
                input.scrollTop = 0;
                if (dy < 0) {
                    e.preventDefault();
                    e.stopPropagation();
                }
            } else {
                input.scrollTop = max;
                if (dy > 0) {
                    e.preventDefault();
                    e.stopPropagation();
                }
            }
        }, {
            passive: false
        });
        this._on(input, 'touchend', () => {
            isTextareaTouching = false;
        }, {
            passive: true
        });
        ['#group-messages', '#individual-messages'].forEach(id => {
            const c = this._qs(id);
            if (c) this._on(c, 'touchstart', () => {
                isTextareaTouching = false;
            }, {
                passive: true
            });
        });
    }
    this._on(input, 'compositionstart', () => {
        isComposing = true;
    });
    this._on(input, 'compositionend', () => {
        isComposing = false;
        adjustHeight();
        saveDraft(); // 追加
    });
    this._on(input, 'compositionupdate', () => adjustHeight());
    
    // 各種イベントでthisコンテキストを保持
    ['input', 'change', 'keyup', 'paste', 'cut'].forEach(ev => {
        this._on(input, ev, () => {
            adjustHeight();
            saveDraft(); // コンテキストは正しく保持される
        });
    });
    
    this._on(input, 'focus', () => {
        if (!input.value) input.style.height = `${S.TEXTAREA_MIN_H}px`;
    });
    
    // blur時にも下書き保存 + iOS Safari キーボード閉じ対応
    this._on(input, 'blur', () => {
        saveDraft();
        
        // ★ iOS Safari: キーボードが閉じた後のUI位置ずれを修正
        // チャットモーダルが開いている時のみ実行
        const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
        const chatModal = document.getElementById('chat-modal');
        const isChatOpen = chatModal && chatModal.style.display !== 'none' && chatModal.classList.contains('open');
        
        if (isIOS && isChatOpen) {
            // 少し遅延させてキーボードが完全に閉じるのを待つ
            setTimeout(() => {
                // 再度チャットが開いているか確認
                if (!chatModal.classList.contains('open')) return;
                
                // visualViewportのスクロールオフセットをリセット
                if (window.visualViewport) {
                    const offsetTop = window.visualViewport.offsetTop;
                    if (offsetTop > 0) {
                        window.scrollTo(0, window.scrollY + offsetTop);
                    }
                }
                
                // チャットモーダルとコンテナの位置をリセット
                const chatContainer = chatModal?.querySelector('.chat-container');
                if (chatContainer) {
                    chatContainer.style.transform = '';
                }
                
                // bodyのスクロール位置もリセット
                document.body.scrollTop = 0;
                document.documentElement.scrollTop = 0;
            }, 100);
            
            // 追加の遅延リセット（アニメーション完了後）
            setTimeout(() => {
                if (!chatModal.classList.contains('open')) return;
                if (window.visualViewport && window.visualViewport.offsetTop > 0) {
                    window.scrollTo(0, 0);
                }
            }, 300);
        }
    });
    
    this._on(input, 'keydown', (e) => {
        if (isComposing) return;
        if (e.key === 'Enter') {
            // モバイル判定: タッチ対応かつ画面幅が狭い、またはUserAgentでモバイル判定
            const isMobileDevice = this.isMobile || /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
            
            if (!isMobileDevice) {
                // PC: Shift+Enterで改行、Enterで送信
                if (e.shiftKey) {
                    setTimeout(() => {
                        adjustHeight();
                        saveDraft();
                    }, 0);
                    return;
                }
                e.preventDefault();
                const t = input.value.trim();
                if (!t) return;
                (chatType === 'group') ? this.sendGroupMessage(): this.sendIndividualMessage();
            } else {
                // モバイル: Enterで改行
                setTimeout(() => {
                    adjustHeight();
                    saveDraft();
                }, 0);
            }
        }
    });
    
    if (this.isMobile) {
        const btnId = chatType === 'group' ? '#group-send-btn' : '#individual-send-btn';
        const btn = this._qs(btnId);
        if (btn) this._on(btn, 'click', (e) => {
            e.preventDefault();
            const t = input.value.trim();
            if (!t) return;
            (chatType === 'group') ? this.sendGroupMessage(): this.sendIndividualMessage();
        });
    }
    input.style.height = `${ChatManager.C.TEXTAREA_MIN_H}px`;
}

    // ========================================
    // 状態管理
    // ========================================
    
    cleanupPendingMessages() {
        if (!this.pendingMessages || this.pendingMessages.size === 0) return;
        const now = Date.now();
        this.pendingMessages.forEach((msg, tempId) => {
            const msgTime = new Date(msg.timestamp).getTime();
            if (now - msgTime > ChatManager.C.PENDING_CLEAN_MS) {
                this.pendingMessages.delete(tempId);
                if (this.pendingTimeouts[tempId]) {
                    clearTimeout(this.pendingTimeouts[tempId]);
                    delete this.pendingTimeouts[tempId];
                }
            }
        });
    }

    // 自分の参加者レコード取得
getSelfParticipant() {
    try {
        const myId = this._getMyId();
        return (state.participantsData || []).find(p => p.participant_id === myId) || null;
    } catch { return null; }
}

// 自分がバックグラウンドか？
isOwnBackground() {
    const me = this.getSelfParticipant();
    return !!(me && me.is_background);
}

// 前景かどうか（既読送信の前提）
// BUG-CHAT-002 fix: hasFocusの判定を緩和（デュアルモニター対応 + 復帰直後の安定化）
isForeground() {
    const isVisible = !document.hidden;
    const isNotBackground = !this.isOwnBackground();
    const hasFocus = document.hasFocus();
    
    // 最後のユーザー操作から60秒以内であれば前景とみなす
    const recentInteraction = this._lastUserInteraction && 
        (Date.now() - this._lastUserInteraction) < 60000;
    
    // ★ BUG-CHAT-002 fix: visibilitychangeから1秒以内は
    // hasFocusが不安定な可能性があるので、recentInteractionを優先
    const recentVisibilityChange = this._lastVisibilityChange &&
        (Date.now() - this._lastVisibilityChange) < 1000;
    
    if (recentVisibilityChange && isVisible && isNotBackground) {
        // 復帰直後はフォーカスチェックを緩和
        return recentInteraction || hasFocus;
    }
    
    // タブが見えていて、バックグラウンドでなければ前景扱い
    // hasFocusがなくても、最近の操作があれば前景とみなす
    return isVisible && isNotBackground && (hasFocus || recentInteraction);
}

// ユーザー操作を記録（既読判定用）
_trackUserInteraction() {
    this._lastUserInteraction = Date.now();
}

// ChatManager クラス内：メンバー関数として追加
// 受け手がアプリに復帰した瞬間に、開いている画面（グループ/個別）へ即既読を送る
// ★ BUG-CHAT-002 fix: リトライ機構付きの実装
// ★ BUG-CHAT-103 fix: 二重送信防止デバウンス追加
maybeAutoReadOnResume() {
    const attemptAutoRead = (retryCount = 0) => {
        try {
            // モーダルが開いているかチェック
            const modalOpen = this.chatModal && this.chatModal.style.display !== 'none';
            if (!modalOpen) {
                return; // モーダルが閉じていれば何もしない
            }
            
            // タブが非表示なら確実にスキップ
            if (document.hidden) {
                return;
            }
            
            // ★ BUG-CHAT-002 fix: WebSocket接続チェック
            if (!wsManager?.websocket || wsManager.websocket.readyState !== WebSocket.OPEN) {
                // 再接続中なら少し待ってリトライ
                if (retryCount < 5) {
                    console.log(`[READ] WebSocket not ready, retry ${retryCount + 1}/5`);
                    setTimeout(() => attemptAutoRead(retryCount + 1), 500);
                } else {
                    console.warn('[READ] WebSocket not ready after 5 retries, giving up');
                }
                return;
            }
            
            // ★ BUG-CHAT-002 fix: 復帰直後はisForeground()が不安定な場合があるので
            // リトライ時はフォーカスチェックを緩和
            if (retryCount === 0) {
                // 初回は厳密にチェック
                if (!this.isForeground()) {
                    // フォーカスがまだ戻っていない可能性があるのでリトライ
                    console.log('[READ] Not in foreground yet, scheduling retry');
                    setTimeout(() => attemptAutoRead(1), 200);
                    return;
                }
            } else {
                // リトライ時はvisibilityのみチェック（hasFocusは不安定）
                if (document.hidden || this.isOwnBackground()) {
                    console.log('[READ] Still not visible/in background');
                    return;
                }
            }
            
            // どの画面が開いているかチェック
            const groupOpen = this._qs('#group-chat-screen')?.classList.contains('active');
            const indivOpen = this._qs('#individual-chat-screen')?.classList.contains('active');
            const targetId = this.currentChatTarget;

            // ★ BUG-CHAT-103 fix: 直近500ms以内に既読送信していたらスキップ
            const now = Date.now();
            const debounceMs = 500;
            
            if (groupOpen) {
                if (this._lastGroupReadSent && (now - this._lastGroupReadSent) < debounceMs) {
                    console.log('[READ] Debounce: skipping duplicate group read');
                    return;
                }
                console.log('[READ] Auto-read on resume: group');
                this._lastGroupReadSent = now;
                this.markAsReadImmediately('group');
                return;
            }
            if (indivOpen && targetId) {
                const lastIndivKey = `_lastIndivReadSent_${targetId}`;
                if (this[lastIndivKey] && (now - this[lastIndivKey]) < debounceMs) {
                    console.log('[READ] Debounce: skipping duplicate individual read for', targetId);
                    return;
                }
                console.log('[READ] Auto-read on resume: individual', targetId);
                this[lastIndivKey] = now;
                this.markAsReadImmediately('individual', targetId);
                return;
            }
        } catch (e) {
            console.warn('[ChatManager] maybeAutoReadOnResume error:', e);
        }
    };
    
    // ★ BUG-CHAT-002 fix: 最初の試行は少し遅延させる（フォーカス安定化待ち）
    setTimeout(() => attemptAutoRead(0), 100);
}

// BUG-CHAT-003 fix: ユニークなメッセージIDを生成
generateMessageId() {
    const participantId = state.participantId || 'unknown';
    const timestamp = Date.now();
    const random = Math.random().toString(36).substr(2, 9);
    return `${participantId}_${timestamp}_${random}`;
}

    // ========================================
    // スタンプ・リプライ
    // ========================================
    
    toggleStampPicker(chatType) {
        const pickerId = chatType === 'group' ? 'group-stamp-picker' : 'individual-stamp-picker';
        const picker = this._qs(`#${pickerId}`);
        
        if (!picker) {
            console.warn('スタンプピッカーの要素が見つかりません:', pickerId);
            return;
        }
        
        // まだコンテンツが生成されていない、または非表示の場合
        if (!picker.innerHTML || picker.style.display === 'none' || !picker.style.display) {
            this.createStampPicker(chatType);
        } else {
            this.hideStampPicker(chatType);
        }
    }

    createStampPicker(chatType) {
        const pickerId = chatType === 'group' ? 'group-stamp-picker' : 'individual-stamp-picker';
        const picker = this._qs(`#${pickerId}`);
        
        if (!picker) {
            console.warn('スタンプピッカーの要素が見つかりません:', pickerId);
            return;
        }
        
        const headerHtml = `
            <div class="stamp-picker-header" style="position: sticky; top: 0; background: white; z-index: 10; padding: 10px 10px 10px 10px; border-bottom: 1px solid #e0e0e0; margin: 0; flex-shrink: 0;">
                <div class="stamp-picker-title">スタンプを選択</div>
                <button class="stamp-picker-close" onclick="chatManager.hideStampPicker('${chatType}')">×</button>
            </div>
        `;
        
        const gridHtml = `
            <div class="stamp-grid-wrapper" style="overflow-y: auto; flex: 1;">
                <div class="stamp-grid">
                    ${this.stamps.map((stamp, index) => {
                        if (stamp.type === 'image') {
                            return `
                                <div class="stamp-item" data-stamp-type="image" data-stamp-index="${index}" data-stamp-src="${stamp.src}" data-stamp-label="${stamp.label}" data-stamp-name="${stamp.name}">
                                    <img class="stamp-image-preview" src="${stamp.src}" alt="${stamp.label}">
                                    <div class="stamp-label">${stamp.label}</div>
                                </div>
                            `;
                        } else {
                            return `
                                <div class="stamp-item" data-stamp-type="emoji" data-stamp-index="${index}" data-stamp-label="${stamp.label}">
                                    <div class="stamp-icon"></div>
                                    <div class="stamp-label">${stamp.label}</div>
                                </div>
                            `;
                        }
                    }).join('')}
                </div>
            </div>
        `;
        
        picker.innerHTML = headerHtml + gridHtml;
        
        // スタンプピッカーコンテナにflexboxを適用
        picker.style.display = 'flex';
        picker.style.flexDirection = 'column';
        picker.style.height = '100%';
        picker.style.padding = '0';
        picker.style.margin = '0';
        
        // スタンプアイテムのクリックイベント
        const items = picker.querySelectorAll('.stamp-item');
        items.forEach(item => {
            const stampIndex = parseInt(item.dataset.stampIndex);
            const stamp = this.stamps[stampIndex];
            
            // 絵文字の場合、textContentで安全に設定
            if (stamp.type === 'emoji') {
                const iconDiv = item.querySelector('.stamp-icon');
                if (iconDiv) {
                    iconDiv.textContent = stamp.icon;
                }
            }
            
            this._on(item, 'click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                const stampType = item.dataset.stampType;
                if (stampType === 'image') {
                    const src = item.dataset.stampSrc;
                    const label = item.dataset.stampLabel;
                    const name = item.dataset.stampName;
                    this.showStampConfirmDialog(chatType, null, label, src, name);
                } else {
                    // インデックスを使ってスタンプデータを取得
                    const stampIndex = parseInt(item.dataset.stampIndex);
                    const stamp = this.stamps[stampIndex];
                    this.showStampConfirmDialog(chatType, stamp.icon, stamp.label, null, null);
                }
            });
        });
        
        this.showStampPicker(chatType);
    }

    showStampPicker(chatType) {
        const pickerId = chatType === 'group' ? 'group-stamp-picker' : 'individual-stamp-picker';
        const picker = this._qs(`#${pickerId}`);
        
        if (!picker) {
            console.warn('Picker not found:', pickerId);
            return;
        }
        
        // 他のピッカーを閉じる
        const otherChatType = chatType === 'group' ? 'individual' : 'group';
        this.hideStampPicker(otherChatType);
        
        // chat-input-areaの位置を取得して、その上に配置
        const chatScreen = picker.closest('.chat-screen');
        const chatInputArea = chatScreen?.querySelector('.chat-input-area');
        
        if (chatScreen && chatInputArea) {
            const chatScreenRect = chatScreen.getBoundingClientRect();
            const inputRect = chatInputArea.getBoundingClientRect();
            
            // chat-screenの下端からchat-input-areaの上端までの距離を計算
            const bottomPosition = chatScreenRect.bottom - inputRect.top;
            
            picker.style.bottom = `${bottomPosition}px`;
        }
        
        picker.style.display = 'block';
    }

    hideStampPicker(chatType) {
        const pickerId = chatType === 'group' ? 'group-stamp-picker' : 'individual-stamp-picker';
        const picker = this._qs(`#${pickerId}`);
        
        if (picker) {
            picker.style.display = 'none';
        }
    }

    // === リプライ機能 ===
    setReplyTarget(chatType, message) {
        if (!message) {
            console.warn('[Reply] No message provided');
            return;
        }
        
        // リプライ対象を設定
        this.replyTarget = {
            chatType,
            messageId: message.message_id || message.tempId || `msg-${Date.now()}`,
            senderId: message.sender_id,
            senderName: message.sender_name || '不明',
            text: message.text || null,
            messageType: message.message_type || 'text',
            stampLabel: message.stamp_label || null,
            stampIcon: message.stamp_icon || null,
            stampImage: message.stamp_image || null,
            imageThumbnail: message.image_thumbnail || null,
            imageData: message.image_data || null
        };
        
        // CSSスタイルを先に追加
        this.addReplyStyles();
        
        this.showReplyPreview(chatType);
        
        // 入力欄にフォーカス
        const inputId = chatType === 'group' ? '#group-input' : '#individual-input';
        const input = this._qs(inputId);
        if (input) {
            input.focus();
        }
    }
    
    clearReplyTarget() {
        this.replyTarget = null;
        this.hideReplyPreview('group');
        this.hideReplyPreview('individual');
    }
    
    showReplyPreview(chatType) {
        if (!this.replyTarget) return;
        
        const containerId = chatType === 'group' ? 'group-reply-preview' : 'individual-reply-preview';
        let container = this._qs(`#${containerId}`);
        
        // コンテナがなければ作成
        if (!container) {
            const inputArea = this._qs(chatType === 'group' ? '#group-chat-screen .chat-input-area' : '#individual-chat-screen .chat-input-area');
            if (!inputArea || !inputArea.parentElement) return;
            
            container = document.createElement('div');
            container.id = containerId;
            container.className = 'reply-preview';
            // chat-input-areaの直前（すぐ上）に挿入
            inputArea.parentElement.insertBefore(container, inputArea);
        }
        
        // リプライ内容のプレビュー
        let previewContent;
        if (this.replyTarget.messageType === 'image') {
            // 画像サムネイルがあれば小さく表示
            const imgSrc = this.replyTarget.imageThumbnail || this.replyTarget.imageData;
            if (imgSrc) {
                previewContent = `<img src="${imgSrc}" class="reply-image-preview" alt="画像">`;
            } else {
                previewContent = '<i class="fas fa-image"></i> 画像';
            }
        } else if (this.replyTarget.messageType === 'stamp') {
            if (this.replyTarget.stampImage) {
                previewContent = `<img src="${this.replyTarget.stampImage}" class="reply-stamp-preview" alt="スタンプ">`;
            } else {
                previewContent = this.replyTarget.stampIcon || '[スタンプ]';
            }
        } else {
            const text = this.replyTarget.text || '';
            previewContent = this.escapeHtml(text.length > 30 ? text.substring(0, 30) + '...' : text);
        }
        
        container.innerHTML = `
            <div class="reply-preview-content">
                <div class="reply-preview-bar"></div>
                <div class="reply-preview-info">
                    <div class="reply-preview-name">${this.escapeHtml(this.replyTarget.senderName)}に返信</div>
                    <div class="reply-preview-text">${previewContent}</div>
                </div>
                <button class="reply-preview-close" type="button">
                    <i class="fas fa-times"></i>
                </button>
            </div>
        `;
        
        container.style.display = 'block';
        
        // 閉じるボタンのイベント
        const closeBtn = container.querySelector('.reply-preview-close');
        if (closeBtn) {
            closeBtn.addEventListener('click', () => {
                this.clearReplyTarget();
            });
        }
        
        // CSSスタイルを追加（まだ追加されていない場合）
        this.addReplyStyles();
    }
    
    hideReplyPreview(chatType) {
        const containerId = chatType === 'group' ? 'group-reply-preview' : 'individual-reply-preview';
        const container = this._qs(`#${containerId}`);
        if (container) {
            container.style.display = 'none';
        }
    }
    
    addReplyStyles() {
        if (this._qs('#reply-styles')) return;
        
        const styleEl = document.createElement('style');
        styleEl.id = 'reply-styles';
        styleEl.textContent = `
            /* リプライプレビュー - 送信欄のすぐ上 */
            .reply-preview {
                background: #f8f8f8;
                border-top: 1px solid #e0e0e0;
                border-bottom: 1px solid #e0e0e0;
                padding: 8px 12px;
                display: none;
                margin: 0;
            }
            
            /* メッセージにposition: relativeを確保 */
            .message {
                position: relative;
            }
            
            .reply-preview-content {
                display: flex;
                align-items: center;
                gap: 8px;
            }
            .reply-preview-bar {
                width: 3px;
                height: 36px;
                background: #06C755;
                border-radius: 2px;
                flex-shrink: 0;
            }
            .reply-preview-info {
                flex: 1;
                min-width: 0;
                overflow: hidden;
            }
            .reply-preview-name {
                font-size: 12px;
                font-weight: 600;
                color: #06C755;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
            }
            .reply-preview-text {
                font-size: 13px;
                color: #666;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
                display: flex;
                align-items: center;
                gap: 4px;
            }
            .reply-stamp-preview {
                width: 20px;
                height: 20px;
                object-fit: contain;
            }
            .reply-image-preview {
                width: 36px;
                height: 36px;
                object-fit: cover;
                border-radius: 4px;
            }
            .reply-preview-close {
                background: none;
                border: none;
                color: #999;
                padding: 4px 8px;
                cursor: pointer;
                font-size: 16px;
                flex-shrink: 0;
            }
            .reply-preview-close:hover {
                color: #666;
            }
            
            /* メッセージ内のリプライ引用 - 白背景で統一 */
            .message-reply-quote {
                background: rgba(255, 255, 255, 0.95);
                border-left: 3px solid #00b717;
                border-radius: 8px;
                padding: 8px 12px;
                margin-bottom: 8px;
                font-size: 12px;
                cursor: pointer;
                box-shadow: 0 1px 3px rgba(0, 0, 0, 0.1);
            }
            .message-reply-quote:hover {
                background: rgba(255, 255, 255, 1);
            }
            .message.own .message-reply-quote {
                background: rgba(255, 255, 255, 0.95);
                border-left-color: #ffd57a;
            }
            .message.own .message-reply-quote:hover {
                background: rgba(255, 255, 255, 1);
            }
            .reply-quote-name {
                font-weight: 600;
                color: #06C755;
                margin-bottom: 2px;
            }
            .message.own .reply-quote-name {
                color: #06C755;
            }
            .reply-quote-text {
                color: #333;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
                display: flex;
                align-items: center;
                gap: 4px;
            }
            .message.own .reply-quote-text {
                color: #333;
            }
            .reply-quote-stamp {
                width: 18px;
                height: 18px;
                object-fit: contain;
            }
            .reply-quote-image {
                width: 32px;
                height: 32px;
                object-fit: cover;
                border-radius: 4px;
            }
            /* 削除されたリプライ引用 */
            .message-reply-quote.deleted-reply {
                background: rgba(200, 200, 200, 0.5);
                border-left-color: #999;
                cursor: default;
            }
            .message-reply-quote.deleted-reply:hover {
                background: rgba(200, 200, 200, 0.5);
            }
            .message.own .message-reply-quote.deleted-reply {
                background: rgba(200, 200, 200, 0.5);
                border-left-color: #999;
            }
            
            /* メッセージバウンスアニメーション */
            @keyframes messageBounce {
                0%, 100% { transform: scale(1); }
                25% { transform: scale(1.03); }
                50% { transform: scale(0.97); }
                75% { transform: scale(1.01); }
            }
            .message-bounce {
                animation: messageBounce 0.5s ease-out;
            }
            .message-bounce .message-bubble {
                box-shadow: 0 0 0 2px #ff90a4;
                transition: box-shadow 0.3s ease;
            }
            /* スタンプ（枠なし）のバウンス時も赤枠を表示 */
            .message-bounce .message-bubble.stamp-bubble-no-frame {
                box-shadow: 0 0 0 2px #ff90a4 !important;
            }
            
            /* リプライボタン - PC */
            /* message-bubbleにposition:relativeを追加 */
            .message-bubble {
                position: relative;
            }
            
            .message-reply-btn {
                position: absolute;
                left: calc(100% + 4px);
                top: -2px;
                transform: none;
                background: transparent;
                border: none;
                border-radius: 4px;
                width: 20px;
                height: 20px;
                display: flex;
                align-items: center;
                justify-content: center;
                cursor: pointer;
                opacity: 0;
                transition: opacity 0.15s ease;
                color: #999;
                font-size: 11px;
                padding: 0;
            }
            .message:not(.own):hover .message-reply-btn {
                opacity: 1;
            }
            .message-reply-btn:hover {
                color: #666;
            }
            .message-reply-btn:active {
                transform: scale(0.9);
            }
            
            /* スマホ - 常に表示 */
            @media (max-width: 768px) {
                .message-reply-btn {
                    left: calc(100% + 2px);
                    top: -2px;
                    width: 16px;
                    height: 16px;
                    font-size: 10px;
                    color: #bbb;
                    opacity: 1 !important;
                }
                .message-reply-btn:active {
                    color: #666;
                }
            }
            
            /* 自分のメッセージにはリプライボタン非表示 */
            .message.own .message-reply-btn {
                display: none !important;
            }
            
            /* スタンプバブルのスタイル - 外枠あり */
            .stamp-bubble {
                background: #fff;
                border-radius: 16px;
                padding: 8px 10px;
                box-shadow: 0 1px 2px rgba(0, 0, 0, 0.1);
            }
            .message.own .stamp-bubble {
                background: #dcf8c6;
            }
            /* リプライなしスタンプ用（外枠なし） */
            .stamp-bubble-no-frame {
                background: transparent !important;
                border-radius: 0 !important;
                padding: 4px !important;
                box-shadow: none !important;
                border: none !important;
            }
            .message.own .stamp-bubble-no-frame {
                background: transparent !important;
            }
            .message-stamp-image {
                display: block;
                max-width: 120px;
                max-height: 120px;
                object-fit: contain;
                border-radius: 8px;
            }
            .message-stamp {
                font-size: 48px;
                line-height: 1;
                text-align: center;
            }
            
            /* スクロールダウンボタン */
            .scroll-to-bottom-btn {
                position: absolute;
                bottom: 80px;
                right: 16px;
                width: 44px;
                height: 44px;
                margin-right: 5px;
                border-radius: 50%;
                background: linear-gradient(135deg, #eaaf66de 0%, #f95151d4 100%);
                border: none;
                box-shadow: 0 4px 15px rgba(102, 126, 234, 0.4), 0 2px 6px rgba(0,0,0,0.15);
                cursor: pointer;
                display: flex;
                align-items: center;
                justify-content: center;
                opacity: 0;
                visibility: hidden;
                transform: translateY(20px) scale(0.8);
                transition: all 0.3s cubic-bezier(0.34, 1.56, 0.64, 1);
                z-index: 100;
            }
            .scroll-to-bottom-btn.visible {
                opacity: 1;
                visibility: visible;
                transform: translateY(0) scale(1);
            }
            .scroll-to-bottom-btn:hover {
                transform: translateY(-2px) scale(1.05);
                box-shadow: 0 6px 20px rgba(102, 126, 234, 0.5), 0 3px 10px rgba(0,0,0,0.2);
            }
            .scroll-to-bottom-btn:active {
                transform: translateY(0) scale(0.95);
            }
            .scroll-to-bottom-btn i {
                color: white;
                font-size: 18px;
                animation: bounceArrow 2s infinite;
            }
            @keyframes bounceArrow {
                0%, 100% { transform: translateY(0); }
                50% { transform: translateY(3px); }
            }
            .scroll-to-bottom-btn .unread-badge {
                position: absolute;
                top: -4px;
                right: -4px;
                min-width: 20px;
                height: 20px;
                padding: 0 6px;
                border-radius: 10px;
                background: #ff4757;
                color: white;
                font-size: 11px;
                font-weight: 600;
                display: flex;
                align-items: center;
                justify-content: center;
                box-shadow: 0 2px 6px rgba(255, 71, 87, 0.4);
            }
            @media (max-width: 768px) {
                .scroll-to-bottom-btn {
                    width: 40px;
                    height: 40px;
                    bottom: 70px;
                    right: 12px;
                    margin-right: 0px;
                }
                .scroll-to-bottom-btn i {
                    font-size: 16px;
                }
            }
        `;
        document.head.appendChild(styleEl);
    }
    
    // リプライ引用HTMLを生成
    generateReplyQuoteHtml(message) {
        if (!message.reply_to) return '';
        
        const reply = message.reply_to;
        let quoteContent;
        
        // リプライ先のメッセージが削除されている場合
        if (reply.is_deleted) {
            quoteContent = '<span class="text-muted"><i class="fas fa-ban"></i> 削除されたメッセージ</span>';
            return `
                <div class="message-reply-quote deleted-reply" data-reply-message-id="${reply.message_id || ''}">
                    <div class="reply-quote-text">${quoteContent}</div>
                </div>
            `;
        }
        
        if (reply.message_type === 'image') {
            // 画像サムネイルがあれば小さく表示
            const imgSrc = reply.image_thumbnail || reply.image_data;
            if (imgSrc) {
                quoteContent = `<img src="${imgSrc}" class="reply-quote-image" alt="画像">`;
            } else {
                quoteContent = '<i class="fas fa-image"></i> 画像';
            }
        } else if (reply.message_type === 'stamp') {
            if (reply.stamp_image) {
                quoteContent = `<img src="${reply.stamp_image}" class="reply-quote-stamp" alt="スタンプ">`;
            } else {
                quoteContent = reply.stamp_icon || '[スタンプ]';
            }
        } else {
            const text = reply.text || '';
            quoteContent = this.escapeHtml(text.length > 25 ? text.substring(0, 25) + '...' : text);
        }
        
        return `
            <div class="message-reply-quote" data-reply-message-id="${reply.message_id || ''}">
                <div class="reply-quote-name">${this.escapeHtml(reply.sender_name || '不明')}</div>
                <div class="reply-quote-text">${quoteContent}</div>
            </div>
        `;
    }
    
    // リプライボタンHTMLを生成
    generateReplyButtonHtml(messageId) {
        return `<button class="message-reply-btn" data-reply-id="${messageId}" title="返信"><i class="fas fa-reply"></i></button>`;
    }
    
    // リプライ引用クリック時に該当メッセージにスクロール＆バウンス
    scrollToMessageAndBounce(messageId, chatType) {
        if (!messageId) return;
        
        const containerId = chatType === 'group' ? 'group-messages' : 'individual-messages';
        const container = this._qs(`#${containerId}`);
        if (!container) return;
        
        // 該当メッセージ要素を検索
        const targetMessage = container.querySelector(`.message[data-message-id="${messageId}"]`);
        if (!targetMessage) {
            console.warn('[Reply] Target message not found:', messageId);
            return;
        }
        
        // スクロール
        targetMessage.scrollIntoView({ behavior: 'smooth', block: 'center' });
        
        // バウンスアニメーション追加
        targetMessage.classList.add('message-bounce');
        
        // 3秒後にクラスを削除
        setTimeout(() => {
            targetMessage.classList.remove('message-bounce');
        }, 3000);
    }

    repositionStampPickers() {
        // 表示中のスタンプピッカーの位置を再調整
        const groupPicker = this._qs('#group-stamp-picker');
        const individualPicker = this._qs('#individual-stamp-picker');
        
        [groupPicker, individualPicker].forEach(picker => {
            if (picker && picker.style.display !== 'none') {
                const chatScreen = picker.closest('.chat-screen');
                const chatInputArea = chatScreen?.querySelector('.chat-input-area');
                
                if (chatScreen && chatInputArea) {
                    const chatScreenRect = chatScreen.getBoundingClientRect();
                    const inputRect = chatInputArea.getBoundingClientRect();
                    
                    // chat-screenの下端からchat-input-areaの上端までの距離を計算
                    const bottomPosition = chatScreenRect.bottom - inputRect.top;
                    picker.style.bottom = `${bottomPosition}px`;
                }
            }
        });
    }

    // スタンプ送信確認ダイアログを表示
    showStampConfirmDialog(chatType, icon, label, imageSrc, imageName) {
        // 既存の確認ダイアログがあれば削除
        const existingDialog = this._qs('#stamp-confirm-dialog');
        if (existingDialog) {
            existingDialog.remove();
        }

        // スタンプのプレビューコンテンツを作成
        let stampPreview;
        if (imageSrc) {
            stampPreview = `<img src="${imageSrc}" alt="${label}" style="max-width: 120px; max-height: 120px; object-fit: contain;">`;
        } else {
            stampPreview = `<div style="font-size: 72px; line-height: 1;">${icon}</div>`;
        }

        // 確認ダイアログのHTML
        const dialogHtml = `
            <div id="stamp-confirm-dialog" class="stamp-confirm-overlay">
                <div class="stamp-confirm-modal">
                    <div class="stamp-confirm-preview">
                        ${stampPreview}
                    </div>
                    <div class="stamp-confirm-buttons">
                        <button class="stamp-confirm-cancel" id="stamp-confirm-cancel">キャンセル</button>
                        <button class="stamp-confirm-send" id="stamp-confirm-send">送信</button>
                    </div>
                </div>
            </div>
        `;

        // CSSスタイルを追加（まだ追加されていない場合）
        if (!this._qs('#stamp-confirm-styles')) {
            const styleEl = document.createElement('style');
            styleEl.id = 'stamp-confirm-styles';
            styleEl.textContent = `
                .stamp-confirm-overlay {
                    position: fixed;
                    top: 0;
                    left: 0;
                    right: 0;
                    bottom: 0;
                    background: rgba(0, 0, 0, 0.5);
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    z-index: 10000;
                    animation: stamp-confirm-fade-in 0.15s ease-out;
                }
                @keyframes stamp-confirm-fade-in {
                    from { opacity: 0; }
                    to { opacity: 1; }
                }
                .stamp-confirm-modal {
                    background: white;
                    border-radius: 16px;
                    padding: 24px;
                    display: flex;
                    flex-direction: column;
                    align-items: center;
                    gap: 20px;
                    box-shadow: 0 8px 32px rgba(0, 0, 0, 0.2);
                    animation: stamp-confirm-scale-in 0.15s ease-out;
                    max-width: 280px;
                    width: 90%;
                }
                @keyframes stamp-confirm-scale-in {
                    from { transform: scale(0.9); opacity: 0; }
                    to { transform: scale(1); opacity: 1; }
                }
                .stamp-confirm-preview {
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    min-height: 100px;
                    padding: 10px;
                }
                .stamp-confirm-preview img {
                    border-radius: 8px;
                }
                .stamp-confirm-buttons {
                    display: flex;
                    gap: 12px;
                    width: 100%;
                }
                .stamp-confirm-cancel,
                .stamp-confirm-send {
                    flex: 1;
                    padding: 12px 20px;
                    border: none;
                    border-radius: 24px;
                    font-size: 15px;
                    font-weight: 600;
                    cursor: pointer;
                    transition: all 0.2s ease;
                }
                @media (max-width: 480px) {
                    .stamp-confirm-cancel,
                    .stamp-confirm-send {
                        font-size: 13px;
                        padding: 10px 16px;
                    }
                }
                .stamp-confirm-cancel {
                    background: #e0e0e0;
                    color: #333;
                }
                .stamp-confirm-cancel:hover {
                    background: #d0d0d0;
                }
                .stamp-confirm-cancel:active {
                    transform: scale(0.97);
                }
                .stamp-confirm-send {
                    background: #06C755;
                    color: white;
                }
                .stamp-confirm-send:hover {
                    background: #05b54d;
                }
                .stamp-confirm-send:active {
                    transform: scale(0.97);
                }
            `;
            document.head.appendChild(styleEl);
        }

        // ダイアログをDOMに追加
        document.body.insertAdjacentHTML('beforeend', dialogHtml);

        const dialog = this._qs('#stamp-confirm-dialog');
        const cancelBtn = this._qs('#stamp-confirm-cancel');
        const sendBtn = this._qs('#stamp-confirm-send');

        // キャンセルボタン
        cancelBtn.addEventListener('click', () => {
            dialog.remove();
        });

        // オーバーレイクリックでもキャンセル
        dialog.addEventListener('click', (e) => {
            if (e.target === dialog) {
                dialog.remove();
            }
        });

        // 送信ボタン
        sendBtn.addEventListener('click', () => {
            dialog.remove();
            this.hideStampPicker(chatType);
            this.sendStamp(chatType, icon, label, imageSrc, imageName);
        });
    }

    sendStamp(chatType, icon, label, imageSrc, imageName) {
        // WebSocket接続チェック
        if (!wsManager?.checkConnectionForAction?.('スタンプ送信')) {
            return;
        }

        const myId = this._getMyId();
        if (!myId) {
            console.warn('参加者IDがありません');
            return;
        }

        // スタンプ送信時はスタンプピッカーを閉じない
        // this.hideStampPicker(chatType);

        const tempId = `temp-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
        const messageId = `${myId}-${Date.now()}-${++this.messageIdCounter}`;

        const message = {
            type: 'chat_message',
            chat_type: chatType,
            message_type: 'stamp',
            message_id: messageId,
            sender_id: myId,
            sender_name: this.getParticipantNameSafe(),
            target_id: chatType === 'individual' ? this.currentChatTarget : null,
            stamp_type: imageSrc ? 'image' : 'emoji',
            stamp_icon: icon,
            stamp_label: label,
            stamp_image: imageSrc,
            stamp_name: imageName,
            timestamp: new Date().toISOString(),
            tempId,
            isPending: true,
            read_by: [myId]
        };
        
        // リプライ情報を追加
        const replyInfo = this._buildReplyInfo(chatType);
        if (replyInfo) {
            message.reply_to = replyInfo;
        }

        if (chatType === 'group') {
            this.messages.group.push(message);
            const idx = this.messages.group.length - 1;
            this.messageReadStatus.group[idx] = [myId];

            if (this._qs('#group-chat-screen')?.classList.contains('active')) {
                this.appendNewMessage('group-messages', message);
            }
            
            this.draftMessages.group = '';
            this.saveDrafts();
        } else {
            const key = this.currentChatTarget;
            if (!this.messages.individual[key]) this.messages.individual[key] = [];
            this.messages.individual[key].push(message);
            if (!this.messageReadStatus.individual[key]) this.messageReadStatus.individual[key] = {};
            this.messageReadStatus.individual[key][this.messages.individual[key].length - 1] = [myId];

            const open = this._qs('#individual-chat-screen')?.classList.contains('active');
            if (this.currentChatTarget === key && open) this.appendNewMessage('individual-messages', message);
            
            if (this.draftMessages.individual[this.currentChatTarget]) {
                delete this.draftMessages.individual[this.currentChatTarget];
                this.saveDrafts();
            }
        }

        this.pendingMessages.set(tempId, message);

        const ok = wsManager.send(message);
        if (ok) {
            this.pendingTimeouts[tempId] = setTimeout(() => {
                if (this.pendingMessages.has(tempId)) {
                    this.handleMessageSendError(
                        tempId,
                        chatType,
                        chatType === 'individual' ? this.currentChatTarget : null,
                        '送信がタイムアウトしました'
                    );
                }
            }, 30000);
        } else {
            this.handleMessageSendError(
                tempId,
                chatType,
                chatType === 'individual' ? this.currentChatTarget : null,
                'ネットワークエラー：接続を確認してください'
            );
        }
    }

    // ========================================
    // 画像処理
    // ========================================

    selectImage(chatType) {
        this.pendingImage = null;
        const inputId = chatType === 'group' ? '#group-image-input' : '#individual-image-input';
        const input = this._qs(inputId);
        if (input) {
            input.value = '';
            input.click();
        }
    }
// handleImageSelection()
async handleImageSelection(event, chatType) {
    const file = event.target.files?.[0];
    if (!file) return;

    if (!this.ALLOWED_IMAGE_TYPES.includes(file.type)) {
        this.showImageErrorModal('サポートされていない画像形式です', 'JPEG/PNG/GIF/WebP のみ対応');
        event.target.value = '';
        return;
    }
    if (file.size > ChatManager.C.IMAGE_MAX_BYTES) {
        const sizeMB = (file.size / 1024 / 1024).toFixed(1),
              maxMB  = (ChatManager.C.IMAGE_MAX_BYTES / 1024 / 1024).toFixed(0);
        this.showImageErrorModal('画像サイズが大きすぎます', `選択: ${sizeMB}MB<br>最大: ${maxMB}MB`);
        event.target.value = '';
        return;
    }

    try {
        this.pendingImage = null;

        // アニメGIF / アニメWebP は本体をリサイズしない（静止化を避ける）
        const isAnimated = file.type === 'image/gif' ||
                           (file.type === 'image/webp' && /animated/i.test(file.name));

        const resized = isAnimated
            ? await this.readAsDataURL(file)
            : await this.resizeImage(file, ChatManager.C.IMAGE_MAX_W, ChatManager.C.IMAGE_MAX_H, ChatManager.C.IMAGE_QUALITY);

        // サムネイルは生成（軽量プレビュー用）
        const thumb = await this.resizeImage(file, ChatManager.C.IMAGE_THUMB_W, ChatManager.C.IMAGE_THUMB_H, ChatManager.C.IMAGE_THUMB_QUALITY);

        this.showImagePreview(resized, thumb, file.type, chatType);
    } catch (err) {
        console.error(err);
        this.showImageErrorModal('画像の処理に失敗しました', err.message || '読み込みエラー');
        this.pendingImage = null;
    }

    event.target.value = '';
}
// readAsDataURL()
readAsDataURL(file) {
    return new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload  = () => resolve(r.result);
        r.onerror = () => reject(new Error('ファイル読み込みに失敗'));
        r.readAsDataURL(file);
    });
}

// C) WebPは常に非リサイズ（安全寄り）
// それ以外は従来通り createImageBitmap 優先で縮小
resizeImage(file, maxW, maxH, quality = 0.85) {
  // ★WebPはそのまま（アニメ/非アニメ問わず原本維持）
  if (file.type === 'image/webp') {
    return this.readAsDataURL(file);
  }

  return new Promise((resolve, reject) => {
    const processBlob = async (blob) => {
      try {
        const imgBitmap = await (window.createImageBitmap
          ? createImageBitmap(blob)
          : new Promise((res, rej) => {
              const img = new Image();
              img.onload  = () => res(img);
              img.onerror = () => rej(new Error('画像の読み込みに失敗'));
              img.src = URL.createObjectURL(blob);
            })
        );

        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        let { width, height } = imgBitmap;
        const ratio = Math.min(maxW / width, maxH / height, 1);
        width  = Math.floor(width * ratio);
        height = Math.floor(height * ratio);
        canvas.width = width;
        canvas.height = height;
        ctx.drawImage(imgBitmap, 0, 0, width, height);

        // 出力：JPEG/WEBP は元に合わせ、それ以外は JPEG
        const outType = (file.type === 'image/jpeg' || file.type === 'image/webp') ? file.type : 'image/jpeg';
        canvas.toBlob((blobOut) => {
          if (!blobOut) return reject(new Error('画像の処理に失敗'));
          const r = new FileReader();
          r.onloadend = () => {
            const base64 = r.result;
            const approx = (base64.length * 3) / 4; // bytes 近似
            if (approx > ChatManager.C.IMAGE_MAX_BYTES)
              return reject(new Error('画像が大きすぎます'));
            resolve(base64);
          };
          r.readAsDataURL(blobOut);
        }, outType, quality);
      } catch (err) {
        reject(err);
      }
    };

    if (window.createImageBitmap) {
      processBlob(file);
    } else {
      // Fallback: FileReader -> blob
      const fr = new FileReader();
      fr.onload = () => {
        fetch(fr.result).then(r => r.blob()).then(processBlob)
          .catch(() => reject(new Error('画像の読み込みに失敗')));
      };
      fr.onerror = () => reject(new Error('ファイル読み込みに失敗'));
      fr.readAsDataURL(file);
    }
  });
}


// B) inline onclick を排除し、生成後に安全にイベントを付与
createImagePreviewModal() {
  if (document.getElementById('image-preview-modal')) return;
  const modal = document.createElement('div');
  modal.id = 'image-preview-modal';
  modal.className = 'image-preview-modal';
  modal.style.display = 'none';
  modal.innerHTML = `
    <div class="image-preview-container">
      <div class="image-preview-header">
        <h5>画像を送信</h5>
        <button class="close-preview-btn">×</button>
      </div>
      <div class="image-preview-body">
        <img id="preview-image" src="" alt="プレビュー">
      </div>
      <div class="image-preview-footer">
        <button class="btn btn-secondary btn-cancel">キャンセル</button>
        <button class="btn btn-primary btn-send">送信</button>
      </div>
    </div>`;
  document.body.appendChild(modal);

  // ★安全なイベント付与
  const closeBtn = modal.querySelector('.close-preview-btn');
  const cancelBtn = modal.querySelector('.btn-cancel');
  const sendBtn = modal.querySelector('.btn-send');

  if (closeBtn) this._on(closeBtn, 'click', () => this.closeImagePreview());
  if (cancelBtn) this._on(cancelBtn, 'click', () => this.closeImagePreview());
  if (sendBtn) this._on(sendBtn, 'click', () => this.sendImageMessage());
}

    showImagePreview(imageData, thumbnailData, mimeType, chatType) {
        this.pendingImage = {
            data: imageData,
            thumbnail: thumbnailData,
            mimeType,
            chatType
        };
        const modal = this._qs('#image-preview-modal');
        const img = this._qs('#preview-image');
        img.src = imageData;
        modal.style.display = 'flex';
        document.addEventListener('touchmove', this.preventDefaultHandler, {
            passive: false
        });
    }
    closeImagePreview() {
        const modal = this._qs('#image-preview-modal');
        if (modal) modal.style.display = 'none';
        this.pendingImage = null;
        const img = this._qs('#preview-image');
        if (img) img.src = '';
        document.removeEventListener('touchmove', this.preventDefaultHandler);
    }
sendImageMessage() {
    // WebSocket接続チェック
    if (!wsManager?.checkConnectionForAction?.('画像送信')) {
        return;
    }

    if (!this.pendingImage) return;

    const sendPack = { ...this.pendingImage };
    this.pendingImage = null;

    const { data, thumbnail, mimeType, chatType } = sendPack;
    const { messageId, tempId } = this._generateIds();
    const myId = this._getMyId();

    const message = {
        type: 'chat_message',
        chat_type: chatType,
        message_type: 'image',
        message_id: messageId,
        sender_id: myId,
        sender_name: this.getParticipantNameSafe(),
        target_id: chatType === 'individual' ? this.currentChatTarget : null,
        image_data: data,
        image_thumbnail: thumbnail,
        image_mime_type: mimeType,
        timestamp: new Date().toISOString(),
        tempId,
        isPending: true,
        read_by: [myId]
    };
    
    // リプライ情報を追加
    const replyInfo = this._buildReplyInfo(chatType);
    if (replyInfo) {
        message.reply_to = replyInfo;
    }

    if (chatType === 'group') {
        this.messages.group.push(message);
        const idx = this.messages.group.length - 1;
        this.messageReadStatus.group[idx] = [myId];

        if (this._qs('#group-chat-screen')?.classList.contains('active')) {
            this.appendNewMessage('group-messages', message);
        }
        
        // 画像送信後もグループの下書きをクリア
        this.draftMessages.group = '';
        this.saveDrafts();
    } else {
        const key = this.currentChatTarget;
        if (!this.messages.individual[key]) this.messages.individual[key] = [];
        this.messages.individual[key].push(message);
        if (!this.messageReadStatus.individual[key]) this.messageReadStatus.individual[key] = {};
        this.messageReadStatus.individual[key][this.messages.individual[key].length - 1] = [myId];

        const open = this._qs('#individual-chat-screen')?.classList.contains('active');
        if (this.currentChatTarget === key && open) this.appendNewMessage('individual-messages', message);
        
        // 画像送信後も該当の下書きをクリア
        if (this.draftMessages.individual[this.currentChatTarget]) {
            delete this.draftMessages.individual[this.currentChatTarget];
            this.saveDrafts();
        }
    }

    this.pendingMessages.set(tempId, message);

    const ok = wsManager.send(message);
    if (ok) {
        this.pendingTimeouts[tempId] = setTimeout(() => {
            if (this.pendingMessages.has(tempId)) {
                const container = chatType === 'group' ? this._qs('#group-messages') : this._qs('#individual-messages');
                if (container) {
                    const el = container.querySelector(`[data-temp-id="${tempId}"]`);
                    if (el && el.querySelector('.loading-overlay')) {
                        this.handleMessageSendError(
                            tempId,
                            chatType,
                            chatType === 'individual' ? this.currentChatTarget : null,
                            '送信がタイムアウトしました。<br>接続をご確認ください。<br><br>※実際には送信されている可能性があります。ページを更新して確認してください。'
                        );
                    } else {
                        this.pendingMessages.delete(tempId);
                        if (this.pendingTimeouts[tempId]) {
                            clearTimeout(this.pendingTimeouts[tempId]);
                            delete this.pendingTimeouts[tempId];
                        }
                    }
                }
            }
        }, ChatManager.C.IMAGE_PENDING_TIMEOUT_MS);
    } else {
        this.handleMessageSendError(
            tempId,
            chatType,
            chatType === 'individual' ? this.currentChatTarget : null,
            'ネットワークエラー：接続を確認してください'
        );
    }
    this.closeImagePreview();
}


    // --- 画像エラーモーダル ---
    showImageErrorModal(title, message) {
        const id = 'image-error-modal',
            sid = 'image-error-modal-styles';
        this._qs(`#${id}`)?.remove();
        const modal = document.createElement('div');
        modal.id = id;
        modal.className = 'image-error-modal';
        modal.innerHTML = `<div class="image-error-overlay"></div><div class="image-error-container">
            <div class="image-error-icon"><i class="fas fa-exclamation-triangle"></i></div>
            <div class="image-error-content"><h4 class="image-error-title">${title}</h4><div class="image-error-message">${message}</div></div>
            <div class="image-error-actions"><button class="btn btn-primary" onclick="chatManager.closeImageErrorModal()"><i class="fas fa-check"></i> OK</button></div>
        </div>`;
        if (!document.getElementById(sid)) {
            const styles = document.createElement('style');
            styles.id = sid;
            styles.textContent = `
            .image-error-modal{position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;animation:fadeIn .2s}
            .image-error-overlay{position:absolute;inset:0;background:rgba(0,0,0,.7);backdrop-filter:blur(5px)}
            .image-error-container{position:relative;background:#fff;border-radius:16px;padding:24px;max-width:400px;width:90%;box-shadow:0 20px 60px rgba(0,0,0,.3);animation:slideUp .3s}
            .image-error-icon{text-align:center;margin-bottom:16px}.image-error-icon i{font-size:48px;color:#ff6b6b;animation:pulse 1.5s infinite}
            .image-error-title{text-align:center;color:#333;margin-bottom:12px;font-weight:600;font-size:18px}
            .image-error-message{text-align:center;color:#666;margin-bottom:20px;line-height:1.5;font-size:14px}
            .image-error-actions{text-align:center}.image-error-actions .btn{min-width:100px;padding:10px 20px;font-weight:500}
            @keyframes fadeIn{from{opacity:0}to{opacity:1}}@keyframes slideUp{from{transform:translateY(20px);opacity:0}to{transform:translateY(0);opacity:1}}@keyframes pulse{0%,100%{transform:scale(1);opacity:1}50%{transform:scale(1.05);opacity:.8}}
            @media(max-width:480px){.image-error-container{width:95%;padding:20px}.image-error-icon i{font-size:40px}.image-error-title{font-size:16px}.image-error-message{font-size:13px}}`;
            document.head.appendChild(styles);
        }
        document.body.appendChild(modal);
        const esc = (e) => {
            if (e.key === 'Escape') {
                this.closeImageErrorModal();
                document.removeEventListener('keydown', esc);
            }
        };
        document.addEventListener('keydown', esc);
        setTimeout(() => {
            modal.querySelector('.btn')?.focus();
        }, 100);
    }
    closeImageErrorModal() {
        const m = this._qs('#image-error-modal');
        if (m) {
            m.style.animation = 'fadeOut .2s';
            setTimeout(() => m.remove(), 200);
        }
    }

    // --- 画像ビューア ---
    createImageViewer() {
        if (this._qs('#image-viewer-modal')) return;
        const v = document.createElement('div');
        v.id = 'image-viewer-modal';
        v.className = 'image-viewer-modal';
        v.style.display = 'none';
        v.innerHTML = `
        <div class="image-viewer-overlay"></div>
        <div class="image-viewer-container">
            <div class="image-viewer-header">
                <button class="viewer-close-btn" onclick="chatManager.closeImageViewer()"><i class="fas fa-times"></i></button>
                <div class="viewer-title">画像ビューア</div>
                <div class="viewer-actions"><button class="viewer-action-btn" onclick="chatManager.downloadImage()" title="ダウンロード"><i class="fas fa-download"></i></button></div>
            </div>
            <div class="image-viewer-body">
                <div class="image-loading-spinner"><div class="spinner-border text-light" role="status"><span class="visually-hidden">Loading...</span></div></div>
                <div class="image-wrapper" id="image-wrapper"><img id="viewer-image" src="" alt="表示画像"></div>
            </div>
            <div class="image-viewer-controls">
                <button class="zoom-btn" onclick="chatManager.zoomOut()" title="縮小"><i class="fas fa-search-minus"></i></button>
                <button class="zoom-btn" onclick="chatManager.resetZoom()" title="リセット"><i class="fas fa-compress-arrows-alt"></i></button>
                <button class="zoom-btn" onclick="chatManager.zoomIn()" title="拡大"><i class="fas fa-search-plus"></i></button>
                <div class="zoom-level-display">100%</div>
            </div>
        </div>`;
        document.body.appendChild(v);
        this.initImageViewerZoom();
    }
    initImageViewerZoom() {
        this.currentZoom = 1;
        this.minZoom = 0.5;
        this.maxZoom = 5;
        this.zoomStep = 0.25;
        this.isDragging = false;
        this.dragStartX = 0;
        this.dragStartY = 0;
        this.imageX = 0;
        this.imageY = 0;
        this.touches = new Map();
        this.lastDistance = 0;
        this.baseZoom = 1;
        const wrapper = this._qs('#image-wrapper');
        const image = this._qs('#viewer-image');
        if (!wrapper || !image) return;
        const rec = (t) => this.touches.set(t.identifier, {
            x: t.clientX,
            y: t.clientY
        });
        const dist = () => {
            if (this.touches.size !== 2) return 0;
            const a = [...this.touches.values()];
            const dx = a[1].x - a[0].x,
                dy = a[1].y - a[0].y;
            return Math.hypot(dx, dy);
        };
        this._on(wrapper, 'touchstart', (e) => {
            e.preventDefault();
            for (const t of e.touches) rec(t);
            if (e.touches.length === 2) {
                this.lastDistance = dist();
                this.baseZoom = this.currentZoom;
                this.isDragging = false;
            } else if (e.touches.length === 1) {
                if (this.currentZoom > 1) {
                    this.isDragging = true;
                    this.dragStartX = e.touches[0].clientX - this.imageX;
                    this.dragStartY = e.touches[0].clientY - this.imageY;
                }
            }
        }, {
            passive: false
        });
        this._on(wrapper, 'touchmove', (e) => {
            e.preventDefault();
            this.touches.clear();
            for (const t of e.touches) rec(t);
            if (e.touches.length === 2) {
                const cur = dist();
                if (this.lastDistance > 0) {
                    const scale = cur / this.lastDistance;
                    const nz = this.baseZoom * scale;
                    this.currentZoom = Math.max(this.minZoom, Math.min(this.maxZoom, nz));
                    this.updateImageTransform();
                    this.updateZoomDisplay();
                }
            } else if (e.touches.length === 1 && this.isDragging) {
                const t = e.touches[0];
                this.imageX = t.clientX - this.dragStartX;
                this.imageY = t.clientY - this.dragStartY;
                this.updateImageTransform();
            }
        }, {
            passive: false
        });
        this._on(wrapper, 'touchend', (e) => {
            e.preventDefault();
            for (const t of e.changedTouches) this.touches.delete(t.identifier);
            if (e.touches.length === 0) {
                this.isDragging = false;
                this.lastDistance = 0;
            } else if (e.touches.length === 1) {
                if (this.currentZoom > 1) {
                    this.isDragging = true;
                    const t = e.touches[0];
                    this.dragStartX = t.clientX - this.imageX;
                    this.dragStartY = t.clientY - this.imageY;
                }
                this.lastDistance = 0;
            } else if (e.touches.length === 2) {
                this.lastDistance = dist();
                this.baseZoom = this.currentZoom;
            }
        }, {
            passive: false
        });
        this._on(wrapper, 'touchcancel', (e) => {
            e.preventDefault();
            this.touches.clear();
            this.isDragging = false;
            this.lastDistance = 0;
        }, {
            passive: false
        });
        // ダブルタップ
        let lastTap = 0,
            tapCount = 0;
        this._on(wrapper, 'touchstart', (e) => {
            if (e.touches.length === 1) {
                const now = Date.now();
                if (now - lastTap < 300) {
                    tapCount++;
                    if (tapCount === 2) {
                        e.preventDefault();
                        this.currentZoom > 1 ? this.resetZoom() : this.setZoom(2);
                        tapCount = 0;
                    }
                } else tapCount = 1;
                lastTap = now;
            }
        });
        // ホイール/ドラッグ(PC)
        this._on(wrapper, 'wheel', (e) => {
            e.preventDefault();
            const d = e.deltaY > 0 ? -this.zoomStep : this.zoomStep;
            this.setZoom(this.currentZoom + d);
        }, {
            passive: false
        });
        let mdown = false;
        this._on(wrapper, 'mousedown', (e) => {
            if (this.currentZoom > 1) {
                mdown = true;
                this.isDragging = true;
                this.dragStartX = e.clientX - this.imageX;
                this.dragStartY = e.clientY - this.imageY;
                wrapper.style.cursor = 'grabbing';
                e.preventDefault();
            }
        });
        this._on(document, 'mousemove', (e) => {
            if (mdown && this.isDragging) {
                e.preventDefault();
                this.imageX = e.clientX - this.dragStartX;
                this.imageY = e.clientY - this.dragStartY;
                this.updateImageTransform();
            }
        });
        this._on(document, 'mouseup', () => {
            if (mdown) {
                mdown = false;
                this.isDragging = false;
                const w = this._qs('#image-wrapper');
                if (w) w.style.cursor = this.currentZoom > 1 ? 'grab' : 'default';
            }
        });
        // transform
        this.updateImageTransform = () => {
            const img = this._qs('#viewer-image');
            if (img) {
                const t = `translate3d(${this.imageX}px,${this.imageY}px,0) scale3d(${this.currentZoom},${this.currentZoom},1)`;
                img.style.webkitTransform = t;
                img.style.transform = t;
            }
        };
    }
    setZoom(z) {
        this.currentZoom = Math.max(this.minZoom, Math.min(this.maxZoom, z));
        if (this.currentZoom === 1) {
            this.imageX = 0;
            this.imageY = 0;
        }
        this.updateImageTransform();
        this.updateZoomDisplay();
        const w = this._qs('#image-wrapper');
        if (w) w.style.cursor = this.currentZoom > 1 ? 'grab' : 'default';
    }
    updateImageTransform() {
        const img = this._qs('#viewer-image');
        if (img) img.style.transform = `translate(${this.imageX}px,${this.imageY}px) scale(${this.currentZoom})`;
    }
    updateZoomDisplay() {
        const d = this._qs('.zoom-level-display');
        if (d) d.textContent = `${Math.round(this.currentZoom*100)}%`;
    }
    zoomIn() {
        this.setZoom(this.currentZoom + this.zoomStep);
    }
    zoomOut() {
        this.setZoom(this.currentZoom - this.zoomStep);
    }
    resetZoom() {
        this.setZoom(1);
    }
    showImageViewer(imageData, mimeType) {
        if (!this._qs('#image-viewer-modal')) this.createImageViewer();
        this.viewingImage = {
            data: imageData,
            mimeType
        };
        const viewer = this._qs('#image-viewer-modal'),
            img = this._qs('#viewer-image'),
            spin = viewer.querySelector('.image-loading-spinner');
        this.currentZoom = 1;
        this.imageX = 0;
        this.imageY = 0;
        if (spin) spin.style.display = 'flex';
        img.onload = () => {
            if (spin) spin.style.display = 'none';
            this.updateImageTransform();
            this.updateZoomDisplay();
        };
        img.src = imageData;
        viewer.style.display = 'flex';
        document.addEventListener('touchmove', this.preventDefaultHandler, {
            passive: false
        });
    }
    closeImageViewer() {
        const v = this._qs('#image-viewer-modal');
        if (v) {
            v.style.display = 'none';
            const img = this._qs('#viewer-image');
            if (img) {
                img.src = '';
                img.style.transform = '';
            }
            this.currentZoom = 1;
            this.imageX = 0;
            this.imageY = 0;
            this.isDragging = false;
        }
        this.viewingImage = null;
        document.removeEventListener('touchmove', this.preventDefaultHandler);
    }
    preventDefaultHandler(e) {
        if (e.touches && e.touches.length > 1) e.preventDefault();
    }
    downloadImage() {
        if (!this.viewingImage) return;
        const a = document.createElement('a');
        a.href = this.viewingImage.data;
        a.download = `image_${Date.now()}.${this.viewingImage.mimeType.split('/')[1]}`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
    }

    // ========================================
    // タイピングインジケーター
    // ========================================
    
    handleTypingStart(target, inputEl) {
        const has = inputEl.value.trim().length > 0;
        if (has && !this.typingStates[target]) {
            this.typingStates[target] = true;
            this.sendTypingIndicator(target, true);
            this.startTypingCheck(target, inputEl);
        }
        if (!has && this.typingStates[target]) this.handleTypingEnd(target);
    }
    handleTypingEnd(target) {
        if (this.typingStates[target]) {
            this.typingStates[target] = false;
            this.sendTypingIndicator(target, false);
            this.stopTypingCheck(target);
        }
    }
    startTypingCheck(target, inputEl) {
        this.stopTypingCheck(target);
        this.typingCheckIntervals[target] = setInterval(() => {
            const has = inputEl.value.trim().length > 0;
            if (!has && this.typingStates[target]) this.handleTypingEnd(target);
            else if (has && this.typingStates[target]) {
                const now = Date.now();
                const last = this.lastTypingSent?.[target] || 0;
                if (now - last > ChatManager.C.TYPING_PING_MS) {
                    this.sendTypingIndicator(target, true);
                    if (!this.lastTypingSent) this.lastTypingSent = {};
                    this.lastTypingSent[target] = now;
                }
            }
        }, ChatManager.C.TYPING_CHECK_MS);
    }
    stopTypingCheck(target) {
        if (this.typingCheckIntervals[target]) {
            clearInterval(this.typingCheckIntervals[target]);
            delete this.typingCheckIntervals[target];
        }
    }
    sendTypingIndicator(target, isTyping) {
        wsManager.send({
            type: 'typing_indicator',
            chat_type: (target === 'group' ? 'group' : 'individual'),
            target_id: target === 'group' ? null : target,
            sender_id: state.participantId,
            sender_name: this.getParticipantNameSafe(),
            is_typing: isTyping
        });
    // 送った瞬間を刻んでおく
    if (!this.lastTypingSent) this.lastTypingSent = {};
    this.lastTypingSent[target] = Date.now();
    }
    handleTypingIndicator(data) {
        if (data.sender_id === state.participantId) return;
        if (data.chat_type === 'group') {
            const ind = this._qs('#group-typing-indicator');
            if (!ind) return;
            if (data.is_typing) {
                ind.querySelector('span').textContent = data.sender_name;
                ind.style.display = 'block';
                if (this.typingTimeouts?.group) clearTimeout(this.typingTimeouts.group);
                if (!this.typingTimeouts) this.typingTimeouts = {};
                this.typingTimeouts.group = setTimeout(() => {
                    ind.style.display = 'none';
                }, 15000);
            } else {
                ind.style.display = 'none';
                if (this.typingTimeouts?.group) {
                    clearTimeout(this.typingTimeouts.group);
                    delete this.typingTimeouts.group;
                }
            }
        } else if (data.chat_type === 'individual' && data.target_id === state.participantId) {
            const ind = this._qs('#typing-indicator');
            if (!ind || this.currentChatTarget !== data.sender_id) return;
            if (data.is_typing) {
                ind.querySelector('span').textContent = data.sender_name;
                ind.style.display = 'block';
                if (this.typingTimeouts?.[data.sender_id]) clearTimeout(this.typingTimeouts[data.sender_id]);
                if (!this.typingTimeouts) this.typingTimeouts = {};
                this.typingTimeouts[data.sender_id] = setTimeout(() => {
                    ind.style.display = 'none';
                }, 15000);
            } else {
                ind.style.display = 'none';
                if (this.typingTimeouts?.[data.sender_id]) {
                    clearTimeout(this.typingTimeouts[data.sender_id]);
                    delete this.typingTimeouts[data.sender_id];
                }
            }
        }
    }

    // ========================================
    // メッセージ履歴・未読管理
    // ========================================

    loadMessages() {
        // ★ 既にロード中なら何もしない
        if (this._loadMessagesInProgress) {
            console.log('チャット履歴は既にロード中です');
            return;
        }
        
        // ★ 既存のリトライタイマーをクリア
        if (this._loadMessagesRetryTimer) {
            clearTimeout(this._loadMessagesRetryTimer);
            this._loadMessagesRetryTimer = null;
        }
        
        this._loadMessagesInProgress = true;
        
        // BUG-CHAT-010 fix: リクエストIDを生成（古い応答を無視するため）
        this._historyRequestId = Date.now();
        
        this.messages = {
            group: [],
            individual: {}
        };
        this.unreadCounts = {
            group: 0,
            individual: {}
        };
        this.messagesLoading = true;
        
        let retryCount = 0;
        const maxRetries = 10;
        const currentRequestId = this._historyRequestId;
        
        const tryReq = () => {
            this._loadMessagesRetryTimer = null;
            
            // BUG-CHAT-010 fix: リクエストIDが変わっていたら中断
            if (this._historyRequestId !== currentRequestId) {
                console.log('履歴リクエストがキャンセルされました');
                return;
            }
            
            if (retryCount >= maxRetries) {
                console.error('メッセージ履歴読み込み: 最大リトライ回数に達しました');
                this.messagesLoading = false;
                this._loadMessagesInProgress = false;
                // BUG-CHAT-010 fix: エラー状態を表示
                this._showHistoryLoadError();
                return;
            }
            
            if (wsManager?.websocket?.readyState === WebSocket.OPEN) {
                const pid = state.participantId || window.djangoData?.participantId;
                if (pid) {
                    this.loadingTimeout = setTimeout(() => {
                        // BUG-CHAT-010 fix: リクエストIDが一致する場合のみタイムアウト処理
                        if (this._historyRequestId === currentRequestId) {
                            this.messagesLoading = false;
                            this._loadMessagesInProgress = false;
                            console.warn('メッセージ履歴読み込みタイムアウト');
                            this._showHistoryLoadError();
                        }
                    }, ChatManager.C.HISTORY_TIMEOUT_MS);
                    wsManager.send({
                        type: 'request_chat_history',
                        session_id: state.sessionId,
                        participant_id: pid,
                        request_id: currentRequestId  // BUG-CHAT-010 fix
                    });
                } else {
                    console.warn('Participant ID not available, retrying...');
                    retryCount++;
                    this._loadMessagesRetryTimer = setTimeout(tryReq, 500);
                }
            } else {
                retryCount++;
                this._loadMessagesRetryTimer = setTimeout(tryReq, 500);
            }
        };
        this._loadMessagesRetryTimer = setTimeout(tryReq, 1000);
    }
    
    // BUG-CHAT-010 fix: 履歴読み込みエラー表示
    _showHistoryLoadError() {
        const groupMessages = this._qs('#group-messages');
        if (groupMessages && this._qs('#group-chat-screen')?.classList.contains('active')) {
            groupMessages.innerHTML = `
                <div class="chat-error-state" style="text-align: center; padding: 20px; color: #666;">
                    <i class="fas fa-exclamation-circle" style="font-size: 24px; margin-bottom: 10px;"></i>
                    <p>履歴の読み込みに失敗しました</p>
                    <button onclick="chatManager.loadMessages()" class="btn btn-sm btn-outline-primary">
                        <i class="fas fa-redo"></i> 再読み込み
                    </button>
                </div>
            `;
        }
    }
    computeLocalDMUnread(pid, myId) {
        const arr = this.messages.individual[pid] || [];
        const tsObj = this.getLastReadTimestamps();
        const last = tsObj?.individual?.[pid] || 0;
        let c = 0;
        for (const m of arr) {
            if (m.message_type === 'system') continue;
            // 相手(pid) → 自分(myId)宛のみ対象
            if (m.sender_id === pid && m.target_id === myId) {
                const t = new Date(m.timestamp).getTime() || 0;
                // 最終閲覧時刻以前のものは未読扱いしない
                if (t <= last) continue;
                const rb = m.read_by || [];
                if (!rb.includes(myId)) c++;
            }
        }
        return c;
    }

handleChatHistory(data) {
    if (!data.messages) return;
    
    // BUG-CHAT-010 fix: リクエストIDを確認（古い応答を無視）
    if (data.request_id && this._historyRequestId && data.request_id !== this._historyRequestId) {
        console.log('[CHAT] Ignoring stale history response:', data.request_id, 'current:', this._historyRequestId);
        return;
    }
    
    this._loadMessagesInProgress = false;  // ★ 追加: ロード中フラグをリセット
    this.messagesLoading = false;
    if (this.loadingTimeout) {
        clearTimeout(this.loadingTimeout);
        this.loadingTimeout = null;
    }

    // BUG-CHAT-006 fix: ローカルのpendingメッセージを保持
    const pendingGroupMessages = (this.messages?.group || []).filter(m => m.isPending);
    const pendingIndividualMessages = {};
    Object.keys(this.messages?.individual || {}).forEach(pid => {
        const pending = (this.messages.individual[pid] || []).filter(m => m.isPending);
        if (pending.length > 0) {
            pendingIndividualMessages[pid] = pending;
        }
    });

    // 既存キャッシュを退避（上書きで消さない）
    const prevReadStatus = {
        group: Array.isArray(this.messages?.group)
            ? (this.messageReadStatus?.group || {})
            : {},
        individual: this.messageReadStatus?.individual
            ? JSON.parse(JSON.stringify(this.messageReadStatus.individual))
            : {}
    };

    // 初期化
    this.messages = { group: [], individual: {} };
    this.messageReadStatus = { group: {}, individual: {} };
    this.unreadCounts = { group: 0, individual: {} };
    if (!this.suppressedDMUnread) this.suppressedDMUnread = {}; // 退出者用の未読退避

    const myId = this._getMyId();
    const activeIds = new Set((state.participantsData || []).map(p => p.participant_id));

    // --- メッセージ本体処理 ---
    // group
    if (Array.isArray(data.messages.group)) {
        const serverMessageIds = new Set(
            data.messages.group.map(m => m.message_id).filter(Boolean)
        );
        
        // サーバーからのメッセージを設定
        this.messages.group = [...data.messages.group];
        
        // BUG-CHAT-006 fix: サーバーにないpendingメッセージを追加
        pendingGroupMessages.forEach(pm => {
            if (!pm.message_id || !serverMessageIds.has(pm.message_id)) {
                this.messages.group.push(pm);
            }
        });
        
        // タイムスタンプでソート
        this.messages.group.sort((a, b) => 
            new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
        );
        
        this.messages.group.forEach((msg, i) => {
            // 優先度: サーバmsg.read_by > 旧キャッシュ > フォールバック([sender_id])
            if (Array.isArray(msg.read_by) && msg.read_by.length) {
                this.messageReadStatus.group[i] = msg.read_by;
            } else if (Array.isArray(prevReadStatus.group[i]) && prevReadStatus.group[i].length) {
                this.messageReadStatus.group[i] = prevReadStatus.group[i];
            } else {
                this.messageReadStatus.group[i] = [msg.sender_id];
            }
        });
    }

    // individual
    if (data.messages.individual) {
        Object.keys(data.messages.individual).forEach(pid => {
            const serverMessageIds = new Set(
                data.messages.individual[pid].map(m => m.message_id).filter(Boolean)
            );
            
            this.messages.individual[pid] = [...data.messages.individual[pid]];
            
            // BUG-CHAT-006 fix: サーバーにないpendingメッセージを追加
            if (pendingIndividualMessages[pid]) {
                pendingIndividualMessages[pid].forEach(pm => {
                    if (!pm.message_id || !serverMessageIds.has(pm.message_id)) {
                        this.messages.individual[pid].push(pm);
                    }
                });
                
                // タイムスタンプでソート
                this.messages.individual[pid].sort((a, b) => 
                    new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
                );
            }
            
            this.messageReadStatus.individual[pid] = {};
            this.messages.individual[pid].forEach((msg, i) => {
                if (Array.isArray(msg.read_by) && msg.read_by.length) {
                    this.messageReadStatus.individual[pid][i] = msg.read_by;
                } else if (Array.isArray(prevReadStatus.individual?.[pid]?.[i]) && prevReadStatus.individual[pid][i].length) {
                    this.messageReadStatus.individual[pid][i] = prevReadStatus.individual[pid][i];
                } else {
                    this.messageReadStatus.individual[pid][i] = [msg.sender_id];
                }
            });
        });
    }

    // --- 未読カウント処理 ---
    if (data.unread_counts) {
        this.unreadCounts.group = data.unread_counts.group || 0;
        this.unreadCounts.individual = { ...(data.unread_counts.individual || {}) };
    }

    // すべてのDMスレッドを走査し、アクティブ/非アクティブに応じて整理
    Object.keys(this.messages.individual || {}).forEach(pid => {
        // ローカルから未読数を再計算（read_byベース + 最終閲覧時刻）
        const c = this.computeLocalDMUnread(pid, myId);

        if (activeIds.has(pid)) {
            // アクティブ: 表示対象。サーバ値が無ければローカル値を反映、あればサーバ値を優先。
            if (this.unreadCounts.individual[pid] == null) this.unreadCounts.individual[pid] = c;
            if (this.suppressedDMUnread[pid] != null) delete this.suppressedDMUnread[pid];
        } else {
            // 非アクティブ: 表示から除外、未読は退避
            delete this.unreadCounts.individual[pid];
            if (c > 0) this.suppressedDMUnread[pid] = c;
            else delete this.suppressedDMUnread[pid];
        }
    });

    this.updateBadge();
    this.updateParticipantsList();

    const gOpen = this._qs('#group-chat-screen')?.classList.contains('active');
    const iOpen = this._qs('#individual-chat-screen')?.classList.contains('active');
    if (gOpen) this.renderGroupMessages();
    else if (iOpen && this.currentChatTarget) this.renderIndividualMessages(this.currentChatTarget);
    
    // 履歴読み込み完了後、既存の参加者を previousParticipantsState に登録
    this.initializePreviousParticipantsState();
}

// 既存参加者の初期状態を登録
initializePreviousParticipantsState() {
    if (!state.participantsData || state.participantsData.length === 0) return;
    
    const myId = this._getMyId();
    
    // 現在の参加者データを previousParticipantsState に登録
    state.participantsData.forEach(location => {
        if (!location || !location.participant_id) return;
        
        const hasValidLocation =
            location.latitude !== null && location.longitude !== null &&
            location.latitude !== 999.0 && location.longitude !== 999.0;

        const safeName = (location.participant_name || `参加者${String(location.participant_id).substring(0, 4)}`).substring(0, 30);

        state.previousParticipantsState.set(location.participant_id, {
            name: safeName,
            status: location.status,
            is_background: location.is_background,
            is_online: location.is_online,
            hasValidLocation
        });
    });
}

    getLastReadTimestamps() {
        const key = `lastRead_${state.sessionId}_${state.participantId}`,
            s = sessionStorage.getItem(key);
        if (s) {
            try {
                return JSON.parse(s);
            } catch {}
        }
        return {
            group: 0,
            individual: {}
        };
    }
    setLastReadTimestamp(chatType, targetId = null) {
        const key = `lastRead_${state.sessionId}_${state.participantId}`;
        const ts = this.getLastReadTimestamps();
        const now = Date.now();
        if (chatType === 'group') ts.group = now;
        else if (targetId) {
            ts.individual = ts.individual || {};
            ts.individual[targetId] = now;
        }
        sessionStorage.setItem(key, JSON.stringify(ts));
    }

    // ========================================
    // チャットUI
    // ========================================

openChat() {
    this.isTransitioning = false;
    this.isScrolling = false;
    this.chatModal.style.display = 'flex';
    
    // チャットを開いた時にスタンプピッカーを閉じる
    this.hideStampPicker('group');
    this.hideStampPicker('individual');
    
    // チャットを開いた時に下書きを再読み込み（リロード対応）
    this.draftMessages = this.loadDrafts();
    
    if (this.isMobile) {
        document.body.classList.add('chat-modal-open');
        document.documentElement.classList.add('chat-modal-open');
    } else {
        document.body.style.overflow = 'hidden';
        document.body.style.position = 'fixed';
        document.body.style.width = '100%';
        this.scrollPosition = window.scrollY;
        document.body.style.top = `-${this.scrollPosition}px`;
    }
    requestAnimationFrame(() => this.chatModal.classList.add('open'));

    if (window.visualViewport && this._onViewportResizeBound) {
        window.visualViewport.removeEventListener('resize', this._onViewportResizeBound);
        window.visualViewport.removeEventListener('scroll', this._onViewportResizeBound);
        this._onViewportResizeBound = null;
    }
    const container = this._qs('.chat-container');
    if (container) {
        container.style.height = '';
        container.style.maxHeight = '';
        container.style.width = '';
        container.style.maxWidth = '';
        container.style.borderRadius = '';
    }

    this.showParticipantsList();
    this.updateParticipantsList();
    this.startRapidStatusUpdate();
}
closeChat() {
    // 閉じる前に現在の入力内容を保存
    const groupInput = this._qs('#group-input');
    if (groupInput) {
        this.draftMessages.group = groupInput.value;
    }
    
    const individualInput = this._qs('#individual-input');
    if (individualInput && this.currentChatTarget) {
        if (!this.draftMessages.individual) {
            this.draftMessages.individual = {};
        }
        this.draftMessages.individual[this.currentChatTarget] = individualInput.value;
    }
    
    // localStorageに保存
    this.saveDrafts();
    
    // 既存のコード
    this.isTransitioning = false;
    this.isScrolling = false;
    this.lastTapTime = 0;
    this.chatModal.classList.remove('open');
    setTimeout(() => {
        this.chatModal.style.display = 'none';
        const c = this._qs('.chat-container');
        if (c) {
            c.style.height = '';
            c.style.maxHeight = '';
            c.style.width = '';
            c.style.maxWidth = '';
            c.style.borderRadius = '';
        }
    }, 300);

    this.stopRapidStatusUpdate();

    if (this.autoReadInterval) {
        clearInterval(this.autoReadInterval);
        this.autoReadInterval = null;
    }

    if (this.isMobile) {
        document.body.classList.remove('chat-modal-open');
        document.documentElement.classList.remove('chat-modal-open');
        if (window.visualViewport && this._onViewportResizeBound) {
            window.visualViewport.removeEventListener('resize', this._onViewportResizeBound);
            window.visualViewport.removeEventListener('scroll', this._onViewportResizeBound);
            this._onViewportResizeBound = null;
        }
    } else {
        document.body.style.overflow = '';
        document.body.style.position = '';
        document.body.style.width = '';
        document.body.style.top = '';
        if (this.scrollPosition !== undefined) window.scrollTo(0, this.scrollPosition);
    }
}


    // --- 参加者リスト ---
showParticipantsList() {
    // 個別チャット画面から戻る時に下書きを保存
    const individualInput = this._qs('#individual-input');
    if (individualInput && this.currentChatTarget) {
        if (!this.draftMessages.individual) this.draftMessages.individual = {};
        this.draftMessages.individual[this.currentChatTarget] = individualInput.value;
        this.saveDrafts(); // localStorageに保存
    }
    
    // グループチャットから戻る時も下書きを保存
    const groupInput = this._qs('#group-input');
    if (groupInput) {
        this.draftMessages.group = groupInput.value;
        this.saveDrafts(); // localStorageに保存
    }
    
    // スタンプピッカーを閉じる
    this.hideStampPicker('group');
    this.hideStampPicker('individual');
    
    this._qsa('.chat-screen').forEach(s => s.classList.remove('active'));
    this._qs('#participants-screen')?.classList.add('active');
    this.updateParticipantsList();
    
    // currentChatTargetをリセット
    this.currentChatTarget = null;
}
updateParticipantsList() {
    const listEl = this._qs('#chat-participant-list');
    if (!listEl) return;
    const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    listEl.innerHTML = '';
    const groupUnread = this.unreadCounts.group || 0;
    const last = this.messages.group[this.messages.group.length - 1];
    const groupLbl = document.createElement('div');
    groupLbl.className = 'chat-section-label group-section';
    groupLbl.innerHTML = `<i class="fas fa-users"></i><span>グループ</span>`;
    listEl.appendChild(groupLbl);
    const groupItem = document.createElement('div');
    groupItem.className = 'chat-participant-item group';
    groupItem.dataset.participantId = 'group';
    let lastTxt = '全員でチャットしよう！';
    if (last) {
        // ★ 削除されたメッセージの場合
        if (last.is_deleted) {
            lastTxt = '削除されたメッセージ';
        } else if (last.message_type === 'image') {
            lastTxt = '[画像]';
        } else if (last.message_type === 'stamp') {
            if (last.stamp_type === 'image') {
                lastTxt = `[スタンプ: ${last.stamp_label}]`;
            } else {
                lastTxt = `[スタンプ: ${last.stamp_label || last.stamp_icon}]`;
            }
        } else {
            lastTxt = this.truncateMessage(last.text);
        }
    }
    groupItem.innerHTML = `
    <div class="participant-avatar"><i class="fas fa-users"></i></div>
    <div class="participant-info">
        <div class="participant-name" style="color:#00b300;"><i class="fas fa-globe"></i> 全員</div>
        <div class="last-message">${lastTxt}</div>
    </div>
    ${last?`<div class="message-time">${this.formatTime(last.timestamp)}</div>`:''}
    ${groupUnread>0?`<div class="unread-badge">${groupUnread}</div>`:''}`;
    if (isTouch) {
        let sy = 0,
            scrolling = false;
        this._on(groupItem, 'touchstart', (e) => {
            sy = e.touches[0].clientY;
            scrolling = false;
        }, {
            passive: true
        });
        this._on(groupItem, 'touchmove', (e) => {
            const dy = Math.abs(e.touches[0].clientY - sy);
            if (dy > 10) scrolling = true;
        }, {
            passive: true
        });
        this._on(groupItem, 'touchend', (e) => {
            if (scrolling) return;
            e.preventDefault();
            e.stopPropagation();
            this.openGroupChat();
        }, {
            passive: false
        });
    }
    // デスクトップ用（タッチ対応PCでも動作するように常に登録）
    this._on(groupItem, 'click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.openGroupChat();
    });
    listEl.appendChild(groupItem);

    const sorted = (state.participantsData || []).filter(p => p.participant_id !== state.participantId).sort((a, b) => {
        const na = (a.participant_name || `参加者${a.participant_id.substring(0,4)}`).toLowerCase();
        const nb = (b.participant_name || `参加者${b.participant_id.substring(0,4)}`).toLowerCase();
        if (na === nb) return a.participant_id.localeCompare(b.participant_id);
        return na.localeCompare(nb);
    });
    if (sorted.length) {
        const lbl = document.createElement('div');
        lbl.className = 'chat-section-label individual-section';
        lbl.innerHTML = `<i class="fas fa-user"></i><span>個別チャット</span>`;
        listEl.appendChild(lbl);
        sorted.forEach(p => {
            const name = p.participant_name || `参加者${p.participant_id.substring(0,4)}`;
            const initials = name.substring(0, 2).toUpperCase();
            const pid = p.participant_id;
            let statusClass = '',
                statusText = '';
            if (!p.is_online) {
                statusClass = 'offline';
                statusText = 'オフライン';
            } else if (p.is_background) {
                statusClass = 'background';
                statusText = 'バックグラウンド';
            } else if (p.status === 'sharing') {
                statusClass = 'sharing';
                statusText = '位置共有中';
            } else {
                statusClass = 'waiting';
                statusText = '共有待機中';
            }

            const msgs = this.messages.individual[pid] || [];
            const lastMsg = msgs[msgs.length - 1];
            const unread = this.unreadCounts.individual[pid] || 0;
            let lastTxt = 'タップしてチャット開始';
            if (lastMsg) {
                // ★ 削除されたメッセージの場合
                if (lastMsg.is_deleted) {
                    lastTxt = '削除されたメッセージ';
                } else if (lastMsg.message_type === 'image') {
                    lastTxt = '[画像]';
                } else if (lastMsg.message_type === 'stamp') {
                    if (lastMsg.stamp_type === 'image') {
                        lastTxt = `[スタンプ: ${lastMsg.stamp_label}]`;
                    } else {
                        lastTxt = `[スタンプ: ${lastMsg.stamp_label || lastMsg.stamp_icon}]`;
                    }
                } else {
                    lastTxt = this.truncateMessage(lastMsg.text);
                }
            }
            const item = document.createElement('div');
            item.className = 'chat-participant-item';
            item.dataset.participantId = pid;
            item.innerHTML = `
            <div class="participant-avatar" style="background:${mapManager.getParticipantColor(pid)};">${initials}<div class="status-indicator ${statusClass}"></div></div>
            <div class="participant-info"><div class="participant-name">${this.escapeHtml(name)}</div><div class="last-message">${lastTxt}</div><div class="participant-status ${statusClass}">${statusText}</div></div>
            ${lastMsg?`<div class="message-time">${this.formatTime(lastMsg.timestamp)}</div>`:''}
            ${unread>0?`<div class="unread-badge">${unread}</div>`:''}`;
            if (isTouch) {
                let sy = 0,
                    scrolling = false;
                this._on(item, 'touchstart', (e) => {
                    sy = e.touches[0].clientY;
                    scrolling = false;
                }, {
                    passive: true
                });
                this._on(item, 'touchmove', (e) => {
                    const dy = Math.abs(e.touches[0].clientY - sy);
                    if (dy > 10) scrolling = true;
                }, {
                    passive: true
                });
                this._on(item, 'touchend', (e) => {
                    if (scrolling) return;
                    e.preventDefault();
                    e.stopPropagation();
                    this.openIndividualChat(pid, name);
                }, {
                    passive: false
                });
            }
            // デスクトップ用（タッチ対応PCでも動作するように常に登録）
            this._on(item, 'click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.openIndividualChat(pid, name);
            });
            listEl.appendChild(item);
        });
    } else {
        const empty = document.createElement('div');
        empty.style.cssText = 'text-align:center;padding:20px;color:#999;';
        empty.innerHTML = `<i class="fas fa-user-friends" style="font-size:48px;opacity:.3;"></i><p style="margin-top:10px;">他の参加者を待っています...</p>`;
        listEl.appendChild(empty);
    }
}

    // --- チャット画面切替 ---
// openGroupChat()
// 前景時のみ既読送信。非前景なら復帰時トリガに委ねる。
// BUG-CHAT-103 fix: 二重送信防止デバウンス追加
openGroupChat() {
    const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    if (isTouch) {
        if (this.isTransitioning) return;
        const now = Date.now();
        if (now - this.lastTapTime < 300) return;
        this.lastTapTime = now;
        this.isTransitioning = true;
    }

    this._qsa('.chat-screen').forEach(s => s.classList.remove('active'));
    this._qs('#group-chat-screen')?.classList.add('active');

    const active = (state.participantsData || []).filter(p => p.is_online).length;
    const h = this._qs('#group-chat-screen .chat-header h5');
    if (h) h.innerHTML = `<i class="fas fa-users"></i> グループチャット (${active}人)`;

    // グループチャットの下書きを復元
    const groupInput = this._qs('#group-input');
    if (groupInput) {
        const draft = this.draftMessages.group || '';
        groupInput.value = draft;
        groupInput.style.height = `${ChatManager.C.TEXTAREA_MIN_H}px`;
        if (draft) {
            groupInput.style.height = `${groupInput.scrollHeight}px`;
        }
    }

    this.setLastReadTimestamp('group');

    // BUG-CHAT-103 fix: 二重送信防止（maybeAutoReadOnResumeでスキップフラグが立っていれば送信しない）
    if (this.isForeground() && !this._skipMarkAsReadOnOpen) {
        wsManager.send({ type: 'mark_as_read', participant_id: state.participantId, chat_type: 'group' });
        this.unreadCounts.group = 0;
        this.updateBadge();
    }
    // フラグをリセット
    this._skipMarkAsReadOnOpen = false;

    this.renderGroupMessages();
    
    // ユーザースクロールフラグをリセット
    const groupMessagesEl = this._qs('#group-messages');
    if (groupMessagesEl) groupMessagesEl._userScrolling = false;
    
    this.scrollToBottom('group-messages');
    this.startAutoReadMonitoring('group');

    if (isTouch) setTimeout(() => { this.isTransitioning = false; }, 300);
}


// openIndividualChat()
// BUG-CHAT-103 fix: 二重送信防止デバウンス追加
openIndividualChat(participantId, name) {
    const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    if (isTouch) {
        if (this.isTransitioning) return;
        const now = Date.now();
        if (now - this.lastTapTime < 300) return;
        this.lastTapTime = now;
        this.isTransitioning = true;
    }

    this.currentChatTarget = participantId;
    this._qsa('.chat-screen').forEach(s => s.classList.remove('active'));
    this._qs('#individual-chat-screen')?.classList.add('active');
    this._qs('#individual-chat-title').textContent = name;

    // 参加者ごとの下書きを復元
    const individualInput = this._qs('#individual-input');
    if (individualInput) {
        const draft = this.draftMessages.individual[participantId] || '';
        individualInput.value = draft;
        individualInput.style.height = `${ChatManager.C.TEXTAREA_MIN_H}px`;
        if (draft) {
            individualInput.style.height = `${individualInput.scrollHeight}px`;
        }
    }

    this.setLastReadTimestamp('individual', participantId);

    // BUG-CHAT-103 fix: 二重送信防止（maybeAutoReadOnResumeでスキップフラグが立っていれば送信しない）
    if (this.isForeground() && !this._skipMarkAsReadOnOpen) {
        wsManager.send({
            type: 'mark_as_read',
            participant_id: state.participantId,
            chat_type: 'individual',
            sender_id: participantId
        });
        this.unreadCounts.individual[participantId] = 0;
        this.updateBadge();
    }
    // フラグをリセット
    this._skipMarkAsReadOnOpen = false;

    this.renderIndividualMessages(participantId);
    
    // ユーザースクロールフラグをリセット
    const individualMessagesEl = this._qs('#individual-messages');
    if (individualMessagesEl) individualMessagesEl._userScrolling = false;
    
    this.scrollToBottom('individual-messages');
    this.startAutoReadMonitoring('individual', participantId);

    if (isTouch) setTimeout(() => { this.isTransitioning = false; }, 300);
}


// startAutoReadMonitoring()
startAutoReadMonitoring(chatType, targetId = null) {
    if (this.autoReadInterval) clearInterval(this.autoReadInterval);
    this.autoReadInterval = setInterval(() => {
        const open = this.chatModal.style.display !== 'none';
        if (!open) {
            clearInterval(this.autoReadInterval);
            return;
        }
        
        // 真に前景にいる時のみ既読送信
        if (!this.isForeground()) return;

        if (chatType === 'group') {
            if (this._qs('#group-chat-screen')?.classList.contains('active') && this.unreadCounts.group > 0) {
                this.markAsReadImmediately('group');
            }
        } else {
            const ok = this._qs('#individual-chat-screen')?.classList.contains('active');
            const cur = this.currentChatTarget === targetId;
            if (ok && cur && (this.unreadCounts.individual[targetId] > 0)) {
                this.markAsReadImmediately('individual', targetId);
            }
        }
    }, ChatManager.C.AUTO_READ_MS);
}


    // ========================================
    // メッセージ送信
    // ========================================

    // 共通テキストメッセージ送信処理
    _sendTextMessage(chatType) {
        // WebSocket接続チェック
        if (!wsManager?.checkConnectionForAction?.('メッセージ送信')) {
            return;
        }

        const isGroup = chatType === 'group';
        const inputSelector = isGroup ? '#group-input' : '#individual-input';
        const input = this._qs(inputSelector);
        const text = input.value.trim();
        
        if (!text) return;
        if (!isGroup && !this.currentChatTarget) return;

        const targetId = isGroup ? null : this.currentChatTarget;
        this.handleTypingEnd(isGroup ? 'group' : targetId);

        const myId = this._getMyId();
        const { messageId, tempId } = this._generateIds();

        const msg = {
            type: 'chat_message',
            chat_type: chatType,
            message_id: messageId,
            tempId,
            sender_id: myId,
            sender_name: this.getParticipantNameSafe(),
            text,
            timestamp: new Date().toISOString(),
            read_by: [myId],
            isPending: true
        };

        // individual の場合は target_id を追加
        if (!isGroup) {
            msg.target_id = targetId;
        }

        // リプライ情報を追加
        const replyInfo = this._buildReplyInfo(chatType);
        if (replyInfo) {
            msg.reply_to = replyInfo;
        }

        // pendingMessagesに登録
        this.pendingMessages.set(tempId, msg);

        // メッセージ配列に追加
        if (isGroup) {
            this.messages.group.push(msg);
            const idx = this.messages.group.length - 1;
            this.messageReadStatus.group[idx] = [myId];
            this.appendNewMessage('group-messages', msg);
        } else {
            if (!this.messages.individual[targetId]) this.messages.individual[targetId] = [];
            this.messages.individual[targetId].push(msg);
            if (!this.messageReadStatus.individual[targetId]) {
                this.messageReadStatus.individual[targetId] = {};
            }
            this.messageReadStatus.individual[targetId][this.messages.individual[targetId].length - 1] = [myId];
            this.appendNewMessage('individual-messages', msg);
        }

        // 送信試行
        const sent = wsManager.send(msg);

        // タイムアウト設定（15秒）
        this.pendingTimeouts[tempId] = setTimeout(() => {
            if (this.pendingMessages.has(tempId)) {
                console.warn('[CHAT] Text message timeout:', tempId);
                this.handleMessageSendError(tempId, chatType, targetId, 'メッセージの送信がタイムアウトしました');
            }
        }, 15000);

        // 送信失敗時はリトライ
        if (!sent) {
            console.warn(`[CHAT] Failed to send ${chatType} message immediately`);
            if (this.pendingTimeouts[tempId]) {
                clearTimeout(this.pendingTimeouts[tempId]);
                delete this.pendingTimeouts[tempId];
            }
            setTimeout(() => {
                if (this.pendingMessages.has(tempId)) {
                    if (wsManager?.websocket?.readyState === WebSocket.OPEN) {
                        console.log('[CHAT] Retrying send:', tempId);
                        wsManager.send(msg);
                        this.pendingTimeouts[tempId] = setTimeout(() => {
                            if (this.pendingMessages.has(tempId)) {
                                this.handleMessageSendError(tempId, chatType, targetId, 'リトライ後もタイムアウトしました');
                            }
                        }, 10000);
                    } else {
                        this.handleMessageSendError(tempId, chatType, targetId, '接続が切断されています');
                    }
                }
            }, 1000);
        }

        // 入力欄をクリア
        input.value = '';
        input.style.height = `${ChatManager.C.TEXTAREA_MIN_H}px`;
        input.style.overflowY = 'hidden';

        // 下書きをクリア
        if (isGroup) {
            this.draftMessages.group = '';
        } else if (this.draftMessages.individual[targetId]) {
            delete this.draftMessages.individual[targetId];
        }
        this.saveDrafts();
    }

    // グループメッセージ送信（ラッパー）
    sendGroupMessage() {
        this._sendTextMessage('group');
    }

    // 個人メッセージ送信（ラッパー）
    sendIndividualMessage() {
        this._sendTextMessage('individual');
    }


    // --- 送信結果ハンドリング ---
    handleMessageSendError(tempId, chatType, targetId = null, msgText = null) {
        const pend = tempId ? this.pendingMessages.get(tempId) : null;
        if (pend) {
            pend.isPending = false;
            pend.hasError = true;
            if (chatType === 'group') {
                const i = this.messages.group.findIndex(m => m.tempId === tempId);
                if (i !== -1) this.messages.group[i] = pend;
                this.renderGroupMessages();
            } else if (targetId) {
                const arr = this.messages.individual[targetId];
                if (arr) {
                    const i = arr.findIndex(m => m.tempId === tempId);
                    if (i !== -1) arr[i] = pend;
                }
                if (this.currentChatTarget === targetId) this.renderIndividualMessages(targetId);
            }
            this.pendingMessages.delete(tempId);
            if (this.pendingTimeouts[tempId]) {
                clearTimeout(this.pendingTimeouts[tempId]);
                delete this.pendingTimeouts[tempId];
            }
        }
        const title = pend?.message_type === 'image' ? '画像の送信に失敗しました' : 'メッセージの送信に失敗しました';
        const defMsg = pend?.message_type === 'image' ?
            `画像を送信できませんでした。<br><br>• 接続不安定 • サーバ一時停止 • セッション切れ • 処理失敗` :
            `メッセージを送信できませんでした。<br><br>• 接続不安定 • サーバ一時停止 • セッション切れ`;
        this.showImageErrorModal(title, msgText || defMsg);
    }
    handleMessageSendSuccess(tempId, chatType, targetId = null) {
        const pend = this.pendingMessages.get(tempId);
        if (!pend) return;
        pend.isPending = false;
        pend.hasError = false;
        if (this.pendingTimeouts[tempId]) {
            clearTimeout(this.pendingTimeouts[tempId]);
            delete this.pendingTimeouts[tempId];
        }
        if (chatType === 'group') {
            const i = this.messages.group.findIndex(m => m.tempId === tempId);
            if (i !== -1) this.messages.group[i] = pend;
        } else if (targetId) {
            const arr = this.messages.individual[targetId];
            if (arr) {
                const i = arr.findIndex(m => m.tempId === tempId);
                if (i !== -1) arr[i] = pend;
            }
        }
        this.pendingMessages.delete(tempId);
    }

    // ========================================
    // メッセージ受信
    // ========================================

handleIncomingMessage(data) {
    const myId = this._getMyId();

    // === 自分が送った直後のエコーバック処理 ===
    if (data.sender_id === myId) {
        if (data.error) {
            this.handleMessageSendError(null, data.chat_type, data.target_id, data.error_message);
            return;
        }
        if (data.message_type === 'image') {
            // BUG-CHAT-005 fix: message_idでマッチングして連続送信時の誤マッチを防止
            let foundId = null, found = null;
            const rev = [...this.pendingMessages.entries()].reverse();
            for (const [tid, m] of rev) {
                // 優先: message_idでマッチ、なければ従来のロジック
                if (data.message_id && m.message_id === data.message_id) {
                    foundId = tid; found = m; break;
                }
                // フォールバック: 従来のロジック（message_idがない古い実装用）
                if (!data.message_id && m.message_type === 'image' && m.chat_type === data.chat_type && m.target_id === data.target_id) {
                    foundId = tid; found = m; break;
                }
            }
            if (foundId) {
                if (this.pendingTimeouts[foundId]) {
                    clearTimeout(this.pendingTimeouts[foundId]);
                    delete this.pendingTimeouts[foundId];
                }
                this.handleMessageSendSuccess(foundId, data.chat_type, data.target_id);
                const container = data.chat_type === 'group' ? this._qs('#group-messages') : this._qs('#individual-messages');
                if (container) {
                    container.querySelectorAll('[data-temp-id]').forEach(el => {
                        const tid = el.getAttribute('data-temp-id');
                        if (tid === foundId) {
                            el.querySelector('.loading-overlay')?.remove();
                            el.querySelector('.error-overlay')?.remove();
                            const img = el.querySelector('.chat-image');
                            if (img) {
                                img.classList.remove('loading');
                                img.onclick = () => this.showImageViewer(data.image_data || found.image_data, data.image_mime_type || found.image_mime_type);
                            }
                            el.classList.remove('pending', 'error');
                            el.removeAttribute('data-temp-id');
                            
                            // message_idを設定
                            if (data.message_id) {
                                el.setAttribute('data-message-id', data.message_id);
                            }
                            
                            // ★ 削除ボタンを追加
                            if (!el.querySelector('.message-delete-btn')) {
                                const deleteBtn = document.createElement('button');
                                deleteBtn.className = 'message-delete-btn';
                                deleteBtn.title = '削除';
                                deleteBtn.innerHTML = '<i class="fas fa-trash-alt"></i>';
                                deleteBtn.addEventListener('click', (e) => {
                                    e.stopPropagation();
                                    e.preventDefault();
                                    this.confirmDeleteMessage(data.message_id);
                                });
                                el.insertBefore(deleteBtn, el.firstChild);
                            }
                            
                            if (!el.querySelector('.read-status')) {
                                const rs = document.createElement('div');
                                rs.className = 'read-status unread';
                                rs.textContent = '未読';
                                rs.style.visibility = 'visible';
                                el.insertBefore(rs, el.firstChild);
                            }
                            setTimeout(() => {
                                container.style.display = 'none';
                                container.offsetHeight;
                                container.style.display = '';
                                container.scrollTop = container.scrollHeight;
                            }, 10);
                            setTimeout(() => {
                                container.scrollTop = container.scrollHeight;
                            }, 100);
                        }
                    });
                    requestAnimationFrame(() => {
                        container.style.scrollBehavior = 'smooth';
                        container.scrollTop = container.scrollHeight;
                        setTimeout(() => {
                            container.scrollTop = container.scrollHeight;
                            container.style.scrollBehavior = '';
                        }, 100);
                    });
                }
            }
        } else if (data.message_type === 'stamp') {
            // BUG-CHAT-005 fix: スタンプもmessage_idでマッチング
            let foundId = null;
            const rev = [...this.pendingMessages.entries()].reverse();
            for (const [tid, m] of rev) {
                // 優先: message_idでマッチ
                if (data.message_id && m.message_id === data.message_id) {
                    foundId = tid; break;
                }
                // フォールバック: 従来のロジック
                if (!data.message_id && m.message_type === 'stamp' && m.chat_type === data.chat_type && m.target_id === data.target_id) {
                    foundId = tid; break;
                }
            }
            if (foundId) {
                if (this.pendingTimeouts[foundId]) {
                    clearTimeout(this.pendingTimeouts[foundId]);
                    delete this.pendingTimeouts[foundId];
                }
                this.handleMessageSendSuccess(foundId, data.chat_type, data.target_id);
                
                // DOMの更新：pending状態を解除して既読ステータスを追加
                const container = data.chat_type === 'group' ? this._qs('#group-messages') : this._qs('#individual-messages');
                if (container) {
                    container.querySelectorAll('[data-temp-id]').forEach(el => {
                        const tid = el.getAttribute('data-temp-id');
                        if (tid === foundId) {
                            el.classList.remove('pending', 'error');
                            el.removeAttribute('data-temp-id');
                            
                            // message_idを設定
                            if (data.message_id) {
                                el.setAttribute('data-message-id', data.message_id);
                            }
                            
                            // ★ 削除ボタンを追加
                            if (!el.querySelector('.message-delete-btn')) {
                                const deleteBtn = document.createElement('button');
                                deleteBtn.className = 'message-delete-btn';
                                deleteBtn.title = '削除';
                                deleteBtn.innerHTML = '<i class="fas fa-trash-alt"></i>';
                                deleteBtn.addEventListener('click', (e) => {
                                    e.stopPropagation();
                                    e.preventDefault();
                                    this.confirmDeleteMessage(data.message_id);
                                });
                                el.insertBefore(deleteBtn, el.firstChild);
                            }
                            
                            // 既読ステータスを追加
                            if (!el.querySelector('.read-status')) {
                                const rs = document.createElement('div');
                                rs.className = 'read-status unread';
                                rs.textContent = data.chat_type === 'group' ? '未読' : '未読';
                                rs.style.visibility = 'visible';
                                el.insertBefore(rs, el.firstChild);
                            }
                        }
                    });
                    
                    // スクロール調整
                    requestAnimationFrame(() => {
                        container.style.scrollBehavior = 'smooth';
                        container.scrollTop = container.scrollHeight;
                        setTimeout(() => {
                            container.scrollTop = container.scrollHeight;
                            container.style.scrollBehavior = '';
                        }, 100);
                    });
                }
            }
        } else {
            // BUG-CHAT-006 fix: テキストもmessage_idでマッチングして重複メッセージの誤マッチを防止
            // BUG-CHAT-104 fix: タイムアウトのクリア処理を追加
            let foundId = null;
            this.pendingMessages.forEach((m, tid) => {
                // 優先: message_idでマッチ
                if (data.message_id && m.message_id === data.message_id) {
                    foundId = tid;
                }
                // フォールバック: message_idがない場合は従来のロジック
                else if (!foundId && !data.message_id && m.text === data.text && m.chat_type === data.chat_type && m.target_id === data.target_id) {
                    foundId = tid;
                }
            });
            if (foundId) {
                // BUG-CHAT-104 fix: タイムアウトをクリア
                if (this.pendingTimeouts[foundId]) {
                    clearTimeout(this.pendingTimeouts[foundId]);
                    delete this.pendingTimeouts[foundId];
                }
                this.handleMessageSendSuccess(foundId, data.chat_type, data.target_id);
                
                // ★ BUG-CHAT-XXX fix: テキストメッセージにも削除ボタンを追加
                const container = data.chat_type === 'group' ? this._qs('#group-messages') : this._qs('#individual-messages');
                if (container) {
                    container.querySelectorAll('[data-temp-id]').forEach(el => {
                        const tid = el.getAttribute('data-temp-id');
                        if (tid === foundId) {
                            el.classList.remove('pending', 'error');
                            el.removeAttribute('data-temp-id');
                            
                            // message_idを設定
                            if (data.message_id) {
                                el.setAttribute('data-message-id', data.message_id);
                            }
                            
                            // 削除ボタンを追加
                            if (!el.querySelector('.message-delete-btn')) {
                                const deleteBtn = document.createElement('button');
                                deleteBtn.className = 'message-delete-btn';
                                deleteBtn.title = '削除';
                                deleteBtn.innerHTML = '<i class="fas fa-trash-alt"></i>';
                                deleteBtn.addEventListener('click', (e) => {
                                    e.stopPropagation();
                                    e.preventDefault();
                                    this.confirmDeleteMessage(data.message_id);
                                });
                                el.insertBefore(deleteBtn, el.firstChild);
                            }
                        }
                    });
                }
            }
        }
        return;
    }

    // === ここから他者メッセージ ===
    // 前景判定を厳密化
    const modalOpen = !!(this.chatModal && this.chatModal.style.display !== 'none' && this.chatModal.classList.contains('open'));
    const groupOpen = document.getElementById('group-chat-screen')?.classList.contains('active');
    const indivOpen = document.getElementById('individual-chat-screen')?.classList.contains('active');
    const indivMatch = (this.currentChatTarget && data.chat_type === 'individual' && data.target_id === myId && this.currentChatTarget === data.sender_id);

    // 真に前景にいるかを厳密にチェック
    const isTrulyVisible = this.isForeground(); // document.hasFocus() も含む

    if (data.chat_type === 'group') {
        this.messages.group.push(data);

        // 真に見ている時のみ即既読
        if (modalOpen && groupOpen && isTrulyVisible) {
            this.markAsReadImmediately('group');
        } else {
            this.unreadCounts.group++;
            this.updateBadge();
            
            // 通知を送信（画面オフ時も届く）
            this.sendNotification({
                title: `${data.sender_name} (グループ)`,
                body: data.message_type === 'image' ? '[画像]' : 
                      (data.message_type === 'stamp' ? 
                        (data.stamp_type === 'image' ? `[スタンプ: ${data.stamp_label}]` : `[スタンプ: ${data.stamp_label || data.stamp_icon}]`) :
                        this.truncateMessage(data.text)),
                chatType: 'group',
                senderId: data.sender_id
            });
        }

        if (groupOpen) this.appendNewMessage('group-messages', data);
        if (this._qs('#participants-screen')?.classList.contains('active')) this.updateParticipantsList();

    } else if (data.chat_type === 'individual') {
        if (data.target_id === myId) {
            const sid = data.sender_id;
            if (!this.messages.individual[sid]) this.messages.individual[sid] = [];
            this.messages.individual[sid].push(data);

            // 真に見ている時のみ即既読
            if (modalOpen && indivOpen && indivMatch && isTrulyVisible) {
                this.markAsReadImmediately('individual', sid);
            } else {
                this.unreadCounts.individual[sid] = (this.unreadCounts.individual[sid] || 0) + 1;
                this.updateBadge();
                
                // 通知を送信（画面オフ時も届く）
                this.sendNotification({
                    title: data.sender_name,
                    body: data.message_type === 'image' ? '[画像]' : 
                          (data.message_type === 'stamp' ? 
                            (data.stamp_type === 'image' ? `[スタンプ: ${data.stamp_label}]` : `[スタンプ: ${data.stamp_label || data.stamp_icon}]`) :
                            this.truncateMessage(data.text)),
                    chatType: 'individual',
                    senderId: sid
                });
            }

            if (indivOpen && indivMatch) this.appendNewMessage('individual-messages', data);
            if (this._qs('#participants-screen')?.classList.contains('active')) this.updateParticipantsList();
        }
    }

    // 既読者情報
    if (data.read_by && data.chat_type === 'group') {
        if (!this.readByInfo.group[data.message_id]) this.readByInfo.group[data.message_id] = [];
        this.readByInfo.group[data.message_id] = data.read_by;
    }
}

// 3. 新規通知送信メソッド（NotificationManager経由）
sendNotification(options) {
    const { title, body, chatType, senderId } = options;
    
    if (!window.notificationManager) {
        console.warn('NotificationManager not available');
        return;
    }
    
    notificationManager.showNotification({
        title: title,
        body: body,
        icon: '/static/images/icon-192.png',
        badge: '/static/images/badge-72.png',
        tag: chatType === 'group' ? 
            `group-${Date.now()}` : 
            `individual-${senderId}-${Date.now()}`,
        data: {
            url: window.location.href,
            chatType: chatType,
            senderId: senderId,
            senderName: title
        },
        type: 'info',
        vibrate: [200, 100, 200],
        requireInteraction: false,
        duration: 5000
    });
}


    // ========================================
    // 既読管理
    // ========================================

// handleReadStatusUpdate() 末尾に「グループ1点更新」の追補あり
handleReadStatusUpdate(data) {
  const { reader_id, chat_type, message_sender_id, target_id, message_id, read_by } = data;
  const myId = this._getMyId();

  // 前景/画面オープン判定
  const modalOpen   = this.chatModal && this.chatModal.style.display !== 'none' && this.chatModal.classList.contains('open');
  const groupOpen   = !!document.getElementById('group-chat-screen')?.classList.contains('active');
  const indivOpen   = !!document.getElementById('individual-chat-screen')?.classList.contains('active');
  const isFG        = !document.hidden && !this.isOwnBackground(); // ＝前景

  // === 自分が「読んだ側」通知（サーバからの既読エコー）===
  if (reader_id === myId) {
    // 画面前景 & 対象チャットが実際に開いている時だけ反映
    if (chat_type === 'individual') {
      const otherId = message_sender_id;
      const targetMatches = indivOpen && this.currentChatTarget === otherId;
      if (!(modalOpen && isFG && targetMatches)) return; // ←ここがポイント

      const arr = this.messages.individual[otherId] || [];
      for (let i = 0; i < arr.length; i++) {
        const m = arr[i];
        if (m.sender_id === otherId && m.target_id === myId) {
          if (message_id && m.message_id && m.message_id !== message_id) continue;
          const next = Array.isArray(read_by) ? Array.from(new Set(read_by))
                    : (Array.isArray(m.read_by) ? [...new Set([...m.read_by, myId])] : [myId]);
          m.read_by = next;
          m.is_read = true;
          if (!this.messageReadStatus.individual[otherId]) this.messageReadStatus.individual[otherId] = {};
          this.messageReadStatus.individual[otherId][i] = next;
        }
      }
      this.unreadCounts.individual[otherId] = 0;
      this.updateBadge();
      if (this.currentChatTarget === otherId && indivOpen) this.renderIndividualMessages(otherId);
    } else if (chat_type === 'group') {
      if (!(modalOpen && isFG && groupOpen)) return; // ←ここがポイント
      this.unreadCounts.group = 0;
      this.updateBadge();
    }
    return;
  }

  // === 自分が「送った側」通知（他人が読んだ）===
  if (chat_type === 'group') {
    if (message_id) {
      const arr = this.messages.group || [];
      let updatedIndex = -1;
      for (let i = 0; i < arr.length; i++) {
        const m = arr[i];
        if (m.sender_id !== myId) continue;
        if (m.message_id !== message_id) continue;
        const next = Array.isArray(read_by)
          ? Array.from(new Set(read_by))
          : (Array.isArray(m.read_by) ? Array.from(new Set(m.read_by.concat(reader_id))) : [myId, reader_id]);
        m.read_by = next;
        m.is_read = true;
        this.messageReadStatus.group[i] = next;
        updatedIndex = i;
        break;
      }

      // 差分1点DOM更新
      const open = groupOpen;
      if (open && updatedIndex !== -1) {
        const node = this._qs(`.message.own[data-message-id="${message_id}"] .read-status`);
        const msg = this.messages.group[updatedIndex];
        if (node && msg) {
          const othersCount = (msg.read_by || []).filter(id => id !== myId).length;
          node.textContent = othersCount > 0 ? `既読 ${othersCount}人` : '未読';
          node.className = `read-status ${othersCount > 0 ? 'read' : 'unread'}`;
        }
      }
    }
  } else if (chat_type === 'individual') {
    if (message_sender_id !== myId) return;
    const key = target_id || reader_id;
    const arr = this.messages.individual[key] || [];
    for (let i = 0; i < arr.length; i++) {
      const m = arr[i];
      if (m.sender_id === myId && m.target_id === key) {
        if (message_id && m.message_id && m.message_id !== message_id) continue;
        const next = Array.isArray(read_by)
          ? Array.from(new Set(read_by))
          : (Array.isArray(m.read_by) ? [...new Set([...m.read_by, reader_id])] : [myId, reader_id]);
        m.read_by = next;
        m.is_read = true;
        if (!this.messageReadStatus.individual[key]) this.messageReadStatus.individual[key] = {};
        this.messageReadStatus.individual[key][i] = next;
      }
    }
    // 表示中なら既読ラベルをまとめて更新
    if (indivOpen && this.currentChatTarget === key) {
      const cont = this._qs('#individual-messages');
      if (cont) {
        cont.querySelectorAll('.message.own .read-status').forEach(st => {
          st.textContent = '既読';
          st.className = 'read-status read';
        });
      }
    }
  }

  // グループの汎用1点更新（表示中のみ）
  if (chat_type === 'group' && message_id && groupOpen) {
    const node = this._qs(`.message[data-message-id="${message_id}"] .read-status`);
    const msg  = (this.messages.group || []).find(m => m.message_id === message_id);
    if (node && msg) {
      const mine = msg.sender_id === myId;
      const othersCount = (msg.read_by || []).filter(id => id !== myId).length;
      node.textContent = mine ? (othersCount > 0 ? `既読 ${othersCount}人` : '未読') : '';
      node.className   = `read-status ${othersCount > 0 ? 'read' : 'unread'}`;
    }
  }
}

// ★ バッチ既読更新ハンドラー（N+1問題解決のため複数メッセージを一括処理）
handleReadStatusBatchUpdate(data) {
    const { reader_id, chat_type, target_id, messages } = data;
    if (!messages || !Array.isArray(messages)) return;
    
    const myId = this._getMyId();
    const modalOpen = this.chatModal && this.chatModal.style.display !== 'none' && this.chatModal.classList.contains('open');
    const groupOpen = !!document.getElementById('group-chat-screen')?.classList.contains('active');
    const indivOpen = !!document.getElementById('individual-chat-screen')?.classList.contains('active');
    
    console.log(`[READ BATCH] Received ${messages.length} read status updates for ${chat_type}`);
    
    // 各メッセージの既読状態を更新
    messages.forEach(msgInfo => {
        const { message_id, read_by, sender_id } = msgInfo;
        
        if (chat_type === 'group') {
            const arr = this.messages.group || [];
            for (let i = 0; i < arr.length; i++) {
                const m = arr[i];
                if (m.message_id === message_id || (m.client_message_id && m.client_message_id === message_id)) {
                    m.read_by = Array.isArray(read_by) ? Array.from(new Set(read_by)) : m.read_by;
                    m.is_read = true;
                    this.messageReadStatus.group[i] = m.read_by;
                    break;
                }
            }
        } else if (chat_type === 'individual') {
            const key = target_id || reader_id;
            const arr = this.messages.individual[key] || [];
            for (let i = 0; i < arr.length; i++) {
                const m = arr[i];
                if (m.message_id === message_id || (m.client_message_id && m.client_message_id === message_id)) {
                    m.read_by = Array.isArray(read_by) ? Array.from(new Set(read_by)) : m.read_by;
                    m.is_read = true;
                    if (!this.messageReadStatus.individual[key]) this.messageReadStatus.individual[key] = {};
                    this.messageReadStatus.individual[key][i] = m.read_by;
                    break;
                }
            }
        }
    });
    
    // 未読カウントを更新
    if (chat_type === 'group' && reader_id === myId) {
        this.unreadCounts.group = 0;
    } else if (chat_type === 'individual' && reader_id === myId) {
        const key = target_id || messages[0]?.sender_id;
        if (key) this.unreadCounts.individual[key] = 0;
    }
    
    // UI更新（バッチ処理後に一度だけ）
    this.updateBadge();
    
    // 表示中の場合は再レンダリング
    if (modalOpen) {
        if (chat_type === 'group' && groupOpen) {
            this.renderGroupMessages();
        } else if (chat_type === 'individual' && indivOpen && this.currentChatTarget) {
            this.renderIndividualMessages(this.currentChatTarget);
        }
    }
}

    // ========================================
    // メッセージ描画
    // ========================================

// A) 再描画前に既存リスナ全解除を追加
renderGroupMessages() {
  const cont = this._qs('#group-messages');
  if (!cont) return;

  this._off(cont);
  const atBottom = this.isScrolledToBottom(cont);
  const keep = cont.scrollTop;

  // ヘッダー更新
  const active = (state.participantsData || []).filter(p => p.is_online).length;
  const h = this._qs('#group-chat-screen .chat-header h5');
  if (h) h.innerHTML = `<i class="fas fa-users"></i> グループチャット (${active}人)`;

  // ローディング中
  if (this.messagesLoading) {
    cont.innerHTML = CHAT_HTML.LOADING;
    return;
  }
  
  // 空メッセージ
  if (this.messages.group.length === 0) {
    cont.innerHTML = CHAT_HTML.EMPTY_GROUP;
    return;
  }

  const myId = this._getMyId();
  const readStatusGetter = (m, i) => {
    return (Array.isArray(m.read_by) && m.read_by.length ? m.read_by : this.messageReadStatus.group[i]) || [];
  };

  let html = '', lastDate = null;
  this.messages.group.forEach((m, i) => {
    if (m.message_type === 'system' || m.type === 'system') {
      html += `<div class="system-message">${m.text}</div>`;
      return;
    }
    const d = new Date(m.timestamp).toLocaleDateString();
    if (d !== lastDate) {
      html += `<div class="system-message">${d}</div>`;
      lastDate = d;
    }
    html += this._renderMessageHtml(m, { index: i, myId, showSender: true, readStatusGetter });
  });

  cont.innerHTML = html;
  if (atBottom) this.scrollToBottom('group-messages');
  else cont.scrollTop = keep;

  // イベント委譲
  this._on(cont, 'click', this._createMessageClickHandler('group', () => this.messages.group));
}



// renderIndividualMessages - 共通ヘルパー使用版
renderIndividualMessages(pid) {
  const cont = this._qs('#individual-messages');
  if (!cont) return;

  this._off(cont);
  const atBottom = this.isScrolledToBottom(cont);
  const keep = cont.scrollTop;

  // ローディング中
  if (this.messagesLoading) {
    cont.innerHTML = CHAT_HTML.LOADING;
    return;
  }

  const arr = this.messages.individual[pid] || [];
  
  // 空メッセージ
  if (arr.length === 0) {
    cont.innerHTML = CHAT_HTML.EMPTY_INDIVIDUAL;
    return;
  }

  const myId = this._getMyId();
  const readStatusGetter = (m, i) => {
    return this.messageReadStatus.individual[pid]?.[i] || m.read_by || [];
  };

  let html = '', lastDate = null;
  arr.forEach((m, i) => {
    const d = new Date(m.timestamp).toLocaleDateString();
    if (d !== lastDate) {
      html += `<div class="system-message">${d}</div>`;
      lastDate = d;
    }
    html += this._renderMessageHtml(m, { index: i, myId, showSender: false, readStatusGetter });
  });

  cont.innerHTML = html;
  if (atBottom) this.scrollToBottom('individual-messages');
  else cont.scrollTop = keep;

  // イベント委譲
  const currentPid = pid;
  this._on(cont, 'click', this._createMessageClickHandler('individual', () => this.messages.individual[currentPid] || []));
}

    // --- 逐次追加 ---
// appendNewMessage()
appendNewMessage(containerId, message) {
    const cont = this._qs(`#${containerId}`);
    if (!cont) return;

    const welcome = cont.querySelector('.chat-welcome');
    if (welcome) {
        welcome.style.transition = 'opacity .3s';
        welcome.style.opacity = '0';
        setTimeout(() => welcome.remove(), 300);
    }

    const atBottom = this.isScrolledToBottom(cont);
    const prevTop  = cont.scrollTop;
    const isOwn    = message.sender_id === state.participantId;

    const msgDate = new Date(message.timestamp).toLocaleDateString();
    const msgs = cont.querySelectorAll('.message');
    let needSep = false;
    if (msgs.length > 0) {
        const last = msgs[msgs.length - 1];
        if (last.dataset.messageDate !== msgDate) needSep = true;
    } else needSep = true;

    if (needSep) {
        const sep = document.createElement('div');
        sep.className = 'system-message';
        sep.textContent = msgDate;
        cont.appendChild(sep);
    }

    const div = document.createElement('div');
    const isPending = !!message.isPending,
          hasError  = !!message.hasError,
          mid       = message.message_id || message.tempId || `msg-${Date.now()}`,
          tempId    = message.tempId;

    div.className = `message ${isOwn?'own':''} ${isPending?'pending':''} ${hasError?'error':''}`;
    div.dataset.messageDate = msgDate;
    div.dataset.messageId   = mid;
    if (tempId) div.setAttribute('data-temp-id', tempId);

    let readStatusHtml = '';
    if (isOwn) {
        if (message.message_type === 'image' || message.message_type === 'stamp') {
            readStatusHtml = isPending ? '' : '<div class="read-status unread" style="visibility:hidden;">未読</div>';
            if (!isPending) setTimeout(() => {
                const s = div.querySelector('.read-status');
                if (s) s.style.visibility = 'visible';
            }, 500);
        } else {
            readStatusHtml = '<div class="read-status unread" style="visibility:hidden;">未読</div>';
            setTimeout(() => {
                const s = div.querySelector('.read-status');
                if (s) s.style.visibility = 'visible';
            }, 300);
        }
    }

    div.innerHTML = this._buildAppendBubbleHtml(message, { mid, isOwn, isPending, hasError, readStatusHtml });
    cont.appendChild(div);

    // 確実なスクロール処理を行う共通関数
    const ensureScrollToBottom = (smooth = true) => {
        // スクロール開始時刻を記録（連続メッセージ時の誤判定防止）
        this._lastScrollToBottomTime = Date.now();
        
        const doScroll = () => {
            if (smooth) {
                cont.style.scrollBehavior = 'smooth';
            }
            cont.scrollTop = cont.scrollHeight;
            if (smooth) {
                setTimeout(() => { cont.style.scrollBehavior = ''; }, 300);
            }
        };
        
        requestAnimationFrame(() => {
            doScroll();
            // 画像読み込み等による高さ変更に対応
            setTimeout(doScroll, 50);
            setTimeout(doScroll, 150);
            setTimeout(doScroll, 300);
        });
    };
    
    // 画像の読み込み完了を待ってスクロール
    const handleImageScroll = (smooth = true) => {
        const img = div.querySelector('.chat-image, .message-stamp-image');
        if (img) {
            const scrollAfterLoad = () => {
                ensureScrollToBottom(smooth);
            };
            
            if (img.complete && img.naturalHeight > 0) {
                scrollAfterLoad();
            } else {
                img.addEventListener('load', scrollAfterLoad, { once: true });
                img.addEventListener('error', scrollAfterLoad, { once: true });
                // 即座にも一度スクロール（プレースホルダー分）
                ensureScrollToBottom(smooth);
            }
        } else {
            ensureScrollToBottom(smooth);
        }
    };

    if (isOwn) {
        if (atBottom) {
            if (message.message_type === 'image' || message.message_type === 'stamp') {
                handleImageScroll(true);
            } else {
                ensureScrollToBottom(true);
            }
        } else {
            // 自分のメッセージは常に最下部へ
            this._lastScrollToBottomTime = Date.now();
            if (message.message_type === 'image' || message.message_type === 'stamp') {
                handleImageScroll(false);
            } else {
                cont.style.scrollBehavior = 'auto';
                cont.scrollTop = cont.scrollHeight;
            }
        }
    } else if (atBottom) {
        if (message.message_type === 'image' || message.message_type === 'stamp') {
            handleImageScroll(true);
        } else {
            ensureScrollToBottom(true);
        }
    } else {
        cont.scrollTop = prevTop;
        const type = containerId === 'group-messages' ? 'group' : 'individual';
        this.showNewMessageIndicator(type);
    }
    
    // イベントリスナー追加（削除・リプライ）
    const deleteBtn = isOwn && !isPending ? div.querySelector('.message-delete-btn') : null;
    if (deleteBtn) {
        deleteBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            e.preventDefault();
            this.confirmDeleteMessage(mid);
        });
    }
    
    const replyBtn = !isOwn ? div.querySelector('.message-reply-btn') : null;
    if (replyBtn) {
        replyBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            e.preventDefault();
            const chatType = containerId === 'group-messages' ? 'group' : 'individual';
            this.setReplyTarget(chatType, message);
        });
    }
}


    // --- 既読即時処理 ---
// BUG-CHAT-001 fix: 既読確認IDを追加し、サーバー応答待機/フォールバック対応
markAsReadImmediately(chatType, senderId = null) {
    // 真に前景にいる時のみ送信
    const viewerVisible = this.isForeground();
    if (!viewerVisible) {
        console.log('[READ] Not in foreground, skipping mark as read');
        return;
    }

    const myId = this._getMyId();
    if (!myId) {
        console.warn('[READ] No participant ID');
        return;
    }
    
    const confirmationId = `read_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    
    // 既読確認待機マップを初期化
    this._pendingReadConfirmations = this._pendingReadConfirmations || new Map();

    // ★ BUG-CHAT-001 fix: 現在の状態を保存（ロールバック用）
    const previousState = {
        chatType,
        senderId,
        timestamp: Date.now(),
        groupUnread: this.unreadCounts.group || 0,
        individualUnread: senderId ? (this.unreadCounts.individual[senderId] || 0) : 0
    };

    const payload = {
        type: 'mark_as_read',
        participant_id: state.participantId,
        chat_type: chatType,
        viewer_visible: true,
        is_background: false,
        ts: Date.now(),
        confirmation_id: confirmationId
    };

    if (chatType === 'individual' && senderId) {
        payload.sender_id = senderId;
    }

    // 確認待機を登録（以前の状態も含める）
    this._pendingReadConfirmations.set(confirmationId, previousState);

    // ★ BUG-CHAT-001 fix: 送信を試みる
    let sent = false;
    if (wsManager?.websocket?.readyState === WebSocket.OPEN) {
        sent = wsManager.send(payload);
    }

    if (!sent) {
        // 送信失敗 - 遅延リトライ
        console.log('[READ] WebSocket not ready, scheduling retry');
        setTimeout(() => {
            if (wsManager?.websocket?.readyState === WebSocket.OPEN) {
                const retrySent = wsManager.send(payload);
                if (!retrySent) {
                    console.warn('[READ] Retry failed, aborting mark as read');
                    this._pendingReadConfirmations.delete(confirmationId);
                }
            } else {
                console.warn('[READ] WebSocket still not ready, aborting');
                this._pendingReadConfirmations.delete(confirmationId);
            }
        }, 500);
        return; // 楽観的更新はしない
    }

    // ★ BUG-CHAT-001 fix: 楽観的更新（送信成功時のみ）
    this._applyLocalReadStatus(chatType, senderId, myId);

    // タイムアウト処理（5秒に延長）
    setTimeout(() => {
        if (this._pendingReadConfirmations.has(confirmationId)) {
            console.warn('[READ] Confirmation timeout, keeping optimistic update:', confirmationId);
            this._pendingReadConfirmations.delete(confirmationId);
        }
    }, 5000);
}

// BUG-CHAT-001 fix: ローカル既読状態を適用するヘルパー
_applyLocalReadStatus(chatType, senderId, myId) {
    if (chatType === 'individual' && senderId) {
        const arr = this.messages.individual[senderId] || [];
        for (const m of arr) {
            if (m.sender_id === senderId && m.target_id === myId) {
                m.read_by = Array.isArray(m.read_by)
                    ? [...new Set([...m.read_by, myId])]
                    : [myId];
                m.is_read = true;
            }
        }
        this.unreadCounts.individual[senderId] = 0;
    } else if (chatType === 'group') {
        this.messages.group.forEach(m => {
            if (m.sender_id !== myId) {
                m.is_read = true;
                m.read_by = Array.isArray(m.read_by)
                    ? [...new Set([...m.read_by, myId])]
                    : [myId];
            }
        });
        this.unreadCounts.group = 0;
    }

    this.updateBadge();
    this.setLastReadTimestamp(chatType, senderId);
}

// ★ BUG-CHAT-001 fix: ローカル既読状態をロールバック
_rollbackReadStatus(previousState) {
    const { chatType, senderId, groupUnread, individualUnread } = previousState;
    
    console.log('[READ] Rolling back read status:', { chatType, senderId });
    
    if (chatType === 'group') {
        this.unreadCounts.group = groupUnread;
    } else if (chatType === 'individual' && senderId) {
        this.unreadCounts.individual[senderId] = individualUnread;
    }
    
    this.updateBadge();
    
    // 必要に応じてUIを再レンダリング
    const groupOpen = !!document.getElementById('group-chat-screen')?.classList.contains('active');
    const indivOpen = !!document.getElementById('individual-chat-screen')?.classList.contains('active');
    
    if (chatType === 'group' && groupOpen) {
        this.renderGroupMessages();
    } else if (chatType === 'individual' && indivOpen && this.currentChatTarget === senderId) {
        this.renderIndividualMessages(senderId);
    }
}

// ★ BUG-CHAT-001 fix: 既読確認応答を処理（エラー処理追加）
handleReadConfirmation(data) {
    // dataが文字列(confirmationId)の場合とオブジェクトの場合を両方サポート
    const confirmationId = typeof data === 'string' ? data : data?.confirmation_id;
    const success = typeof data === 'object' ? data.success !== false : true;
    
    if (!confirmationId) return;
    
    if (this._pendingReadConfirmations?.has(confirmationId)) {
        const previousState = this._pendingReadConfirmations.get(confirmationId);
        
        if (success) {
            // 成功 - 確認待機から削除（楽観的更新を確定）
            console.log('[READ] Confirmation received:', confirmationId);
            this._pendingReadConfirmations.delete(confirmationId);
        } else {
            // ★ 失敗 - ロールバック
            console.warn('[READ] Server returned error, rolling back:', confirmationId);
            this._rollbackReadStatus(previousState);
            this._pendingReadConfirmations.delete(confirmationId);
        }
    }
}

    // --- ステータス更新 ---
    handleParticipantStatusUpdate() {
        // 退出/復帰のたびに未読を再配分（表示用と退避用）
        if (!this.suppressedDMUnread) this.suppressedDMUnread = {};

        const myId = this._getMyId();
        const activeIds = new Set((state.participantsData || []).map(p => p.participant_id));

        // BUG-CHAT-005 fix: 離脱した参加者のタイピング状態をクリア
        if (this.typingTimeouts) {
            Object.keys(this.typingTimeouts).forEach(pid => {
                if (pid !== 'group' && !activeIds.has(pid)) {
                    clearTimeout(this.typingTimeouts[pid]);
                    delete this.typingTimeouts[pid];
                    // 個別チャットのタイピングインジケータを非表示
                    if (this.currentChatTarget === pid) {
                        const ind = this._qs('#typing-indicator');
                        if (ind) ind.style.display = 'none';
                    }
                }
            });
        }

        // 既知のDM相手を全て見て、現在のアクティブ状態で振り分け直す
        Object.keys(this.messages.individual || {}).forEach(pid => {
            const c = this.computeLocalDMUnread(pid, myId); // 最新未読をローカルで計算

            if (activeIds.has(pid)) {
                // 復帰（もしくは元からアクティブ） → 表示用へ
                if (c > 0) {
                    this.unreadCounts.individual[pid] = c; // そのまま上書きで最新化
                } else {
                    delete this.unreadCounts.individual[pid];
                }
                // 退避に残っていたら消す
                if (this.suppressedDMUnread[pid] != null) delete this.suppressedDMUnread[pid];
            } else {
                // 退出 → 表示から除外し退避へ
                delete this.unreadCounts.individual[pid];
                if (c > 0) this.suppressedDMUnread[pid] = c;
                else delete this.suppressedDMUnread[pid];
            }
        });

        // 画面反映
        if (this.chatModal.style.display !== 'none' && this._qs('#participants-screen')?.classList.contains('active')) {
            this.updateParticipantsList();
        }
        this.updateBadge(); // バッジ合計も即時更新
    }

    startStatusUpdateTimer() {
        this.participantStatusInterval = setInterval(() => {
            if (this.chatModal.style.display !== 'none' && this._qs('#participants-screen')?.classList.contains('active')) this.updateParticipantsList();
        }, ChatManager.C.STATUS_MS);
    }
    stopStatusUpdateTimer() {
        if (this.participantStatusInterval) {
            clearInterval(this.participantStatusInterval);
            this.participantStatusInterval = null;
        }
    }
    startRapidStatusUpdate() {
        if (this.rapidStatusInterval) clearInterval(this.rapidStatusInterval);
        this.pauseHoverTracking = true;
        this.rapidStatusInterval = setInterval(() => {
            if (this.chatModal.style.display !== 'none' && this._qs('#participants-screen')?.classList.contains('active')) {
                this.pauseHoverTracking = false;
                this.updateParticipantsList();
                setTimeout(() => {
                    this.pauseHoverTracking = true;
                }, 50);
            }
        }, ChatManager.C.RAPID_STATUS_MS);
    }
    stopRapidStatusUpdate() {
        if (this.rapidStatusInterval) {
            clearInterval(this.rapidStatusInterval);
            this.rapidStatusInterval = null;
        }
    }

    // --- 表示補助 ---
    // BUG-CHAT-007 fix: スクロール方向を考慮した改善版
    isScrolledToBottom(el) {
        if (!el) return true;
        const th = ChatManager.C.NEWMSG_INDENT;
        const isAtBottom = el.scrollHeight - el.scrollTop - el.clientHeight < th;
        
        // スクロールアニメーション中（500ms以内にスクロールを開始した場合）は最下部にいるとみなす
        const recentlyScrolled = (Date.now() - this._lastScrollToBottomTime) < 500;
        
        // ただし、ユーザーが上方向にスクロールした場合は最下部ではないと判定
        if (recentlyScrolled && !isAtBottom) {
            const currentScrollTop = el.scrollTop;
            const prevScrollTop = this._prevScrollTopMap?.get(el) || 0;
            
            // スクロール位置を記録
            if (!this._prevScrollTopMap) this._prevScrollTopMap = new WeakMap();
            this._prevScrollTopMap.set(el, currentScrollTop);
            
            // 上方向スクロールを検出（スクロール位置が下がった）
            if (currentScrollTop < prevScrollTop - 10) {
                return false;
            }
        }
        
        // スクロール位置を記録
        if (!this._prevScrollTopMap) this._prevScrollTopMap = new WeakMap();
        this._prevScrollTopMap.set(el, el.scrollTop);
        
        return isAtBottom || recentlyScrolled;
    }
    showNewMessageIndicator(chatType) {
        const id = chatType === 'group' ? 'group-new-message-indicator' : 'individual-new-message-indicator';
        
        // BUG-CHAT-012 fix: 既存のインジケータを削除する前にリスナーも解除
        const existingInd = this._qs(`#${id}`);
        if (existingInd) {
            this._off(existingInd);  // リスナー解除
            existingInd.remove();
        }
        
        const ind = document.createElement('div');
        ind.id = id;
        ind.className = 'new-message-indicator';
        ind.style.cssText = 'position:absolute;bottom:60px;left:50%;transform:translateX(-50%);background:#007bff;color:#fff;padding:8px 16px;border-radius:20px;font-size:12px;cursor:pointer;z-index:2000;box-shadow:0 2px 8px rgba(0,123,255,.3);animation:slideUpCenter .3s ease-out;pointer-events:auto;';
        ind.innerHTML = '<i class="fas fa-chevron-down"></i> 新着メッセージ';
        const container = chatType === 'group' ? this._qs('#group-chat-screen') : this._qs('#individual-chat-screen');
        if (!container) return;
        container.style.position = 'relative';
        container.appendChild(ind);
        
        // BUG-CHAT-012 fix: インジケータ削除時にリスナーも解除する共通関数
        const removeIndicator = () => {
            this._off(ind);
            ind.remove();
        };
        
        const scrollHandler = (e) => {
            e.stopPropagation();
            e.preventDefault();
            const mc = chatType === 'group' ? this._qs('#group-messages') : this._qs('#individual-messages');
            if (mc) {
                mc.style.scrollBehavior = 'smooth';
                mc.scrollTop = mc.scrollHeight;
                setTimeout(() => {
                    mc.style.scrollBehavior = '';
                }, 500);
            }
            removeIndicator();
        };
        this._on(ind, 'click', scrollHandler, {
            capture: true
        });
        this._on(ind, 'touchstart', (e) => {
            e.stopPropagation();
        }, {
            passive: true
        });
        this._on(ind, 'touchend', (e) => {
            e.preventDefault();
            e.stopPropagation();
            scrollHandler(e);
        }, {
            passive: false
        });
        const mc = chatType === 'group' ? this._qs('#group-messages') : this._qs('#individual-messages');
        if (mc) {
            const mon = () => {
                if (this.isScrolledToBottom(mc)) {
                    removeIndicator();
                    mc.removeEventListener('scroll', mon);
                }
            };
            this._on(mc, 'scroll', mon);
        }
    }

// updateBadge()（nullガード）
updateBadge() {
    if (!this.chatBadge) return; // 描画前の安全化

    let total = this.unreadCounts.group || 0;
    const activeIds = new Set((state.participantsData || []).map(p => p.participant_id));
    for (const [pid, cnt] of Object.entries(this.unreadCounts.individual || {})) {
        if (activeIds.has(pid)) total += cnt || 0;
    }

    if (total > 0) {
        this.chatBadge.textContent = total > 99 ? '99+' : total;
        this.chatBadge.style.display = 'block';
    } else {
        this.chatBadge.style.display = 'none';
    }
}

    // ========================================
    // クリーンアップ
    // ========================================

cleanup() {
    ['#group-input', '#individual-input'].forEach(sel => {
        const el = this._qs(sel);
        if (el) {
            this._off(el);
            const clone = el.cloneNode(true);
            el.parentNode.replaceChild(clone, el);
        }
    });
    this.stopStatusUpdateTimer();
    this.stopRapidStatusUpdate();
    this.pendingMessages.clear();
    Object.keys(this.pendingTimeouts).forEach(k => clearTimeout(this.pendingTimeouts[k]));
    this.pendingTimeouts = {};
    
    // ★ BUG-CHAT-202 fix: タイピング関連のタイマーをクリア（メモリリーク防止）
    if (this.typingTimeouts) {
        Object.keys(this.typingTimeouts).forEach(k => {
            clearTimeout(this.typingTimeouts[k]);
        });
        this.typingTimeouts = {};
    }
    if (this.typingCheckIntervals) {
        Object.keys(this.typingCheckIntervals).forEach(k => {
            clearInterval(this.typingCheckIntervals[k]);
        });
        this.typingCheckIntervals = {};
    }
    this.typingStates = {};
    
    // ★ BUG-CHAT-202 fix: 自動既読インターバルをクリア
    if (this.autoReadInterval) {
        clearInterval(this.autoReadInterval);
        this.autoReadInterval = null;
    }
    
    this.messages = { group: [], individual: {} };
    this.messageReadStatus = { group: {}, individual: {} };

    // 下書きをクリア（localStorageから削除）
    this.clearDrafts();

    // グローバルリスナ解除
    try { if (this._visHandler)   document.removeEventListener('visibilitychange', this._visHandler); } catch {}
    try { if (this._onlineHandler) window.removeEventListener('online', this._onlineHandler); } catch {}
    try { if (this._resizeHandler) {
        window.removeEventListener('resize', this._resizeHandler);
        window.removeEventListener('orientationchange', this._resizeHandler);
    }} catch {}
    try { document.removeEventListener('touchmove', this.preventDefaultHandler); } catch {}
}



    // ========================================
    // ユーティリティ
    // ========================================
    
    // 単一メッセージのHTML生成
    _renderMessageHtml(m, options) {
        const { index, myId, showSender, readStatusGetter } = options;
        const d = new Date(m.timestamp).toLocaleDateString();
        const own = m.sender_id === myId;
        const isPending = m.isPending || false;
        const hasError = m.hasError || false;
        const mid = m.message_id || `temp-${index}`;
        
        // 既読ステータス計算
        const readBy = readStatusGetter(m, index);
        const others = readBy.filter(id => id !== myId);
        const readStatus = own ? (showSender ? (others.length > 0 ? `既読 ${others.length}人` : '未読') : (others.length > 0 ? '既読' : '未読')) : '';
        const readCls = others.length > 0 ? 'read' : 'unread';
        
        // 共通要素
        const deleteBtn = own && !isPending && !m.is_deleted 
            ? `<button class="message-delete-btn" title="削除" data-message-id="${mid}"><i class="fas fa-trash-alt"></i></button>` 
            : '';
        const replyBtn = !own && !m.is_deleted ? this.generateReplyButtonHtml(mid) : '';
        const replyQuote = m.is_deleted ? '' : this.generateReplyQuoteHtml(m);
        const senderHtml = showSender && !own ? `<div class="message-sender">${m.sender_name}</div>` : '';
        const readStatusHtml = own && readStatus ? `<div class="read-status ${readCls}">${readStatus}</div>` : '';
        const timeLabel = `<div class="message-time-label">${this.formatTime(m.timestamp)}</div>`;
        const errorIndicator = hasError && own ? '<div class="message-error"><i class="fas fa-exclamation-circle"></i></div>' : '';
        
        const msgClasses = `message ${own ? 'own' : ''} ${isPending ? 'pending' : ''} ${hasError ? 'error' : ''} ${m.is_deleted ? 'deleted' : ''}`;
        const msgAttrs = `data-message-date="${d}" data-message-id="${mid}" data-message-index="${index}"`;
        
        // メッセージタイプ別コンテンツ
        if (m.message_type === 'image') {
            const imageContent = m.is_deleted 
                ? `<div class="message-sender-deleted">${own ? 'あなた' : '送信者'}が画像を削除しました</div><div class="deleted-message-text">削除されました。</div>` 
                : `<div class="image-container">
                    ${isPending ? '<div class="loading-overlay"><div class="spinner-border spinner-border-sm text-light"></div></div>' : ''}
                    ${hasError ? '<div class="error-overlay"><i class="fas fa-exclamation-triangle"></i></div>' : ''}
                    <img class="chat-image ${isPending ? 'loading' : ''}"
                         src="${m.image_thumbnail || m.image_data}"
                         data-image="${m.image_data || ''}"
                         data-mime="${m.image_mime_type || ''}"
                         alt="送信画像">
                  </div>`;
            return `
            <div class="${msgClasses}" ${msgAttrs}>
                ${readStatusHtml}${deleteBtn}
                <div class="message-bubble image-bubble">
                    ${replyBtn}${senderHtml}${replyQuote}${imageContent}${timeLabel}
                </div>
            </div>`;
        }
        
        if (m.message_type === 'stamp') {
            const hasReply = !!m.reply_to;
            const stampBubbleClass = hasReply ? 'stamp-bubble' : 'stamp-bubble-no-frame';
            const stampContent = m.is_deleted 
                ? `<div class="message-sender-deleted">${own ? 'あなた' : '送信者'}がスタンプを削除しました</div><div class="deleted-message-text">削除されました。</div>`
                : (m.stamp_type === 'image' 
                    ? `<img class="message-stamp-image" src="${m.stamp_image}" alt="${m.stamp_label}" title="${m.stamp_label}">`
                    : `<div class="message-stamp" title="${m.stamp_label || ''}">${m.stamp_icon}</div>`);
            return `
            <div class="${msgClasses}" ${msgAttrs}>
                ${readStatusHtml}${deleteBtn}
                <div class="message-bubble ${stampBubbleClass}">
                    ${replyBtn}${senderHtml}${replyQuote}${stampContent}${timeLabel}
                </div>
                ${errorIndicator}
            </div>`;
        }
        
        // テキストメッセージ
        const messageContent = m.is_deleted 
            ? `<div class="message-sender-deleted">${m.deleted_by === myId ? 'あなた' : '送信者'}がメッセージを削除しました</div><div class="deleted-message-text">削除されました。</div>` 
            : `<div>${this.escapeHtml(m.text)}</div>`;
        return `
        <div class="${msgClasses}" ${msgAttrs}>
            ${readStatusHtml}${deleteBtn}
            <div class="message-bubble">
                ${replyBtn}${senderHtml}${replyQuote}${messageContent}${timeLabel}
            </div>
            ${errorIndicator}
        </div>`;
    }
    
    // メッセージクリックハンドラ生成
    _createMessageClickHandler(chatType, getMessages) {
        return (e) => {
            // リプライ引用クリック
            const replyQuote = e.target.closest('.message-reply-quote');
            if (replyQuote) {
                if (replyQuote.classList.contains('deleted-reply')) return;
                e.preventDefault();
                e.stopPropagation();
                const targetMessageId = replyQuote.getAttribute('data-reply-message-id');
                if (targetMessageId) this.scrollToMessageAndBounce(targetMessageId, chatType);
                return;
            }
            
            // リプライボタン
            const replyBtn = e.target.closest('.message-reply-btn');
            if (replyBtn) {
                e.preventDefault();
                e.stopPropagation();
                const mid = replyBtn.getAttribute('data-reply-id');
                if (mid) {
                    const messages = getMessages();
                    let message = messages.find(m => m.message_id === mid || m.tempId === mid);
                    if (!message && mid.startsWith('temp-')) {
                        const idx = parseInt(mid.replace('temp-', ''));
                        if (!isNaN(idx) && messages[idx]) message = messages[idx];
                    }
                    if (message) this.setReplyTarget(chatType, message);
                }
                return;
            }
            
            // 削除ボタン
            const deleteBtn = e.target.closest('.message-delete-btn');
            if (deleteBtn) {
                e.preventDefault();
                e.stopPropagation();
                const mid = deleteBtn.getAttribute('data-message-id');
                if (mid) this.confirmDeleteMessage(mid);
                return;
            }
            
            // プレビュークリック
            const preview = e.target.closest('.preview-thumbnail');
            if (preview) {
                e.preventDefault();
                e.stopPropagation();
                const previewType = preview.getAttribute('data-preview-type');
                if (previewType) {
                    const linkInfo = { type: previewType };
                    if (previewType === 'youtube' || previewType === 'vimeo') {
                        linkInfo.id = preview.getAttribute('data-video-id');
                    } else if (previewType === 'twitch-video') {
                        linkInfo.videoId = preview.getAttribute('data-video-id');
                    } else if (previewType === 'twitch-channel') {
                        linkInfo.channelName = preview.getAttribute('data-channel-name');
                    }
                    this.showVideoPlayer(preview, linkInfo);
                }
                return;
            }
            
            // 画像クリック
            const img = e.target.closest('.chat-image');
            if (img && !img.classList.contains('loading')) {
                const data = img.getAttribute('data-image');
                const mime = img.getAttribute('data-mime') || 'image/jpeg';
                if (data) this.showImageViewer(data, mime);
            }
        };
    }
    
    // appendNewMessage用のメッセージバブルHTML生成
    _buildAppendBubbleHtml(message, options) {
        const { mid, isOwn, isPending, hasError, readStatusHtml } = options;
        const deleteBtn = isOwn && !isPending ? '<button class="message-delete-btn" title="削除"><i class="fas fa-trash-alt"></i></button>' : '';
        const replyBtn = !isOwn ? this.generateReplyButtonHtml(mid) : '';
        const replyQuote = this.generateReplyQuoteHtml(message);
        const senderHtml = !isOwn ? `<div class="message-sender">${message.sender_name}</div>` : '';
        const timeLabel = `<div class="message-time-label">${this.formatTime(message.timestamp)}</div>`;
        
        let bubbleClass = 'message-bubble';
        let content = '';
        
        if (message.message_type === 'image') {
            bubbleClass = 'message-bubble image-bubble';
            content = `<div class="image-container">
                ${isPending ? '<div class="loading-overlay"><div class="spinner-border spinner-border-sm text-light"></div></div>' : ''}
                ${hasError ? '<div class="error-overlay"><i class="fas fa-exclamation-triangle"></i></div>' : ''}
                <img class="chat-image ${isPending ? 'loading' : ''}"
                     src="${message.image_thumbnail || message.image_data}"
                     data-image="${message.image_data || ''}"
                     data-mime="${message.image_mime_type || ''}"
                     alt="送信画像">
            </div>`;
        } else if (message.message_type === 'stamp') {
            const hasReply = !!message.reply_to;
            bubbleClass = `message-bubble ${hasReply ? 'stamp-bubble' : 'stamp-bubble-no-frame'}`;
            content = message.stamp_type === 'image' 
                ? `<img class="message-stamp-image" src="${message.stamp_image}" alt="${message.stamp_label}" title="${message.stamp_label}">`
                : `<div class="message-stamp" title="${message.stamp_label || ''}">${message.stamp_icon}</div>`;
        } else {
            content = `<div>${this.escapeHtml(message.text)}</div>`;
        }
        
        return `${readStatusHtml}${deleteBtn}<div class="${bubbleClass}">${replyBtn}${senderHtml}${replyQuote}${content}${timeLabel}</div>`;
    }
    
    // メッセージIDとテンポラリIDを生成
    _generateIds() {
        const timestamp = Date.now();
        const random = Math.random().toString(36).substr(2, 9);
        return {
            messageId: `msg_${timestamp}_${random}`,
            tempId: `temp_${timestamp}_${random}`
        };
    }
    
    // リプライ情報を生成（chatTypeが一致する場合のみ）
    _buildReplyInfo(chatType) {
        if (!this.replyTarget || this.replyTarget.chatType !== chatType) {
            return null;
        }
        const info = {
            message_id: this.replyTarget.messageId,
            sender_id: this.replyTarget.senderId,
            sender_name: this.replyTarget.senderName,
            text: this.replyTarget.text,
            message_type: this.replyTarget.messageType,
            stamp_label: this.replyTarget.stampLabel,
            stamp_icon: this.replyTarget.stampIcon,
            stamp_image: this.replyTarget.stampImage,
            image_thumbnail: this.replyTarget.imageThumbnail,
            image_data: this.replyTarget.imageData
        };
        this.clearReplyTarget();
        return info;
    }
    
    // 自分のID取得（統一ヘルパー）
    _getMyId() {
        return state.participantId || window.djangoData?.participantId;
    }
    
    getParticipantNameSafe() {
        const name = state.getParticipantName?.();
        if (!name || !name.trim()) return `参加者${(state.participantId||'').substring(0,4)}`;
        return name;
    }
    formatTime(ts) {
        const date = new Date(ts),
            now = new Date(),
            diff = now - date;
        if (diff < 60000) return '今';
        if (diff < 3600000) return `${Math.floor(diff/60000)}分前`;
        if (diff < 86400000) return date.toLocaleTimeString('ja-JP', {
            hour: '2-digit',
            minute: '2-digit'
        });
        return date.toLocaleDateString('ja-JP', {
            month: 'numeric',
            day: 'numeric'
        });
    }
    truncateMessage(t, max = 30) {
        if (!t) return '';
        return t.length > max ? t.substring(0, max) + '...' : t;
    }
    escapeHtml(t) {
        const d = document.createElement('div');
        d.textContent = t;
        let escaped = d.innerHTML.replace(/\n/g, '<br>');
        
        // URLをクリック可能なリンクに変換
        const urlPattern = /(https?:\/\/[^\s<>]+)/g;
        escaped = escaped.replace(urlPattern, (url) => {
            // URL末尾の句読点を除外
            let cleanUrl = url;
            const trailingPunctuation = /[.,;:!?)」』】）。、]+$/;
            const match = cleanUrl.match(trailingPunctuation);
            let suffix = '';
            if (match) {
                suffix = match[0];
                cleanUrl = cleanUrl.slice(0, -suffix.length);
            }
            return `<a href="${cleanUrl}" target="_blank" rel="noopener noreferrer" class="chat-link" style="color: #1DA1F2; text-decoration: none; word-break: break-all;" onmouseover="this.style.textDecoration='underline'" onmouseout="this.style.textDecoration='none'">${cleanUrl}</a>${suffix}`;
        });
        
        // リンクプレビューの検出と追加
        const linkInfo = LinkPreviewHelper.detectLinkType(t);
        if (linkInfo) {
            const previewHTML = LinkPreviewHelper.createPreviewHTML(linkInfo);
            if (previewHTML) {
                escaped += previewHTML;
                
                // 一般的なURLの場合は非同期でプレビューを取得
                if (linkInfo.type === 'generic') {
                    // data-urlで要素を特定できるようにする
                    const encodedUrl = linkInfo.url.replace(/"/g, '&quot;');
                    setTimeout(async () => {
                        try {
                            const previewData = await LinkPreviewHelper.fetchGenericPreview(linkInfo.url);
                            const genericPreviewElements = document.querySelectorAll(`.generic-preview[data-url="${encodedUrl}"]`);
                            genericPreviewElements.forEach(el => {
                                if (el && !el.dataset.loaded) {
                                    el.dataset.loaded = 'true';
                                    el.outerHTML = LinkPreviewHelper.createGenericPreviewHTML(previewData, linkInfo.url);
                                }
                            });
                        } catch (error) {
                            console.warn('Failed to fetch link preview:', error);
                            // エラー時はシンプルなリンク表示に更新
                            const genericPreviewElements = document.querySelectorAll(`.generic-preview[data-url="${encodedUrl}"]`);
                            genericPreviewElements.forEach(el => {
                                if (el && !el.dataset.loaded) {
                                    el.dataset.loaded = 'true';
                                    el.outerHTML = LinkPreviewHelper.createGenericPreviewHTML(null, linkInfo.url);
                                }
                            });
                        }
                    }, 100);
                }
            }
        }
        
        return escaped;
    }
    
    // メッセージ削除確認ポップアップを表示
    confirmDeleteMessage(messageId) {
        console.log('[DELETE] confirmDeleteMessage called with:', messageId);
        if (!messageId) {
            console.warn('[DELETE] No message ID provided');
            return;
        }
        
        console.log('[DELETE] Creating popup...');
        // ポップアップのHTML
        const popupHtml = `
            <div class="delete-message-popup-overlay" id="delete-message-popup">
                <div class="delete-message-popup">
                    <div class="delete-message-popup-header">
                        <h5>メッセージを削除</h5>
                    </div>
                    <div class="delete-message-popup-body">
                        <p>このメッセージを削除しますか?</p>
                        <p class="text-muted small">削除したメッセージは「削除されました。」と表示されます。</p>
                    </div>
                    <div class="delete-message-popup-footer">
                        <button class="btn btn-secondary btn-sm" id="cancel-delete-btn">キャンセル</button>
                        <button class="btn btn-danger btn-sm" id="confirm-delete-btn">削除</button>
                    </div>
                </div>
            </div>
        `;
        
        // 既存のポップアップがあれば削除
        const existingPopup = document.getElementById('delete-message-popup');
        if (existingPopup) {
            console.log('[DELETE] Removing existing popup');
            existingPopup.remove();
        }
        
        // ポップアップを追加
        document.body.insertAdjacentHTML('beforeend', popupHtml);
        console.log('[DELETE] Popup added to body');
        
        const popup = document.getElementById('delete-message-popup');
        const cancelBtn = document.getElementById('cancel-delete-btn');
        const confirmBtn = document.getElementById('confirm-delete-btn');
        
        console.log('[DELETE] Popup elements:', { popup, cancelBtn, confirmBtn });
        
        // キャンセルボタン
        cancelBtn.addEventListener('click', () => {
            console.log('[DELETE] Cancel clicked');
            popup.remove();
        });
        
        // オーバーレイクリックで閉じる
        popup.addEventListener('click', (e) => {
            if (e.target === popup) {
                console.log('[DELETE] Overlay clicked');
                popup.remove();
            }
        });
        
        // 削除確定ボタン
        confirmBtn.addEventListener('click', () => {
            console.log('[DELETE] Confirm clicked');
            this.deleteMessage(messageId);
            popup.remove();
        });
    }
    
    // メッセージを削除
    deleteMessage(messageId) {
        if (!messageId) return;
        
        const myId = this._getMyId();
        
        // WebSocket経由で削除リクエストを送信
        if (wsManager?.websocket?.readyState === WebSocket.OPEN) {
            wsManager.send({
                type: 'delete_message',
                participant_id: myId,
                message_id: messageId,
                timestamp: new Date().toISOString()
            });
            
            console.log('[DELETE] Delete request sent:', messageId);
        } else {
            console.error('[DELETE] WebSocket not connected');
            if (window.notificationManager) {
                notificationManager.showNotification({
                    title: 'エラー',
                    body: 'メッセージを削除できませんでした',
                    type: 'danger',
                    duration: 3000
                });
            }
        }
    }
    
    // メッセージ削除通知を受信したときの処理
    handleMessageDeleted(data) {
        const messageId = data.message_id;
        if (!messageId) return;
        
        console.log('[DELETE] Message deleted:', messageId, 'type:', data.message_type);
        
        // メッセージタイプに応じた削除メッセージを生成
        const myId = this._getMyId();
        const deletedByMe = data.deleted_by === myId;
        let deletedText = '';
        
        if (data.message_type === 'image') {
            deletedText = deletedByMe ? 'あなたが画像を削除しました' : '送信者が画像を削除しました';
        } else if (data.message_type === 'stamp') {
            deletedText = deletedByMe ? 'あなたがスタンプを削除しました' : '送信者がスタンプを削除しました';
        } else {
            deletedText = deletedByMe ? 'あなたがメッセージを削除しました' : '送信者がメッセージを削除しました';
        }
        
        // BUG-CHAT-009 fix: 削除されたメッセージの未読カウントを調整
        let unreadAdjusted = false;
        
        // グループチャットとDMの両方のコンテナからメッセージを探して更新
        const containers = [
            document.getElementById('group-messages'),
            document.getElementById('individual-messages')
        ];
        
        containers.forEach(container => {
            if (!container) return;
            
            const messageElement = container.querySelector(`[data-message-id="${messageId}"]`);
            if (messageElement) {
                // メッセージバブルの内容を「削除されました。」に置き換え
                const bubble = messageElement.querySelector('.message-bubble');
                if (bubble) {
                    // 削除ボタンを削除
                    const deleteBtn = messageElement.querySelector('.message-delete-btn');
                    if (deleteBtn) {
                        deleteBtn.remove();
                    }
                    
                    // 時間ラベルを保持
                    const timeLabel = bubble.querySelector('.message-time-label');
                    const timeHtml = timeLabel ? timeLabel.outerHTML : '';
                    
                    // メッセージ内容を置き換え
                    bubble.innerHTML = `
                        <div class="message-sender-deleted">${deletedText}</div>
                        <div class="deleted-message-text">削除されました。</div>
                        ${timeHtml}
                    `;
                    
                    // 削除済みスタイルを追加
                    messageElement.classList.add('deleted');
                }
            }
        });
        
        // メモリ内のメッセージも更新
        if (this.messages.group) {
            this.messages.group.forEach(msg => {
                if ((msg.message_id || msg.client_message_id) === messageId) {
                    // BUG-CHAT-009 fix: 未読だったメッセージが削除された場合、カウントを減らす
                    if (!unreadAdjusted && msg.sender_id !== myId) {
                        const wasUnread = !(msg.read_by || []).includes(myId);
                        if (wasUnread && this.unreadCounts.group > 0) {
                            this.unreadCounts.group--;
                            unreadAdjusted = true;
                            console.log('[DELETE] Group unread count decreased');
                        }
                    }
                    
                    msg.is_deleted = true;
                    // メッセージタイプに応じてデータをクリア
                    if (msg.message_type === 'text') {
                        msg.text = '削除されました。';
                    } else if (msg.message_type === 'image') {
                        msg.image_data = null;
                        msg.image_thumbnail = null;
                        msg.image_mime_type = null;
                    } else if (msg.message_type === 'stamp') {
                        msg.stamp_type = null;
                        msg.stamp_icon = null;
                        msg.stamp_label = null;
                        msg.stamp_image = null;
                        msg.stamp_name = null;
                    }
                }
            });
        }
        
        if (this.messages.individual) {
            Object.keys(this.messages.individual).forEach(key => {
                this.messages.individual[key].forEach(msg => {
                    if ((msg.message_id || msg.client_message_id) === messageId) {
                        // BUG-CHAT-009 fix: 未読だったDMが削除された場合、カウントを減らす
                        if (!unreadAdjusted && msg.sender_id !== myId && msg.target_id === myId) {
                            const wasUnread = !(msg.read_by || []).includes(myId);
                            if (wasUnread && this.unreadCounts.individual[msg.sender_id] > 0) {
                                this.unreadCounts.individual[msg.sender_id]--;
                                unreadAdjusted = true;
                                console.log('[DELETE] Individual unread count decreased for:', msg.sender_id);
                            }
                        }
                        
                        msg.is_deleted = true;
                        // メッセージタイプに応じてデータをクリア
                        if (msg.message_type === 'text') {
                            msg.text = '削除されました。';
                        } else if (msg.message_type === 'image') {
                            msg.image_data = null;
                            msg.image_thumbnail = null;
                            msg.image_mime_type = null;
                        } else if (msg.message_type === 'stamp') {
                            msg.stamp_type = null;
                            msg.stamp_icon = null;
                            msg.stamp_label = null;
                            msg.stamp_image = null;
                            msg.stamp_name = null;
                        }
                    }
                });
            });
        }
        
        // BUG-CHAT-009 fix: 未読カウントが調整された場合はバッジを更新
        if (unreadAdjusted) {
            this.updateBadge();
        }
        
        // ★ リプライ先として参照されているメッセージの reply_to を更新
        this._updateReplyReferencesForDeletedMessage(messageId);
    }
    
    /**
     * 削除されたメッセージを参照しているリプライを更新
     */
    _updateReplyReferencesForDeletedMessage(deletedMessageId) {
        console.log('[DELETE] Updating reply references for:', deletedMessageId);
        
        let memoryUpdated = 0;
        let domUpdated = 0;
        
        // メモリ上のメッセージを更新
        const updateMessagesArray = (messages) => {
            if (!Array.isArray(messages)) return;
            messages.forEach(msg => {
                if (msg.reply_to && 
                    (msg.reply_to.message_id === deletedMessageId || 
                     msg.reply_to.client_message_id === deletedMessageId)) {
                    msg.reply_to.is_deleted = true;
                    memoryUpdated++;
                    console.log('[DELETE] Memory updated for message:', msg.message_id || msg.client_message_id);
                }
            });
        };
        
        // グループメッセージを更新
        if (this.messages.group) {
            updateMessagesArray(this.messages.group);
        }
        
        // 個別メッセージを更新
        if (this.messages.individual) {
            Object.values(this.messages.individual).forEach(msgs => {
                updateMessagesArray(msgs);
            });
        }
        
        // DOM上のリプライ引用を更新
        const containers = [
            document.getElementById('group-messages'),
            document.getElementById('individual-messages')
        ];
        
        containers.forEach(container => {
            if (!container) return;
            
            // data-reply-message-id 属性で該当するリプライ引用を検索
            const replyQuotes = container.querySelectorAll(
                `.message-reply-quote[data-reply-message-id="${deletedMessageId}"]`
            );
            
            console.log('[DELETE] Found reply quotes in DOM:', replyQuotes.length, 'in container:', container.id);
            
            replyQuotes.forEach(quote => {
                // 既に削除済み表示の場合はスキップ
                if (quote.classList.contains('deleted-reply')) return;
                
                // 削除済み表示に更新
                quote.classList.add('deleted-reply');
                quote.innerHTML = `
                    <div class="reply-quote-text">
                        <span class="text-muted"><i class="fas fa-ban"></i> 削除されたメッセージ</span>
                    </div>
                `;
                domUpdated++;
            });
        });
        
        console.log('[DELETE] Reply references updated - Memory:', memoryUpdated, 'DOM:', domUpdated);
        
        // ★ チャット画面が表示中の場合、再描画をトリガーして確実に反映
        const groupChatActive = document.getElementById('group-chat-screen')?.classList.contains('active');
        const individualChatActive = document.getElementById('individual-chat-screen')?.classList.contains('active');
        
        if (groupChatActive && memoryUpdated > 0) {
            console.log('[DELETE] Re-rendering group messages');
            try {
                this.renderGroupMessages();
            } catch (e) {
                console.warn('[DELETE] Re-render group failed:', e);
            }
        }
        
        if (individualChatActive && this.currentChatTarget && memoryUpdated > 0) {
            console.log('[DELETE] Re-rendering individual messages for:', this.currentChatTarget);
            try {
                this.renderIndividualMessages(this.currentChatTarget);
            } catch (e) {
                console.warn('[DELETE] Re-render individual failed:', e);
            }
        }
    }
    
    showVideoPlayer(previewElement, linkInfo) {
        console.log('showVideoPlayer called:', { previewElement, linkInfo });
        
        if (!previewElement || !linkInfo) {
            console.warn('showVideoPlayer: Missing previewElement or linkInfo');
            return;
        }
        
        const playerHTML = LinkPreviewHelper.createPlayerHTML(linkInfo);
        if (!playerHTML) {
            console.warn('showVideoPlayer: No playerHTML generated');
            return;
        }
        
        const linkPreview = previewElement.closest('.link-preview');
        if (!linkPreview) {
            console.warn('showVideoPlayer: No .link-preview found');
            return;
        }
        
        const existingPlayer = linkPreview.querySelector('.video-player-container');
        if (existingPlayer) {
            console.log('showVideoPlayer: Closing existing player');
            existingPlayer.remove();
            previewElement.style.display = '';
            return;
        }
        
        console.log('showVideoPlayer: Opening new player');
        previewElement.style.display = 'none';
        const tempDiv = document.createElement('div');
        tempDiv.innerHTML = playerHTML;
        const playerContainer = tempDiv.firstElementChild;
        linkPreview.insertBefore(playerContainer, linkPreview.firstChild);
        
        // YouTubeのiframeエラーハンドリング
        if (linkInfo.type === 'youtube') {
            const iframe = playerContainer.querySelector('iframe');
            if (iframe) {
                let errorShown = false;
                
                // タイムアウトでエラーチェック
                setTimeout(() => {
                    if (!errorShown) {
                        console.log('YouTube player loaded successfully');
                    }
                }, 2000);
                
                // iframeのロードエラーを検出
                iframe.onerror = () => {
                    if (!errorShown) {
                        errorShown = true;
                        console.error('YouTube iframe load error');
                        this.showYouTubeError(playerContainer, linkInfo);
                    }
                };
            }
        }
        
        const closeBtn = playerContainer.querySelector('.close-player-btn');
        if (closeBtn) {
            this._on(closeBtn, 'click', (e) => {
                console.log('showVideoPlayer: Close button clicked');
                e.stopPropagation();
                playerContainer.remove();
                previewElement.style.display = '';
            });
        }
    }
    
    showYouTubeError(playerContainer, linkInfo) {
        // エラーメッセージとYouTubeへのリンクを表示
        const errorHTML = `
            <div style="position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); text-align: center; color: white; padding: 20px;">
                <i class="fas fa-exclamation-triangle" style="font-size: 48px; color: #ff6b6b; margin-bottom: 15px;"></i>
                <p style="margin-bottom: 15px;">この動画は埋め込み再生できません</p>
                <a href="https://www.youtube.com/watch?v=${linkInfo.id}" target="_blank" rel="noopener noreferrer" 
                   style="display: inline-block; padding: 10px 20px; background: #ff0000; color: white; text-decoration: none; border-radius: 4px; font-weight: bold;">
                    <i class="fab fa-youtube"></i> YouTubeで見る
                </a>
            </div>
        `;
        const iframe = playerContainer.querySelector('iframe');
        if (iframe) {
            iframe.style.display = 'none';
        }
        const errorDiv = document.createElement('div');
        errorDiv.style.cssText = 'position: absolute; top: 0; left: 0; width: 100%; height: 100%; background: #000; z-index: 5;';
        errorDiv.innerHTML = errorHTML;
        playerContainer.insertBefore(errorDiv, playerContainer.firstChild);
    }
    scrollToBottom(id) {
        const el = this._qs(`#${id}`);
        if (!el) return;

        // ユーザーによる手動スクロール中かチェック
        if (el._userScrolling) return;

        const doScroll = () => {
            if (el._userScrolling) return;
            el.scrollTop = el.scrollHeight;
        };

        // 即座にスクロール
        doScroll();

        // 画像などの読み込みを待つため複数回実行（間隔を調整）
        const delays = [30, 80, 150, 300, 500];
        delays.forEach(delay => setTimeout(doScroll, delay));

        // 画像の読み込み完了を待つ
        const images = el.querySelectorAll('img:not([data-scroll-handled])');
        if (images.length > 0) {
            images.forEach(img => {
                img.setAttribute('data-scroll-handled', 'true');
                
                const handleLoad = () => {
                    // 画像読み込み完了後にスクロール
                    requestAnimationFrame(() => {
                        doScroll();
                        // 念のため少し遅延してもう一度
                        setTimeout(doScroll, 50);
                    });
                };
                
                if (img.complete && img.naturalHeight > 0) {
                    handleLoad();
                } else {
                    img.addEventListener('load', handleLoad, { once: true });
                    img.addEventListener('error', handleLoad, { once: true });
                }
            });
        }

        // MutationObserverで高さ変更を監視（短時間のみ）
        if (!el._scrollObserver) {
            let lastHeight = el.scrollHeight;
            const observer = new MutationObserver(() => {
                if (el._userScrolling) return;
                const newHeight = el.scrollHeight;
                if (newHeight !== lastHeight) {
                    lastHeight = newHeight;
                    doScroll();
                }
            });
            
            observer.observe(el, { 
                childList: true, 
                subtree: true, 
                attributes: true,
                attributeFilter: ['style', 'class']
            });
            
            el._scrollObserver = observer;
            
            // 1秒後に監視を停止
            setTimeout(() => {
                if (el._scrollObserver) {
                    el._scrollObserver.disconnect();
                    el._scrollObserver = null;
                }
            }, 1000);
        }
    }

    setupScrollDetection(selector) {
        const el = this._qs(selector);
        if (!el) return;

        // チャット画面のIDを特定
        const chatScreenId = selector === '#group-messages' ? 'group-chat-screen' : 'individual-chat-screen';
        const chatScreen = document.getElementById(chatScreenId);
        
        // スクロールダウンボタンを作成
        if (chatScreen && !chatScreen.querySelector('.scroll-to-bottom-btn')) {
            const scrollBtn = document.createElement('button');
            scrollBtn.className = 'scroll-to-bottom-btn';
            scrollBtn.innerHTML = '<i class="fas fa-chevron-down"></i>';
            scrollBtn.setAttribute('aria-label', '最新メッセージへ');
            chatScreen.appendChild(scrollBtn);
            
            // クリックで最下部へスクロール
            scrollBtn.addEventListener('click', () => {
                el.scrollTo({
                    top: el.scrollHeight,
                    behavior: 'smooth'
                });
            });
        }

        let scrollTimeout = null;
        let lastScrollTop = 0;

        const handleScroll = () => {
            const currentScrollTop = el.scrollTop;
            
            // ユーザーによる上方向スクロールを検出
            if (currentScrollTop < lastScrollTop) {
                el._userScrolling = true;
            }

            lastScrollTop = currentScrollTop;

            // スクロールが最下部に達したらユーザースクロールフラグをクリア
            const isAtBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 10;
            
            // スクロールダウンボタンの表示/非表示
            const scrollBtn = chatScreen?.querySelector('.scroll-to-bottom-btn');
            if (scrollBtn) {
                // 500px以上上にスクロールしたら表示
                const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
                const showButton = distanceFromBottom > 500;
                scrollBtn.classList.toggle('visible', showButton);
            }
            
            if (isAtBottom) {
                if (scrollTimeout) clearTimeout(scrollTimeout);
                el._userScrolling = false;
            } else {
                // BUG-CHAT-011 fix: 確実にリセットするため、条件を緩和
                // 3秒後には必ずフラグをクリア（自動スクロールを再開できるように）
                if (scrollTimeout) clearTimeout(scrollTimeout);
                scrollTimeout = setTimeout(() => {
                    el._userScrolling = false;
                }, 3000);
            }
        };

        // 直接addEventListenerを使用
        el.addEventListener('scroll', handleScroll, { passive: true });

        // タッチ操作の検出
        let touchStartY = 0;
        el.addEventListener('touchstart', (e) => {
            touchStartY = e.touches[0].clientY;
        }, { passive: true });

        el.addEventListener('touchmove', (e) => {
            const touchY = e.touches[0].clientY;
            const deltaY = touchY - touchStartY;
            
            // 上方向のスワイプを検出
            if (deltaY > 5) {
                el._userScrolling = true;
            }
        }, { passive: true });
    }
}

// =============================================================================
// NotificationManager - 通知管理
// =============================================================================
class NotificationManager {
    // ========================================
    // 初期化・設定
    // ========================================
    
constructor() {
    this.permission = 'default';
    this.isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
    this.isAndroid = /Android/i.test(navigator.userAgent);
    this.isSupported = 'Notification' in window;
    this.fcmToken = null;
    this.messaging = null;
    this.audioContext = null;
    this.notificationSound = null;
    this.vibrationSupported = 'vibrate' in navigator;
    this.isPageVisible = !document.hidden;
    this.sessionId = this.extractSessionId();
    
    // この行を追加
    this.unreadNotifications = new Set();
    
    // 重複通知防止用 - 最近表示した通知を追跡
    this.recentNotifications = new Map(); // キー: 通知内容のハッシュ, 値: タイムスタンプ
    this.notificationDebounceTime = 2000; // 2秒以内の同一通知を無視
    
    this.settings = {
        soundEnabled: true,
        vibrationEnabled: true,
        desktopEnabled: true,
        autoShowDelay: 5000,
        popupDuration: 10000,
        maxNotifications: 5,
        popupDismissed: false
    };
    
    this.init();
}
    
    extractSessionId() {
        const pathMatch = window.location.pathname.match(/\/share\/([a-f0-9-]+)/);
        return pathMatch ? pathMatch[1] : null;
    }
    
    getSessionStorageKey(key) {
        if (!this.sessionId) return key;
        return `${key}_${this.sessionId}`;
    }
    
    // 古い設定を定期的にクリーンアップ
    cleanupOldSettings() {
        try {
            const now = Date.now();
            const maxAge = 24 * 60 * 60 * 1000; // 24時間
            
            for (let i = localStorage.length - 1; i >= 0; i--) {
                const key = localStorage.key(i);
                
                // notificationSettings_ で始まるキーを検索
                if (key && key.startsWith('notificationSettings_')) {
                    try {
                        const value = localStorage.getItem(key);
                        const settings = JSON.parse(value);
                        
                        // lastUpdated が24時間以上前なら削除
                        if (settings.lastUpdated && (now - settings.lastUpdated) > maxAge) {
                            localStorage.removeItem(key);
                        }
                    } catch (e) {
                        // パースエラーの場合も削除
                        localStorage.removeItem(key);
                    }
                }
            }
        } catch (error) {
            console.warn('設定クリーンアップエラー:', error);
        }
    }

async init() {
    this.cleanupOldSettings();
    this.setupScreenLockDetection();
    
    // iOSの場合はFCM初期化をスキップ
    if (!this.isIOS && typeof firebase !== 'undefined' && firebase.messaging) {
        try {
            this.messaging = firebase.messaging();
            
            // フォアグラウンドメッセージリスナー
            this.messaging.onMessage((payload) => {
                this.handleFCMMessage(payload);
            });
            
        } catch (error) {
            console.warn('[FCM] Firebase Messaging initialization failed:', error);
        }
    }
    
    // Service Worker登録もiOSではスキップ
    if ('serviceWorker' in navigator && !this.isIOS) {
        try {
            const registration = await navigator.serviceWorker.register(
                '/firebase-messaging-sw.js',
                { scope: '/' }
            );
            
            await navigator.serviceWorker.ready;
            this.swRegistration = registration;
            
            if (this.messaging && Notification.permission === 'granted') {
                await this.getExistingFCMToken();
            }
            
        } catch (error) {
            console.warn('[FCM] Service Worker registration failed:', error);
        }
    }
    
    // 通知権限の状態を設定
    if (this.isSupported) {
        this.permission = Notification.permission;
    }
    
    // ページ表示状態の監視
    document.addEventListener('visibilitychange', () => {
        this.isPageVisible = !document.hidden;
        if (this.isPageVisible) {
            this.clearAllNotifications();
            if ('clearAppBadge' in navigator) {
                navigator.clearAppBadge().catch(e => console.log('Badge clear failed:', e));
            }
        }
    });
    
    // 音声初期化
    this.initAudio();
    
    // 設定読み込み
    this.loadSettings();
    
    // ウェルカムポップアップ表示条件を修正
    if (!this.isIOS && this.isSupported && this.sessionId) {
        // Androidの場合 - セッションごとに初回のみ表示
        const sessionPopupKey = `notification_popup_shown_${this.sessionId}`;
        const hasShownInThisSession = localStorage.getItem(sessionPopupKey);
        if (!hasShownInThisSession) {
            this.scheduleAutoShow();
        }
    } else if (this.isIOS && this.sessionId) {
        // iOSの場合 - セッションごとに初回のみ表示
        const sessionPopupKey = `notification_popup_shown_${this.sessionId}`;
        const hasShownInThisSession = localStorage.getItem(sessionPopupKey);
        if (!hasShownInThisSession) {
            this.scheduleIOSInfoShow();
        }
    }
    
    // FCMトークンの定期確認（iOSは除外）
    if (this.messaging && !this.isIOS) {
        this.tokenRefreshInterval = setInterval(async () => {
            await this.checkAndRefreshToken();
        }, 5 * 60 * 1000);
    }
}

    // ========================================
    // iOS対応
    // ========================================

// iOS用の情報表示をスケジュール
scheduleIOSInfoShow() {
    this.autoShowTimeout = setTimeout(() => {
        // チュートリアル実行中なら保留
        if (window.isTutorialRunning) {
            window.pendingNotificationPopup = () => {
                setTimeout(() => {
                    this.showIOSInfoPopup();
                }, 3000);
            };
        } else {
            this.showIOSInfoPopup();
        }
    }, this.settings.autoShowDelay);
}

// iOS向けの情報ポップアップ
showIOSInfoPopup() {
    if (!this.sessionId) {
        return;
    }
    
    // 既に音声を許可しているかチェック
    const isAlreadyEnabled = this.settings.popupDismissed && this.settings.soundEnabled;
    const titleText = isAlreadyEnabled ? 
        'このセッションの通知設定' : 
        'iPhone/iPadをご利用の方へ';
    const buttonText = isAlreadyEnabled ? 
        '設定を確認' : 
        '音声を有効にする';
    const messagePrefix = isAlreadyEnabled ?
        '音声通知は既に許可されています。' :
        '通知機能のご案内';
    
    const popup = document.createElement('div');
    popup.className = 'welcome-popup';
    popup.style.cssText = `
        position: fixed;
        bottom: 20px;
        right: 20px;
        background: linear-gradient(135deg, #007aff 0%, #0051d5 100%);
        color: white;
        padding: 20px;
        border-radius: 12px;
        box-shadow: 0 10px 40px rgba(0,0,0,0.2);
        max-width: 350px;
        z-index: 10001;
        animation: slideInUp 0.5s ease-out;
    `;
    
    popup.innerHTML = `
        <div style="display: flex; align-items: center; margin-bottom: 12px;">
            <div style="width: 40px; height: 40px; background: rgba(255,255,255,0.2); border-radius: 50%; display: flex; align-items: center; justify-content: center; margin-right: 12px;">
                <i class="fas fa-mobile-alt" style="font-size: 20px;"></i>
            </div>
            <div style="flex: 1;">
                <h4 style="margin: 0; font-size: 18px;">${titleText}</h4>
            </div>
            <button class="close-ios-popup-btn" 
                    style="background: none; border: none; color: white; cursor: pointer; padding: 0;">
                <i class="fas fa-times"></i>
            </button>
        </div>
        <p style="margin: 0 0 8px 0; opacity: 0.95; font-size: 14px;">
            ${messagePrefix}
        </p>
        <div style="background: rgba(255,255,255,0.1); padding: 10px; border-radius: 6px; margin-bottom: 12px;">
            <p style="margin: 0; opacity: 0.9; font-size: 13px;">
                <i class="fas fa-check" style="color: #4ade80;"></i> <strong>アプリ表示中：</strong><br>
                • 音声とバイブレーションで通知<br>
                • 画面内にポップアップ表示
            </p>
            <hr style="margin: 8px 0; border-color: rgba(255,255,255,0.2);">
            <p style="margin: 0; opacity: 0.9; font-size: 13px;">
                <i class="fas fa-times" style="color: #ff6b6b;"></i> <strong>バックグラウンド時：</strong><br>
                • 通知は受け取れません<br>
                • 定期的にアプリを確認してください
            </p>
        </div>
        <p style="margin: 0 0 16px 0; opacity: 0.85; font-size: 12px;">
            ※iOSの制限により、ブラウザを閉じた時の通知はサポートされていません<br>鈴のアイコンから通知設定をご確認いただけます。
        </p>
        <div style="display: flex; gap: 10px;">
            <button class="enable-ios-sounds-btn" 
                    style="flex: 1; background: white; color: #007aff; border: none; padding: 10px; border-radius: 6px; cursor: pointer; font-weight: bold;">
                ${buttonText}
            </button>
            <button class="close-ios-btn" 
                    style="flex: 1; background: rgba(255,255,255,0.2); color: white; border: 1px solid white; padding: 10px; border-radius: 6px; cursor: pointer;">
                閉じる
            </button>
        </div>
    `;
    
    this._ensurePopupStyles();
    
    document.body.appendChild(popup);
    
    // イベントリスナー設定
    const closeBtn = popup.querySelector('.close-ios-popup-btn');
    const enableBtn = popup.querySelector('.enable-ios-sounds-btn');
    const closeMainBtn = popup.querySelector('.close-ios-btn');
    
    if (closeBtn) {
        closeBtn.addEventListener('click', () => {
            this.dismissIOSPopup(popup, isAlreadyEnabled);
        });
    }
    
    if (enableBtn) {
        enableBtn.addEventListener('click', () => {
            if (isAlreadyEnabled) {
                // 既に許可済みの場合は設定パネルを表示
                this.settings.popupDismissed = true;
                this.saveSettings();
                
                // セッションごとの表示済みフラグを設定
                const sessionPopupKey = `notification_popup_shown_${this.sessionId}`;
                localStorage.setItem(sessionPopupKey, 'true');
                
                popup.style.animation = 'slideInUp 0.5s ease-out reverse';
                setTimeout(() => {
                    if (popup.parentNode) {
                        popup.remove();
                    }
                }, 500);
                
                // 設定パネルを表示
                this.showSettingsPanel();
            } else {
                // 初めて許可する場合
                this.settings.soundEnabled = true;
                this.settings.vibrationEnabled = true;
                this.settings.popupDismissed = true;
                this.saveSettings();
                
                // セッションごとの表示済みフラグを設定
                const sessionPopupKey = `notification_popup_shown_${this.sessionId}`;
                localStorage.setItem(sessionPopupKey, 'true');
                
                // テスト音を鳴らす
                this.playNotificationSound();
                
                enableBtn.innerHTML = '<i class="fas fa-check"></i> 有効化完了!';
                enableBtn.disabled = true;
                
                setTimeout(() => {
                    this.dismissIOSPopup(popup, true); // 音声有効化を許可
                }, 1500);
            }
        });
    }
    
    if (closeMainBtn) {
        closeMainBtn.addEventListener('click', () => {
            this.dismissIOSPopup(popup, isAlreadyEnabled);
        });
    }
    
    // 60秒後に自動で閉じる
    setTimeout(() => {
        if (popup.parentNode) {
            this.dismissIOSPopup(popup, isAlreadyEnabled);
        }
    }, 60000);
}

dismissIOSPopup(popup, enableSound = false) {
    if (!popup || !popup.parentNode) return;
    
    this.settings.popupDismissed = true;
    
    // 音声有効化ボタンを押さずに閉じた場合は音声とバイブレーションをオフにする
    if (!enableSound) {
        this.settings.soundEnabled = false;
        this.settings.vibrationEnabled = false;
    }
    
    // セッションごとの表示済みフラグを設定
    const sessionPopupKey = `notification_popup_shown_${this.sessionId}`;
    localStorage.setItem(sessionPopupKey, 'true');
    
    this.saveSettings();
    
    popup.style.animation = 'slideInUp 0.5s ease-out reverse';
    setTimeout(() => {
        if (popup.parentNode) {
            popup.remove();
        }
    }, 500);
}

setupScreenLockDetection() {
    // フォーカス喪失検出
    window.addEventListener('blur', () => {
        this.isPageVisible = false;
    });
    
    window.addEventListener('focus', () => {
        this.isPageVisible = true;
        this.clearAllNotifications();
    });
    
    // 画面ロック検出（Page Visibility API）
    document.addEventListener('visibilitychange', () => {
        this.isPageVisible = !document.hidden && document.hasFocus();
        
        if (this.isPageVisible) {
            this.clearAllNotifications();
            if ('clearAppBadge' in navigator) {
                navigator.clearAppBadge().catch(e => console.log('Badge clear failed:', e));
            }
        }
    });
    
    // モバイル向け：pagehide/pageshow
    window.addEventListener('pagehide', () => {
        this.isPageVisible = false;
    });
    
    window.addEventListener('pageshow', (e) => {
        this.isPageVisible = true;
        if (e.persisted) {
            this.clearAllNotifications();
        }
    });
}

    // ========================================
    // FCM/トークン管理
    // ========================================

async checkAndRefreshToken() {
    if (!this.messaging || Notification.permission !== 'granted') {
        return;
    }
    
    try {
        
        // 現在のトークンを再取得
        const token = await this.getExistingFCMToken();
        
        if (token && token !== this.fcmToken) {
            this.fcmToken = token;
            await this.sendFCMTokenToServer(token);
        }
        
    } catch (error) {
        console.warn('[FCM] Token check failed:', error);
    }
}

async getExistingFCMToken() {
    if (!this.messaging) {
        console.warn('Firebase Messaging not initialized');
        return null;
    }
    
    // 通知権限を事前確認
    if (Notification.permission !== 'granted') {
        return null;
    }
    
    try {
        
        const currentToken = await this.messaging.getToken({
            vapidKey: 'BFGgVWNyziXUJ8EELH98w8EWCh2YPkHCMacHFaame2ZFZ3LZQS8DYMx1T5VA563UdZjyzpwzEpsFKleI4dKiRwM',
            serviceWorkerRegistration: await navigator.serviceWorker.ready
        });
        
        if (currentToken) {
            this.fcmToken = currentToken;
            await this.sendFCMTokenToServer(currentToken);
            return currentToken;
        } else {
            return null;
        }
    } catch (error) {
        console.error('Error getting FCM token:', error);
        
        // 非致命的エラーとして処理を継続
        return null;
    }
}

async refreshFCMToken() {
    // v9では自動的にトークンが更新されるため、
    // 明示的なリフレッシュは不要
    // 念のため現在のトークンを再取得
    return await this.getExistingFCMToken();
}

        async sendFCMTokenToServer(token) {
        try {
            const participantId = this.getParticipantId();
            if (!participantId || !this.sessionId) {
                console.warn('Cannot send FCM token: missing participant or session ID');
                return false;
            }
            
            const response = await fetch(`/api/session/${this.sessionId}/fcm-token/`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    token: token,
                    participant_id: participantId,
                    device_info: {
                        userAgent: navigator.userAgent,
                        platform: navigator.platform,
                        language: navigator.language,
                        isIOS: this.isIOS
                    }
                })
            });
            
            if (!response.ok) {
                throw new Error(`Server returned ${response.status}`);
            }
            
            const data = await response.json();
            return true;
            
        } catch (error) {
            console.error('Error sending FCM token to server:', error);
            return false;
        }
    }
    handleFCMMessage(payload) {
        
        // 通知データの抽出
        const title = payload.notification?.title || payload.data?.title || '新着メッセージ';
        const body = payload.notification?.body || payload.data?.body || 'メッセージを受信しました';
        const data = payload.data || {};
        
        // 音とバイブレーション
        if (this.settings.soundEnabled) {
            this.playNotificationSound();
        }
        
        if (this.settings.vibrationEnabled && this.vibrationSupported) {
            this.vibrate([200, 100, 200]);
        }
        
        // ページが表示されている場合はアプリ内通知
        if (this.isPageVisible) {
            this.showInAppNotification({
                title: title,
                body: body,
                type: data.type || 'info',
                duration: 5000
            });
        } else {
            // バックグラウンドの場合はブラウザ通知
            if (this.permission === 'granted' && this.settings.desktopEnabled) {
                // Service Workerが自動的に通知を表示するため、ここでは何もしない
            }
        }
        
        // バッジ更新
        if ('setAppBadge' in navigator && !this.isPageVisible) {
            navigator.setAppBadge(1).catch(e => console.log('Badge set failed:', e));
        }
    }

// オフライン時の購読同期
async syncPendingSubscriptions() {
    if (!this.swRegistration || this.pushSubscription) {
        return;
    }
    
    try {
        await this.subscribeToPush();
    } catch (error) {
        console.error('Failed to sync subscriptions:', error);
    }
}

// Service Workerのアップデート確認
async checkForUpdates() {
    if (!this.swRegistration) return;
    
    try {
        const registration = await this.swRegistration.update();
        
        if (registration.waiting) {
            if (confirm('新しいバージョンが利用可能です。更新しますか？')) {
                registration.waiting.postMessage({ type: 'skip-waiting' });
                window.location.reload();
            }
        }
    } catch (error) {
        console.error('Update check failed:', error);
    }
}

handleNotificationClick(data) {
    
    // チャット画面にスクロールなど
    if (data.sessionId) {
        const chatElement = document.getElementById('chat-container');
        if (chatElement) {
            chatElement.scrollIntoView({ behavior: 'smooth' });
        }
    }
    
    // 未読バッジをクリア
    const unreadBadges = document.querySelectorAll('.unread-badge');
    unreadBadges.forEach(badge => badge.remove());
}

    initAudio() {
        try {
            const AudioContext = window.AudioContext || window.webkitAudioContext;
            this.audioContext = new AudioContext();
            this.createNotificationSound();
        } catch (error) {
            console.warn('Audio context initialization failed:', error);
        }
    }
    
    createNotificationSound() {
        if (!this.audioContext) return;
        
        const playSound = () => {
            const now = this.audioContext.currentTime;
            
            const osc1 = this.audioContext.createOscillator();
            const gain1 = this.audioContext.createGain();
            osc1.connect(gain1);
            gain1.connect(this.audioContext.destination);
            osc1.frequency.value = 880;
            gain1.gain.setValueAtTime(0.3, now);
            gain1.gain.exponentialRampToValueAtTime(0.01, now + 0.1);
            osc1.start(now);
            osc1.stop(now + 0.1);
            
            const osc2 = this.audioContext.createOscillator();
            const gain2 = this.audioContext.createGain();
            osc2.connect(gain2);
            gain2.connect(this.audioContext.destination);
            osc2.frequency.value = 1108;
            gain2.gain.setValueAtTime(0.3, now + 0.15);
            gain2.gain.exponentialRampToValueAtTime(0.01, now + 0.25);
            osc2.start(now + 0.15);
            osc2.stop(now + 0.25);
            
            const osc3 = this.audioContext.createOscillator();
            const gain3 = this.audioContext.createGain();
            osc3.connect(gain3);
            gain3.connect(this.audioContext.destination);
            osc3.frequency.value = 1320;
            gain3.gain.setValueAtTime(0.3, now + 0.3);
            gain3.gain.exponentialRampToValueAtTime(0.01, now + 0.45);
            osc3.start(now + 0.3);
            osc3.stop(now + 0.45);
        };
        
        this.notificationSound = playSound;
    }
    
    // ========================================
    // 通知設定
    // ========================================
    
    loadSettings() {
        try {
            // iOS通知設定はグローバルに保存（すべてのセッションで共通）
            const globalKey = 'notificationSettings_ios_global';
            const sessionKey = this.getSessionStorageKey('notificationSettings');
            
            let saved = null;
            
            // iOSの場合はグローバル設定を優先
            if (this.isIOS) {
                saved = localStorage.getItem(globalKey);
            }
            
            // グローバル設定がない場合はセッション固有の設定を読み込む
            if (!saved) {
                saved = localStorage.getItem(sessionKey);
            }
            
            if (saved) {
                const savedSettings = JSON.parse(saved);
                this.settings = { ...this.settings, ...savedSettings };
            } else {
                // 新しいセッションの場合、デフォルト設定でポップアップを表示
                this.settings.popupDismissed = false;
            }
            
            // iOSの場合、ポップアップで「有効にする」を押していなければ音声とバイブレーションをオフにする
            if (this.isIOS && !this.settings.popupDismissed) {
                this.settings.soundEnabled = false;
                this.settings.vibrationEnabled = false;
                this.settings.desktopEnabled = false;
            }
            
            // Androidで通知が許可されていない場合、すべての通知機能をオフにする
            if (this.isAndroid && this.permission !== 'granted') {
                this.settings.desktopEnabled = false;
                this.settings.soundEnabled = false;
                this.settings.vibrationEnabled = false;
            }
        } catch (error) {
            console.warn('Failed to load notification settings:', error);
        }
    }
    
    // セッション固有の設定保存
    saveSettings() {
        try {
            const settingsWithTimestamp = {
                ...this.settings,
                lastUpdated: Date.now()
            };
            
            // iOS通知設定はグローバルに保存（すべてのセッションで共通）
            if (this.isIOS) {
                const globalKey = 'notificationSettings_ios_global';
                localStorage.setItem(globalKey, JSON.stringify(settingsWithTimestamp));
            }
            
            // セッション固有の設定も保存（Androidやその他の用途）
            const storageKey = this.getSessionStorageKey('notificationSettings');
            localStorage.setItem(storageKey, JSON.stringify(settingsWithTimestamp));
        } catch (error) {
            console.warn('Failed to save notification settings:', error);
        }
    }

async requestPermission() {
    
    if (this.isIOS) {
        this.showIOSNotSupportedMessage();
        this.settings.soundEnabled = true;
        this.settings.vibrationEnabled = true;
        this.settings.desktopEnabled = false;
        this.saveSettings();
        return false;
    }
    
    if (!this.isSupported) {
        alert('このブラウザは通知機能をサポートしていません');
        return false;
    }
    
    if (this.permission === 'granted') {
        // 既に許可済みの場合、FCMトークンを確認
        if (!this.fcmToken) {
            await this.subscribeFCM();
        }
        // 許可済みでも制限事項を表示
        this.showNotificationLimitations();
        return true;
    }
    
    if (this.permission === 'denied') {
        // Android等で通知を拒否した場合、音声とバイブレーションも無効化
        this.settings.desktopEnabled = false;
        this.settings.soundEnabled = false;
        this.settings.vibrationEnabled = false;
        this.saveSettings();
        this.showPermissionDeniedMessage();
        return false;
    }
    
    try {
        const permission = await Notification.requestPermission();
        this.permission = permission;
        
        if (permission === 'granted') {
            // 通知が許可された場合、すべての通知機能を有効化
            this.settings.desktopEnabled = true;
            this.settings.soundEnabled = true;
            this.settings.vibrationEnabled = true;
            this.saveSettings();
            
            // Service Workerが準備できるまで少し待つ
            await new Promise(resolve => setTimeout(resolve, 500));
            
            // Service Worker登録を確認
            if (!this.swRegistration) {
                try {
                    this.swRegistration = await navigator.serviceWorker.register(
                        '/firebase-messaging-sw.js',
                        { scope: '/' }
                    );
                    await navigator.serviceWorker.ready;
                } catch (error) {
                    console.warn('Service Worker registration failed:', error);
                }
            }
            
            // FCMを購読
            await this.subscribeFCM();
            
            // テスト通知を表示
            await this.showTestNotification();
            
            // 制限事項を表示
            this.showNotificationLimitations();
            
            return true;
        } else if (permission === 'denied') {
            // 通知を拒否した場合、音声とバイブレーションも無効化
            this.settings.desktopEnabled = false;
            this.settings.soundEnabled = false;
            this.settings.vibrationEnabled = false;
            this.saveSettings();
            this.showPermissionDeniedMessage();
            return false;
        }
    } catch (error) {
        console.error('Permission request error:', error);
        return false;
    }
    
    return false;
}

//  通知の制限事項を表示
showNotificationLimitations() {
    const modal = document.createElement('div');
    modal.className = 'notification-limitations-modal';
    modal.innerHTML = `
        <div style="position: fixed; inset: 0; background: rgba(0,0,0,0.5); z-index: 10000; display: flex; align-items: center; justify-content: center;">
            <div style="background: white; padding: 24px; border-radius: 12px; max-width: 450px; margin: 20px; box-shadow: 0 20px 60px rgba(0,0,0,0.3);">
                <h3 style="margin: 0 0 16px 0; color: #333;">
                    <i class="fas fa-info-circle" style="color: #17a2b8;"></i> 通知機能について
                </h3>
                
                <p style="color: #666; margin-bottom: 16px; font-size: 14px;">
                    以下の制限事項があります：
                </p>
                
                <div style="background: #f8d7da; border-left: 3px solid #dc3545; padding: 12px; margin-bottom: 16px; border-radius: 4px;">
                    <p style="color: #721c24; margin: 0; font-size: 13px;">
                        • ブラウザを非表示にしてから<strong>しばらく経過すると</strong>通知が届かなくなります<br>
                        • 定期的にブラウザを開いて確認してください<br>
                        • バッテリー最適化の影響を受けます
                    </p>
                </div>
                
                <div style="background: #e7f3ff; border-left: 3px solid #007bff; padding: 10px; margin-bottom: 16px;">
                    <p style="color: #004085; margin: 0; font-size: 13px;">
                        <strong>💡 推奨：</strong><br>
                        重要なメッセージを見逃さないよう、定期的にアプリを確認することをお勧めします。
                    </p>
                </div>
                
                <div style="text-align: center;">
                    <button onclick="this.closest('.notification-limitations-modal').remove()" 
                            style="background: #007bff; color: white; border: none; padding: 10px 30px; border-radius: 6px; cursor: pointer; font-weight: 500;">
                        利用を続ける
                    </button>
                </div>
            </div>
        </div>
    `;
    document.body.appendChild(modal);
    
    // 30秒後に自動で閉じる
    setTimeout(() => {
        if (modal.parentNode) {
            modal.remove();
        }
    }, 30000);
}

async subscribeFCM() {
    if (!this.messaging) {
        console.warn('Firebase Messaging not available');
        return null;
    }
    
    try {
        // 既存のトークンをチェック
        if (this.fcmToken) {
            return this.fcmToken;
        }
        
        // 通知権限を確認
        if (Notification.permission !== 'granted') {
            return null;
        }
        
        // Service Workerが準備できるまで待つ
        const registration = await navigator.serviceWorker.ready;
        
        // 新しいトークンを取得
        const token = await this.messaging.getToken({
            vapidKey: 'BFGgVWNyziXUJ8EELH98w8EWCh2YPkHCMacHFaame2ZFZ3LZQS8DYMx1T5VA563UdZjyzpwzEpsFKleI4dKiRwM',
            serviceWorkerRegistration: registration
        });
        
        if (token) {
            this.fcmToken = token;
            
            // トークンをすぐにサーバーに送信
            const sent = await this.sendFCMTokenToServer(token);
            if (sent) {
            } else {
                console.warn('Failed to send FCM token to server');
            }
            
            return token;
        } else {
            return null;
        }
        
    } catch (error) {
        console.error('FCM subscription error:', error);
        
        // エラーの詳細に応じて処理
        if (error.code === 'messaging/permission-blocked') {
            this.showPermissionDeniedMessage();
        }
        return null;
    }
}
    
async subscribeToPush() {
    if (!this.swRegistration) {
        console.warn('Service Worker not registered');
        return null;
    }
    
    try {
        // 既存の購読を確認
        let existingSubscription = await this.swRegistration.pushManager.getSubscription();
        
        if (existingSubscription) {
            
            try {
                // サーバーから現在のVAPIDキーを取得
                const response = await fetch('/api/vapid-public-key/');
                
                // レスポンスがHTMLの場合のエラーハンドリング
                const contentType = response.headers.get('content-type');
                if (!contentType || !contentType.includes('application/json')) {
                    console.warn('VAPID endpoint returned non-JSON response, skipping push subscription');
                    // エンドポイントが利用できない場合は、プッシュ通知なしで続行
                    return null;
                }
                
                if (!response.ok) {
                    console.warn(`VAPID endpoint returned status ${response.status}, skipping push subscription`);
                    return null;
                }
                
                const data = await response.json();
                const currentVapidKey = data.public_key;
                
                if (!currentVapidKey) {
                    console.warn('No VAPID public key provided by server');
                    return null;
                }
                
                const convertedKey = this.urlBase64ToUint8Array(currentVapidKey);
                
                // 既存の購読が有効か確認
                await this.sendSubscriptionToServer(existingSubscription);
                this.pushSubscription = existingSubscription;
                return existingSubscription;
            } catch (error) {
                try {
                    await existingSubscription.unsubscribe();
                } catch (unsubError) {
                    console.warn('Failed to unsubscribe:', unsubError);
                }
                existingSubscription = null;
            }
        }
        
        // 新しい購読を作成
        if (!existingSubscription) {
            
            try {
                const response = await fetch('/api/vapid-public-key/');
                
                // レスポンスチェック
                const contentType = response.headers.get('content-type');
                if (!contentType || !contentType.includes('application/json')) {
                    console.warn('VAPID endpoint not available, continuing without push notifications');
                    return null;
                }
                
                if (!response.ok) {
                    console.warn('VAPID endpoint error, continuing without push notifications');
                    return null;
                }
                
                const data = await response.json();
                const vapidPublicKey = data.public_key;
                
                if (!vapidPublicKey) {
                    console.warn('No VAPID key available');
                    return null;
                }
                
                const convertedKey = this.urlBase64ToUint8Array(vapidPublicKey);
                
                const subscription = await this.swRegistration.pushManager.subscribe({
                    userVisibleOnly: true,
                    applicationServerKey: convertedKey
                });
                
                await this.sendSubscriptionToServer(subscription);
                this.pushSubscription = subscription;
                return subscription;
            } catch (error) {
                console.warn('Push subscription failed, continuing without push notifications:', error);
                return null;
            }
        }
        
    } catch (error) {
        console.warn('PUSH subscription error (non-critical):', error);
        
        // InvalidStateErrorの場合は既存の購読を強制解除
        if (error.name === 'InvalidStateError') {
            try {
                const sub = await this.swRegistration.pushManager.getSubscription();
                if (sub) {
                    await sub.unsubscribe();
                }
            } catch (unsubError) {
                console.warn('Failed to unsubscribe:', unsubError);
            }
        }
        
        return null;
    }
}
    
    //  VAPIDキー変換
// VAPIDキー変換メソッドを修正
// URL-safe Base64をUint8Arrayに変換
urlBase64ToUint8Array(base64String) {
    // 改行や空白を削除
    base64String = (base64String || '').replace(/[\s\n]/g, '');
    
    // URL-safe Base64を通常のBase64に変換
    const padding = '='.repeat((4 - base64String.length % 4) % 4);
    const base64 = (base64String + padding)
        .replace(/\-/g, '+')
        .replace(/_/g, '/');
    
    try {
        const rawData = window.atob(base64);
        const outputArray = new Uint8Array(rawData.length);
        
        for (let i = 0; i < rawData.length; ++i) {
            outputArray[i] = rawData.charCodeAt(i);
        }
        
        // 65バイトであることを確認（P-256曲線の非圧縮公開鍵）
        if (outputArray.length !== 65) {
            console.warn(`Invalid key length: ${outputArray.length} bytes (expected 65)`);
        }
        
        // 最初のバイトが0x04であることを確認
        if (outputArray[0] !== 0x04) {
            console.warn(`Invalid key prefix: 0x${outputArray[0].toString(16)} (expected 0x04)`);
        }
        
        return outputArray;
    } catch (error) {
        console.error('Failed to decode Base64:', error);
        throw error;
    }
}
    
    //  サーバーに購読情報を送信
async sendSubscriptionToServer(subscription) {
    try {
        // URLからセッションIDを抽出
        const pathMatch = window.location.pathname.match(/\/share\/([a-f0-9-]+)/);
        const sessionId = pathMatch ? pathMatch[1] : null;
        
        if (!sessionId) {
            console.warn('Session ID not found in URL, skipping subscription registration');
            return false;
        }
        
        // 参加者IDを取得
        const participantId = this.getParticipantId() || this._safeGetItem('participant_id');
        
        if (!participantId) {
            console.warn('Participant ID not found, skipping subscription registration');
            return false;
        }
        
        const response = await fetch(`/api/session/${sessionId}/push-subscription/`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                subscription: subscription.toJSON(),
                participant_id: participantId
            })
        });
        
        // HTMLレスポンスのチェック
        const contentType = response.headers.get('content-type');
        if (!contentType || !contentType.includes('application/json')) {
            console.warn('Push subscription endpoint not available');
            return false;
        }
        
        if (!response.ok) {
            console.warn(`Push subscription registration failed: ${response.status}`);
            return false;
        }
        return true;
        
    } catch (error) {
        console.warn('Error sending subscription to server (non-critical):', error);
        return false;
    }
}
    
    getParticipantId() {
        // ★ FIX: state と djangoData も参照する
        return this._safeGetItem('participant_id') || 
            this._safeSessionGetItem('participant_id') ||
            window.state?.participantId ||
            window.djangoData?.participantId ||
            null;
    }

        // iOS非対応メッセージ
showIOSNotSupportedMessage() {
    const modal = document.createElement('div');
    modal.className = 'notification-permission-modal';
    modal.innerHTML = `
        <div style="position: fixed; inset: 0; background: rgba(0,0,0,0.5); z-index: 10000; display: flex; align-items: center; justify-content: center;">
            <div style="background: white; padding: 24px; border-radius: 12px; max-width: 400px; margin: 20px;">
                <h3 style="margin: 0 0 16px 0; color: #333;">
                    <i class="fas fa-mobile-alt" style="color: #007aff;"></i> iPhoneでの通知について
                </h3>
                <div style="background: #fff3cd; border: 1px solid #ffc107; padding: 12px; border-radius: 6px; margin-bottom: 16px;">
                    <p style="color: #856404; margin: 0; font-weight: 500;">
                        <i class="fas fa-exclamation-triangle"></i> 重要なお知らせ
                    </p>
                    <p style="color: #856404; margin: 8px 0 0 0; font-size: 14px;">
                        iOSではバックグラウンド通知（プッシュ通知）がサポートされていません。
                        ブラウザを開いている時のみ通知を受け取ることができます。
                    </p>
                </div>
                
                <p style="color: #666; margin-bottom: 16px; font-size: 14px;">
                    <strong>利用可能な通知機能：</strong>
                </p>
                <div style="background: #f8f9fa; padding: 12px; border-radius: 6px; margin-bottom: 16px;">
                    <div style="color: #495057; font-size: 14px;">
                        <div style="margin-bottom: 8px;">
                            <i class="fas fa-check" style="color: #28a745;"></i> 
                            <strong>アプリ表示中</strong>
                            <div style="margin-left: 20px; margin-top: 4px; font-size: 13px;">
                                • 画面内通知<br>
                                • 音声通知<br>
                                • バイブレーション
                            </div>
                        </div>
                        <div>
                            <i class="fas fa-times" style="color: #dc3545;"></i> 
                            <strong>バックグラウンド/画面オフ時</strong>
                            <div style="margin-left: 20px; margin-top: 4px; font-size: 13px;">
                                • 通知は受信できません<br>
                                • LINEのような通知は不可
                            </div>
                        </div>
                    </div>
                </div>
                
                <div style="background: #e7f3ff; border-left: 3px solid #007aff; padding: 10px; margin-bottom: 16px;">
                    <p style="color: #004085; margin: 0; font-size: 13px;">
                        <strong>💡 ヒント：</strong><br>
                        重要なメッセージを見逃さないよう、定期的にアプリを確認することをお勧めします。
                    </p>
                </div>
                
                <button onclick="this.closest('.notification-permission-modal').remove()" 
                        style="background: #007bff; color: white; border: none; padding: 10px 20px; border-radius: 6px; cursor: pointer; width: 100%; font-weight: 500;">
                    理解しました
                </button>
            </div>
        </div>
    `;
    document.body.appendChild(modal);
}

    // テスト通知
    async showTestNotification() {
        
        if (!this.sessionId) {
            console.warn('No session ID for test notification');
            return;
        }
        
        const participantId = this.getParticipantId();
        if (!participantId) {
            console.warn('No participant ID for test notification');
            return;
        }
        
        try {
            // サーバー経由でFCMテスト通知を送信
            const response = await fetch(`/api/session/${this.sessionId}/test-notification/`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    participant_id: participantId
                })
            });
            
            if (!response.ok) {
                throw new Error(`Server returned ${response.status}`);
            }
            
            const data = await response.json();
            
            // フォールバック: ローカル通知
            if (!data.success || data.failure_count > 0) {
                this.showLocalTestNotification();
            }
            
        } catch (error) {
            console.error('Test notification error:', error);
            // エラーの場合はローカル通知を表示
            this.showLocalTestNotification();
        }
    }
        showLocalTestNotification() {
        try {
            const notification = new Notification('通知が有効になりました', {
                body: 'チャットメッセージの通知を受け取れます',
                icon: '/static/images/icon-192.png',
                badge: '/static/images/badge-72.png',
                tag: 'test-notification',
                requireInteraction: false,
                vibrate: [200, 100, 200]
            });
            
            notification.onclick = () => {
                window.focus();
                notification.close();
            };
        } catch (error) {
            console.error('Local test notification failed:', error);
            
            this.showInAppNotification({
                title: '通知が有効になりました',
                body: 'チャットメッセージの通知を受け取れます',
                type: 'success',
                duration: 3000
            });
        }
    }

async showNotification(options) {
    const { title, body, icon, tag, data, vibrate, requireInteraction, type, duration } = options;
    
    // 重複チェック: 同じ内容の通知を短期間に複数回表示しない
    const notificationKey = `${title}|${body || ''}|${type || 'info'}`;
    const now = Date.now();
    const lastShownTime = this.recentNotifications.get(notificationKey);
    
    if (lastShownTime && (now - lastShownTime) < this.notificationDebounceTime) {
        // 同じ通知が2秒以内に表示されようとしている場合はスキップ
        console.debug('重複通知をスキップ:', title);
        return;
    }
    
    // この通知を記録
    this.recentNotifications.set(notificationKey, now);
    
    // 古い記録をクリーンアップ（5秒以上前のものを削除）
    for (const [key, timestamp] of this.recentNotifications.entries()) {
        if (now - timestamp > 5000) {
            this.recentNotifications.delete(key);
        }
    }
    
    // 真の可視状態を判定
    const isTrulyVisible = !document.hidden && document.hasFocus();
    
    // Androidで通知が許可されていない場合は音とバイブレーションをスキップ
    const canPlaySoundAndVibrate = this.isIOS || this.permission === 'granted';
    
    // 音とバイブレーション（許可されている場合のみ）
    if (canPlaySoundAndVibrate && this.settings.soundEnabled) {
        this.playNotificationSound();
    }
    if (canPlaySoundAndVibrate && this.settings.vibrationEnabled && this.vibrationSupported) {
        this.vibrate(vibrate || [200, 100, 200]);
    }
    
    // 真に見ている時のみアプリ内通知
    if (isTrulyVisible) {
        this.showInAppNotification({
            ...options,
            title: title,
            body: body
        });
        return;
    }
    
    // iOS: アプリ内通知のみ（念のため）
    if (this.isIOS) {
        this.showInAppNotification(options);
        return;
    }
    
    // 画面オフ時は必ずネイティブ通知を送信
    if (this.permission === 'granted' && this.settings.desktopEnabled) {
        try {
            if (this.swRegistration && this.swRegistration.active) {
                await this.swRegistration.showNotification(title, {
                    body: body,
                    icon: icon || '/static/images/icon-192.png',
                    badge: '/static/images/badge-72.png',
                    tag: tag || `notification-${Date.now()}`,
                    data: data || {},
                    requireInteraction: requireInteraction || false,
                    vibrate: vibrate || [200, 100, 200],
                    silent: false,
                    timestamp: Date.now(),
                    renotify: true
                });
            } else {
                console.warn('Service Worker not available');
                this.showInAppNotification(options);
            }
        } catch (error) {
            console.error('通知表示エラー:', error);
            this.showInAppNotification(options);
        }
    } else {
        this.showInAppNotification(options);
    }
}
    
    // ========================================
    // 通知表示
    // ========================================
    
    showInAppNotification(options) {
        const { title, body, type = 'info', duration = 5000 } = options;
        
        let container = document.getElementById('notification-container');
        if (!container) {
            container = document.createElement('div');
            container.id = 'notification-container';
            container.style.cssText = `
                position: fixed;
                top: 70px;
                right: 20px;
                z-index: 10000;
                pointer-events: none;
                width: 250px;
                max-width: calc(100vw - 40px);
            `;
            document.body.appendChild(container);
        }
        
        const notification = document.createElement('div');
        notification.className = `app-notification notification-${type}`;
        notification.style.cssText = `
            background: white;
            border-radius: 8px;
            box-shadow: 0 4px 12px rgba(0,0,0,0.15);
            padding: 16px;
            margin-bottom: 10px;
            max-width: 350px;
            pointer-events: auto;
            cursor: pointer;
            transform: translateX(400px);
            transition: transform 0.3s ease-out;
            border-left: 4px solid ${this.getTypeColor(type)};
        `;
        
        notification.innerHTML = `
            <div style="display: flex; align-items: flex-start;">
                <div style="flex: 1;">
                    <div style="font-weight: bold; margin-bottom: 4px; color: #333;">
                        ${this.escapeHtml(title)}
                    </div>
                    <div style="color: #666; font-size: 14px;">
                        ${this.escapeHtml(body)}
                    </div>
                </div>
                <button onclick="this.parentElement.parentElement.remove()" 
                        style="background: none; border: none; color: #999; cursor: pointer; padding: 0; margin-left: 12px;">
                    <i class="fas fa-times"></i>
                </button>
            </div>
        `;
        
        container.appendChild(notification);
        
        requestAnimationFrame(() => {
            notification.style.transform = 'translateX(0)';
        });
        
        setTimeout(() => {
            notification.style.transform = 'translateX(400px)';
            setTimeout(() => {
                notification.remove();
                if (container.children.length === 0) {
                    container.remove();
                }
            }, 300);
        }, duration);
        
        notification.addEventListener('click', () => {
            notification.style.transform = 'translateX(400px)';
            setTimeout(() => notification.remove(), 300);
        });
    }
    
    playNotificationSound() {
        if (!this.settings.soundEnabled) return;
        
        if (this.audioContext && this.audioContext.state === 'suspended') {
            this.audioContext.resume();
        }
        
        if (this.notificationSound) {
            try {
                this.notificationSound();
            } catch (error) {
                console.warn('Failed to play notification sound:', error);
            }
        }
    }
    
vibrate(pattern = [200]) {
    if (!this.settings.vibrationEnabled || !this.vibrationSupported) return;
    
    try {
        // ユーザー操作がない場合はエラーになるが、無視する
        navigator.vibrate(pattern);
    } catch (error) {
        // エラーを無視（ユーザー操作前は正常な動作）
    }
}

clearAllNotifications() {
    // Service Worker経由の通知を閉じる
    if (this.swRegistration) {
        this.swRegistration.getNotifications().then(notifications => {
            notifications.forEach(notification => {
                notification.close();
            });
        }).catch(err => {
            console.warn('Failed to clear notifications:', err);
        });
    }
    
    // メモリ上の通知参照をクリア
    this.unreadNotifications.forEach(notification => {
        try {
            notification.close();
        } catch (e) {
            // 既に閉じられている可能性がある
        }
    });
    this.unreadNotifications.clear();
}
    
    showPermissionDeniedMessage() {
        const modal = document.createElement('div');
        modal.className = 'notification-permission-modal';
        modal.innerHTML = `
            <div style="position: fixed; inset: 0; background: rgba(0,0,0,0.5); z-index: 10000; display: flex; align-items: center; justify-content: center;">
                <div style="background: white; padding: 24px; border-radius: 12px; max-width: 400px; margin: 20px;">
                    <h3 style="margin: 0 0 16px 0; color: #333;">
                        <i class="fas fa-bell-slash" style="color: #ff6b6b;"></i> 通知が無効です
                    </h3>
                    <p style="color: #666; margin-bottom: 20px;">
                        通知を有効にするには、ブラウザの設定から許可してください。
                    </p>
                    <div style="background: #f8f9fa; padding: 12px; border-radius: 6px; margin-bottom: 20px;">
                        <small style="color: #495057;">
                            <strong>設定方法：</strong><br>
                            1. アドレスバーの鍵アイコンをタップ<br>
                            2. 通知を「許可」に変更<br>
                            3. ページを再読み込み
                        </small>
                    </div>
                    <button onclick="this.closest('.notification-permission-modal').remove()" 
                            style="background: #007bff; color: white; border: none; padding: 10px 20px; border-radius: 6px; cursor: pointer; width: 100%;">
                        閉じる
                    </button>
                </div>
            </div>
        `;
        document.body.appendChild(modal);
    }
    
    // ========================================
    // ウェルカムポップアップ
    // ========================================
    
scheduleAutoShow() {
    this.autoShowTimeout = setTimeout(() => {
        // チュートリアル実行中なら保留
        if (window.isTutorialRunning) {
            window.pendingNotificationPopup = () => {
                // チュートリアル終了後3秒待ってから表示
                setTimeout(() => {
                    this.showWelcomePopup();
                }, 3000);
            };
        } else {
            this.showWelcomePopup();
        }
    }, this.settings.autoShowDelay);
}
    
showWelcomePopup() {
    // チュートリアル実行中なら保留
    if (window.isTutorialRunning) {
        // ポップアップ表示を保留（3秒待機付き）
        window.pendingNotificationPopup = () => {
            setTimeout(() => {
                this.showWelcomePopup();
            }, 3000);
        };
        return;
    }
    
    // セッションIDがない場合は表示しない
    if (!this.sessionId) {
        return;
    }
    
    // Android: セッションごとに毎回許可ポップアップを表示（既に許可済みでも「有効にする」を表示）
    const titleText = '通知を有効にしますか？';
    const buttonText = '有効にする';
    const messageText = '新着メッセージをお知らせします。';
    
    const popup = document.createElement('div');
    popup.className = 'welcome-popup';
    popup.style.cssText = `
        position: fixed;
        bottom: 20px;
        right: 20px;
        background: linear-gradient(135deg, #174ab8ff 0%, #138496 100%);
        color: white;
        padding: 20px;
        border-radius: 12px;
        box-shadow: 0 10px 40px rgba(0,0,0,0.2);
        max-width: 350px;
        z-index: 10001;
        animation: slideInUp 0.5s ease-out;
    `;
    
    // 以下、既存のHTMLとイベントハンドラコード
    popup.innerHTML = `
        <div style="display: flex; align-items: center; margin-bottom: 12px;">
            <div style="width: 40px; height: 40px; background: rgba(255,255,255,0.2); border-radius: 50%; display: flex; align-items: center; justify-content: center; margin-right: 12px;">
                <i class="fas fa-bell" style="font-size: 20px;"></i>
            </div>
            <div style="flex: 1;">
                <h4 style="margin: 0; font-size: 18px;">${titleText}</h4>
            </div>
            <button class="close-welcome-popup-btn" 
                    style="background: none; border: none; color: white; cursor: pointer; padding: 0;">
                <i class="fas fa-times"></i>
            </button>
        </div>
        <p style="margin: 0 0 8px 0; opacity: 0.95; font-size: 14px;">
            ${messageText}
        </p>
        <p style="margin: 0 0 16px 0; opacity: 0.85; font-size: 12px;">
            ※このセッション内でのみ有効です。<br>
            ※ブラウザをバックグラウンドに移動してしばらく経過後は通知が届きません。
        </p>
        <div style="display: flex; gap: 10px;">
            <button class="enable-notifications-btn" 
                    style="flex: 1; background: white; color: #17a2b8; border: none; padding: 10px; border-radius: 6px; cursor: pointer; font-weight: bold;">
                ${buttonText}
            </button>
            <button class="later-notifications-btn" 
                    style="flex: 1; background: rgba(255,255,255,0.2); color: white; border: 1px solid white; padding: 10px; border-radius: 6px; cursor: pointer;">
                閉じる
            </button>
        </div>
    `;
    
    this._ensurePopupStyles();
    
    document.body.appendChild(popup);
    
    const closeBtn = popup.querySelector('.close-welcome-popup-btn');
    const enableBtn = popup.querySelector('.enable-notifications-btn');
    const laterBtn = popup.querySelector('.later-notifications-btn');
    
    if (closeBtn) {
        closeBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            this.dismissWelcomePopup(popup);
        });
    }
    
// showWelcomePopup 内のボタンクリック処理
if (enableBtn) {
    let isProcessing = false; // 二重呼び出し防止フラグ
    
    enableBtn.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        
        console.log('[FCM] Enable button clicked, isProcessing:', isProcessing);
        
        // 二重呼び出し防止
        if (isProcessing) {
            console.log('[FCM] Already processing, ignoring click');
            return;
        }
        isProcessing = true;
        
        // Android: セッションごとに毎回FCMトークンを登録し直す
        enableBtn.disabled = true;
        enableBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> 処理中...';
        
        try {
            const granted = await this.enableNotificationsForSession();
            console.log('[FCM] enableNotificationsForSession returned:', granted);
            
            if (granted) {
                enableBtn.innerHTML = '<i class="fas fa-check"></i> 有効化完了！';
                
                setTimeout(() => {
                    this.settings.popupDismissed = true;
                    this.saveSettings();
                    
                    // セッションごとの表示済みフラグを設定
                    const sessionPopupKey = `notification_popup_shown_${this.sessionId}`;
                    localStorage.setItem(sessionPopupKey, 'true');
                    
                    popup.style.animation = 'slideInUp 0.5s ease-out reverse';
                    setTimeout(() => {
                        if (popup.parentNode) {
                            popup.remove();
                        }
                    }, 500);
                }, 1500);
            } else {
                enableBtn.disabled = false;
                enableBtn.innerHTML = buttonText;
                isProcessing = false;
            }
        } catch (error) {
            console.error('通知有効化エラー:', error);
            enableBtn.disabled = false;
            enableBtn.innerHTML = buttonText;
            isProcessing = false;
            alert('通知の有効化に失敗しました: ' + error.message);
        }
    });
}
    
    if (laterBtn) {
        laterBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            this.dismissWelcomePopup(popup);
        });
    }
    
    const autoCloseTimeout = setTimeout(() => {
        if (popup.parentNode) {
            this.dismissWelcomePopup(popup);
        }
    }, 30000);
    
    const observer = new MutationObserver((mutations) => {
        if (!document.body.contains(popup)) {
            clearTimeout(autoCloseTimeout);
            observer.disconnect();
        }
    });
    observer.observe(document.body, { childList: true, subtree: true });
}
    
    dismissWelcomePopup(popup) {
        if (!popup || !popup.parentNode) return;
        
        this.settings.popupDismissed = true;
        this.saveSettings();
        
        // セッションごとの表示済みフラグを設定
        const sessionPopupKey = `notification_popup_shown_${this.sessionId}`;
        localStorage.setItem(sessionPopupKey, 'true');
        
        popup.style.animation = 'slideInUp 0.5s ease-out reverse';
        setTimeout(() => {
            if (popup.parentNode) {
                popup.remove();
            }
        }, 500);
    }
    
    async enableNotifications() {
        const granted = await this.requestPermission();
        
        if (granted) {
            this.settings.desktopEnabled = true;
            this.settings.soundEnabled = true;
            this.settings.vibrationEnabled = true;
            this.settings.popupDismissed = true;
            this.saveSettings();
            
            this.showInAppNotification({
                title: '通知を有効にしました',
                body: 'メッセージ通知を受け取れるようになりました',
                type: 'success',
                duration: 3000
            });
            
            return true;
        } else {
            this.settings.popupDismissed = true;
            this.saveSettings();
            return false;
        }
    }

    // Android: セッションごとにFCMトークンを再登録する
    async enableNotificationsForSession() {
        console.log('[FCM] enableNotificationsForSession called');
        
        if (this.isIOS) {
            this.showIOSNotSupportedMessage();
            this.settings.soundEnabled = true;
            this.settings.vibrationEnabled = true;
            this.settings.desktopEnabled = false;
            this.saveSettings();
            return false;
        }
        
        if (!this.isSupported) {
            alert('このブラウザは通知機能をサポートしていません');
            return false;
        }
        
        // ★ 重要: Notification.permission を直接チェック（this.permissionは古い値の可能性）
        const currentPermission = Notification.permission;
        console.log('[FCM] Current notification permission:', currentPermission);
        
        // 既に許可済みの場合でも、このセッション用にFCMトークンを再登録
        if (currentPermission === 'granted') {
            console.log('[FCM] Permission already granted, registering token for this session');
            console.log('[FCM] Current state:', {
                swRegistration: !!this.swRegistration,
                messaging: !!this.messaging,
                fcmToken: !!this.fcmToken
            });
            
            try {
                // 設定を有効化
                this.settings.desktopEnabled = true;
                this.settings.soundEnabled = true;
                this.settings.vibrationEnabled = true;
                this.settings.popupDismissed = true;
                this.saveSettings();
                
                // Service Worker登録を確認
                if (!this.swRegistration) {
                    try {
                        console.log('[FCM] Registering Service Worker...');
                        this.swRegistration = await navigator.serviceWorker.register(
                            '/firebase-messaging-sw.js',
                            { scope: '/' }
                        );
                        await navigator.serviceWorker.ready;
                        console.log('[FCM] Service Worker ready');
                    } catch (error) {
                        console.error('[FCM] Service Worker registration failed:', error);
                    }
                } else {
                    console.log('[FCM] Service Worker already registered');
                }
                
                // Firebase Messaging の初期化確認
                if (!this.messaging) {
                    console.log('[FCM] Initializing Firebase Messaging...');
                    if (typeof firebase !== 'undefined' && firebase.messaging) {
                        try {
                            this.messaging = firebase.messaging();
                            console.log('[FCM] Firebase Messaging initialized');
                        } catch (error) {
                            console.error('[FCM] Firebase Messaging initialization failed:', error);
                            return false;
                        }
                    } else {
                        console.error('[FCM] Firebase not available - firebase:', typeof firebase);
                        return false;
                    }
                } else {
                    console.log('[FCM] Firebase Messaging already initialized');
                }
                
                // FCMトークンを取得してサーバーに送信（既存トークンがあっても再送信）
                console.log('[FCM] Calling subscribeFCMForSession...');
                const token = await this.subscribeFCMForSession();
                console.log('[FCM] subscribeFCMForSession returned:', token ? 'token obtained' : 'null');
                
                if (token) {
                    // テスト通知を表示
                    await this.showTestNotification();
                    
                    // 制限事項を表示
                    this.showNotificationLimitations();
                    
                    this.showInAppNotification({
                        title: '通知を有効にしました',
                        body: 'このセッションで通知を受け取れるようになりました',
                        type: 'success',
                        duration: 3000
                    });
                    
                    return true;
                } else {
                    console.error('[FCM] Failed to get token');
                    this.showInAppNotification({
                        title: '通知の登録に失敗しました',
                        body: 'ページを再読み込みしてお試しください',
                        type: 'error',
                        duration: 4000
                    });
                    return false;
                }
            } catch (error) {
                console.error('[FCM] Registration error:', error);
                return false;
            }
        }
        
        if (currentPermission === 'denied') {
            this.settings.desktopEnabled = false;
            this.settings.soundEnabled = false;
            this.settings.vibrationEnabled = false;
            this.saveSettings();
            this.showPermissionDeniedMessage();
            return false;
        }
        
        // まだ許可していない場合は通常のフローを実行（許可ダイアログを表示）
        console.log('[FCM] Permission not yet granted, requesting...');
        return await this.enableNotifications();
    }

    // セッションごとにFCMトークンを再登録する
    async subscribeFCMForSession() {
        console.log('[FCM] subscribeFCMForSession called, messaging:', !!this.messaging);
        
        if (!this.messaging) {
            console.error('[FCM] Firebase Messaging not available in subscribeFCMForSession');
            return null;
        }
        
        try {
            const vapidKey = window.djangoData?.vapidKey;
            console.log('[FCM] VAPID key available:', !!vapidKey);
            
            if (!vapidKey) {
                console.error('[FCM] VAPID key not available');
                return null;
            }
            
            // ★ 重要: 現在のセッションのparticipant_idを取得
            // localStorageではなく、djangoDataを優先的に使用
            const participantId = window.djangoData?.participantId || 
                                  window.state?.participantId ||
                                  this.getParticipantId();
            const sessionId = this.sessionId || window.djangoData?.sessionId;
            
            console.log('[FCM] Session info:', {
                sessionId: sessionId,
                participantId: participantId ? participantId.substring(0, 8) + '...' : null,
                djangoDataParticipantId: window.djangoData?.participantId ? 'exists' : 'null',
                stateParticipantId: window.state?.participantId ? 'exists' : 'null'
            });
            
            if (!participantId || !sessionId) {
                console.error('[FCM] Missing participant_id or session_id:', { participantId, sessionId });
                return null;
            }
            
            console.log('[FCM] Getting FCM token...');
            
            // 新しいトークンを取得
            const token = await this.messaging.getToken({
                vapidKey: vapidKey,
                serviceWorkerRegistration: this.swRegistration
            });
            
            console.log('[FCM] getToken result:', token ? token.substring(0, 20) + '...' : 'null');
            
            if (token) {
                this.fcmToken = token;
                
                // ★ サーバーにトークンを送信（現在のセッション情報を明示的に使用）
                const sent = await this.sendFCMTokenToServerForSession(token, participantId, sessionId);
                console.log('[FCM] Token sent to server:', sent);
                
                if (!sent) {
                    console.warn('[FCM] Failed to send FCM token to server');
                }
                
                return token;
            } else {
                console.warn('[FCM] No FCM token returned from getToken');
                return null;
            }
        } catch (error) {
            console.error('[FCM] subscribeFCMForSession error:', error);
            return null;
        }
    }

    // ★ 新規: セッション情報を明示的に指定してFCMトークンを送信
    async sendFCMTokenToServerForSession(token, participantId, sessionId) {
        try {
            if (!participantId || !sessionId) {
                console.error('[FCM] Cannot send token: missing participant_id or session_id');
                return false;
            }
            
            console.log('[FCM] Sending token to server:', {
                sessionId: sessionId,
                participantId: participantId.substring(0, 8) + '...',
                token: token.substring(0, 20) + '...'
            });
            
            const response = await fetch(`/api/session/${sessionId}/fcm-token/`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    token: token,
                    participant_id: participantId,
                    device_info: {
                        userAgent: navigator.userAgent,
                        platform: navigator.platform,
                        language: navigator.language,
                        isIOS: this.isIOS
                    }
                })
            });
            
            if (!response.ok) {
                const errorText = await response.text();
                console.error('[FCM] Server error:', response.status, errorText);
                throw new Error(`Server returned ${response.status}: ${errorText}`);
            }
            
            const data = await response.json();
            console.log('[FCM] Token registered successfully:', data);
            return true;
            
        } catch (error) {
            console.error('[FCM] Error sending token to server:', error);
            return false;
        }
    }

    // ========================================
    // 設定パネル
    // ========================================

showSettingsPanel() {
    // 既存のパネルを削除
    const existingPanel = document.getElementById('notification-settings-panel');
    if (existingPanel) {
        existingPanel.remove();
    }
    
    const panel = document.createElement('div');
    panel.id = 'notification-settings-panel';
    panel.className = 'notification-settings-panel';
    
    // 通知が拒否されているかどうかをチェック
    const isNotificationDenied = !this.isIOS && this.permission === 'denied';
    
    // iOSの場合の警告メッセージ
    const iosWarning = this.isIOS ? `
    <div style="background: #fff3cd; border: 1px solid #ffc107; padding: 10px; border-radius: 6px; margin-bottom: 16px;">
        <small style="color: #856404;">
            <i class="fas fa-exclamation-triangle"></i> 
            <strong>iPhone/iPadをご利用の方へ:</strong><br>
            バックグラウンド通知は利用できません。<br>
        </small>
    </div>
    ` : '';
    
    // Androidで通知拒否の場合の警告メッセージ
    const androidDeniedWarning = this.isAndroid && isNotificationDenied ? `
    <div style="background: #f8d7da; border: 1px solid #dc3545; padding: 10px; border-radius: 6px; margin-bottom: 16px;">
        <small style="color: #721c24;">
            <i class="fas fa-times-circle"></i> 
            <strong>通知が拒否されています</strong><br>
            すべての通知機能が無効になっています。<br>
            ブラウザ設定から通知を許可してください。
        </small>
    </div>
    ` : '';
    
    panel.innerHTML = `
        <div style="position: fixed; inset: 0; background: rgba(0,0,0,0.5); z-index: 10000; display: flex; align-items: center; justify-content: center;">
            <div style="background: white; padding: 24px; border-radius: 12px; max-width: 400px; width: 90%; box-shadow: 0 20px 60px rgba(0,0,0,0.3);">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 20px;">
                    <h4 style="margin: 0; color: #333;">
                        <i class="fas fa-bell"></i> 通知設定
                    </h4>
                    <button onclick="notificationManager.closeSettingsPanel()" 
                            style="background: none; border: none; font-size: 24px; color: #999; cursor: pointer; padding: 0;">
                        <i class="fas fa-times"></i>
                    </button>
                </div>
                
                ${iosWarning}
                ${androidDeniedWarning}
                
                <div style="margin-bottom: 20px;">
                    <div style="display: flex; align-items: center; justify-content: space-between; padding: 12px 0; border-bottom: 1px solid #eee;">
                        <div>
                            <div style="font-weight: 500; color: #333;">
                                <i class="fas fa-desktop"></i> デスクトップ通知
                            </div>
                            <small style="color: #666;">
                                ${this.isIOS ? 'iOSでは利用不可' : (isNotificationDenied ? '通知が拒否されています' : 'ブラウザ通知を表示')}
                            </small>
                        </div>
                        <label class="switch">
                            <input type="checkbox" id="desktop-notifications-toggle" 
                                   ${this.settings.desktopEnabled ? 'checked' : ''}
                                   ${this.isIOS || isNotificationDenied ? 'disabled' : ''}>
                            <span class="slider ${this.isIOS || isNotificationDenied ? 'disabled' : ''}"></span>
                        </label>
                    </div>
                    
                    <div style="display: flex; align-items: center; justify-content: space-between; padding: 12px 0; border-bottom: 1px solid #eee;">
                        <div>
                            <div style="font-weight: 500; color: #333;">
                                <i class="fas fa-volume-up"></i> 音声通知
                            </div>
                            <small style="color: #666;">
                                ${this.isIOS ? 'アプリ表示中のみ' : (isNotificationDenied ? '通知が拒否されています' : '通知音を再生')}
                            </small>
                        </div>
                        <label class="switch">
                            <input type="checkbox" id="sound-notifications-toggle" 
                                   ${this.settings.soundEnabled ? 'checked' : ''}
                                   ${isNotificationDenied ? 'disabled' : ''}>
                            <span class="slider ${isNotificationDenied ? 'disabled' : ''}"></span>
                        </label>
                    </div>
                    
                    <div style="display: flex; align-items: center; justify-content: space-between; padding: 12px 0;">
                        <div>
                            <div style="font-weight: 500; color: #333;">
                                <i class="fas fa-mobile-alt"></i> バイブレーション
                            </div>
                            <small style="color: #666;">
                                ${this.isIOS ? 'アプリ表示中のみ' : (isNotificationDenied ? '通知が拒否されています' : '振動で通知')}
                            </small>
                        </div>
                        <label class="switch">
                            <input type="checkbox" id="vibration-notifications-toggle" 
                                   ${this.settings.vibrationEnabled ? 'checked' : ''}
                                   ${isNotificationDenied ? 'disabled' : ''}>
                            <span class="slider ${isNotificationDenied ? 'disabled' : ''}"></span>
                        </label>
                    </div>
                </div>
                
                <div style="background: #f8f9fa; padding: 12px; border-radius: 6px; margin-bottom: 20px;">
                    <small style="color: #666;">
                        <i class="fas fa-info-circle"></i> 
                        通知状態: ${this.isIOS ? 
                            '<span style="color: #ffc107;">iOS制限あり</span>' :
                            (this.permission === 'granted' ? 
                            '<span style="color: #28a745;">✓ 許可済み</span>' : 
                            (this.permission === 'denied' ?
                            '<span style="color: #dc3545;">✗ 拒否されています</span>' :
                            '<span style="color: #dc3545;">未許可</span>'))}
                    </small>
                </div>
                
                <div style="display: flex; gap: 10px;">
                    <button onclick="notificationManager.testNotification()" 
                            class="btn btn-outline-primary" style="flex: 1;">
                        <i class="fas fa-vial"></i> テスト通知
                    </button>
                    <button onclick="notificationManager.closeSettingsPanel()" 
                            class="btn btn-primary" style="flex: 1;">
                        完了
                    </button>
                </div>
            </div>
        </div>
    `;

    if (!document.getElementById('notification-settings-styles')) {
        const style = document.createElement('style');
        style.id = 'notification-settings-styles';
        style.textContent = `
            .switch { position: relative; display: inline-block; width: 50px; height: 24px; }
            .switch input { opacity: 0; width: 0; height: 0; }
            .slider { position: absolute; cursor: pointer; inset: 0; background-color: #ccc; 
                      transition: .4s; border-radius: 24px; }
            .slider:before { position: absolute; content: ""; height: 18px; width: 18px; 
                            left: 3px; bottom: 3px; background-color: white; 
                            transition: .4s; border-radius: 50%; }
            input:checked + .slider { background-color: #007bff; }
            input:checked + .slider:before { transform: translateX(26px); }
            .slider.disabled { background-color: #e9ecef; cursor: not-allowed; }
            .slider.disabled:before { background-color: #dee2e6; }
        `;
        document.head.appendChild(style);
    }
    
    document.body.appendChild(panel);
    
    // イベントリスナーを設定（iOSまたは通知拒否の場合は一部無効）
    if (!this.isIOS && !isNotificationDenied) {
        document.getElementById('desktop-notifications-toggle')?.addEventListener('change', (e) => {
            this.settings.desktopEnabled = e.target.checked;
            if (e.target.checked && this.permission !== 'granted') {
                this.requestPermission();
            }
            this.saveSettings();
        });
    }
    
    // 通知が拒否されていない場合のみ音声とバイブレーションを有効化可能
    if (!isNotificationDenied) {
        document.getElementById('sound-notifications-toggle')?.addEventListener('change', (e) => {
            this.settings.soundEnabled = e.target.checked;
            this.saveSettings();
        });
        
        document.getElementById('vibration-notifications-toggle')?.addEventListener('change', (e) => {
            this.settings.vibrationEnabled = e.target.checked;
            this.saveSettings();
        });
    }
}

closeSettingsPanel() {
    const panel = document.getElementById('notification-settings-panel');
    if (panel) {
        panel.style.animation = 'fadeOut 0.2s';
        setTimeout(() => panel.remove(), 200);
    }
}

testNotification() {
    this.showNotification({
        title: 'テスト通知',
        body: 'これはテスト通知です',
        type: 'info',
        duration: 3000,
        vibrate: [200, 100, 200]
    });
}
    
    // ========================================
    // ユーティリティ
    // ========================================
    
    // ポップアップアニメーションスタイルを注入
    _ensurePopupStyles() {
        if (!document.getElementById('welcome-popup-animation-style')) {
            const style = document.createElement('style');
            style.id = 'welcome-popup-animation-style';
            style.textContent = `
                @keyframes slideInUp {
                    from { transform: translateY(100px); opacity: 0; }
                    to { transform: translateY(0); opacity: 1; }
                }
            `;
            document.head.appendChild(style);
        }
    }
    
    getTypeColor(type) {
        const colors = {
            success: '#28a745',
            info: '#17a2b8',
            warning: '#ffc107',
            error: '#dc3545',
            default: '#6c757d'
        };
        return colors[type] || colors.default;
    }
    
    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text || '';
        return div.innerHTML;
    }
    
    cleanup() {
        
        if (this.autoShowTimeout) {
            clearTimeout(this.autoShowTimeout);
        }
        
        this.clearAllNotifications();
        
        if (this.audioContext) {
            this.audioContext.close();
        }
        // トークン更新タイマーをクリア
        if (this.tokenRefreshInterval) {
            clearInterval(this.tokenRefreshInterval);
        }
    }
    _safeGetItem(key) {
    try {
        return localStorage.getItem(key);
    } catch (e) {
        console.warn('localStorage access failed:', e);
        return null;
    }
}

    _safeSessionGetItem(key) {
        try {
            return sessionStorage.getItem(key);
        } catch (e) {
            console.warn('sessionStorage access failed:', e);
            return null;
        }
    }
}

// =============================================================================
// SessionManager - セッション管理
// =============================================================================
class SessionManager {
    // 内部ヘルパー：退出ボタンの状態変更
    _disableLeaveButton() {
        const leaveButton = document.getElementById('leave-session');
        if (leaveButton) {
            leaveButton.disabled = true;
            leaveButton.innerHTML = '<i class="fas fa-spinner fa-spin"></i> 退出中';
        }
    }

    // 内部ヘルパー：退出フラグ設定と永続化
    _setLeavingFlagsAndPersist() {
        // 退出フラグを設定
        state.isLeaving = true;
        state.sessionExpired = true;

        // LocalStorageに退出フラグを保存（ページ遷移後も維持）
        try {
            state._safeLocalStorageSetItem(`leaving_${state.sessionId}`, 'true');
            state._safeLocalStorageSetItem(`leaving_timestamp_${state.sessionId}`, Date.now().toString());
        } catch (e) {
            console.warn('LocalStorage set error:', e);
        }
    }

    // 内部ヘルパー：WebSocketの再接続タイマーをクリア
    _clearWsTimers() {
        if (wsManager?.connectionInterval) {
            clearInterval(wsManager.connectionInterval);
            wsManager.connectionInterval = null;
        }
    }

    // 内部ヘルパー：WebSocketハンドラの解除
    _resetWebSocketHandlers() {
        if (wsManager?.websocket) {
            wsManager.websocket.onclose = null;
            wsManager.websocket.onerror = null;
            wsManager.websocket.onopen = null;
            wsManager.websocket.onmessage = null;
        }
    }

    // 内部ヘルパー：WebSocketを安全にクローズ
    _closeWebSocketIfAny(reason = 'user_leave') {
        if (wsManager?.websocket) {
            try {
                wsManager.websocket.close(1000, reason);
            } catch (e) {
                console.warn('WebSocket close error:', e);
            }
            wsManager.websocket = null;
        }
    }

    // 内部ヘルパー：状態クリア（安全）
    _safeStateClear() {
        try {
            state.clear();
        } catch (error) {
            console.warn('状態クリアエラー:', error);
        }
    }

    // 内部ヘルパー：チャットクリーンアップ（安全）
    _safeChatCleanup() {
        if (window.chatManager) {
            try {
                chatManager.cleanup();
            } catch (error) {
                console.warn('チャットクリーンアップエラー:', error);
            }
        }
    }

    // 内部ヘルパー：UIクリーンアップ（安全）
    _safeUiCleanup() {
        try {
            ui.cleanup();
        } catch (error) {
            console.warn('UIクリーンアップエラー:', error);
        }
    }

    handleExpired(reason = 'expired') {
        // 多重実行防止フラグ
        if (this._expiredHandled) {
            return;
        }
        this._expiredHandled = true;

        state.sessionExpired = true;
        
        // 位置共有停止（通知なし）
        if (state.isSharing) {
            state.isSharing = false;
            
            if (locationManager.watchId) {
                try {
                    navigator.geolocation.clearWatch(locationManager.watchId);
                } catch (e) {
                    console.warn('clearWatch error:', e);
                }
                locationManager.watchId = null;
            }
            
            if (locationManager.locationInterval) {
                clearInterval(locationManager.locationInterval);
                locationManager.locationInterval = null;
            }
            if (locationManager.backgroundLocationUpdate) {
                clearInterval(locationManager.backgroundLocationUpdate);
                locationManager.backgroundLocationUpdate = null;
            }
        }
        
        state.clear();

        // ステータスバッジ
        if (ui?.elements?.sessionStatus) {
            if (reason === 'invalidated') {
                ui.elements.sessionStatus.innerHTML = '<span class="badge bg-secondary">無効化</span>';
            } else {
                ui.elements.sessionStatus.innerHTML = '<span class="badge bg-danger">期限切れ</span>';
            }
        }

        // 画面上のステータス行
        if (reason === 'invalidated') {
            ui.updateStatus?.('location', 'error', 'セッションは無効化されました');
        } else {
            ui.updateStatus?.('location', 'error', 'セッションが期限切れです');
        }

        // セッション期限切れの通知（1回のみ）
        if (window.notificationManager && !this._expiredNotificationSent) {
            this._expiredNotificationSent = true;
            
            notificationManager.showNotification({
                title: reason === 'invalidated' ? 'セッションが無効化されました' : 'セッションが期限切れです',
                body: '位置情報の共有が停止されました',
                type: 'warning',
                duration: 5000,
                vibrate: [200, 100, 200]
            });
        }

        // モーダル文言の差し替え
        const modalEl = document.getElementById('session-expired-modal');
        if (modalEl) {
            const header = document.getElementById('expired-modal-header');
            const content = document.getElementById('expired-modal-content');
            const icon = document.getElementById('expired-title-icon');
            const titleText = document.getElementById('expired-title-text');
            const lead = document.getElementById('expired-lead');
            const desc = document.getElementById('expired-desc');

            if (reason === 'invalidated') {
                header?.classList.remove('bg-danger', 'text-white');
                header?.classList.add('bg-secondary', 'text-white');
                content?.classList.remove('border-danger');
                content?.classList.add('border-secondary');

                if (icon) { icon.className = 'fas fa-ban me-2'; }
                if (titleText) { titleText.textContent = 'セッションは無効化されました'; }

                if (lead) {
                    lead.classList.remove('alert-warning');
                    lead.classList.add('alert-secondary');
                    lead.innerHTML = '<i class="fas fa-ban me-2" aria-hidden="true"></i> このセッションは参加者により無効化されました。';
                }

                if (desc) {
                    desc.innerHTML = '全参加者の位置情報共有を停止し、関連データのクリーンアップを実行しました。<br>必要に応じて新しいセッションを作成してください。';
                }
            } else {
                header?.classList.remove('bg-secondary');
                header?.classList.add('bg-danger', 'text-white');
                content?.classList.remove('border-secondary');
                content?.classList.add('border-danger');

                if (icon) { icon.className = 'fas fa-exclamation-triangle me-2'; }
                if (titleText) { titleText.textContent = 'セッション期限切れ'; }

                if (lead) {
                    lead.classList.remove('alert-secondary');
                    lead.classList.add('alert-warning');
                    lead.innerHTML = '<i class="fas fa-clock me-2" aria-hidden="true"></i> このセッションは期限切れになりました。';
                }
                if (desc) {
                    desc.innerHTML = '位置情報の共有が停止されました。<br>セッションに関連する位置情報データ、チャットのやり取りは自動的に消去されました。';
                }
            }

            // モーダル表示
            if (window.bootstrap?.Modal) {
                const modal = new bootstrap.Modal(modalEl);
                modal.show();
            }
        }
    }

    leave() {
        // WebSocket接続状態を確認
        const wsState = wsManager?.websocket?.readyState;
        const isWsOpen = wsState === WebSocket.OPEN;
        const isConnecting = wsManager?.isConnecting || state.isReconnecting;
        
        // セッション操作可能状態のチェック
        if (!state?.sessionReady) {
            const message = 'セッションへの接続が完了していないため、退出処理を実行できません。\n\n接続が完了するまでお待ちください。';
            
            if (window.notificationManager) {
                notificationManager.showNotification({
                    title: '退出ができません',
                    body: '接続が完了するまでお待ちください',
                    type: 'warning',
                    duration: 4000,
                    vibrate: [200, 100, 200]
                });
            }
            alert(message);
            
            const leaveBtn = document.getElementById('leave-btn');
            if (leaveBtn) {
                leaveBtn.disabled = false;
                leaveBtn.innerHTML = '<i class="fas fa-sign-out-alt"></i> 退出';
            }
            
            return;
        }
        
        // 接続が確立していない、または接続中の場合は警告を表示
        if (!isWsOpen) {
            let message = 'セッションへの接続が完了していないため、退出処理を実行できません。\n\n';
            
            if (isConnecting) {
                message += '現在接続中です。接続が完了してから退出ボタンを押してください。';
            } else if (wsState === WebSocket.CONNECTING) {
                message += '接続確立中です。しばらくお待ちください。';
            } else if (wsState === WebSocket.CLOSING || wsState === WebSocket.CLOSED) {
                message += '接続が切断されています。ページを再読み込みしてから退出してください。';
            } else {
                message += '接続が確立されていません。ページを再読み込みしてから退出してください。';
            }
            
            // 通知とアラートの両方で警告
            if (window.ui?.showNotification) {
                if (window.notificationManager) {
                    notificationManager.showNotification({
                        title: message.replace(/\n/g, ' '),
                        body: '',
                        type: 'warning',
                        duration: 4000,
                        vibrate: [200, 100, 200]
                    });
                }
            }
            alert(message);
            
            // ボタンを再度有効化
            const leaveBtn = document.getElementById('leave-btn');
            if (leaveBtn) {
                leaveBtn.disabled = false;
                leaveBtn.innerHTML = '<i class="fas fa-sign-out-alt"></i> 退出';
            }
            
            return; // 処理を中断
        }
        
        // 接続が確立している場合のみ、確認ダイアログを表示
        if (confirm('セッションから退出しますか？\n\n＜ご注意ください＞\n・再参加にはセッションURLが必要です。\n・退出後、数秒間は再参加できません。')) {

            // ボタンを無効化して多重クリックを防ぐ
            this._disableLeaveButton();

            // 退出フラグを設定 + 永続化
            this._setLeavingFlagsAndPersist();

            // WebSocket の再接続タイマーをすべてクリア
            this._clearWsTimers();

            // 位置情報共有を停止
            if (locationManager?.watchId) {
                try {
                    navigator.geolocation.clearWatch(locationManager.watchId);
                } catch (e) {
                    console.warn('clearWatch error:', e);
                }
                locationManager.watchId = null;
            }

            // 自分のマーカーを即座に削除
            if (mapManager?.markers?.[state.participantId]) {
                mapManager.removeMarker(state.participantId);
            }

            // 参加者リストから自分を即座に削除
            state.participantsData = (state.participantsData || []).filter(p => p.participant_id !== state.participantId);
            try {
                state.previousParticipantsState.delete(state.participantId);
            } catch {}
            participantManager?.updateDisplay?.();

            // WebSocket接続で退出通知を送信（この時点で必ずOPEN状態）
            const leaveData = {
                type: 'leave',
                participant_id: state.participantId,
                participant_name: state.getParticipantName?.(),
                session_id: state.sessionId,
                timestamp: new Date().toISOString(),
                final_leave: true
            };

            // 送信を試行し、成功を確認
            let sendSuccess = false;
            try {
                // 送信直前に再度接続状態を確認
                if (wsManager?.websocket?.readyState === WebSocket.OPEN) {
                    sendSuccess = wsManager.send(leaveData);
                }
            } catch (error) {
                console.warn('退出通知送信エラー:', error);
                sendSuccess = false;
            }
            
            if (sendSuccess) {
                // 送信成功 → WebSocketを閉じて画面遷移
                this._resetWebSocketHandlers();
                this._closeWebSocketIfAny('user_leave');

                // 少し待ってから画面遷移
                setTimeout(() => {
                    this.finalizeLeave();
                }, 500);
            } else {
                // 送信失敗 → ユーザーに確認
                console.warn('[Leave] Failed to send leave message');
                
                const forceLeave = confirm(
                    '退出通知の送信に失敗しました。\n\n' +
                    '他の参加者に退出が通知されない可能性があります。\n' +
                    'それでも退出しますか？'
                );
                
                if (forceLeave) {
                    // 強制退出
                    this._resetWebSocketHandlers();
                    this._closeWebSocketIfAny('user_leave');
                    this.finalizeLeave();
                } else {
                    // キャンセル → 状態を元に戻す
                    state.isLeaving = false;
                    state._leavingProcessStarted = false;
                    try {
                        localStorage.removeItem(`leaving_${state.sessionId}`);
                        localStorage.removeItem(`leaving_timestamp_${state.sessionId}`);
                    } catch {}
                    
                    const leaveBtn = document.getElementById('leave-btn');
                    if (leaveBtn) {
                        leaveBtn.disabled = false;
                        leaveBtn.innerHTML = '<i class="fas fa-sign-out-alt"></i> 退出';
                    }
                    
                    if (window.notificationManager) {
                        notificationManager.showNotification({
                            title: '退出をキャンセルしました',
                            body: '接続を確認して再度お試しください',
                            type: 'info',
                            duration: 3000
                        });
                    }
                }
            }
        } else {
            // キャンセルされた場合、ボタンを再度有効化
            const leaveBtn = document.getElementById('leave-btn');
            if (leaveBtn) {
                leaveBtn.disabled = false;
                leaveBtn.innerHTML = '<i class="fas fa-sign-out-alt"></i> 退出';
            }
        }
    }

    finalizeLeave() {

        // 退出フラグが確実に設定されていることを確認
        this._setLeavingFlagsAndPersist();

        // WebSocketを完全に無効化
        this._resetWebSocketHandlers();
        this._closeWebSocketIfAny('user_leave');

        // タイマーをクリア
        this._clearWsTimers();

        // 状態をクリア（エラーを無視）
        this._safeStateClear();

        // チャットマネージャーのクリーンアップ
        this._safeChatCleanup();

        // UIクリーンアップ
        this._safeUiCleanup();

        // ホーム画面に移動
        window.location.href = '/';
    }
}

// =============================================================================
// BackgroundManager - バックグラウンド/フォアグラウンド状態管理
// =============================================================================
class BackgroundManager {
    constructor() {
        this.backgroundStateTimeout = null;
        this.isPageUnloading = false;
        this.foregroundRestoreTimeout = null;
        this.setupVisibilityHandlers();
    }

    setupVisibilityHandlers() {
        // 可視性変更の即座検出
        document.addEventListener('visibilitychange', () => {
            const wasInBackground = state.isInBackground;
            const newBackgroundState = document.hidden;

            // 全てのタイムアウトをクリア
            if (this.backgroundStateTimeout) {
                clearTimeout(this.backgroundStateTimeout);
                this.backgroundStateTimeout = null;
            }
            if (this.foregroundRestoreTimeout) {
                clearTimeout(this.foregroundRestoreTimeout);
                this.foregroundRestoreTimeout = null;
            }

            // 即座に状態変更
            if (newBackgroundState && !wasInBackground) {
                this.handleTransition(true);
            } else if (!newBackgroundState && wasInBackground) {
                this.isPageUnloading = false; // 確実にリセット
                this.handleImmediateForegroundReturn(); // 即座復帰専用メソッド
            }
        });

        // ページフォーカス喪失（即座検出）
        window.addEventListener('blur', () => {
            if (!state.isInBackground && !this.isPageUnloading) {
                this.handleTransition(true);
            }
        });

        // ページフォーカス復帰 - 最優先処理
        window.addEventListener('focus', () => {
            if (state.isInBackground && !this.isPageUnloading) {
                this.isPageUnloading = false;
                this.handleImmediateForegroundReturn(); // 即座復帰
            }
        });

        // モバイル向け：pagehide の即座検出
        window.addEventListener('pagehide', (e) => {
            this.isPageUnloading = true;
            if (!state.isInBackground) {
                this.handleTransition(true);
            }
        });

        // モバイル向け：pageshow の復帰検出 - 最優先処理
        window.addEventListener('pageshow', (e) => {
            if (e.persisted && state.isInBackground) {
                this.isPageUnloading = false;
                this.handleImmediateForegroundReturn(); // 即座復帰
            }
        });

        // beforeunload での事前通知（即座実行）
        window.addEventListener('beforeunload', () => {
            this.isPageUnloading = true;
            if (!state.isInBackground) {
                this.handleTransition(true);
            }
        });
    }

    handleImmediateForegroundReturn() {
        // 状態を即座にフォアグラウンドに変更
        state.isInBackground = false;

        // UI を即座に更新
        ui.updateStatus?.('visibility', 'active', 'アクティブ');
        locationManager.updateLocationStatus?.();

        // WebSocket関連の即座処理
        state.backgroundReconnectAttempts = 0;
        state.reconnectAttempts = 0;

        // 既存の再接続タイマーをキャンセル
        if (wsManager?.reconnectTimer) {
            clearTimeout(wsManager.reconnectTimer);
            wsManager.reconnectTimer = null;
            console.log('[FG] Cleared pending reconnect timer');
        }

        // 接続完了後にデータを取得する関数
        const fetchLocationsWhenReady = (attempts = 0, maxAttempts = 10) => {
            if (wsManager?.websocket?.readyState === WebSocket.OPEN) {
                console.log('[FG] WebSocket ready, requesting locations');
                wsManager.send({
                    type: 'request_locations',
                    participant_id: state.participantId
                });
                this.sendImmediateForegroundUpdate();
            } else if (attempts < maxAttempts) {
                setTimeout(() => fetchLocationsWhenReady(attempts + 1, maxAttempts), 300);
            } else {
                console.warn('[FG] WebSocket not ready after max attempts');
            }
        };

        const ensureWs = () => {
            if (!wsManager?.websocket || wsManager.websocket.readyState !== WebSocket.OPEN) {
                if (wsManager?.isConnecting) wsManager.isConnecting = false;
                if (state.isReconnecting) state.isReconnecting = false;
                if (wsManager?.errorCount > 0) wsManager.errorCount = 0;

                if (wsManager?.websocket) {
                    wsManager.websocket.onopen = null;
                    wsManager.websocket.onmessage = null;
                    wsManager.websocket.onclose = null;
                    wsManager.websocket.onerror = null;
                    try { wsManager.websocket.close(); } catch(e){ console.warn(e); }
                    wsManager.websocket = null;
                }
                
                console.log('[FG] Starting immediate WebSocket reconnection');
                wsManager?.init?.();
                
                fetchLocationsWhenReady();
            } else {
                this.sendImmediateForegroundUpdate();
                wsManager.send({
                    type: 'request_locations',
                    participant_id: state.participantId
                });
            }
        };
        ensureWs();

        // 位置共有の復元処理
        if (state.isSharing && state.lastKnownPosition) {
            locationManager.sendLocationUpdate?.(state.lastKnownPosition);
        }
        
        // GPS位置情報の即座更新
        if (state.isSharing && navigator.geolocation) {
            navigator.geolocation.getCurrentPosition(
                (position) => {
                    state.lastKnownPosition = position;
                    locationManager.sendLocationUpdate?.(position);
                },
                (error) => {
                    console.warn('フォアグラウンド復帰時の位置取得エラー:', error);
                },
                { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
            );
        }

        // 画面が本当にフォーカスされている時のみ既読送信
        const safeTryRead = () => {
            try {
                if (document.visibilityState !== 'visible' || !document.hasFocus()) return;

                const modalOpen = !!(chatManager?.chatModal && 
                                    chatManager.chatModal.style.display !== 'none' && 
                                    chatManager.chatModal.classList.contains('open'));
                if (!modalOpen) return;

                const groupOpen = document.getElementById('group-chat-screen')?.classList.contains('active');
                const indivOpen = document.getElementById('individual-chat-screen')?.classList.contains('active');
                const target = chatManager?.currentChatTarget || null;

                if (groupOpen) {
                    const cont = document.getElementById('group-messages');
                    if (chatManager?.isScrolledToBottom?.(cont)) {
                        chatManager?.markAsReadImmediately?.('group');
                    }
                } else if (indivOpen && target) {
                    const cont = document.getElementById('individual-messages');
                    if (chatManager?.isScrolledToBottom?.(cont)) {
                        chatManager?.markAsReadImmediately?.('individual', target);
                    }
                }
            } catch (e) {
                console.warn('[FG-RESUME] safeTryRead failed:', e);
            }
        };

        requestAnimationFrame(() => {
            setTimeout(safeTryRead, 500);
        });
    }

    sendImmediateForegroundUpdate() {
        const statusData = {
            type: 'immediate_foreground_return', // 新しいタイプ
            participant_id: state.participantId,
            participant_name: state.getParticipantName?.(),
            is_background: false,
            has_position: !!state.lastKnownPosition,
            is_sharing: state.isSharing,
            is_mobile: wsManager?.isMobileDevice?.(),
            page_returning: true,
            immediate_transition: true,
            priority_update: true, // 最優先フラグ
            timestamp: new Date().toISOString()
        };

        const sent = wsManager?.send?.(statusData);

        // 送信失敗時の再試行
        if (!sent) {
            setTimeout(() => {
                if (wsManager?.websocket && wsManager.websocket.readyState === WebSocket.OPEN) {
                    wsManager.send(statusData);
                }
            }, 100);
        }
        
        // 最新の参加者位置情報を要求
        setTimeout(() => {
            if (wsManager?.websocket?.readyState === WebSocket.OPEN) {
                wsManager.send({
                    type: 'request_locations',
                    participant_id: state.participantId
                });
            }
        }, 150);
    }

    handleTransition(toBackground) {
        if (this.isPageUnloading && !toBackground) {
            return;
        }

        const wasInBackground = state.isInBackground;
        state.isInBackground = toBackground;

        if (toBackground) {
            ui.updateStatus?.('visibility', 'background', 'バックグラウンド');
            locationManager.updateLocationStatus?.();
            this.sendBackgroundStatusUpdate(true, this.isPageUnloading);
        } else {
            ui.updateStatus?.('visibility', 'active', 'アクティブ');
            locationManager.updateLocationStatus?.();
            state.backgroundReconnectAttempts = 0;
            state.reconnectAttempts = 0;  // ★ 追加

            // ★ 既存の再接続タイマーをキャンセル
            if (wsManager?.reconnectTimer) {
                clearTimeout(wsManager.reconnectTimer);
                wsManager.reconnectTimer = null;
            }

            if (!wsManager?.websocket || wsManager.websocket.readyState !== WebSocket.OPEN) {
                wsManager?.init?.();
            } else {
                this.sendBackgroundStatusUpdate(false, false);
            }

            // 共有状態の自動復元
            const savedState = state.load?.();
            if (savedState && savedState.isSharing && !state.isSharing && !state.sessionExpired) {
                setTimeout(() => {
                    locationManager.startSharing?.({ isRestore: true });
                }, 1000);
            }
        }
    }

    sendBackgroundStatusUpdate(isBackground, isPageUnloading = false) {
        const statusData = {
            type: 'background_status_update',
            participant_id: state.participantId,
            participant_name: state.getParticipantName?.(),
            is_background: isBackground,
            has_position: !!state.lastKnownPosition,
            is_sharing: state.isSharing,
            is_mobile: wsManager?.isMobileDevice?.(),
            page_unloading: isPageUnloading,
            maintain_active: isPageUnloading,
            timestamp: new Date().toISOString(),
            immediate_transition: true
        };

        const sent = wsManager?.send?.(statusData);

        // sendBeacon を使用した確実な送信（ページ閉じ時）
        if (isPageUnloading && navigator.sendBeacon) {
            try {
                const beaconData = new Blob([JSON.stringify({
                    session_id: state.sessionId,
                    participant_id: state.participantId,
                    action: 'background_transition',
                    timestamp: new Date().toISOString(),
                    immediate: true
                })], {
                    type: 'application/json'
                });

                navigator.sendBeacon('/api/background-status/', beaconData);
            } catch (error) {
                console.warn('sendBeacon failed:', error);
            }
        }
    }
}


// =============================================================================
// EventHandlerManager - イベントハンドラ管理
// =============================================================================
class EventHandlerManager {
    constructor() {
        this.setupEventListeners();
    }

    // ============================================================
    // 初期化・イベント設定
    // ============================================================

    /**
     * 安全にイベントを付与
     * @private
     */
    _on(el, type, handler, options) {
        if (!el) return;
        ui.addEventListener ? ui.addEventListener(el, type, handler, options) : el.addEventListener(type, handler, options);
    }

    setupEventListeners() {
        // 共有ボタン
        if (ui.elements.toggleSharing) {
            this._on(ui.elements.toggleSharing, 'click', () => {
                if (state.isSharing) {
                    locationManager.stopSharing();
                } else {
                    const modal = new bootstrap.Modal(document.getElementById('permission-modal'));
                    modal.show();
                }
            });
        }

        // 参加者追加ボタン
        const shareFromParticipantsBtn = document.getElementById('share-from-participants');
        if (shareFromParticipantsBtn) {
            this._on(shareFromParticipantsBtn, 'click', () => {
                this.showShareOptions();
            });
        }

        // ビューリセットボタン
        const resetViewBtn = document.getElementById('reset-view');
        if (resetViewBtn) {
            this._on(resetViewBtn, 'click', () => mapManager.resetAutoFit());
        }

        // セッション退出ボタン
        const leaveSessionBtn = document.getElementById('leave-session');
        if (leaveSessionBtn) {
            this._on(leaveSessionBtn, 'click', () => sessionManager.leave());
        }

        // 位置情報許可ボタン
        const requestLocationBtn = document.getElementById('request-location');
        if (requestLocationBtn) {
            this._on(requestLocationBtn, 'click', () => {
                const modal = bootstrap.Modal.getInstance(document.getElementById('permission-modal'));
                if (modal) modal.hide();
                locationManager.startSharing();
            });
        }

        // 名前変更リスナー
        this.setupNameChangeListener();
    }

    // ============================================================
    // 共有オプションモーダル
    // ============================================================

    showShareOptions() {
        // 既存のモーダルがあれば削除
        this._cleanupExistingShareModal();

        const shareUrl = this._getShareUrl();

        // モーダルを作成・表示
        const modalDiv = this._createShareModalElement(shareUrl);
        document.body.appendChild(modalDiv);

        // QRコードを生成
        setTimeout(() => {
            const qrUrl = this._getQRShareUrl(shareUrl);
            this._generateModalQRCode(qrUrl);
        }, 100);

        // イベントリスナーを設定
        this._setupShareModalEventListeners(shareUrl);

        // カウントダウン更新
        const countdownInterval = this._setupModalCountdown();

        // モーダルを表示
        const modal = new bootstrap.Modal(modalDiv);
        modal.show();

        // モーダルが閉じられたらクリーンアップ
        modalDiv.addEventListener('hidden.bs.modal', () => {
            clearInterval(countdownInterval);
            setTimeout(() => modalDiv.remove(), 300);
        });
    }

    /**
     * 既存の共有モーダルを削除
     * @private
     */
    _cleanupExistingShareModal() {
        const existingModal = document.getElementById('share-options-modal');
        if (existingModal) {
            const bsModal = bootstrap.Modal.getInstance(existingModal);
            if (bsModal) bsModal.dispose();
            existingModal.remove();
        }
    }

    /**
     * 共有URLを生成
     * @private
     */
    _getShareUrl() {
        const currentUrl = window.location.href;
        const currentParams = new URLSearchParams(window.location.search);

        const hasAllParams =
            currentParams.get('openExternalBrowser') === '1' &&
            currentParams.get('utm_source') === 'share' &&
            currentParams.get('utm_medium') === 'share' &&
            currentParams.get('utm_campaign') === 'location_share';

        if (hasAllParams) return currentUrl;

        let baseUrl = window.djangoData?.shareUrl || window.location.origin + window.location.pathname;
        if (!baseUrl) {
            console.error('共有URLが取得できません');
            return currentUrl;
        }

        if (!baseUrl.endsWith('/')) baseUrl = baseUrl + '/';

        const url = new URL(baseUrl);
        url.search = '';

        const params = new URLSearchParams();
        params.set('openExternalBrowser', '1');
        params.set('utm_source', 'share');
        params.set('utm_medium', 'share');
        params.set('utm_campaign', 'location_share');
        url.search = params.toString();

        return url.href;
    }

    /**
     * QR用URLを生成（utm_medium=qr）
     * @private
     */
    _getQRShareUrl(baseUrl) {
        try {
            const url = new URL(baseUrl);
            const params = new URLSearchParams(url.search);
            
            params.set('utm_medium', 'qr');
            if (!params.has('openExternalBrowser')) params.set('openExternalBrowser', '1');
            if (!params.has('utm_source')) params.set('utm_source', 'share');
            if (!params.has('utm_campaign')) params.set('utm_campaign', 'location_share');
            
            url.search = params.toString();
            return url.href;
        } catch (error) {
            console.warn('QR URL generation failed:', error);
            return baseUrl;
        }
    }

    /**
     * 共有モーダルのHTML要素を作成
     * @private
     */
    _createShareModalElement(shareUrl) {
        const modalDiv = document.createElement('div');
        modalDiv.className = 'modal fade';
        modalDiv.id = 'share-options-modal';
        modalDiv.setAttribute('tabindex', '-1');
        modalDiv.style.zIndex = '10001';
        modalDiv.innerHTML = `
        <div class="modal-dialog modal-dialog-centered">
            <div class="modal-content">
                <div class="modal-header bg-success text-white">
                    <h5 class="modal-title">
                        <i class="fas fa-user-plus"></i> 参加者を追加
                    </h5>
                    <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal"></button>
                </div>
                <div class="modal-body">
                    <p class="mb-3">以下の方法で新しい参加者を招待できます：</p>
                    
                    <!-- URL共有 -->
                    <div class="share-option mb-3">
                        <label class="form-label fw-bold">
                            <i class="fas fa-link"></i> 共有URL
                        </label>
                        <div class="input-group">
                            <input type="text" class="form-control" id="share-url-copy" 
                                   value="${shareUrl}" readonly>
                            <button class="btn btn-outline-secondary" type="button" 
                                    id="copy-url-btn" title="URLをコピー">
                                <i class="fas fa-copy"></i>
                            </button>
                        </div>
                        <small class="text-muted">URLをコピーして共有してください</small>
                    </div>
                    
                    <!-- QRコード表示 -->
                    <div class="share-option mb-3 text-center">
                        <label class="form-label fw-bold d-block">
                            <i class="fas fa-qrcode"></i> QRコード
                        </label>
                        <div id="modal-qr-code" class="d-inline-block"></div>
                        <div class="mt-2">
                            <small class="text-muted">QRコードをスキャンして参加</small>
                        </div>
                    </div>
                    
                    <!-- 共有ボタン -->
                    <div class="d-grid gap-2">
                        <button class="btn btn-primary" id="share-via-apps">
                            <i class="fas fa-share-alt"></i> アプリで共有
                        </button>
                    </div>
                    
                    <!-- セッション情報 -->
                    <div class="alert alert-info mt-3 mb-0">
                        <small>
                            <i class="fas fa-info-circle"></i> 
                            残り時間: <span id="modal-countdown">${document.getElementById('countdown')?.textContent || ''}</span><br>
                            現在の参加者数: ${state.participantsData.length}人
                        </small>
                    </div>
                </div>
            </div>
        </div>
        `;
        return modalDiv;
    }

    /**
     * 共有モーダルのイベントリスナーを設定
     * @private
     */
    _setupShareModalEventListeners(shareUrl) {
        // URLコピーボタン
        const copyBtn = document.getElementById('copy-url-btn');
        if (copyBtn) {
            copyBtn.addEventListener('click', () => this._handleCopyUrl());
        }

        // アプリで共有ボタン
        const shareBtn = document.getElementById('share-via-apps');
        if (shareBtn) {
            shareBtn.addEventListener('click', () => this._handleShareViaApps(shareUrl));
        }
    }

    /**
     * URLコピー処理
     * @private
     */
    async _handleCopyUrl() {
        const urlInput = document.getElementById('share-url-copy');
        const copyBtn = document.getElementById('copy-url-btn');
        if (!urlInput || !copyBtn) return;

        urlInput.select();

        try {
            if (navigator.clipboard && window.isSecureContext) {
                await navigator.clipboard.writeText(urlInput.value);
            } else {
                // フォールバック
                const textArea = document.createElement('textarea');
                textArea.value = urlInput.value;
                textArea.setAttribute('readonly', '');
                textArea.style.position = 'fixed';
                textArea.style.left = '-999999px';
                document.body.appendChild(textArea);
                textArea.select();
                document.execCommand('copy');
                document.body.removeChild(textArea);
            }

            copyBtn.innerHTML = '<i class="fas fa-check"></i>';
            copyBtn.classList.remove('btn-outline-secondary');
            copyBtn.classList.add('btn-success');

            setTimeout(() => {
                copyBtn.innerHTML = '<i class="fas fa-copy"></i>';
                copyBtn.classList.remove('btn-success');
                copyBtn.classList.add('btn-outline-secondary');
            }, 2000);

            if (window.notificationManager) {
                notificationManager.showNotification({
                    title: 'URLをコピーしました',
                    body: '',
                    type: 'success',
                    duration: 4000,
                    vibrate: [200, 100, 200]
                });
            }
        } catch (err) {
            if (window.notificationManager) {
                notificationManager.showNotification({
                    title: 'コピーに失敗しました',
                    body: '',
                    type: 'error',
                    duration: 4000,
                    vibrate: [200, 100, 200]
                });
            }
        }
    }

    /**
     * アプリ共有処理
     * @private
     */
    _handleShareViaApps(shareUrl) {
        if (navigator.share && typeof navigator.share === 'function') {
            navigator.share({
                title: '位置情報共有',
                text: '   位置情報をシェアします！\n※このページを開いている間だけ位置情報を送信します。\n「共有開始」ボタンを押すまで位置情報を送信しません。',
                url: shareUrl
            }).catch(error => {
                if (error.name !== 'AbortError') {
                    console.error('Share error:', error);
                    this._copyUrlFallback(shareUrl);
                }
            });
        } else {
            this._copyUrlFallback(shareUrl);
        }
    }

    /**
     * URLコピーのフォールバック
     * @private
     */
    _copyUrlFallback(url) {
        navigator.clipboard.writeText(url)
            .then(() => {
                if (window.notificationManager) {
                    notificationManager.showNotification({
                        title: 'URLをクリップボードにコピーしました',
                        body: '',
                        type: 'success',
                        duration: 4000,
                        vibrate: [200, 100, 200]
                    });
                }
            })
            .catch(() => {
                if (window.notificationManager) {
                    notificationManager.showNotification({
                        title: '共有に失敗しました。URLを手動でコピーしてください。',
                        body: '',
                        type: 'warning',
                        duration: 4000,
                        vibrate: [200, 100, 200]
                    });
                }
            });
    }

    /**
     * QRコードを生成
     * @private
     */
    _generateModalQRCode(shareUrl) {
        const qrContainer = document.getElementById('modal-qr-code');
        if (!qrContainer) return;

        const size = 180;
        const encoded = encodeURIComponent(shareUrl);
        const qrServerUrl = `https://api.qrserver.com/v1/create-qr-code/?size=${size}x${size}&data=${encoded}&format=png&margin=10`;

        qrContainer.innerHTML = '';
        const img = document.createElement('img');
        img.src = qrServerUrl;
        img.alt = 'QRコード';
        img.width = size;
        img.height = size;
        img.loading = 'lazy';
        img.style.border = '2px solid #dee2e6';
        img.style.borderRadius = '8px';
        img.style.padding = '8px';
        img.style.backgroundColor = 'white';

        img.onerror = function() {
            qrContainer.innerHTML = `
                <div class="text-center p-3 border rounded" style="width: ${size}px; height: ${size}px; display: inline-flex; flex-direction: column; justify-content: center; align-items: center;">
                    <i class="fas fa-qrcode fa-2x text-muted mb-2"></i>
                    <small class="text-muted">QRコード生成失敗</small>
                </div>
            `;
        };

        qrContainer.appendChild(img);
    }

    /**
     * モーダルのカウントダウンを更新
     * @private
     * @returns {number} インターバルID
     */
    _setupModalCountdown() {
        const updateModalCountdown = () => {
            const countdownEl = document.getElementById('modal-countdown');
            const mainCountdown = document.getElementById('countdown');
            if (countdownEl && mainCountdown) {
                countdownEl.textContent = mainCountdown.textContent;
            }
        };

        return setInterval(() => {
            if (!document.getElementById('share-options-modal')) return;
            updateModalCountdown();
        }, 1000);
    }

    // ============================================================
    // 名前変更処理
    // ============================================================

    setupNameChangeListener() {
        if (!ui.elements.participantName) return;

        let nameUpdateTimeout;
        let nameValidationTimeout;

        this._on(ui.elements.participantName, 'input', function() {
            let newName = this.value.trim();
            if (newName.length > 30) {
                newName = newName.substring(0, 30);
                this.value = newName;
            }

            // リアルタイム重複チェック
            clearTimeout(nameValidationTimeout);
            nameValidationTimeout = setTimeout(() => {
                eventHandlerManager.validateNameDuplicate(newName, this);
            }, 300);

            // 自分のマーカー即座更新
            if (mapManager.markers[state.participantId]) {
                const color = mapManager.getParticipantColor(state.participantId);
                const customIcon = mapManager.createCustomMarker(
                    newName || `参加者${state.participantId.substring(0, 4)}`,
                    color,
                    state.isInBackground
                );
                mapManager.markers[state.participantId].setIcon(customIcon);
            }

            state.save();

            clearTimeout(nameUpdateTimeout);
            nameUpdateTimeout = setTimeout(() => {
                eventHandlerManager.sendNameUpdateIfValid(newName);
            }, 800);
        });

        // フォーカス離脱時の最終チェック
        this._on(ui.elements.participantName, 'blur', function() {
            const finalName = this.value.trim();
            if (finalName) {
                eventHandlerManager.validateAndUpdateName(finalName, this);
            }
        });
    }

    // ============================================================
    // 名前重複バリデーション
    // ============================================================

    validateNameDuplicate(newName, inputElement) {
        if (!newName) {
            this.clearNameValidation(inputElement);
            return;
        }

        const normalizedNewName = newName.toLowerCase();
        const isDuplicate = state.participantsData.some(participant => {
            const participantName = (participant.participant_name || '').trim().toLowerCase();
            return participant.participant_id !== state.participantId &&
                participantName === normalizedNewName &&
                participant.is_online;
        });

        if (isDuplicate) {
            this.showNameDuplicateWarning(inputElement, newName);
        } else {
            this.clearNameValidation(inputElement);
        }
    }

    showNameDuplicateWarning(inputElement, duplicateName) {
        this.clearNameValidation(inputElement);
        inputElement.classList.add('is-invalid');

        const warningDiv = document.createElement('div');
        warningDiv.className = 'invalid-feedback name-duplicate-warning';
        warningDiv.innerHTML = `
            <i class="fas fa-exclamation-triangle"></i> 
            「${duplicateName.substring(0, 20)}」は既に使用されています
        `;

        inputElement.parentNode.insertBefore(warningDiv, inputElement.nextSibling);

        if (window.notificationManager) {
            notificationManager.showNotification({
                title: `名前「${duplicateName.substring(0, 20)}」は既に使用されています`,
                body: '',
                type: 'warning',
                duration: 4000,
                vibrate: [200, 100, 200]
            });
        }
    }

    clearNameValidation(inputElement) {
        inputElement.classList.remove('is-invalid', 'is-valid');
        const existingWarning = inputElement.parentNode.querySelector('.name-duplicate-warning');
        if (existingWarning) existingWarning.remove();
    }

    // ============================================================
    // 名前更新送信
    // ============================================================

    sendNameUpdateIfValid(newName) {
        if (!newName) return;

        const normalizedNewName = newName.toLowerCase();
        const isDuplicate = state.participantsData.some(participant => {
            const participantName = (participant.participant_name || '').trim().toLowerCase();
            return participant.participant_id !== state.participantId &&
                participantName === normalizedNewName &&
                participant.is_online;
        });

        if (isDuplicate) {
            if (ui.elements.participantName) {
                this.showNameDuplicateWarning(ui.elements.participantName, newName);
            }
            return;
        }

        const nameUpdateData = {
            type: 'name_update',
            participant_id: state.participantId,
            participant_name: newName,
            check_duplicate: true,
            cleanup_old_offline: true,
            timestamp: new Date().toISOString()
        };

        const sent = wsManager.send(nameUpdateData);
        if (sent) {
            this._cleanupLocalOldOfflineParticipants(newName);

            if (ui.elements.participantName) {
                ui.elements.participantName.classList.remove('is-invalid');
                ui.elements.participantName.classList.add('is-valid');

                setTimeout(() => {
                    if (ui.elements.participantName) {
                        ui.elements.participantName.classList.remove('is-valid');
                    }
                }, 2000);
            }
        }
    }

    /**
     * ローカルの古いオフライン参加者を削除
     * @private
     */
    _cleanupLocalOldOfflineParticipants(newName) {
        const normalizedNewName = newName.toLowerCase();

        state.participantsData = state.participantsData.filter(participant => {
            const participantName = (participant.participant_name || '').trim().toLowerCase();

            if (participant.participant_id !== state.participantId &&
                participantName === normalizedNewName &&
                !participant.is_online) {
                if (mapManager.markers[participant.participant_id]) {
                    mapManager.removeMarker(participant.participant_id);
                }
                return false;
            }
            return true;
        });

        participantManager.updateDisplay();
    }

    validateAndUpdateName(finalName, inputElement) {
        const normalizedFinalName = finalName.toLowerCase();

        const isDuplicate = state.participantsData.some(participant => {
            const participantName = (participant.participant_name || '').trim().toLowerCase();
            return participant.participant_id !== state.participantId &&
                participantName === normalizedFinalName &&
                participant.is_online;
        });

        if (isDuplicate) {
            const suggestedName = this._generateUniqueName(finalName);

            const confirmChange = confirm(
                `「${finalName}」は既に使用されています。\n` +
                `「${suggestedName}」に変更しますか？\n\n` +
                `キャンセルすると元の名前に戻ります。`
            );

            if (confirmChange) {
                inputElement.value = suggestedName;
                this.sendNameUpdateIfValid(suggestedName);
                if (window.notificationManager) {
                    notificationManager.showNotification({
                        title: `名前を「${suggestedName}」に変更しました`,
                        body: '',
                        type: 'success',
                        duration: 4000,
                        vibrate: [200, 100, 200]
                    });
                }
            } else {
                const currentName = state.participantsData.find(p => p.participant_id === state.participantId)?.participant_name || '';
                inputElement.value = currentName;
                this.clearNameValidation(inputElement);
            }
        } else {
            this.sendNameUpdateIfValid(finalName);
        }
    }

    /**
     * 一意な名前を生成
     * @private
     */
    _generateUniqueName(baseName) {
        let counter = 1;
        let suggestedName = `${baseName}${counter}`;

        while (counter < 100) {
            const normalizedSuggested = suggestedName.toLowerCase();
            const exists = state.participantsData.some(participant => {
                const participantName = (participant.participant_name || '').trim().toLowerCase();
                return participant.participant_id !== state.participantId &&
                    participantName === normalizedSuggested &&
                    participant.is_online;
            });

            if (!exists) return suggestedName.substring(0, 30);

            counter++;
            suggestedName = `${baseName}${counter}`;
        }

        const randomSuffix = Math.floor(Math.random() * 1000);
        return `${baseName}${randomSuffix}`.substring(0, 30);
    }
}

// =============================================================================
// LocationSharingApp - メインアプリケーションクラス
// =============================================================================
class LocationSharingApp {
    // -------------------------------------------------------------------------
    // コンストラクタ・初期化
    // -------------------------------------------------------------------------
    constructor() {
        this.initializeComponents();
        this.setupPeriodicTasks();
        this.setupPageUnloadHandler();
    }

    // 内部ヘルパー：WebSocketを完全リセット
    _resetWebSocketFully(contextLabel = 'reset') {
        if (!wsManager) return;

        // 古いWebSocketを確実にクリーンアップ
        if (wsManager.websocket) {
            wsManager.websocket.onopen = null;
            wsManager.websocket.onmessage = null;
            wsManager.websocket.onclose = null;
            wsManager.websocket.onerror = null;
            try {
                wsManager.websocket.close();
            } catch (e) {
                console.warn(`WebSocket close error during ${contextLabel}:`, e);
            }
            wsManager.websocket = null;
        }

        // 接続関連のフラグを全てリセット
        wsManager.errorCount = 0;
        wsManager.isConnecting = false;
        state.isReconnecting = false;

        // インターバルタイマーもクリア
        if (wsManager.connectionInterval) {
            clearInterval(wsManager.connectionInterval);
            wsManager.connectionInterval = null;
        }
    }

    initializeComponents() {
        // グローバルインスタンスを作成
        window.state = new LocationSharingState();
        window.ui = new UIManager();
        window.wsManager = new WebSocketManager();
        window.messageHandler = new MessageHandler();
        window.locationManager = new LocationManager();
        window.mapManager = new MapManager();
        window.participantManager = new ParticipantManager();
        window.sessionManager = new SessionManager();
        window.backgroundManager = new BackgroundManager();
        window.eventHandlerManager = new EventHandlerManager();
        window.notificationManager = new NotificationManager();
        window.chatManager = new ChatManager();

        // 短縮参照を作成
        window.state = state;
        window.ui = ui;
        window.wsManager = wsManager;
        window.messageHandler = messageHandler;
        window.locationManager = locationManager;
        window.mapManager = mapManager;
        window.participantManager = participantManager;
        window.sessionManager = sessionManager;
        window.backgroundManager = backgroundManager;
        window.notificationManager = notificationManager;
        
        // リンクプレビュー用スタイルを注入
        LinkPreviewHelper.injectStyles();
    }

    async init() {

        // 退出フラグをチェック
        const leavingFlag = state._safeLocalStorageGetItem(`leaving_${state.sessionId}`);
        const leavingTimestamp = state._safeLocalStorageGetItem(`leaving_timestamp_${state.sessionId}`);

        if (leavingFlag === 'true' && leavingTimestamp) {
            const elapsed = Date.now() - parseInt(leavingTimestamp);
            if (elapsed < 10000) {
                state._safeLocalStorageRemoveItem(`leaving_${state.sessionId}`);
                state._safeLocalStorageRemoveItem(`leaving_timestamp_${state.sessionId}`);
                window.location.href = '/';
                return;
            } else {
                state._safeLocalStorageRemoveItem(`leaving_${state.sessionId}`);
                state._safeLocalStorageRemoveItem(`leaving_timestamp_${state.sessionId}`);
            }
        }

        // マップを初期化
        mapManager.init();

        // 保存された状態を復元
        this.restoreSessionState();

        // 参加者リストを初期状態に設定
        if (ui.elements.participantsList) {
            ui.elements.participantsList.innerHTML = `
                <div class="text-center text-muted" style="min-height: 60px; display: flex; align-items: center; justify-content: center;">
                    <div>
                        <div class="spinner-border spinner-border-sm me-2" role="status">
                            <span class="visually-hidden">Loading...</span>
                        </div>
                        参加者情報を読み込み中...
                    </div>
                </div>
            `;
        }

        // WebSocket接続を開始（即座に）
        showConnectionLoading();
        wsManager.init();

        // 初期ステータス更新
        ui.updateCountdown();
        ui.updateStatus('visibility', 'active', 'アクティブ');
        
        // ★ 接続状態の定期チェック（3秒ごと）
        this._connectionCheckInterval = setInterval(() => {
            if (state.isLeaving || state.sessionExpired) {
                clearInterval(this._connectionCheckInterval);
                return;
            }
            
            // フォアグラウンドで接続が切れていれば再接続
            if (!document.hidden && wsManager) {
                if (!wsManager.websocket || wsManager.websocket.readyState !== WebSocket.OPEN) {
                    if (!wsManager.isConnecting && !state.isReconnecting) {
                        console.log('[CHECK] 接続切断を検出、再接続を開始');
                        wsManager.init();
                    }
                }
            }
        }, 3000);
        
        // ★ タッチ/クリックで接続確認（モバイル対策）
        let lastInteractionCheck = 0;
        const checkConnectionOnInteraction = () => {
            const now = Date.now();
            if (now - lastInteractionCheck < 2000) return; // 2秒間隔
            lastInteractionCheck = now;
            
            if (!document.hidden && wsManager) {
                if (!wsManager.websocket || wsManager.websocket.readyState !== WebSocket.OPEN) {
                    console.log('[TOUCH] 接続切断を検出、再接続を開始');
                    wsManager.isConnecting = false;
                    state.isReconnecting = false;
                    wsManager.init();
                } else if (state.participantsData?.length === 0 || 
                           ui?.elements?.participantsList?.innerHTML?.includes('読み込み中')) {
                    // 接続はあるがデータがない場合、再リクエスト
                    console.log('[TOUCH] データ未取得を検出、リクエスト送信');
                    wsManager.send({
                        type: 'request_locations',
                        participant_id: state.participantId
                    });
                }
            }
        };
        
        document.addEventListener('touchstart', checkConnectionOnInteraction, { passive: true });
        document.addEventListener('click', checkConnectionOnInteraction, { passive: true });
    }

    // -------------------------------------------------------------------------
    // セッション状態復元
    // -------------------------------------------------------------------------
    restoreSessionState() {
        const savedState = state.load();
        if (!savedState) return;

        // 名前の復元
        if (savedState.participantName && ui.elements.participantName) {
            ui.elements.participantName.value = savedState.participantName;
        }

        // 位置情報の復元
        if (savedState.lastPosition) {
            state.lastKnownPosition = {
                coords: {
                    latitude: savedState.lastPosition.latitude,
                    longitude: savedState.lastPosition.longitude,
                    accuracy: savedState.lastPosition.accuracy
                },
                timestamp: savedState.lastPosition.timestamp
            };
        }

        // 共有状態の復元
        if (savedState.isSharing) {
            const timeSinceSharing = Date.now() - (savedState.savedAt || 0);
            if (timeSinceSharing < CONFIG.POSITION_CACHE_DURATION) {
                setTimeout(() => {
                    if (!state.isSharing && !state.sessionExpired) {
                        if (window.notificationManager) {
                            notificationManager.showNotification({
                                title: '共有状態を復元しました',
                                body: '前回の共有状態から再開します',
                                type: 'info',
                                duration: 4000,
                                vibrate: [200, 100, 200]
                            });
                        }
                        locationManager.startSharing({ isRestore: true });
                    }
                }, 1500);
            } else {
                state.clear();
            }
        }
    }

    // -------------------------------------------------------------------------
    // 定期タスク・ページアンロード処理
    // -------------------------------------------------------------------------
    setupPeriodicTasks() {
        // カウントダウン更新
        setInterval(() => ui.updateCountdown(), 1000);

        // 参加者表示更新
        setInterval(() => participantManager.updateDisplay(), CONFIG.PARTICIPANTS_UPDATE);

        // 定期的な状態保存
        setInterval(() => {
            if (state.isSharing) {
                state.save();
            }
        }, 30000);
    }

    // === アプリケーション初期化と制御 - setupPageUnloadHandler メソッドの修正 ===
    setupPageUnloadHandler() {
        // ページ表示時の処理
        window.addEventListener('pageshow', (e) => {
            // ページキャッシュから復帰した場合
            if (e.persisted) {

                // WebSocket関連のフラグと状態を完全リセット
                if (wsManager) {
                    this._resetWebSocketFully('pageshow');

                    // 少し待ってから新規接続を開始
                    setTimeout(() => {
                        if (!state.isLeaving && !state.sessionExpired) {
                            wsManager.init();
                        }
                    }, 500);
                }
            }
        });

        // visibilitychange イベントでも同様の処理を追加
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden && wsManager) {
                // ページが表示状態になった時
                if ((!wsManager.websocket || wsManager.websocket.readyState !== WebSocket.OPEN) &&
                    wsManager.isConnecting) {
                    // 接続中フラグが残っている場合はリセット
                    wsManager.isConnecting = false;
                    state.isReconnecting = false;

                    // エラーカウントもリセット
                    wsManager.errorCount = 0;

                    // ★ 即座に再接続を試行（遅延を削除）
                    if (!state.isLeaving && !state.sessionExpired) {
                        wsManager.init();
                    }
                }
            }
        });

        // 既存のbeforeunload処理はそのまま
        window.addEventListener('beforeunload', (e) => {
            // WebSocket接続を適切に閉じる
            if (wsManager.websocket && wsManager.websocket.readyState === WebSocket.OPEN) {
                try {
                    wsManager.websocket.close(1000, 'page_unload');
                } catch (error) {
                    console.warn('WebSocket close error:', error);
                }
            }

            // チャットマネージャーのクリーンアップ
            if (window.chatManager) {
                chatManager.cleanup();
            }

            // クリーンアップ
            ui.cleanup();
        });

        // unload でも念のため処理
        window.addEventListener('unload', () => {
            if (wsManager.websocket) {
                try {
                    wsManager.websocket.close(1000, 'page_unload');
                } catch (error) {
                    console.warn('Final WebSocket close error:', error);
                }
            }
        });

        // pagehide - モバイルやタブ切り替え対応
        window.addEventListener('pagehide', (e) => {
            if (wsManager.websocket && wsManager.websocket.readyState === WebSocket.OPEN) {
                try {
                    wsManager.websocket.close(1000, 'page_unload');
                } catch (error) {
                    console.warn('Pagehide WebSocket close error:', error);
                }
            }
        });
    }
}

// =============================================================================
// ユーティリティ関数
// =============================================================================
function requestLocation() {
    const modal = bootstrap.Modal.getInstance(document.getElementById('permission-modal'));
    if (modal) modal.hide();
    locationManager.startSharing();
}

// データ整合性とセキュリティ
function validateData() {
    const data = window.djangoData;

    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

    if (!uuidRegex.test(data.sessionId)) {
        console.error('Invalid session ID format');
        window.location.href = '/';
        return false;
    }

    if (!uuidRegex.test(data.participantId)) {
        console.error('Invalid participant ID format');
        window.location.href = '/';
        return false;
    }

    const expiresDate = new Date(data.expiresAt);
    if (isNaN(expiresDate.getTime())) {
        console.error('Invalid expires date format');
        window.location.href = '/';
        return false;
    }

    if (expiresDate <= new Date()) {
        console.warn('Session already expired');
        const modal = document.getElementById('session-expired-modal');
        if (modal) {
            const bsModal = new bootstrap.Modal(modal);
            bsModal.show();
        }
        return false;
    }

    return true;
}

// 接続ローディングインジケーター
function showConnectionLoading(message = '接続中...') {
    // 既存のインジケータがあれば削除
    hideConnectionLoading();
    
    const mapContainer = document.getElementById('map');
    if (!mapContainer) return;
    
    const indicator = document.createElement('div');
    indicator.id = 'connection-loading-indicator';
    indicator.innerHTML = `
        <div class="spinner-border spinner-border-sm text-primary" role="status">
            <span class="visually-hidden">Loading...</span>
        </div>
        <span class="ms-2">${message}</span>
    `;
    indicator.style.cssText = `
        position: absolute;
        top: 10px;
        left: 50%;
        transform: translateX(-50%);
        background: rgba(255, 255, 255, 0.95);
        padding: 8px 16px;
        border-radius: 20px;
        box-shadow: 0 2px 8px rgba(0,0,0,0.15);
        z-index: 1000;
        display: flex;
        align-items: center;
        font-size: 13px;
        color: #333;
        pointer-events: none;
    `;
    mapContainer.appendChild(indicator);
}

function hideConnectionLoading() {
    const indicator = document.getElementById('connection-loading-indicator');
    if (indicator) {
        indicator.remove();
    }
}

// =============================================================================
// アプリケーション開始
// =============================================================================
document.addEventListener('DOMContentLoaded', function() {
    // データ整合性チェック
    if (!validateData()) {
        return;
    }

    // Google Maps APIが読み込まれてからアプリケーションを初期化
    onGoogleMapsReady(() => {
        console.log('Google Maps API ready, initializing application...');
        
        // アプリケーションを初期化して開始
        const app = new LocationSharingApp();
        app.init().catch(error => {
            console.error('アプリケーション初期化エラー:', error);
            if (window.notificationManager) {
                notificationManager.showNotification({
                    title: 'アプリケーションの初期化に失敗しました',
                    body: '',
                    type: 'error',
                    duration: 4000,
                    vibrate: [200, 100, 200]
                });
            }
        });
    });
    
    // セッション無効化ボタン押下後
    const btn = document.getElementById("invalidate-session");
    if (btn) {
        btn.addEventListener("click", async () => {
            // WebSocket接続チェック
            if (!wsManager?.checkConnectionForAction?.('セッション無効化', true)) {
                return;
            }
            
            // セッション操作可能状態のチェック
            if (!state?.sessionReady) {
                if (window.notificationManager) {
                    notificationManager.showNotification({
                        title: 'セッション無効化ができません',
                        body: '接続が完了するまでお待ちください',
                        type: 'warning',
                        duration: 3000,
                        vibrate: [100]
                    });
                }
                return;
            }

            if (!confirm("このセッションを無効化しますか?\n全員の共有が即時停止されます。")) return;
            
            // 二重クリック防止
            if (btn.dataset.processing === 'true') return;
            btn.dataset.processing = 'true';
            btn.disabled = true;
            btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> 無効化中...';

            try {
                const res = await fetch(`/api/session/${window.djangoData.sessionId}/invalidate/`, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "X-CSRFToken": window.djangoData?.csrfToken || "",
                    },
                    body: JSON.stringify({ participant_id: window.djangoData.participantId })
                });
                
                // レスポンスステータスチェックを追加
                if (!res.ok) {
                    throw new Error(`HTTP error! status: ${res.status}`);
                }
                
                const data = await res.json();

                if (data.success) {
                    // SessionManagerがあればそれを使う
                    if (window.sessionManager?.handleExpired) {
                        sessionManager.handleExpired('invalidated');
                    } else {
                        // 念のためのフォールバック（直接DOM書き換え）
                        const header = document.getElementById('expired-modal-header');
                        const content = document.getElementById('expired-modal-content');
                        const icon = document.getElementById('expired-title-icon');
                        const titleText = document.getElementById('expired-title-text');
                        const lead = document.getElementById('expired-lead');
                        const desc = document.getElementById('expired-desc');
                        
                        header?.classList.remove('bg-danger');
                        header?.classList.add('bg-secondary', 'text-white');
                        content?.classList.remove('border-danger');
                        content?.classList.add('border-secondary');
                        
                        if (icon) icon.className = 'fas fa-ban me-2';
                        if (titleText) titleText.textContent = 'セッションは無効化されました';
                        if (lead) {
                            lead.classList.remove('alert-warning');
                            lead.classList.add('alert-secondary');
                            lead.innerHTML = '<i class="fas fa-ban me-2"></i> このセッションは参加者により無効化されました。';
                        }
                        if (desc) {
                            desc.innerHTML = '全参加者の位置情報共有を停止し、関連データのクリーンアップを実行しました。<br>必要に応じて新しいセッションを作成してください。';
                        }
                        
                        const modalEl = document.getElementById('session-expired-modal');
                        if (modalEl && window.bootstrap?.Modal) {
                            new bootstrap.Modal(modalEl).show();
                        }
                    }

                    // 状態を停止方向へ
                    if (window.state) {
                        state.sessionExpired = true;
                    }
                    
                    // 位置情報共有を停止
                    if (window.locationManager?.stopSharing) {
                        locationManager.stopSharing();
                    }
                    
                    // WebSocketの自動再接続を完全に停止
                    if (window.wsManager) {
                        wsManager.shouldReconnect = false; // 再接続フラグをfalseに
                        if (wsManager.reconnectTimer) {
                            clearTimeout(wsManager.reconnectTimer);
                            wsManager.reconnectTimer = null;
                        }
                        if (wsManager.websocket?.readyState === WebSocket.OPEN) {
                            try {
                                wsManager.websocket.close(1000, 'session_invalidated');
                            } catch (e) {
                                console.warn('WebSocket close error:', e);
                            }
                        }
                    }
                } else {
                    alert("無効化失敗: " + (data.error || data.message || '不明なエラー'));
                }
            } catch (e) {
                console.error("invalidate error:", e);
                alert("エラーが発生しました: " + e.message);
            } finally {
                btn.dataset.processing = 'false';
                btn.disabled = false;
                btn.innerHTML = '<i class="fas fa-ban"></i> セッション無効化';
            }
        });
    }
});

function goToHome() {
    window.location.href = '/';
}

// 天気情報マネージャーを初期化
document.addEventListener('DOMContentLoaded', () => {
    if (window.weatherManager) {
        weatherManager.init();
    }
    if (window.rainRadarManager) {
        rainRadarManager.init();
    }
});