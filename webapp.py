"""Веб-сайт и админ-панель бота.

Поднимается в том же процессе, что и бот (aiohttp web server на $PORT):
  /            — публичный лендинг (прайс, шаги, FAQ)
  /admin       — панель управления (заказы, пользователи, статистика, цены)
  /api/...     — JSON API
  /health      — health-check для Render и keep-alive

Доступ к /api/admin/* — по токену, который бот присылает админу командой
/panel (HMAC-подпись от BOT_TOKEN, срок действия 90 дней).
"""
import base64
import gzip
import hashlib
import hmac
import json
import mimetypes
import os
import re
import time
import traceback
from datetime import datetime, timedelta

from aiohttp import web

SITE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "site")
ASSETS_DIR = os.path.join(SITE_DIR, "assets")
TOKEN_TTL = 90 * 86400
PREM_NAMES = {"3": "3 месяца", "6": "6 месяцев", "12": "1 год"}
ORDER_COLS = ("invoice_id, user_id, uname, item, target, price, status, "
              "created, paid_at, done_at, currency, donation_id")


# ---------- токены доступа в панель ----------
def _b64e(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _b64d(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def _sign(payload: str, secret: str) -> str:
    return hmac.new(secret.encode("utf-8"), payload.encode("utf-8"),
                    hashlib.sha256).hexdigest()[:32]


def make_token(admin_id: int, secret: str, ttl: int = TOKEN_TTL) -> str:
    payload = f"{int(admin_id)}:{int(time.time()) + int(ttl)}"
    return _b64e(f"{payload}:{_sign(payload, secret)}".encode("utf-8"))


def check_token(token: str, admin_id: int, secret: str) -> bool:
    try:
        payload, sig = _b64d(token or "").decode("utf-8").rsplit(":", 1)
        uid, exp = payload.split(":", 1)
        return (hmac.compare_digest(sig, _sign(payload, secret))
                and int(uid) == int(admin_id) and int(exp) > time.time())
    except Exception:
        return False


# ---------- данные ----------
def _order_dict(row, now):
    (iid, uid, uname, item, target, price, status, created,
     paid_at, done_at, currency, donation_id) = row
    currency = (currency or "TON").upper()
    # счёт Crypto Pay живёт 1 час, рублёвый заказ DonationAlerts ждём сутки
    ttl = 86400 if currency == "RUB" else 3600
    return {
        "invoice_id": iid, "user_id": uid, "uname": uname, "item": item,
        "target": target, "price": float(price), "status": status,
        "created": created, "paid_at": paid_at, "done_at": done_at,
        "currency": currency, "donation_id": donation_id,
        "expired": status == "new" and created + ttl <= now,
    }


def _rub_prices(db):
    stars, prem = [], []
    for kind, pack, price in db.execute(
            "select kind, pack, price from prices_rub "
            "order by cast(pack as integer)"):
        if kind == "stars":
            stars.append({"pack": pack, "price": float(price)})
        else:
            prem.append({"pack": pack, "price": float(price),
                         "name": PREM_NAMES.get(pack, pack)})
    prem.sort(key=lambda x: int(x["pack"]))
    return {"stars": stars, "prem": prem}


def _prices_payload(db):
    stars, prem = [], []
    for kind, pack, price in db.execute(
            "select kind, pack, price from prices "
            "order by cast(pack as integer)"):
        if kind == "stars":
            stars.append({"pack": pack, "price": float(price)})
        else:
            prem.append({"pack": pack, "price": float(price),
                         "name": PREM_NAMES.get(pack, pack)})
    prem.sort(key=lambda x: int(x["pack"]))
    return {"stars": stars, "prem": prem, "rub": _rub_prices(db)}


def _status_counts(db):
    counts = {"all": 0, "new": 0, "paid": 0, "done": 0}
    for st, cnt in db.execute("select status, count(*) from orders "
                              "group by status"):
        if st in counts:
            counts[st] = cnt
        counts["all"] += cnt
    return counts


def _overview(db, now):
    paid = "status in ('paid','done')"
    ton_expr = "coalesce(currency,'TON')='TON'"
    rub_expr = "currency='RUB'"

    def one(sql, args=()):
        row = db.execute(sql, args).fetchone()
        return row[0] if row else 0

    def cur_rev(expr, since):
        rev, cnt = db.execute(
            f"select coalesce(sum(price),0), count(*) from orders "
            f"where {paid} and {expr} and created>?", (since,)).fetchone()
        return float(rev or 0), int(cnt or 0)

    # выручка, количество и средний чек — отдельно по валютам (TON и ₽)
    totals = {}
    for cur, expr in (("TON", ton_expr), ("RUB", rub_expr)):
        all_rev, all_cnt = cur_rev(expr, 0)
        rev24, cnt24 = cur_rev(expr, now - 86400)
        rev7, cnt7 = cur_rev(expr, now - 7 * 86400)
        totals[cur] = {
            "revenue_total": round(all_rev, 4), "paid_count": all_cnt,
            "avg_check": round(all_rev / all_cnt, 4) if all_cnt else 0.0,
            "revenue_24h": round(rev24, 4), "orders_24h": cnt24,
            "revenue_7d": round(rev7, 4), "orders_7d": cnt7,
        }

    paid_count = one(f"select count(*) from orders where {paid}") or 0
    done_count = one("select count(*) from orders where status='done'") or 0
    waiting_count = one("select count(*) from orders "
                        "where status='paid'") or 0
    counts = _status_counts(db)
    users = one("select count(*) from users") or 0
    conversion = round(paid_count / counts["all"] * 100, 1) if counts["all"] else 0.0

    # выручка по дням за 30 дней (в локальном времени сервера)
    today = datetime.fromtimestamp(now).date()
    days = 30
    start_day = today - timedelta(days=days - 1)
    start_ts = int(datetime.combine(start_day, datetime.min.time()).timestamp())
    rows = db.execute(
        f"select date(created,'unixepoch','localtime') d, count(*), "
        f"coalesce(sum(case when {ton_expr} then price end),0), "
        f"coalesce(sum(case when {rub_expr} then price end),0) "
        f"from orders where {paid} and created>=? group by d",
        (start_ts,)).fetchall()
    by_day = {r[0]: (r[1], float(r[2] or 0), float(r[3] or 0)) for r in rows}
    series = []
    for i in range(days):
        d = start_day + timedelta(days=i)
        c, rev, rev_rub = by_day.get(d.isoformat(), (0, 0.0, 0.0))
        series.append({"date": d.isoformat(), "count": c,
                       "revenue": round(rev, 4),
                       "revenue_rub": round(rev_rub, 4)})

    top = [{"item": r[0], "currency": r[1], "count": r[2],
            "revenue": round(float(r[3]), 4)}
           for r in db.execute(
               f"select item, case when {rub_expr} then 'RUB' else 'TON' end cur, "
               f"count(*), coalesce(sum(price),0) from orders where {paid} "
               f"group by item, cur order by 4 desc, 3 desc limit 14")]
    recent = [_order_dict(r, now) for r in db.execute(
        f"select {ORDER_COLS} from orders order by created desc, "
        f"invoice_id desc limit 8")]
    ton = totals["TON"]
    return {
        # поля TON оставлены для совместимости
        "revenue_total": ton["revenue_total"], "paid_count": paid_count,
        "done_count": done_count, "waiting_count": waiting_count,
        "new_count": counts["new"], "all_orders": counts["all"], "users": users,
        "revenue_24h": ton["revenue_24h"], "revenue_7d": ton["revenue_7d"],
        "orders_24h": ton["orders_24h"], "orders_7d": ton["orders_7d"],
        "avg_check": ton["avg_check"], "conversion": conversion,
        "totals": totals,
        "series": series, "top_items": top, "recent": recent, "now": now,
    }


def _orders_payload(db, status, q, page, limit, now):
    where, args = [], []
    if status in ("new", "paid", "done"):
        where.append("status=?")
        args.append(status)
    if q:
        like = f"%{q}%"
        where.append("(uname like ? or target like ? or item like ? "
                     "or cast(invoice_id as text) like ?)")
        args.extend([like] * 4)
    clause = (" where " + " and ".join(where)) if where else ""
    total = db.execute(f"select count(*) from orders{clause}", args).fetchone()[0]
    pages = max(1, (total + limit - 1) // limit)
    page = min(max(1, page), pages)
    rows = db.execute(
        f"select {ORDER_COLS} from orders{clause} "
        f"order by created desc, invoice_id desc limit ? offset ?",
        (*args, limit, (page - 1) * limit)).fetchall()
    return {"items": [_order_dict(r, now) for r in rows], "total": total,
            "page": page, "pages": pages, "limit": limit,
            "counts": _status_counts(db)}


def _users_payload(db, q, page, limit):
    where, args = "", []
    if q:
        like = f"%{q}%"
        where = (" where (cast(u.id as text) like ? or exists (select 1 from "
                 "orders o2 where o2.user_id=u.id and o2.uname like ?))")
        args = [like, like]
    total = db.execute(f"select count(*) from users u{where}",
                       args).fetchone()[0]
    pages = max(1, (total + limit - 1) // limit)
    page = min(max(1, page), pages)
    rows = db.execute(
        f"""select u.id, u.since,
            (select o.uname from orders o where o.user_id=u.id
             order by o.created desc limit 1) as uname,
            (select count(*) from orders o where o.user_id=u.id
             and o.status in ('paid','done')) as paid_cnt,
            (select coalesce(sum(o.price),0) from orders o
             where o.user_id=u.id and o.status in ('paid','done')
             and coalesce(o.currency,'TON')='TON') as spent,
            (select coalesce(sum(o.price),0) from orders o
             where o.user_id=u.id and o.status in ('paid','done')
             and o.currency='RUB') as spent_rub,
            (select max(o.created) from orders o where o.user_id=u.id)
              as last_order
            from users u{where}
            order by spent desc, spent_rub desc, u.id asc
            limit ? offset ?""",
        (*args, limit, (page - 1) * limit)).fetchall()
    items = [{"id": r[0], "since": r[1], "uname": r[2], "paid_count": r[3],
              "spent": round(float(r[4]), 4), "spent_rub": round(float(r[5]), 4),
              "last_order": r[6]}
             for r in rows]
    return {"items": items, "total": total, "page": page, "pages": pages,
            "limit": limit}


def _validate_prices(body):
    if not isinstance(body, dict):
        raise ValueError("Некорректный формат данных")
    stars_in, prem_in = body.get("stars"), body.get("prem")
    if not isinstance(stars_in, list) or not isinstance(prem_in, list):
        raise ValueError("Нужны списки stars и prem")
    if not 1 <= len(stars_in) <= 30:
        raise ValueError("Должен остаться хотя бы один пакет звёзд (и не больше 30)")

    def price(value, label):
        try:
            p = round(float(value), 4)
        except (TypeError, ValueError):
            raise ValueError(f"{label}: цена должна быть числом")
        if not 0 < p < 100000:
            raise ValueError(f"{label}: цена должна быть больше 0")
        return p

    stars, seen = [], set()
    for it in stars_in:
        if not isinstance(it, dict):
            raise ValueError("Некорректный пакет звёзд")
        pack = str(it.get("pack", "")).strip()
        if not pack.isdigit() or not 0 < int(pack) <= 1_000_000:
            raise ValueError("Количество звёзд — целое число от 1")
        pack = str(int(pack))
        if pack in seen:
            raise ValueError(f"Пакет {pack} ⭐ указан дважды")
        seen.add(pack)
        stars.append((pack, price(it.get("price"), f"{pack} ⭐")))

    prem, seen = [], set()
    for it in prem_in:
        if not isinstance(it, dict):
            raise ValueError("Некорректный пакет Premium")
        pack = str(it.get("pack", "")).strip()
        if pack not in PREM_NAMES:
            raise ValueError("Premium можно купить на 3, 6 или 12 месяцев")
        if pack in seen:
            raise ValueError("Срок Premium указан дважды")
        seen.add(pack)
        prem.append((pack, price(it.get("price"), f"Premium {PREM_NAMES[pack]}")))
    stars.sort(key=lambda x: int(x[0]))
    prem.sort(key=lambda x: int(x[0]))
    return stars, prem


# ---------- HTTP ----------
def _json(data, status=200):
    resp = web.json_response(
        data, status=status,
        dumps=lambda o: json.dumps(o, ensure_ascii=False, separators=(",", ":")))
    resp.headers["Cache-Control"] = "no-store"
    return resp


def _int(value, default, lo, hi):
    try:
        return min(max(int(value), lo), hi)
    except (TypeError, ValueError):
        return default


@web.middleware
async def _gzip_mw(request, handler):
    """Сжимает JSON/HTML-ответы (кроме уже сжатой статики) — меньше трафика на слабой сети."""
    response = await handler(request)
    if (isinstance(response, web.Response) and response.body
            and len(response.body) > 300
            and "Content-Encoding" not in response.headers
            and response.headers.get("Content-Type", "").startswith(_GZIP_TYPES)
            and "gzip" in request.headers.get("Accept-Encoding", "").lower()):
        compressed = gzip.compress(response.body, compresslevel=6)
        if len(compressed) < len(response.body):
            response.body = compressed
            response.headers["Content-Encoding"] = "gzip"
            response.headers["Content-Length"] = str(len(compressed))
            if "Vary" not in response.headers:
                response.headers["Vary"] = "Accept-Encoding"
    return response


@web.middleware
async def _errors_mw(request, handler):
    try:
        return await handler(request)
    except web.HTTPException:
        raise
    except Exception as e:
        traceback.print_exc()
        if request.path.startswith("/api/"):
            return _json({"error": "Внутренняя ошибка сервера"}, 500)
        return web.Response(status=500, text="Internal Server Error")


@web.middleware
async def _auth_mw(request, handler):
    if request.path.startswith("/api/admin/"):
        ctx = request.app["ctx"]
        auth = request.headers.get("Authorization", "")
        token = auth[7:].strip() if auth.lower().startswith("bearer ") else ""
        if not check_token(token, ctx.admin_id, ctx.secret):
            return _json({"error": "unauthorized"}, 401)
    return await handler(request)


# ---------- статика: кэш в памяти, gzip и ETag (быстрая загрузка даже на слабой сети) ----------
_MIME = {
    ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml",
    ".woff2": "font/woff2", ".json": "application/json",
    ".png": "image/png", ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8",
}
_GZIP_TYPES = ("text/", "application/json", "application/javascript", "image/svg+xml")
_STATIC_CACHE = {}


def _static_entry(path):
    st = os.stat(path)
    hit = _STATIC_CACHE.get(path)
    if hit and hit["mtime"] == st.st_mtime_ns and hit["size"] == st.st_size:
        return hit
    with open(path, "rb") as f:
        raw = f.read()
    ext = os.path.splitext(path)[1].lower()
    ctype = _MIME.get(ext) or mimetypes.guess_type(path)[0] or "application/octet-stream"
    compressible = ctype.startswith(_GZIP_TYPES)
    gz = gzip.compress(raw, compresslevel=6) if compressible and len(raw) > 600 else None
    entry = {"mtime": st.st_mtime_ns, "size": st.st_size, "raw": raw, "gz": gz,
             "ctype": ctype, "compressible": compressible,
             "etag": '"' + hashlib.md5(raw).hexdigest() + '"'}
    _STATIC_CACHE[path] = entry
    return entry


def _static_response(request, path, cache_control):
    entry = _static_entry(path)
    headers = {
        "Cache-Control": cache_control,
        "ETag": entry["etag"],
        "Vary": "Accept-Encoding",
        "X-Content-Type-Options": "nosniff",
    }
    if request.headers.get("If-None-Match") == entry["etag"]:
        return web.Response(status=304, headers=headers)
    use_gz = bool(entry["gz"]) and "gzip" in request.headers.get("Accept-Encoding", "").lower()
    if use_gz:
        headers["Content-Encoding"] = "gzip"
    resp = web.Response(body=entry["gz"] if use_gz else entry["raw"], headers=headers)
    resp.headers["Content-Type"] = entry["ctype"]
    return resp


async def _asset(request):
    rel = request.match_info.get("path", "")
    full = os.path.realpath(os.path.join(ASSETS_DIR, rel))
    if not full.startswith(os.path.realpath(ASSETS_DIR) + os.sep) or not os.path.isfile(full):
        raise web.HTTPNotFound()
    ext = os.path.splitext(full)[1].lower()
    if ext in (".woff2", ".svg", ".png", ".ico"):
        cache = "public, max-age=31536000, immutable"
    else:
        cache = "public, max-age=60, must-revalidate"
    return _static_response(request, full, cache)


async def _health(request):
    return web.Response(text="ok")


async def _index(request):
    return _static_response(request, os.path.join(SITE_DIR, "index.html"),
                            "no-cache")


async def _admin_page(request):
    return _static_response(request, os.path.join(SITE_DIR, "admin.html"),
                            "no-cache")


async def _robots(request):
    return web.Response(text="User-agent: *\nAllow: /$\nDisallow: /admin\n",
                        content_type="text/plain")


async def _favicon(request):
    return _static_response(request,
                            os.path.join(ASSETS_DIR, "img", "favicon.png"),
                            "public, max-age=86400")


async def _api_site(request):
    ctx = request.app["ctx"]
    db = ctx.db
    ton = None
    try:
        if ctx.ton_rate is not None:
            ton = await ctx.ton_rate()
    except Exception as e:
        print("site ton rate error:", repr(e))
    done = db.execute("select count(*) from orders "
                      "where status='done'").fetchone()[0]
    paid = db.execute("select count(*) from orders "
                      "where status in ('paid','done')").fetchone()[0]
    users = db.execute("select count(*) from users").fetchone()[0]
    bot_username = getattr(ctx, "bot_username", "") or "ahegaostars_bot"
    return _json({
        "bot": bot_username,
        "bot_url": f"https://t.me/{bot_username}",
        "support_url": ctx.support_url or f"https://t.me/{bot_username}",
        "prices": _prices_payload(db),
        "stats": {"done": done, "paid": paid, "users": users},
        "ton": ton,
        "now": int(time.time()),
    })


async def _api_me(request):
    return _json({"ok": True, "admin_id": request.app["ctx"].admin_id})


async def _api_overview(request):
    db = request.app["ctx"].db
    return _json(_overview(db, int(time.time())))


async def _api_orders(request):
    db = request.app["ctx"].db
    status = (request.query.get("status") or "all").lower()
    if status not in ("all", "new", "paid", "done"):
        status = "all"
    q = (request.query.get("q") or "").strip()[:80]
    page = _int(request.query.get("page"), 1, 1, 100000)
    limit = _int(request.query.get("limit"), 15, 1, 50)
    return _json(_orders_payload(db, status, q, page, limit, int(time.time())))


async def _api_order_done(request):
    ctx = request.app["ctx"]
    try:
        iid = int(request.match_info["iid"])
    except ValueError:
        return _json({"error": "Некорректный номер заказа"}, 400)
    code, _ = await ctx.mark_done(iid)
    if code == "ok":
        row = ctx.db.execute(f"select {ORDER_COLS} from orders "
                             f"where invoice_id=?", (iid,)).fetchone()
        return _json({"ok": True,
                      "order": _order_dict(row, int(time.time()))})
    if code == "not_found":
        return _json({"error": "Заказ не найден"}, 404)
    return _json({"error": "Выдать можно только оплаченный заказ"}, 409)


async def _api_users(request):
    db = request.app["ctx"].db
    q = (request.query.get("q") or "").strip()[:80]
    page = _int(request.query.get("page"), 1, 1, 100000)
    limit = _int(request.query.get("limit"), 15, 1, 50)
    return _json(_users_payload(db, q, page, limit))


async def _api_prices_get(request):
    return _json(_prices_payload(request.app["ctx"].db))


async def _api_prices_put(request):
    ctx = request.app["ctx"]
    db = ctx.db
    try:
        body = await request.json()
    except Exception:
        return _json({"error": "Некорректный JSON"}, 400)
    currency = str(body.get("currency", "TON") if isinstance(body, dict) else "TON").upper()
    if currency not in ("TON", "RUB"):
        return _json({"error": "Валюта должна быть TON или RUB"}, 400)
    try:
        stars, prem = _validate_prices(body)
    except ValueError as e:
        return _json({"error": str(e)}, 400)
    table = "prices" if currency == "TON" else "prices_rub"
    try:
        db.execute(f"delete from {table}")
        db.executemany(f"insert into {table} values('stars',?,?)", stars)
        db.executemany(f"insert into {table} values('prem',?,?)", prem)
        db.commit()
    except Exception:
        db.rollback()
        raise
    ctx.reload_prices()
    return _json({"ok": True, "currency": currency, "prices": _prices_payload(db)})


async def _api_da_status(request):
    ctx = request.app["ctx"]
    fn = getattr(ctx, "da_status", None)
    if fn is None:
        return _json({"configured": False, "ok": False,
                      "error": "DonationAlerts не подключён"})
    try:
        return _json(await fn())
    except Exception as e:
        return _json({"configured": True, "ok": False,
                      "error": str(e)[:200]})


async def _api_da_put(request):
    """Сохраняет ссылку на страницу доната DonationAlerts."""
    ctx = request.app["ctx"]
    db = ctx.db
    try:
        body = await request.json()
    except Exception:
        return _json({"error": "Некорректный JSON"}, 400)
    url = str((body or {}).get("page_url") or "").strip() if isinstance(body, dict) else ""
    if url:
        if not re.match(r"^https?://(www\.)?donationalerts\.com/r/[A-Za-z0-9_.\-]+/?$", url):
            return _json({"error": "Ссылка должна быть вида "
                                   "https://www.donationalerts.com/r/твой_ник"}, 400)
        url = url.rstrip("/")
    db.execute("insert or replace into da_state values('page_url', ?)", (url,))
    db.commit()
    fn = getattr(ctx, "da_status", None)
    data = await fn() if fn else {"configured": False, "ok": False}
    return _json({"ok": True, "da": data})


def create_app(ctx):
    """ctx: db, admin_id, secret, reload_prices(), mark_done(iid),
    support_url, ton_rate() (опционально), bot_username (опционально)."""
    app = web.Application(middlewares=[_gzip_mw, _errors_mw, _auth_mw])
    app["ctx"] = ctx
    app.router.add_get("/health", _health)
    app.router.add_get("/", _index)
    app.router.add_get("/admin", _admin_page)
    app.router.add_get("/admin/", _admin_page)
    app.router.add_get("/robots.txt", _robots)
    app.router.add_get("/favicon.ico", _favicon)
    app.router.add_get("/api/public/site", _api_site)
    app.router.add_get("/api/admin/me", _api_me)
    app.router.add_get("/api/admin/overview", _api_overview)
    app.router.add_get("/api/admin/orders", _api_orders)
    app.router.add_post("/api/admin/orders/{iid}/done", _api_order_done)
    app.router.add_get("/api/admin/users", _api_users)
    app.router.add_get("/api/admin/prices", _api_prices_get)
    app.router.add_put("/api/admin/prices", _api_prices_put)
    app.router.add_get("/api/admin/da", _api_da_status)
    app.router.add_put("/api/admin/da", _api_da_put)
    app.router.add_get("/assets/{path:.*}", _asset)
    return app
