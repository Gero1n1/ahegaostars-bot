import asyncio, aiohttp, sqlite3, re, time, html, os
from datetime import date, datetime
from aiogram import Bot, Dispatcher, F
from aiogram.client.default import DefaultBotProperties
from aiogram.exceptions import TelegramRetryAfter
from aiogram.filters import CommandStart, Command, CommandObject
from aiogram.fsm.context import FSMContext
from aiogram.fsm.state import State, StatesGroup
from aiogram.types import (Message, CallbackQuery, InputMediaPhoto,
                           FSInputFile)
from aiogram.utils.keyboard import InlineKeyboardBuilder
from types import SimpleNamespace
from config import (BOT_TOKEN, CRYPTO_TOKEN, ADMIN_ID,
                    ORDERS_CHAT, SUPPORT_URL, DONATIONALERTS_TOKEN,
                    DONATIONALERTS_URL)
import state_sync
import webapp

# Стартовые цены (используются ТОЛЬКО при первом запуске).
# Дальше цены меняются командой /cena, в /panel и живут в базе.
DEFAULT_STARS = {"50": 0.8729, "75": 1.2594, "100": 1.8459, "150": 2.6188,
                 "250": 4.3647, "350": 5.9106, "500": 8.2295}
DEFAULT_PREM = {"3": 12.86, "6": 17.49, "12": 30.90}
# Цены в рублях (DonationAlerts) — стартовые, меняются в админ-панели.
DEFAULT_RUB_STARS = {"50": 99.0, "75": 149.0, "100": 199.0, "150": 279.0,
                     "250": 449.0, "350": 619.0, "500": 849.0}
DEFAULT_RUB_PREM = {"3": 990.0, "6": 1390.0, "12": 2490.0}
PREM_NAMES = {"3": "3 месяца", "6": "6 месяцев", "12": "1 год"}
STARS, PREM = {}, {}          # цены в TON
RUB_STARS, RUB_PREM = {}, {}  # цены в рублях (DonationAlerts)
DA_API = "https://www.donationalerts.com/api/v1"
DA_ID_BASE = 10 ** 12         # заказы DonationAlerts нумеруются с этого числа

BANNER_KEYS = {
    "welcome": "приветствие (главное меню)",
    "stars": "выбор звёзд",
    "prem": "выбор Premium",
    "user": "ввод юзернейма",
    "order": "заказ и оплата",
    "profile": "профиль",
    "history": "мои заказы",
    "lb": "лидерборд",
    "paid": "оплата получена",
    "done": "заказ выдан",
}

bot = Bot(BOT_TOKEN, default=DefaultBotProperties(parse_mode="HTML"))
dp = Dispatcher()
API = "https://pay.crypt.bot/api/"
H = {"Crypto-Pay-API-Token": CRYPTO_TOKEN}
pending = {}
# Секрет для подписи ссылок в веб-панель (команда /panel).
PANEL_SECRET = "panel:" + BOT_TOKEN
# Публичный адрес сайта (Render задаёт RENDER_EXTERNAL_URL сам).
PUBLIC_URL = (os.environ.get("RENDER_EXTERNAL_URL")
              or os.environ.get("PUBLIC_URL")
              or "https://ahegaostars-bot.onrender.com").strip().rstrip("/")

# На хостинге без постоянного диска база восстанавливается из GitHub
# (см. state_sync.py). Локально, без GITHUB_TOKEN/STATE_REPO, это no-op.
state_sync.restore_sync()


class _Db(sqlite3.Connection):
    """Соединение, которое сообщает state_sync о каждом коммите."""

    def commit(self):
        super().commit()
        state_sync.dirty()


db = sqlite3.connect(state_sync.DB_FILE, factory=_Db)
db.execute("create table if not exists users(id integer primary key, since text)")
db.execute("""create table if not exists orders(
    invoice_id integer primary key, user_id integer, uname text,
    item text, target text, price real, status text, created integer)""")
db.execute("create table if not exists banners(key text primary key, file_id text)")
db.execute("""create table if not exists prices(
    kind text, pack text, price real, primary key(kind, pack))""")
# цены в рублях (DonationAlerts) — отдельная таблица, чтобы не ломать старую
db.execute("""create table if not exists prices_rub(
    kind text, pack text, price real, primary key(kind, pack))""")
# состояние интеграции DonationAlerts (например, последний увиденный донат)
db.execute("create table if not exists da_state(key text primary key, value text)")
# миграции заказов: время оплаты/выдачи, валюта, номер доната DonationAlerts
_order_cols = {r[1] for r in db.execute("pragma table_info(orders)")}
if "paid_at" not in _order_cols:
    db.execute("alter table orders add column paid_at integer")
if "done_at" not in _order_cols:
    db.execute("alter table orders add column done_at integer")
if "currency" not in _order_cols:
    db.execute("alter table orders add column currency text default 'TON'")
if "donation_id" not in _order_cols:
    db.execute("alter table orders add column donation_id integer")
if not db.execute("select 1 from prices").fetchone():
    for p, v in DEFAULT_STARS.items():
        db.execute("insert into prices values('stars',?,?)", (p, v))
    for p, v in DEFAULT_PREM.items():
        db.execute("insert into prices values('prem',?,?)", (p, v))
if not db.execute("select 1 from prices_rub").fetchone():
    for p, v in DEFAULT_RUB_STARS.items():
        db.execute("insert into prices_rub values('stars',?,?)", (p, v))
    for p, v in DEFAULT_RUB_PREM.items():
        db.execute("insert into prices_rub values('prem',?,?)", (p, v))
db.commit()


def reload_prices():
    STARS.clear()
    PREM.clear()
    RUB_STARS.clear()
    RUB_PREM.clear()
    for kind, pack, price in db.execute(
            "select kind, pack, price from prices "
            "order by cast(pack as integer)"):
        (STARS if kind == "stars" else PREM)[pack] = price
    for kind, pack, price in db.execute(
            "select kind, pack, price from prices_rub "
            "order by cast(pack as integer)"):
        (RUB_STARS if kind == "stars" else RUB_PREM)[pack] = price


reload_prices()


class Form(StatesGroup):
    username = State()


_http = None


def http():
    """Одна общая HTTP-сессия на процесс: keep-alive вместо нового TLS-соединения
    на каждый запрос (Crypto Pay, TonAPI, self-ping) — ответы заметно быстрее."""
    global _http
    if _http is None or _http.closed:
        _http = aiohttp.ClientSession(
            timeout=aiohttp.ClientTimeout(total=20),
            connector=aiohttp.TCPConnector(limit=20, ttl_dns_cache=300,
                                           keepalive_timeout=60))
    return _http


async def crypto(method, **params):
    async with http().post(API + method, json=params, headers=H) as r:
        data = await r.json(content_type=None)
        if not data.get("ok"):
            raise RuntimeError(data)
        return data["result"]


def kb(*rows):
    b = InlineKeyboardBuilder()
    for row in rows:
        for text, data in row:
            if data.startswith("http"):
                b.button(text=text, url=data)
            else:
                b.button(text=text, callback_data=data)
    b.adjust(*[len(r) for r in rows])
    return b.as_markup()


# ---------- баннеры ----------
def banner(key):
    r = db.execute("select file_id from banners where key=?", (key,)).fetchone()
    return r[0] if r else None


async def load_local_banners():
    """Если рядом с bot.py лежит welcome.png (или stars.png и т.д.),
    бот сам загрузит её и запомнит."""
    for key in BANNER_KEYS:
        path = f"{key}.png"
        if banner(key) or not os.path.exists(path):
            continue
        try:
            m = await bot.send_photo(
                ADMIN_ID, FSInputFile(path),
                caption=f"🖼 Баннер «{key}» загружен")
            db.execute("insert or replace into banners values(?,?)",
                       (key, m.photo[-1].file_id))
            db.commit()
        except Exception as e:
            print("banner load error:", key, e)


async def send(chat_id, key, text, markup=None):
    fid = banner(key)
    if fid:
        return await bot.send_photo(chat_id, fid, caption=text,
                                    reply_markup=markup)
    return await bot.send_message(chat_id, text, reply_markup=markup)


async def show(chat_id, mid, has_photo, key, text, markup=None):
    live.pop((chat_id, mid), None)
    fid = banner(key)
    try:
        if fid and has_photo:
            return await bot.edit_message_media(
                InputMediaPhoto(media=fid, caption=text),
                chat_id=chat_id, message_id=mid, reply_markup=markup)
        if fid:
            await bot.delete_message(chat_id, mid)
            return await bot.send_photo(chat_id, fid, caption=text,
                                        reply_markup=markup)
        if has_photo:
            await bot.delete_message(chat_id, mid)
            return await bot.send_message(chat_id, text, reply_markup=markup)
        return await bot.edit_message_text(text, chat_id=chat_id,
                                           message_id=mid, reply_markup=markup)
    except Exception as e:
        print("show error:", e)
        return None


async def screen(c, key, text, markup=None):
    m = c.message
    return await show(m.chat.id, m.message_id, bool(m.photo), key, text, markup)


MENU_TEXT = ("✨ <b>Бот для покупки звёзд ⭐ и Telegram Premium 👑</b>\n\n"
             "✅ Лучшие цены\n"
             "💎 Оплата в TON или рублями (DonationAlerts)\n\n"
             "🎁 Выдача после оплаты в течение нескольких минут!")


def menu_kb():
    return kb([("⭐ Купить звёзды", "kind:stars")],
              [("🎁 Premium", "kind:prem")],
              [("👤 Профиль", "profile"), ("💬 Поддержка", SUPPORT_URL)])


def fmt(v):
    return f"{v:.4f}".rstrip("0").rstrip(".")


def money(price, currency="TON"):
    """Сумма заказа с валютой: TON (Crypto Bot) или ₽ (DonationAlerts)."""
    if (currency or "TON").upper() == "RUB":
        return f"{fmt(price)} ₽"
    return f"{fmt(price)} TON"


def method_name(currency="TON"):
    return "DonationAlerts" if (currency or "TON").upper() == "RUB" else "Crypto Bot (TON)"


def packs_view(kind, target, currency="TON"):
    """Клавиатура выбора пакета. currency: 'TON' (Crypto Pay) или 'RUB' (DonationAlerts)."""
    rub = currency == "RUB"
    stars_t, prem_t = (RUB_STARS, RUB_PREM) if rub else (STARS, PREM)
    unit = "₽" if rub else "TON"
    prefix = "buyrub" if rub else "buy"
    if kind == "stars":
        items = [(f"{p} ⭐ — {fmt(pr)} {unit}", f"{prefix}:stars:{p}")
                 for p, pr in stars_t.items()]
        rows = [items[i:i + 2] for i in range(0, len(items), 2)]
        title = "⭐ <b>Выберите количество звёзд</b>"
    else:
        rows = [[(f"{PREM_NAMES[p]} — {fmt(pr)} {unit}", f"{prefix}:prem:{p}")]
                for p, pr in prem_t.items()]
        title = "🎁 <b>Выберите срок Premium</b>"
    rows.append([("❌ Отмена", "menu")])
    pay = "💳 Оплата: рубли (DonationAlerts)" if rub else "💎 Оплата: TON (Crypto Bot)"
    return f"{title}\nПолучатель: <b>{target}</b>\n{pay}", kb(*rows)


async def process_paid(iid):
    cur = db.execute(
        "update orders set status='paid', paid_at=? "
        "where invoice_id=? and status='new'",
        (int(time.time()), iid))
    db.commit()
    if cur.rowcount == 0:
        return False
    user_id, uname, item, target, price, currency = db.execute(
        "select user_id,uname,item,target,price,currency from orders "
        "where invoice_id=?", (iid,)).fetchone()
    text = (f"💰 <b>Новый оплаченный заказ</b>\n\n"
            f"👤 Покупатель: {html.escape(uname)}\n"
            f"🆔 ID: <code>{user_id}</code>\n"
            f"📦 Товар: <b>{item}</b>\n"
            f"🎯 Отправить на: <b>{html.escape(target)}</b>\n"
            f"💵 Оплачено: <b>{money(price, currency)}</b>\n"
            f"💳 Способ: {method_name(currency)}\n"
            f"🧾 Счёт: <code>{iid}</code>")
    markup = kb([("✅ Выдано", f"done:{iid}")])
    sent = False
    if ORDERS_CHAT:
        try:
            await bot.send_message(ORDERS_CHAT, text, reply_markup=markup)
            sent = True
        except Exception as e:
            print("не удалось отправить в группу:", e)
    if not sent:
        await bot.send_message(ADMIN_ID, text, reply_markup=markup)
    try:
        await send(user_id, "paid",
                   f"✅ <b>Оплата получена!</b>\n\n{item} для "
                   f"{html.escape(target)} скоро будет отправлено ✨",
                   kb([("🏠 В меню", "menu")]))
    except Exception:
        pass
    return True


async def poller():
    """Опрос счетов Crypto Pay (только заказы в TON)."""
    while True:
        try:
            ids = [r[0] for r in db.execute(
                "select invoice_id from orders where status='new' "
                "and coalesce(currency,'TON')='TON' and created>?",
                (time.time() - 7200,)).fetchall()]
            for i in range(0, len(ids), 50):
                chunk = ids[i:i + 50]
                res = await crypto("getInvoices",
                                   invoice_ids=",".join(map(str, chunk)))
                for inv in res["items"]:
                    if inv["status"] == "paid":
                        await process_paid(inv["invoice_id"])
        except Exception as e:
            print("poll error:", e)
        await asyncio.sleep(15)


# ---------- DonationAlerts (оплата рублями) ----------
_da_user_cache = {"user": None, "ts": 0.0}
RUB_ORDER_TTL = 86400  # рублёвый заказ ждём оплату сутки


async def da_api(method, path, params=None):
    """Запрос к API DonationAlerts (токен из DONATIONALERTS_TOKEN)."""
    if not DONATIONALERTS_TOKEN:
        raise RuntimeError("DONATIONALERTS_TOKEN не задан")
    headers = {"Authorization": "Bearer " + DONATIONALERTS_TOKEN,
               "Accept": "application/json"}
    async with http().request(method, DA_API + path, params=params,
                              headers=headers,
                              timeout=aiohttp.ClientTimeout(total=15)) as r:
        try:
            data = await r.json(content_type=None)
        except Exception:
            data = {}
        if r.status != 200:
            msg = data.get("message") if isinstance(data, dict) else ""
            raise RuntimeError(f"donationalerts {r.status}: {msg or 'ошибка'}")
        return data


async def da_user(force=False):
    """Профиль DonationAlerts: code — ник для ссылки на донат."""
    now = time.time()
    if (not force and _da_user_cache["user"]
            and now - _da_user_cache["ts"] < 900):
        return _da_user_cache["user"]
    data = await da_api("GET", "/user/oauth")
    u = data.get("data") if isinstance(data, dict) else None
    if not isinstance(u, dict):
        u = data if isinstance(data, dict) else {}
    _da_user_cache["user"] = u
    _da_user_cache["ts"] = now
    return u


def da_page_setting():
    """Ссылка на страницу доната, сохранённая в админ-панели."""
    row = db.execute("select value from da_state where key='page_url'").fetchone()
    return (row[0] if row and row[0] else "").strip()


def da_page_url(username=None):
    """Ссылка на страницу доната DonationAlerts (панель → настройка → профиль)."""
    page = da_page_setting() or DONATIONALERTS_URL.strip()
    if page:
        return page.rstrip("/")
    if username:
        return f"https://www.donationalerts.com/r/{username}"
    return ""


async def da_page():
    """Страница для оплаты: из настроек или из профиля DonationAlerts (если хватает прав токена)."""
    page = da_page_url()
    if page:
        return page, None
    try:
        u = await da_user()
    except Exception as e:
        print("da_user error:", repr(e), flush=True)
        return "", None
    code = (u.get("code") or u.get("name") or "").strip()
    return (da_page_url(code), u) if code else ("", u)


def next_rub_order_id():
    row = db.execute("select max(invoice_id) from orders where invoice_id>=?",
                     (DA_ID_BASE,)).fetchone()
    return max(DA_ID_BASE, (row[0] or DA_ID_BASE)) + 1


def _donation_amount(don):
    """Сумма доната в валюте аккаунта (RUB), если API её отдал."""
    for key in ("amount_in_user_currency", "amount"):
        try:
            v = float(don.get(key))
            if v > 0:
                return v
        except (TypeError, ValueError):
            continue
    return 0.0


async def da_try_match(don):
    """Пытается зачесть донат как оплату рублёвого заказа.
    Возвращает invoice_id при успехе или None."""
    try:
        did = int(don.get("id") or 0)
    except (TypeError, ValueError):
        return None
    if not did:
        return None
    if db.execute("select 1 from orders where donation_id=? limit 1",
                  (did,)).fetchone():
        return None
    amount = _donation_amount(don)
    if amount <= 0:
        return None
    msg = str(don.get("message") or "")
    rows = db.execute(
        "select invoice_id, price, created from orders "
        "where status='new' and coalesce(currency,'TON')='RUB' "
        "and created>=? order by created asc, invoice_id asc",
        (int(time.time()) - RUB_ORDER_TTL,)).fetchall()
    if not rows:
        return None
    order = None
    # 1) номер заказа в сообщении доната — самый надёжный способ
    m = re.search(r"\b(\d{12,16})\b", msg)
    if m:
        oid = int(m.group(1))
        for iid, price, _ in rows:
            if iid == oid:
                order = iid
                break
    # 2) иначе — совпадение суммы (самый ранний неоплаченный заказ с такой ценой)
    if order is None:
        tol = 0.51
        for iid, price, _ in rows:
            if abs(float(price) - amount) < tol:
                order = iid
                break
    if order is None:
        return None
    db.execute("update orders set donation_id=? where invoice_id=?",
               (did, order))
    db.commit()
    ok = await process_paid(order)
    if ok:
        print(f"da: донат #{did} на {amount:g} ₽ зачтён как заказ #{order}",
              flush=True)
        return order
    return None


async def _da_set_last(value):
    db.execute("insert or replace into da_state values('last_id', ?)",
               (str(int(value)),))
    db.commit()


async def da_poll_once():
    """Забирает новые донаты DonationAlerts и сопоставляет их с заказами.
    При самом первом запуске запоминает текущие донаты как историю."""
    if not DONATIONALERTS_TOKEN:
        return
    data = await da_api("GET", "/alerts/donations", params={"page": 1})
    items = data.get("data") if isinstance(data, dict) else None
    if not isinstance(items, list) or not items:
        return
    ids = []
    for x in items:
        try:
            ids.append(int(x.get("id") or 0))
        except (TypeError, ValueError):
            pass
    if not ids:
        return
    row = db.execute("select value from da_state where key='last_id'").fetchone()
    if row is None:
        # первый запуск: старые донаты не трогаем, только запоминаем границу
        await _da_set_last(max(ids))
        print("da: базовый id донатов =", max(ids), flush=True)
        return
    last_id = int(row[0])
    fresh = sorted((x for x in items if int(x.get("id") or 0) > last_id),
                   key=lambda x: int(x.get("id") or 0))
    for don in fresh:
        try:
            matched = await da_try_match(don)
        except Exception as e:
            print("da match error:", repr(e), flush=True)
            matched = None
        await _da_set_last(int(don.get("id") or 0))
        if not matched:
            # донат пришёл, но заказ не найден — сообщим админу
            try:
                who = don.get("username") or don.get("name") or "аноним"
                await bot.send_message(
                    ADMIN_ID,
                    "⚠️ <b>Донат без заказа</b>\n\n"
                    f"💵 {html.escape(str(don.get('amount')))} ₽ от "
                    f"{html.escape(str(who))}\n"
                    f"💬 {html.escape(str(don.get('message') or '—'))[:200]}\n\n"
                    "Заказ не найден автоматически — проверь вручную.")
            except Exception:
                pass


async def da_poller():
    if not DONATIONALERTS_TOKEN:
        return
    while True:
        try:
            await da_poll_once()
        except Exception as e:
            print("da poll error:", repr(e), flush=True)
        await asyncio.sleep(12)


# ---------- админ ----------
@dp.message(Command("id"))
async def chat_id(m: Message):
    await m.answer(f"ID этого чата: <code>{m.chat.id}</code>")


@dp.message(Command("panel"))
async def panel(m: Message):
    if m.from_user.id != ADMIN_ID:
        return
    token = webapp.make_token(ADMIN_ID, PANEL_SECRET)
    url = f"{PUBLIC_URL}/admin#t={token}"
    await m.answer(
        "🖥 <b>Панель управления</b>\n\n"
        "Заказы, выручка, покупатели и цены — в браузере.\n"
        "Кнопка ниже открывает панель без ввода пароля. Ссылка личная, "
        "действует 90 дней — не пересылай её.\n\n"
        f"<code>{html.escape(url)}</code>",
        reply_markup=kb([("Открыть панель", url)]))


@dp.message(Command("admin"))
async def admin_help(m: Message):
    if m.from_user.id != ADMIN_ID:
        return
    await m.answer(
        "🛠 <b>Админ-команды</b>\n\n"
        "/panel — веб-панель: заказы, статистика, цены\n"
        "/cena — цены (смотреть и менять)\n"
        "/broadcast текст — рассылка всем (с подтверждением)\n"
        "/broadcast — ответом на сообщение (можно с фото) разошлёт его\n"
        "/stats — статистика продаж\n"
        "/banners — список баннеров\n"
        "/id — ID чата")


def prices_text():
    st = "\n".join(f"{p} ⭐ — <b>{fmt(v)}</b> TON" for p, v in STARS.items())
    pr = "\n".join(f"{PREM_NAMES[p]} — <b>{fmt(v)}</b> TON"
                   for p, v in PREM.items())
    rst = "\n".join(f"{p} ⭐ — <b>{fmt(v)}</b> ₽" for p, v in RUB_STARS.items())
    rpr = "\n".join(f"{PREM_NAMES[p]} — <b>{fmt(v)}</b> ₽"
                    for p, v in RUB_PREM.items())
    return (f"💱 <b>Цены</b>\n\n"
            f"💎 <b>TON (Crypto Bot)</b>\n⭐ Звёзды:\n{st}\n\n🎁 Premium:\n{pr}\n\n"
            f"💳 <b>Рубли (DonationAlerts)</b>\n⭐ Звёзды:\n{rst}\n\n"
            f"🎁 Premium:\n{rpr}")


CENA_HELP = (
    "<b>Как менять (TON):</b>\n"
    "<code>/cena 100 1.95</code> — цена пакета звёзд\n"
    "<code>/cena 600 9.5</code> — новый пакет (если такого нет)\n"
    "<code>/cena del 600</code> — удалить пакет звёзд\n"
    "<code>/cena prem 3 13.5</code> — Premium (3, 6 или 12 мес.)\n"
    "<code>/cena % 5</code> — все цены +5% (минус снижает)\n\n"
    "<b>Рубли (DonationAlerts):</b> добавь <code>rub</code> первым словом:\n"
    "<code>/cena rub 100 199</code> · <code>/cena rub prem 3 990</code>\n"
    "<code>/cena rub del 600</code> · <code>/cena rub % 5</code>\n\n"
    "Удобнее всего — в панели /panel → Цены.")


def parse_price(s):
    v = round(float(s), 4)
    if not 0 < v < 100000:
        raise ValueError
    return v


@dp.message(Command("cena", ignore_case=True))
async def cena(m: Message, command: CommandObject):
    if m.from_user.id != ADMIN_ID:
        return
    args = (command.args or "").replace(",", ".").split()
    if not args:
        return await m.answer(prices_text() + "\n\n" + CENA_HELP)
    table, stars_d, prem_d = "prices", STARS, PREM
    if args[0].lower() in ("rub", "₽", "руб"):
        table, stars_d, prem_d = "prices_rub", RUB_STARS, RUB_PREM
        args = args[1:]
        if not args:
            return await m.answer(prices_text() + "\n\n" + CENA_HELP)
    try:
        if args[0] == "%" and len(args) == 2:
            k = 1 + float(args[1]) / 100
            if not 0 < k < 10:
                raise ValueError
            db.execute(f"update {table} set price=round(price*?,4)", (k,))
        elif args[0] == "del" and len(args) == 2:
            if len(stars_d) <= 1:
                return await m.answer("Нельзя удалить последний пакет звёзд.")
            cur = db.execute(
                f"delete from {table} where kind='stars' and pack=?", (args[1],))
            if cur.rowcount == 0:
                return await m.answer("Такого пакета нет.\n\n" + prices_text())
        elif args[0] == "prem" and len(args) == 3:
            if args[1] not in PREM_NAMES:
                raise ValueError
            db.execute(f"insert or replace into {table} values('prem',?,?)",
                       (args[1], parse_price(args[2])))
        elif len(args) == 2 and args[0].isdigit() and int(args[0]) > 0:
            db.execute(f"insert or replace into {table} values('stars',?,?)",
                       (str(int(args[0])), parse_price(args[1])))
        else:
            raise ValueError
    except ValueError:
        return await m.answer("⚠️ Не понял команду.\n\n" + CENA_HELP)
    db.commit()
    reload_prices()
    await m.answer("✅ Цены обновлены\n\n" + prices_text())


@dp.message(Command("stats"))
async def stats(m: Message):
    if m.from_user.id != ADMIN_ID:
        return
    now = time.time()

    def agg(since):
        return db.execute(
            "select count(*), "
            "coalesce(sum(case when coalesce(currency,'TON')='TON' "
            "then price end),0), "
            "coalesce(sum(case when currency='RUB' then price end),0) "
            "from orders where status in ('paid','done') and created>?",
            (since,)).fetchone()

    def line(name, row):
        parts = []
        if row[1] or not row[2]:
            parts.append(f"<b>{row[1]:.2f} TON</b>")
        if row[2]:
            parts.append(f"<b>{row[2]:.2f} ₽</b>")
        return f"{name}: <b>{row[0]}</b> зак. / " + " · ".join(parts)

    d, w, a = agg(now - 86400), agg(now - 7 * 86400), agg(0)
    users = db.execute("select count(*) from users").fetchone()[0]
    waiting = db.execute(
        "select count(*) from orders where status='paid'").fetchone()[0]
    await m.answer(
        "📊 <b>Статистика</b>\n\n"
        f"👥 Пользователей: <b>{users}</b>\n"
        f"⏳ Ждут выдачи: <b>{waiting}</b>\n\n"
        + line("За 24 часа", d) + "\n"
        + line("За 7 дней", w) + "\n"
        + line("За всё время", a))


async def deliver(uid, data):
    """Возвращает None при успехе или текст ошибки."""
    for _ in range(2):
        try:
            if "copy" in data:
                await bot.copy_message(uid, data["copy"][0], data["copy"][1])
            else:
                await bot.send_message(uid, data["text"])
            return None
        except TelegramRetryAfter as e:
            await asyncio.sleep(e.retry_after)
        except Exception as e:
            return str(e)
    return "лимит Telegram"


@dp.message(Command("broadcast"))
async def broadcast(m: Message, command: CommandObject):
    if m.from_user.id != ADMIN_ID:
        return
    r = m.reply_to_message
    if r:
        pending["bc"] = {"copy": (r.chat.id, r.message_id)}
        preview = "сообщение, на которое ты ответил(а)"
    elif command.args:
        pending["bc"] = {"text": command.args}
        preview = html.escape(command.args)
    else:
        return await m.answer(
            "Напиши: <code>/broadcast текст</code>\n"
            "или ответь командой /broadcast на сообщение (можно с фото).")
    n = db.execute("select count(*) from users").fetchone()[0]
    await m.answer(
        f"📣 <b>Рассылка</b>\nПолучателей: <b>{n}</b>\n\n{preview}",
        reply_markup=kb([("✅ Отправить", "bc:yes"), ("❌ Отмена", "bc:no")]))


@dp.callback_query(F.data.startswith("bc:"))
async def bc_confirm(c: CallbackQuery):
    if c.from_user.id != ADMIN_ID:
        return await c.answer("Только админ", show_alert=True)
    data = pending.get("bc")
    if c.data == "bc:no" or not data:
        pending.pop("bc", None)
        return await c.message.edit_text("Рассылка отменена.")
    err = await deliver(ADMIN_ID, data)
    if err:
        return await c.message.edit_text(
            "⚠️ Не получилось отправить тебе тестовое сообщение:\n"
            f"{html.escape(err)}\n\nПроверь текст и повтори /broadcast.")
    pending.pop("bc", None)
    await c.message.edit_text("📤 Рассылка идёт...")
    ids = [r[0] for r in db.execute("select id from users") if r[0] != ADMIN_ID]
    ok, fail = 1, 0
    for uid in ids:
        if await deliver(uid, data) is None:
            ok += 1
        else:
            fail += 1
        await asyncio.sleep(0.05)
    await c.message.edit_text(
        "✅ <b>Рассылка завершена</b>\n"
        f"Доставлено: <b>{ok}</b>\n"
        f"Не доставлено: <b>{fail}</b> (например, заблокировали бота)")


@dp.message(Command("banners"))
async def banners_list(m: Message, command: CommandObject):
    if m.from_user.id != ADMIN_ID:
        return
    args = (command.args or "").lower().split()
    note = ""
    if len(args) == 2 and args[0] == "del":
        if args[1] == "all":
            db.execute("delete from banners")
            note = "🗑 Все баннеры удалены\n\n"
        elif args[1] in BANNER_KEYS:
            db.execute("delete from banners where key=?", (args[1],))
            note = f"🗑 Баннер «{args[1]}» удалён\n\n"
        else:
            note = "⚠️ Нет такого баннера\n\n"
        db.commit()
    have = {r[0] for r in db.execute("select key from banners")}
    lines = [f"{'✅' if k in have else '▫️'} <code>{k}</code> — {v}"
             for k, v in BANNER_KEYS.items()]
    await m.answer(
        note + "🖼 <b>Баннеры</b>\n\n" + "\n".join(lines) +
        "\n\nДобавить: отправь фото с подписью-словом из списка.\n"
        "Удалить: <code>/banners del welcome</code>\n"
        "Удалить все: <code>/banners del all</code>")


@dp.message(F.photo, F.from_user.id == ADMIN_ID)
async def set_banner(m: Message):
    key = (m.caption or "").strip().lower().lstrip("/")
    if not key:
        return
    if key not in BANNER_KEYS:
        return await m.answer("Подпиши фото одним словом: " +
                              ", ".join(BANNER_KEYS))
    db.execute("insert or replace into banners values(?,?)",
               (key, m.photo[-1].file_id))
    db.commit()
    await m.answer(f"✅ Баннер «{key}» сохранён")


# ---------- покупка ----------
@dp.message(CommandStart())
async def start(m: Message, state: FSMContext):
    await state.clear()
    db.execute("insert or ignore into users values(?,?)",
               (m.from_user.id, str(date.today())))
    db.commit()
    await send(m.chat.id, "welcome", MENU_TEXT, menu_kb())


@dp.callback_query(F.data == "menu")
async def menu(c: CallbackQuery, state: FSMContext):
    await c.answer()
    await state.clear()
    await screen(c, "welcome", MENU_TEXT, menu_kb())


@dp.callback_query(F.data.startswith("kind:"))
async def kind(c: CallbackQuery, state: FSMContext):
    await c.answer()
    kind_name = c.data.split(":")[1]
    if kind_name not in ("stars", "prem"):
        return
    await state.clear()
    title = "⭐ <b>Звёзды</b>" if kind_name == "stars" else "🎁 <b>Telegram Premium</b>"
    rub_ok = bool(DONATIONALERTS_TOKEN or DONATIONALERTS_URL)
    rub_note = "" if rub_ok else "\n<i>Оплата рублями временно недоступна.</i>"
    r = await screen(
        c, "user",
        f"{title}\n\n💳 <b>Выберите способ оплаты:</b>\n\n"
        f"💎 <b>TON</b> — через Crypto Bot\n"
        f"💳 <b>Рубли</b> — через DonationAlerts{rub_note}",
        kb([("💎 TON (Crypto Bot)", f"pay:ton:{kind_name}")],
           [("💳 Рубли (DonationAlerts)", f"pay:rub:{kind_name}")],
           [("❌ Отмена", "menu")]))
    msg = r if hasattr(r, "message_id") else c.message
    await state.update_data(mid=msg.message_id, photo=bool(getattr(msg, "photo", None)))


@dp.callback_query(F.data.startswith("pay:"))
async def pay_method(c: CallbackQuery, state: FSMContext):
    parts = c.data.split(":")
    if len(parts) != 3:
        return await c.answer()
    _, cur, kind_name = parts
    if kind_name not in ("stars", "prem") or cur not in ("ton", "rub"):
        return await c.answer()
    currency = "RUB" if cur == "rub" else "TON"
    if currency == "RUB":
        page = ""
        try:
            page, _u = await da_page()
        except Exception as e:
            print("da_page error:", repr(e))
            page = DONATIONALERTS_URL.rstrip("/") if DONATIONALERTS_URL else ""
        if not page:
            return await c.answer(
                "Оплата рублями временно недоступна — попробуй TON.", show_alert=True)
    await c.answer()
    await state.update_data(kind=kind_name, currency=currency)
    await state.set_state(Form.username)
    label = ("⭐ Звёзды" if kind_name == "stars" else "🎁 Premium") + (
        " · оплата ₽ (DonationAlerts)" if currency == "RUB" else " · оплата TON")
    r = await screen(
        c, "user",
        f"<b>{label}</b>\n\n➤ <b>Введите юзернейм, кому отправить</b>\n(пример: @pkact):",
        kb([("🎁 Себе", "self")], [("❌ Отмена", "menu")]))
    msg = r if hasattr(r, "message_id") else c.message
    await state.update_data(mid=msg.message_id, photo=bool(getattr(msg, "photo", None)))


@dp.callback_query(F.data == "self")
async def self_(c: CallbackQuery, state: FSMContext):
    d = await state.get_data()
    if not d.get("kind"):
        return await c.answer("Начни заново: /start", show_alert=True)
    if not c.from_user.username:
        return await c.answer("У тебя нет юзернейма, введи его вручную",
                              show_alert=True)
    await c.answer()
    target = "@" + c.from_user.username
    await state.update_data(target=target)
    await state.set_state(None)
    text, markup = packs_view(d["kind"], target, d.get("currency", "TON"))
    await screen(c, d["kind"], text, markup)


@dp.message(Form.username)
async def got_username(m: Message, state: FSMContext):
    d = await state.get_data()
    try:
        await m.delete()
    except Exception:
        pass
    mid = d.get("mid")
    if not mid:
        return
    ph = d.get("photo", False)
    t = (m.text or "").strip()
    if not re.fullmatch(r"@?[A-Za-z0-9_]{5,32}", t):
        return await show(
            m.chat.id, mid, ph, "user",
            "⚠️ Неверный юзернейм. Пример: @pkact\n\n➤ Введите ещё раз:",
            kb([("🎁 Себе", "self")], [("❌ Отмена", "menu")]))
    target = "@" + t.lstrip("@")
    await state.update_data(target=target)
    await state.set_state(None)
    text, markup = packs_view(d["kind"], target, d.get("currency", "TON"))
    await show(m.chat.id, mid, ph, d["kind"], text, markup)


@dp.callback_query(F.data.startswith("buy:"))
async def buy(c: CallbackQuery, state: FSMContext):
    _, k, p = c.data.split(":")
    d = await state.get_data()
    target = d.get("target")
    if not target:
        return await c.answer("Начни заново: /start", show_alert=True)
    table = STARS if k == "stars" else PREM
    if p not in table:
        return await c.answer("Цены обновились, начни заново: /start",
                              show_alert=True)
    # сразу гасим «часики» на кнопке — счёт создаётся следующим шагом
    await c.answer()
    price = table[p]
    item = f"{p} ⭐" if k == "stars" else f"Premium {PREM_NAMES[p]}"
    try:
        inv = await crypto("createInvoice", asset="TON", amount=str(price),
                           description=f"{item} для {target}",
                           payload=f"{c.from_user.id}:{k}:{p}",
                           expires_in=3600)
    except Exception as e:
        print("createInvoice error:", repr(e))
        await screen(c, "order",
                     "⚠️ Не удалось создать счёт на оплату.\n"
                     "Попробуй нажать пакет ещё раз через минуту.",
                     kb([("⬅️ В меню", "menu")]))
        return
    u = c.from_user
    uname = f"{u.full_name} (" + (f"@{u.username}" if u.username else "нет юзернейма") + ")"
    db.execute(
        "insert into orders(invoice_id, user_id, uname, item, target, price, "
        "status, created, currency) values(?,?,?,?,?,?,?,?,?)",
        (inv["invoice_id"], u.id, uname, item, target, price,
         "new", int(time.time()), "TON"))
    db.commit()
    await screen(
        c, "order",
        f"🧾 <b>Заказ</b>\n\nТовар: <b>{item}</b>\nПолучатель: <b>{target}</b>\n"
        f"К оплате: <b>{fmt(price)} TON</b>\n\nСчёт действует 1 час. "
        f"Оплата определяется автоматически.",
        kb([("💳 Оплатить", inv["bot_invoice_url"])],
           [("✅ Я оплатил", f"chk:{inv['invoice_id']}")],
           [("❌ Отмена", "menu")]))


@dp.callback_query(F.data.startswith("buyrub:"))
async def buy_rub(c: CallbackQuery, state: FSMContext):
    """Оплата рублями через DonationAlerts: создаём заказ и ссылку на донат."""
    _, k, p = c.data.split(":")
    d = await state.get_data()
    target = d.get("target")
    if not target:
        return await c.answer("Начни заново: /start", show_alert=True)
    table = RUB_STARS if k == "stars" else RUB_PREM
    if p not in table:
        return await c.answer("Цены обновились, начни заново: /start",
                              show_alert=True)
    await c.answer()
    price = table[p]
    item = f"{p} ⭐" if k == "stars" else f"Premium {PREM_NAMES[p]}"
    page = ""
    try:
        page, _u = await da_page()
    except Exception as e:
        print("da_page error:", repr(e))
        page = DONATIONALERTS_URL.rstrip("/") if DONATIONALERTS_URL else ""
    if not page:
        await screen(c, "order",
                     "⚠️ Оплата рублями сейчас недоступна.\n"
                     "Попробуй оплатить в TON или зайди чуть позже.",
                     kb([("⬅️ В меню", "menu")]))
        return
    iid = next_rub_order_id()
    u = c.from_user
    uname = f"{u.full_name} (" + (f"@{u.username}" if u.username else "нет юзернейма") + ")"
    db.execute(
        "insert into orders(invoice_id, user_id, uname, item, target, price, "
        "status, created, currency) values(?,?,?,?,?,?,?,?,?)",
        (iid, u.id, uname, item, target, price, "new", int(time.time()), "RUB"))
    db.commit()
    await screen(
        c, "order",
        f"🧾 <b>Заказ</b>\n\nТовар: <b>{item}</b>\nПолучатель: <b>{target}</b>\n"
        f"К оплате: <b>{money(price, 'RUB')}</b>\n\n"
        f"1. Нажми «Оплатить» и переведи <b>ровно {money(price, 'RUB')}</b>.\n"
        f"2. В комментарии к донату напиши номер: <code>{iid}</code>\n\n"
        f"Оплата подтвердится автоматически в течение минуты "
        f"(заказ ждём 24 часа).",
        kb([("💳 Оплатить", page)],
           [("✅ Я оплатил", f"chkrub:{iid}")],
           [("❌ Отмена", "menu")]))


@dp.callback_query(F.data.startswith("chk:"))
async def check(c: CallbackQuery):
    iid = int(c.data.split(":")[1])
    row = db.execute("select status from orders where invoice_id=?",
                     (iid,)).fetchone()
    if not row:
        return await c.answer("Заказ не найден", show_alert=True)
    if row[0] != "new":
        return await c.answer("Оплата уже принята ✅", show_alert=True)
    res = await crypto("getInvoices", invoice_ids=str(iid))
    if res["items"][0]["status"] != "paid":
        return await c.answer("Пока не оплачено", show_alert=True)
    await process_paid(iid)
    await c.answer("Оплата принята ✅", show_alert=True)


@dp.callback_query(F.data.startswith("chkrub:"))
async def check_rub(c: CallbackQuery):
    """Кнопка «Я оплатил» для рублёвого заказа: сразу опрашиваем DonationAlerts."""
    try:
        iid = int(c.data.split(":")[1])
    except ValueError:
        return await c.answer()
    row = db.execute("select status from orders where invoice_id=?",
                     (iid,)).fetchone()
    if not row:
        return await c.answer("Заказ не найден", show_alert=True)
    if row[0] != "new":
        return await c.answer("Оплата уже принята ✅", show_alert=True)
    try:
        await da_poll_once()
    except Exception as e:
        print("da check error:", repr(e))
    row = db.execute("select status from orders where invoice_id=?",
                     (iid,)).fetchone()
    if row and row[0] != "new":
        return await c.answer("Оплата принята ✅", show_alert=True)
    await c.answer("Пока не вижу оплату. Если уже перевёл — подожди "
                   "полминуты и нажми ещё раз.", show_alert=True)


async def mark_done(iid):
    """Отмечает оплаченный заказ выданным и уведомляет покупателя.

    Используется и кнопкой «Выдано» в Telegram, и веб-панелью.
    Возвращает (код, заказ): код — 'ok', 'not_found' или 'bad_status'.
    """
    row = db.execute("select status, user_id, item, target from orders "
                     "where invoice_id=?", (iid,)).fetchone()
    if not row:
        return "not_found", None
    cur = db.execute(
        "update orders set status='done', done_at=? "
        "where invoice_id=? and status='paid'",
        (int(time.time()), iid))
    db.commit()
    if cur.rowcount == 0:
        return "bad_status", None
    _, user_id, item, target = row
    try:
        await send(user_id, "done",
                   f"🎉 <b>Готово!</b>\n\n{item} отправлено на "
                   f"{html.escape(target)}. Спасибо за покупку 💗")
    except Exception:
        pass
    return "ok", {"invoice_id": iid, "user_id": user_id, "item": item,
                  "target": target}


@dp.callback_query(F.data.startswith("done:"))
async def done(c: CallbackQuery):
    if c.from_user.id != ADMIN_ID:
        return await c.answer("Только админ", show_alert=True)
    iid = int(c.data.split(":")[1])
    code, _ = await mark_done(iid)
    if code != "ok":
        return await c.answer("Заказ не найден" if code == "not_found"
                              else "Уже отмечено", show_alert=True)
    await c.message.edit_text(c.message.html_text + "\n\n✅ <b>Выдано</b>",
                              reply_markup=None)


# ---------- профиль, история, лидерборд ----------
@dp.callback_query(F.data == "profile")
async def profile(c: CallbackQuery):
    await c.answer()
    since = db.execute("select since from users where id=?",
                       (c.from_user.id,)).fetchone()
    cnt, total_ton, total_rub = db.execute(
        "select count(*), "
        "coalesce(sum(case when coalesce(currency,'TON')='TON' then price end),0), "
        "coalesce(sum(case when currency='RUB' then price end),0) "
        "from orders where user_id=? and status in ('paid','done')",
        (c.from_user.id,)).fetchone()
    parts = []
    if total_ton or not total_rub:
        parts.append(f"~{total_ton:.2f} TON")
    if total_rub:
        parts.append(f"~{total_rub:.2f} ₽")
    await screen(
        c, "profile",
        f"👤 <b>Личный кабинет</b>\n\nТвой ID: <code>{c.from_user.id}</code>\n"
        f"В боте с: {since[0] if since else '-'}\n\n"
        f"Покупок: <b>{cnt}</b> ({' · '.join(parts)})",
        kb([("📦 Мои заказы", "history"), ("🏆 Лидерборд", "lb")],
           [("📈 График TON", "ch:d:usd")],
           [("⬅️ Назад", "menu")]))


@dp.callback_query(F.data == "history")
async def history(c: CallbackQuery):
    await c.answer()
    now_ts = time.time()
    rows = db.execute(
        "select item, target, price, status, created, currency from orders "
        "where user_id=? and (status in ('paid','done') "
        "or (status='new' and ((coalesce(currency,'TON')='TON' and created>?) "
        "or (currency='RUB' and created>?)))) "
        "order by created desc limit 10",
        (c.from_user.id, now_ts - 3600, now_ts - RUB_ORDER_TTL)).fetchall()
    names = {"new": "⏳ ждёт оплаты",
             "paid": "💳 оплачено, скоро выдадим",
             "done": "✅ выдано"}
    lines = []
    for item, target, price, status, created, currency in rows:
        when = datetime.fromtimestamp(created).strftime("%d.%m %H:%M")
        lines.append(f"<b>{item}</b> → {html.escape(target)}\n"
                     f"{money(price, currency)} · {names[status]} · {when}")
    text = "📦 <b>Мои заказы</b>\n\n"
    text += ("\n\n".join(lines) if lines
             else "Заказов пока нет. Самое время купить звёзды ⭐")
    await screen(c, "history", text, kb([("⬅️ Назад", "profile")]))


import io, functools
from aiogram.exceptions import TelegramBadRequest
from aiogram.types import BufferedInputFile
try:
    from config import TONAPI_KEY
except ImportError:
    TONAPI_KEY = ""

CH_SPAN = {"d": 86400, "w": 7 * 86400, "m": 30 * 86400}
CH_NAME = {"d": "24ч", "w": "7д", "m": "30д"}
CH_TAG = {"d": "24H", "w": "7D", "m": "30D"}
CH_SIGN = {"usd": "$", "rub": "₽", "uah": "₴"}
live = {}
tcache = {}
frames = {}
HARD_ERR = ("message to edit not found", "message can't be edited",
            "chat not found", "bot was blocked", "user is deactivated",
            "message_id_invalid")
LIVE_EVERY = 5
LIVE_MAX = 20
LIVE_TTL = 1800

FONT_PATHS = [
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/system/fonts/Roboto-Bold.ttf",
    "/system/fonts/Roboto-Regular.ttf",
    "/system/fonts/DroidSans-Bold.ttf",
    "/system/fonts/DroidSans.ttf",
]


async def tonapi(path, params, ttl=20):
    key = (path, tuple(sorted(params.items())))
    now = time.time()
    hit = tcache.get(key)
    if hit and now - hit[0] < ttl:
        return hit[1]
    if len(tcache) > 100:
        for k in [k for k, v in tcache.items() if now - v[0] > 300]:
            tcache.pop(k, None)
    headers = {"Authorization": "Bearer " + TONAPI_KEY} if TONAPI_KEY else {}
    async with http().get("https://tonapi.io" + path, params=params,
                          headers=headers,
                          timeout=aiohttp.ClientTimeout(total=15)) as r:
        if r.status != 200:
            raise RuntimeError(f"tonapi {r.status}")
        data = await r.json(content_type=None)
    tcache[key] = (now, data)
    return data


async def chart_data(period, cur):
    end = int(time.time() // 30 * 30)
    data = await tonapi("/v2/rates/chart", {
        "token": "ton", "currency": cur,
        "start_date": end - CH_SPAN[period], "end_date": end,
        "points_count": 120})
    pts = sorted((float(p[0]), float(p[1])) for p in data["points"])
    if len(pts) < 2:
        raise RuntimeError("мало точек")
    prices = {}
    try:
        r = await tonapi("/v2/rates", {"tokens": "ton",
                                       "currencies": "usd,rub,uah"}, ttl=4)
        t = next(iter(r["rates"].values()))
        prices = {k.upper(): float(v) for k, v in t["prices"].items()}
    except Exception as e:
        print("rates error:", e)
    p = prices.get(cur.upper())
    if p and time.time() > pts[-1][0]:
        pts.append((time.time(), p))
    return pts, prices


def pfmt(v):
    return f"{v:.2f}" if v >= 100 else f"{v:.3f}" if v >= 1 else f"{v:.4f}"


@functools.lru_cache(maxsize=16)
def get_font(size):
    from PIL import ImageFont
    for p in FONT_PATHS:
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, size)
            except Exception:
                pass
    try:
        return ImageFont.load_default(size)
    except TypeError:
        return ImageFont.load_default()


def render_chart(pts, cur, period, price=None):
    from PIL import Image, ImageDraw, ImageFilter
    W, H = 960, 540
    L, R, T, B = 40, 130, 150, 60
    x0, x1, y0, y1 = L, W - R, T, H - B
    bg = Image.new("RGBA", (W, H), (15, 9, 6, 255))
    glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(glow).ellipse((W * 0.15, H * 0.35, W * 0.85, H * 1.05),
                                 fill=(255, 120, 30, 70))
    bg = Image.alpha_composite(bg, glow.filter(ImageFilter.GaussianBlur(90)))
    ts = [p[0] for p in pts]
    vs = [p[1] for p in pts]
    lo, hi = min(vs), max(vs)
    pad = (hi - lo) * 0.08 or hi * 0.01
    lo -= pad
    hi += pad

    def X(t):
        return x0 + (t - ts[0]) / ((ts[-1] - ts[0]) or 1) * (x1 - x0)

    def Y(v):
        return y1 - (v - lo) / ((hi - lo) or 1) * (y1 - y0)

    xy = [(X(t), Y(v)) for t, v in pts]
    d = ImageDraw.Draw(bg)
    f20 = get_font(20)
    muted = (190, 165, 145, 255)
    for i in range(5):
        gy = y0 + (y1 - y0) * i / 4
        d.line((x0, gy, x1, gy), fill=(70, 50, 38, 255), width=1)
        d.text((x1 + 12, gy), pfmt(hi - (hi - lo) * i / 4),
               font=f20, fill=muted, anchor="lm")
    fmt_t = "%H:%M" if period == "d" else "%d.%m"
    for i in range(5):
        t = ts[0] + (ts[-1] - ts[0]) * i / 4
        anchor = "lt" if i == 0 else "rt" if i == 4 else "mt"
        d.text((x0 + (x1 - x0) * i / 4, y1 + 14),
               datetime.fromtimestamp(t).strftime(fmt_t),
               font=f20, fill=muted, anchor=anchor)
    area = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(area).polygon(xy + [(x1, y1), (x0, y1)],
                                 fill=(255, 140, 30, 60))
    bg = Image.alpha_composite(bg, area)
    lg = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(lg).line(xy, fill=(255, 150, 40, 255), width=8, joint="curve")
    bg = Image.alpha_composite(bg, lg.filter(ImageFilter.GaussianBlur(7)))
    d = ImageDraw.Draw(bg)
    d.line(xy, fill=(255, 190, 90, 255), width=4, joint="curve")
    lx, ly = xy[-1]
    d.ellipse((lx - 10, ly - 10, lx + 10, ly + 10), fill=(255, 150, 40, 120))
    d.ellipse((lx - 5, ly - 5, lx + 5, ly + 5), fill=(255, 245, 225, 255))
    now = price or vs[-1]
    chg = (now - vs[0]) / vs[0] * 100 if vs[0] else 0
    up = chg >= 0
    d.text((L, 26), f"TON / {cur.upper()}  ·  {CH_TAG[period]}",
           font=get_font(28), fill=(220, 190, 160, 255))
    ptxt = pfmt(now)
    d.text((L, 70), ptxt, font=get_font(60), fill=(255, 248, 235, 255))
    tw = d.textlength(ptxt, font=get_font(60))
    d.text((L + tw + 24, 102), f"{chg:+.2f}%", font=get_font(34),
           fill=(90, 220, 130, 255) if up else (255, 95, 95, 255), anchor="lm")
    buf = io.BytesIO()
    bg.convert("RGB").save(buf, "JPEG", quality=90)
    return buf.getvalue()


def chart_caption(pts, prices, period, cur, live_on=True):
    first = pts[0][1]
    now_p = prices.get(cur.upper(), pts[-1][1])
    chg = (now_p - first) / first * 100 if first else 0
    arrow = "🟢" if chg >= 0 else "🔴"
    others = " · ".join(f"{CH_SIGN[c]}{pfmt(prices[c.upper()])}"
                        for c in CH_SIGN if c.upper() in prices)
    status = (f"⚡ Live, обновлено {datetime.now().strftime('%H:%M:%S')}"
              if live_on else "⏸ Автообновление остановлено, нажми 🔄")
    return (f"📈 <b>TON / {cur.upper()}</b> · {CH_NAME[period]}\n"
            f"💎 <b>{CH_SIGN[cur]}{pfmt(now_p)}</b>  {arrow} {chg:+.2f}%\n\n"
            f"{others}\n\n{status}\n"
            "<i>Данные TonAPI (Tonkeeper), только для справки</i>")


def chart_kb(period, cur):
    def mark(cond, t):
        return f"• {t}" if cond else t
    return kb(
        [(mark(period == k, n), f"ch:{k}:{cur}") for k, n in CH_NAME.items()],
        [(mark(cur == c, f"{sg} {c.upper()}"), f"ch:{period}:{c}")
         for c, sg in CH_SIGN.items()],
        [("🔄 Обновить", f"ch:{period}:{cur}")],
        [("⬅️ Назад", "profile")])


async def put_chart(chat_id, mid, img, cap, markup):
    media = InputMediaPhoto(
        media=BufferedInputFile(img, filename="chart.jpg"), caption=cap)
    try:
        await bot.edit_message_media(media, chat_id=chat_id, message_id=mid,
                                     reply_markup=markup)
    except TelegramBadRequest as e:
        if "not modified" not in str(e).lower():
            raise


async def get_frame(period, cur):
    bucket = int(time.time() // LIVE_EVERY)
    hit = frames.get((period, cur))
    if hit and hit[0] == bucket:
        return hit[1], hit[2], hit[3]
    pts, prices = await chart_data(period, cur)
    img = await asyncio.to_thread(render_chart, pts, cur, period,
                                  prices.get(cur.upper()))
    frames[(period, cur)] = (bucket, img, pts, prices)
    return img, pts, prices


async def live_chart(key, token, period, cur):
    chat_id, mid = key
    started = time.time()
    bad = 0
    last = None
    timeout = False
    while live.get(key) is token:
        await asyncio.sleep(LIVE_EVERY)
        if live.get(key) is not token:
            return
        if time.time() - started > LIVE_TTL:
            timeout = True
            break
        try:
            img, pts, prices = await get_frame(period, cur)
            last = (img, pts, prices)
            cap = chart_caption(pts, prices, period, cur)
            if live.get(key) is not token:
                return
            await put_chart(chat_id, mid, img, cap, chart_kb(period, cur))
            bad = 0
        except TelegramRetryAfter as e:
            await asyncio.sleep(e.retry_after + 1)
        except Exception as e:
            msg = str(e).lower()
            print("live chart error:", repr(e))
            bad += 1
            if any(h in msg for h in HARD_ERR) or bad >= 10:
                break
    if live.get(key) is token:
        live.pop(key, None)
        if timeout and last:
            try:
                img, pts, prices = last
                await put_chart(chat_id, mid, img,
                                chart_caption(pts, prices, period, cur, False),
                                chart_kb(period, cur))
            except Exception as e:
                print("stop error:", repr(e))


@dp.callback_query(F.data.startswith("ch:"))
async def chart(c: CallbackQuery):
    try:
        _, period, cur = c.data.split(":")
    except ValueError:
        return await c.answer()
    if period not in CH_SPAN or cur not in CH_SIGN:
        return await c.answer()
    # график строится пару секунд (TonAPI + отрисовка) — сразу убираем спиннер с кнопки
    await c.answer("Загружаю график…")
    m = c.message
    try:
        img, pts, prices = await get_frame(period, cur)
        can_live = len(live) < LIVE_MAX
        cap = chart_caption(pts, prices, period, cur, can_live)
        markup = chart_kb(period, cur)
        if m.photo:
            await put_chart(m.chat.id, m.message_id, img, cap, markup)
            mid = m.message_id
        else:
            try:
                await bot.delete_message(m.chat.id, m.message_id)
            except Exception:
                pass
            sent = await bot.send_photo(
                m.chat.id, BufferedInputFile(img, filename="chart.jpg"),
                caption=cap, reply_markup=markup)
            mid = sent.message_id
    except Exception as e:
        print("chart error:", repr(e))
        try:
            await m.answer("⚠️ Не удалось получить график, попробуй позже.")
        except Exception:
            pass
        return
    key = (m.chat.id, mid)
    if can_live:
        token = object()
        live[key] = token
        asyncio.create_task(live_chart(key, token, period, cur))
    else:
        live.pop(key, None)


def mask(uname):
    m = re.search(r"@(\w+)", uname)
    s = m.group(1) if m else uname.split(" (")[0]
    return (s[:3] if len(s) > 3 else s[:1]) + "***"


@dp.callback_query(F.data == "lb")
async def lb_menu(c: CallbackQuery):
    await c.answer()
    await screen(
        c, "lb", "🏆 <b>Лидерборд</b>\n\nВыбери период:",
        kb([("📅 Топ дня", "top:day"), ("📆 Топ недели", "top:week")],
           [("🏅 За всё время", "top:all")],
           [("⬅️ Назад", "profile")]))


@dp.callback_query(F.data.startswith("top:"))
async def top(c: CallbackQuery):
    await c.answer()
    period = c.data.split(":")[1]
    now = time.time()
    since = {"day": now - 86400, "week": now - 7 * 86400, "all": 0}[period]
    title = {"day": "📅 Топ дня", "week": "📆 Топ недели",
             "all": "🏅 Топ за всё время"}[period]
    # лидерборд считаем по заказам в TON (рубли не смешиваем с TON)
    rows = db.execute(
        "select user_id, max(uname), sum(price) from orders "
        "where status in ('paid','done') and created>? "
        "and coalesce(currency,'TON')='TON' "
        "group by user_id order by sum(price) desc limit 10",
        (since,)).fetchall()
    medals = ["🥇", "🥈", "🥉"]
    lines = []
    for i, (uid, un, total) in enumerate(rows):
        mark = medals[i] if i < 3 else f"{i + 1}."
        you = " (ты)" if uid == c.from_user.id else ""
        lines.append(f"{mark} {html.escape(mask(un))}{you} — <b>{total:.2f} TON</b>")
    text = f"{title}\n\n"
    text += "\n".join(lines) if lines else "Пока никто ничего не купил. Стань первым! ✨"
    mine = db.execute(
        "select coalesce(sum(price),0) from orders "
        "where user_id=? and status in ('paid','done') and created>? "
        "and coalesce(currency,'TON')='TON'",
        (c.from_user.id, since)).fetchone()[0]
    if mine > 0:
        place = db.execute(
            "select count(*)+1 from (select sum(price) s from orders "
            "where status in ('paid','done') and created>? "
            "and coalesce(currency,'TON')='TON' "
            "group by user_id) where s > ?", (since, mine)).fetchone()[0]
        text += f"\n\n📍 Твоё место: <b>{place}</b> ({mine:.2f} TON)"
    await screen(
        c, "lb", text,
        kb([("📅 День", "top:day"), ("📆 Неделя", "top:week"),
            ("🏅 Всё время", "top:all")],
           [("⬅️ Назад", "lb")]))


async def web_ton_rate():
    """Курс TON для сайта (кэш 60 сек, при ошибке — None)."""
    r = await tonapi("/v2/rates", {"tokens": "ton",
                                   "currencies": "usd,rub,uah"}, ttl=60)
    t = next(iter(r["rates"].values()))
    prices = {k.upper(): float(v) for k, v in t["prices"].items()}
    return prices or None


async def web_da_status():
    """Статус DonationAlerts для админ-панели: работает ли API и задана ли ссылка."""
    page = da_page_url()
    if not DONATIONALERTS_TOKEN:
        return {"configured": False, "ok": False, "page": page,
                "error": "Не задан DONATIONALERTS_TOKEN — оплата рублями "
                         "не будет подтверждаться автоматически"}
    try:
        await da_api("GET", "/alerts/donations", params={"page": 1})
    except Exception as e:
        return {"configured": True, "ok": False, "page": page,
                "error": f"API DonationAlerts: {str(e)[:160]}"}
    # если ссылка ещё не задана, пробуем узнать ник из профиля (нужен scope oauth-user-show)
    if not page:
        try:
            u = await da_user(force=True)
            code = (u.get("code") or u.get("name") or "").strip()
            if code:
                page = da_page_url(code)
        except Exception:
            pass
    return {"configured": True, "ok": True, "page": page,
            "warning": "" if page else
            "Укажи ссылку на страницу доната — без неё кнопка оплаты рублями не появится"}


async def start_web_server():
    """Сайт и админ-панель (webapp.py) на том же порту, что и /health.
    Render сам задаёт PORT и ждёт, что сервис слушает этот порт.
    Локально PORT не задан — сервер не поднимается."""
    port = int(os.environ.get("PORT", "0") or 0)
    if not port:
        return None
    ctx = SimpleNamespace(
        db=db, admin_id=ADMIN_ID, secret=PANEL_SECRET,
        reload_prices=reload_prices, mark_done=mark_done,
        support_url=SUPPORT_URL, ton_rate=web_ton_rate,
        da_status=web_da_status,
        bot_username="ahegaostars_bot")
    from aiohttp import web

    app = webapp.create_app(ctx)
    runner = web.AppRunner(app, access_log=None)
    await runner.setup()
    site = web.TCPSite(runner, "0.0.0.0", port)
    await site.start()
    print(f"web server (site + panel) on 0.0.0.0:{port}")
    return runner, ctx


async def self_ping():
    """Страховка от засыпания Render Free: бесплатный web service засыпает
    после 15 минут без входящего HTTP-трафика, поэтому раз в 8 минут
    стучимся в собственный /health (плюс внешний keep-alive в GitHub Actions).
    Работает только когда поднят веб-сервер (задан PORT)."""
    if not os.environ.get("PORT"):
        return
    url = os.environ.get("RENDER_EXTERNAL_URL", "").strip().rstrip("/") or PUBLIC_URL
    if not url.startswith("http"):
        return
    await asyncio.sleep(45)
    while True:
        try:
            async with http().get(url + "/health",
                                  timeout=aiohttp.ClientTimeout(total=30)) as r:
                await r.read()
                print("self-ping:", r.status, flush=True)
        except Exception as e:
            print("self-ping error:", repr(e), flush=True)
        await asyncio.sleep(480)


async def main():
    web_ctx = None
    started = await start_web_server()
    if started:
        _, web_ctx = started
    asyncio.create_task(state_sync.run_sync(db))
    asyncio.create_task(self_ping())
    me = await bot.get_me()
    print("Запущен как @" + me.username)
    if web_ctx is not None:
        web_ctx.bot_username = me.username
    try:
        from aiogram.types import (BotCommand, BotCommandScopeDefault,
                                   BotCommandScopeChat)
        await bot.set_my_commands(
            [BotCommand(command="start", description="Главное меню")],
            scope=BotCommandScopeDefault())
        await bot.set_my_commands(
            [BotCommand(command="start", description="Главное меню"),
             BotCommand(command="admin", description="Админ-панель")],
            scope=BotCommandScopeChat(chat_id=ADMIN_ID))
    except Exception as e:
        print("commands error:", e)
    await load_local_banners()
    asyncio.create_task(poller())
    asyncio.create_task(da_poller())
    try:
        await dp.start_polling(bot)
    finally:
        await state_sync.flush(db)


if __name__ == "__main__":
    asyncio.run(main())

