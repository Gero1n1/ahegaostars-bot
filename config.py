"""Настройки бота.

Значения берутся из переменных окружения (так бот работает на хостинге),
а для локального запуска — ещё и из файла .env рядом с bot.py.
Секреты в git не попадают: .env и .env-подобные файлы в .gitignore.
"""
import os

_DIR = os.path.dirname(os.path.abspath(__file__))


def _load_dotenv():
    path = os.path.join(_DIR, ".env")
    if not os.path.exists(path):
        return
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


_load_dotenv()


def _get(name, default=""):
    return os.environ.get(name, default).strip()


BOT_TOKEN = _get("BOT_TOKEN")
CRYPTO_TOKEN = _get("CRYPTO_TOKEN")
ADMIN_ID = int(_get("ADMIN_ID", "0") or 0)
ORDERS_CHAT = _get("ORDERS_CHAT")
SUPPORT_URL = _get("SUPPORT_URL", "https://t.me/ahegaostars_bot") or "https://t.me/ahegaostars_bot"
TONAPI_KEY = _get("TONAPI_KEY")

# DonationAlerts (оплата рублями): API-токен и ссылка на страницу доната.
# Если ссылка не задана, бот возьмёт её из профиля DonationAlerts по токену.
DONATIONALERTS_TOKEN = _get("DONATIONALERTS_TOKEN")
DONATIONALERTS_URL = _get("DONATIONALERTS_URL")

if not BOT_TOKEN:
    raise RuntimeError("BOT_TOKEN не задан: укажи его в переменных окружения или в файле .env")
