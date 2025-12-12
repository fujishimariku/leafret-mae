# location_share/settings.py
import os
from pathlib import Path
from celery.schedules import crontab

# Build paths inside the project like this: BASE_DIR / 'subdir'.
BASE_DIR = Path(__file__).resolve().parent.parent

# SECURITY WARNING: keep the secret key used in production secret!
SECRET_KEY = 'IYr0ucl/HPSlnH/vRcn7SqTnC7gi06Xk+LWEbm+E'

# SECURITY WARNING: don't run with debug turned on in production!
DEBUG = False
# メンテナンスモード

MAINTENANCE_MODE = True

GOOGLE_MAPS_API_KEY = 'AIzaSyBuirQuPyslzihbu_c5m_y61lqI4yKqflM'

# WebSocket用のCSRF設定
CSRF_TRUSTED_ORIGINS = [
    'https://locationsshare.com',
    'http://locationsshare.com',
    'https://www.locationsshare.com',
    'http://www.locationsshare.com',
]

# Service Worker設定
SERVICE_WORKER_ALLOWED_ORIGINS = [
    'https://locationsshare.com',
    'https://www.locationsshare.com',
]

# Firebase Admin SDK 初期化（FCM V1 API用）
import firebase_admin
from firebase_admin import credentials, messaging

FIREBASE_CREDENTIALS_PATH = os.path.join(BASE_DIR, 'firebase-credentials.json')

# 初期化(ファイルが存在する場合のみ)
if not firebase_admin._apps and os.path.exists(FIREBASE_CREDENTIALS_PATH):
    try:
        cred = credentials.Certificate(FIREBASE_CREDENTIALS_PATH)
        firebase_admin.initialize_app(cred)
        print("✓ Firebase Admin SDK initialized successfully")
    except Exception as e:
        print(f"⚠ Firebase Admin SDK initialization failed: {e}")
        print("  Push notifications will not work")
else:
    if not os.path.exists(FIREBASE_CREDENTIALS_PATH):
        print(f"⚠ Firebase credentials file not found: {FIREBASE_CREDENTIALS_PATH}")
    print("  Push notifications will not work")
# FCM設定（V1 API使用）
FCM_SETTINGS = {
    'USE_FCM_V1': True,  # V1 APIを使用
    'DEFAULT_NOTIFICATION_ICON': '/static/images/icon-192.png',
    'DEFAULT_NOTIFICATION_COLOR': '#17a2b8',
    'DEFAULT_NOTIFICATION_SOUND': 'default',
}

# VAPID設定（Web Push用）
WEBPUSH_SETTINGS = {
    "VAPID_PUBLIC_KEY": "BFGgVWNyziXUJ8EELH98w8EWCh2YPkHCMacHFaame2ZFZ3LZQS8DYMx1T5VA563UdZjyzpwzEpsFKleI4dKiRwM",
    "VAPID_PRIVATE_KEY": "MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgVSixlcU2VWo+BgE9vH35cRjjZ8wjdcK58jbAbrWxlEShRANCAARgd7l0t79ODKq3q7bF1KBdj1E5t+4DmzwZzFc8uuNEuiqnGNMjncZN3dNcyoxMH3f0ecvOjj9g/2GRRqMoJriY",
    "VAPID_CLAIMS": {"sub": "mailto:hujisimariku33@gmail.com"}
}
# キャッシュヘッダー設定（Service Worker用）
CACHE_MIDDLEWARE_SECONDS = 0  # Service Workerはキャッシュしない

# ALLOWED_HOSTSも確認
ALLOWED_HOSTS = ['locationsshare.com', 'www.locationsshare.com', '127.0.0.1', 'localhost']

# メール設定
EMAIL_BACKEND = 'django.core.mail.backends.smtp.EmailBackend'
EMAIL_HOST = 'smtp.gmail.com'
EMAIL_PORT = 587
EMAIL_USE_TLS = True
EMAIL_HOST_USER = 'hujisimariku33@gmail.com'
EMAIL_HOST_PASSWORD = 'hcyn apie qaxf yxfd'
DEFAULT_FROM_EMAIL = 'hujisimariku33@gmail.com'

# お問い合わせメール受信先（オプション）
CONTACT_EMAIL = 'hujisimariku33@gmail.com'

# Celery設定
CELERY_BROKER_URL = os.environ.get('REDIS_URL', 'redis://localhost:6379/0')
CELERY_RESULT_BACKEND = os.environ.get('REDIS_URL', 'redis://localhost:6379/0')

# Celery設定
CELERY_ACCEPT_CONTENT = ['json']
CELERY_TASK_SERIALIZER = 'json'
CELERY_RESULT_SERIALIZER = 'json'
CELERY_TIMEZONE = 'Asia/Tokyo'

# 定期実行タスクの設定
CELERY_BEAT_SCHEDULE = {
    # 期限切れ位置情報の削除（10分毎）
    'cleanup-expired-locations': {
        'task': 'tracker.tasks.cleanup_expired_locations',
        'schedule': crontab(minute='*/10'),  # 10分毎
    },
    # 古いログの削除（毎日深夜2時）
    'cleanup-old-logs': {
        'task': 'tracker.tasks.cleanup_old_logs',
        'schedule': crontab(hour=2, minute=0),  # 毎日2:00
    },
}

# タスクのルーティング設定
CELERY_TASK_ROUTES = {
    'tracker.tasks.cleanup_expired_locations': {'queue': 'cleanup'},
    'tracker.tasks.cleanup_old_logs': {'queue': 'cleanup'},
}

#Application definition
INSTALLED_APPS = [
    'django.contrib.admin',
    'django.contrib.auth',
    'django.contrib.contenttypes',
    'django.contrib.sessions',
    'django.contrib.messages',
    'django.contrib.staticfiles',
    'channels',
    'tracker',
    'django.contrib.sitemaps',
]

MIDDLEWARE = [
    'django.middleware.security.SecurityMiddleware',
    'django.contrib.sessions.middleware.SessionMiddleware',
    'django.middleware.common.CommonMiddleware',
    'django.middleware.csrf.CsrfViewMiddleware',
    'django.contrib.auth.middleware.AuthenticationMiddleware',
    'django.contrib.messages.middleware.MessageMiddleware',
    'django.middleware.clickjacking.XFrameOptionsMiddleware',
]

ROOT_URLCONF = 'location_share.urls'

TEMPLATES = [
    {
        'BACKEND': 'django.template.backends.django.DjangoTemplates',
        'DIRS': [],
        'APP_DIRS': True,
        'OPTIONS': {
            'context_processors': [
                'django.template.context_processors.debug',
                'django.template.context_processors.request',
                'django.contrib.auth.context_processors.auth',
                'django.contrib.messages.context_processors.messages',
            ],
        },
    },
]

WSGI_APPLICATION = 'location_share.wsgi.application'

DATABASES = {
    'default': {
        'ENGINE': 'django.db.backends.postgresql',
        'NAME': 'mydb1017',         # 作成したPostgreSQLのデータベース名
        'USER': 'postgres',         # PostgreSQLのユーザー名
        'PASSWORD': '3333', # パスワード
        'HOST': 'localhost',            # 通常はローカル開発なら 'localhost'
        'PORT': '5432',                 # PostgreSQLのデフォルトポート
    }
}


# Password validation
AUTH_PASSWORD_VALIDATORS = [
    {
        'NAME': 'django.contrib.auth.password_validation.UserAttributeSimilarityValidator',
    },
    {
        'NAME': 'django.contrib.auth.password_validation.MinimumLengthValidator',
    },
    {
        'NAME': 'django.contrib.auth.password_validation.CommonPasswordValidator',
    },
    {
        'NAME': 'django.contrib.auth.password_validation.NumericPasswordValidator',
    },
]

# ASGIアプリケーション
ASGI_APPLICATION = 'location_share.asgi.application'

# 開発用のInMemoryChannelLayerを使用
# CHANNEL_LAYERS = {
#     'default': {
#         'BACKEND': 'channels.layers.InMemoryChannelLayer',
#             'CONFIG': {
#             'expiry': 300,  # 5分
#         },
#     },
# }
WEBSOCKET_TIMEOUT = 60  # 60秒
# Channel Layer設定（修正版）
CHANNEL_LAYERS = {
    'default': {
        'BACKEND': 'channels_redis.core.RedisChannelLayer',
        'CONFIG': {
            "hosts": [('127.0.0.1', 6379)],
            "capacity": 10000,        # チャンネルあたりのメッセージ容量
            "expiry": 60,            # メッセージの有効期限（秒）
            "group_expiry": 86400,   # グループの有効期限（24時間）
        },
    },
}

CACHES = {
    'default': {
        'BACKEND': 'django_redis.cache.RedisCache',
        'LOCATION': 'redis://127.0.0.1:6379/1',
        'OPTIONS': {
            'CLIENT_CLASS': 'django_redis.client.DefaultClient',
            'CONNECTION_POOL_CLASS': 'redis.BlockingConnectionPool',
            'CONNECTION_POOL_CLASS_KWARGS': {
                'max_connections': 100,
                'timeout': 20,
            },
            'MAX_CONNECTIONS': 1000,
            'PICKLE_VERSION': -1,
        },
        'KEY_PREFIX': 'location_tracker',
        'TIMEOUT': 300,  # デフォルト5分
    }
}



# Internationalization
LANGUAGE_CODE = 'ja'
TIME_ZONE = 'Asia/Tokyo'
USE_I18N = True
USE_TZ = True

# Static files (CSS, JavaScript, Images)
STATIC_URL = '/static/'
STATIC_ROOT = '/usr/share/nginx/html/static'
STATICFILES_DIRS = [
    BASE_DIR / 'tracker' / 'static',
]

# Media files
MEDIA_URL = '/media/'
MEDIA_ROOT = os.path.join(BASE_DIR, 'media')

# Default primary key field type
DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'

# Session settings
SESSION_COOKIE_AGE = 24 * 60 * 60  # 24時間
SESSION_EXPIRE_AT_BROWSER_CLOSE = True
SESSION_SAVE_EVERY_REQUEST = True
# HTTPS設定
SECURE_PROXY_SSL_HEADER = ('HTTP_X_FORWARDED_PROTO', 'https')
USE_TLS = True

# Security settings for production
if not DEBUG:
    SECURE_SSL_REDIRECT = False
    SECURE_HSTS_SECONDS = 31536000
    SECURE_HSTS_INCLUDE_SUBDOMAINS = True
    SECURE_HSTS_PRELOAD = True
    SECURE_CONTENT_TYPE_NOSNIFF = True
    SECURE_BROWSER_XSS_FILTER = True
    X_FRAME_OPTIONS = 'DENY'
    
    # CSRFトークンの設定
    CSRF_COOKIE_SECURE = True  # HTTPS環境で
    CSRF_COOKIE_HTTPONLY = True
    CSRF_COOKIE_SAMESITE = 'Strict'

    # セッションセキュリティ
    SESSION_COOKIE_SECURE = True  # HTTPS環境で
    SESSION_COOKIE_HTTPONLY = True
    SESSION_COOKIE_SAMESITE = 'Strict'
# Logging
# Logging
LOGGING = {
    'version': 1,
    'disable_existing_loggers': False,
    'formatters': {
        'verbose': {
            'format': '{levelname} {asctime} {module} {process:d} {thread:d} {message}',
            'style': '{',
        },
        'simple': {
            'format': '{levelname} {message}',
            'style': '{',
        },
    },
    'handlers': {
        'file': {
            'level': 'INFO',
            'class': 'logging.FileHandler',
            'filename': BASE_DIR / 'django.log',
            'formatter': 'verbose',
        },
        'console': {
            'level': 'INFO',
            'class': 'logging.StreamHandler',
            'formatter': 'verbose',
        },
        'contact_file': {
            'level': 'INFO',
            'class': 'logging.FileHandler',
            'filename': BASE_DIR / 'contact.log',
            'formatter': 'simple',
        },
        'celery_file': {
            'level': 'INFO',
            'class': 'logging.FileHandler',
            'filename': BASE_DIR / 'celery.log',
            'formatter': 'verbose',
        },
        # consumers.log用のハンドラーを追加
        'consumers_file': {
            'level': 'INFO',
            'class': 'logging.FileHandler',
            'filename': BASE_DIR / 'consumers.log',
            'formatter': 'verbose',
        },
    },
    'root': {
        'handlers': ['console'],
        'level': 'INFO',
    },
    'loggers': {
        'tracker.views': {
            'handlers': ['contact_file'],
            'level': 'INFO',
            'propagate': False,
        },
        'tracker.tasks': {
            'handlers': ['celery_file', 'console'],
            'level': 'INFO',
            'propagate': False,
        },
        'celery': {
            'handlers': ['celery_file', 'console'],
            'level': 'INFO',
            'propagate': False,
        },
        'django': {
            'handlers': ['console'],
            'level': 'INFO',
            'propagate': False,
        },
        # tracker.consumers用のロガーを追加
        'tracker.consumers': {
            'handlers': ['consumers_file', 'console'],
            'level': 'INFO',
            'propagate': False,
        },
    },
}
