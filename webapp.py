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
import hashlib
import hmac
import json
import os
import time
import traceback
from datetime import datetime, timedelta

from aiohttp import web

SITE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "site")
ASSETS_DIR = os.path.join(SITE_DIR, "assets")
TOKEN_TTL = 90 * 86400
PREM_NAMES = {"3": "3 месяца", "6": "6 месяцев", "12": "1 год"}
ORDER_COLS = ("invoice_id, user_id, uname, item, target, price, status, "
              "created, paid_at, done_at")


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
     paid_at, done_at) = row
    return {
        "invoice_id": iid, "user_id": uid, "uname": uname, "item": item,
        "target": target, "price": float(price), "status": status,
        "created": created, "paid_at": paid_at, "done_at": done_at,
        # счёт Crypto Pay живёт 1 час
        "expired": status == "new" and created + 3600 <= now,
    }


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
    return {"stars": stars, "prem": prem}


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

    def one(sql, args=()):
        row = db.execute(sql, args).fetchone()
        return row[0] if row else 0

    revenue_total = float(one(f"select coalesce(sum(price),0) from orders "
                              f"where {paid}") or 0)
    paid_count = one(f"select count(*) from orders where {paid}") or 0
    done_count = one("select count(*) from orders where status='done'") or 0
    waiting_count = one("select count(*) from orders "
                        "where status='paid'") or 0
    counts = _status_counts(db)
    users = one("select count(*) from users") or 0
    rev24 = float(one(f"select coalesce(sum(price),0) from orders "
                      f"where {paid} and created>?", (now - 86400,)) or 0)
    rev7 = float(one(f"select coalesce(sum(price),0) from orders "
                     f"where {paid} and created>?", (now - 7 * 86400,)) or 0)
    cnt24 = one(f"select count(*) from orders where {paid} and created>?",
                (now - 86400,)) or 0
    cnt7 = one(f"select count(*) from orders where {paid} and created>?",
               (now - 7 * 86400,)) or 0
    avg_check = revenue_total / paid_count if paid_count else 0.0
    conversion = round(paid_count / counts["all"] * 100, 1) if counts["all"] else 0.0

    # выручка по дням за 30 дней (в локальном времени сервера)
    today = datetime.fromtimestamp(now).date()
    days = 30
    start_day = today - timedelta(days=days - 1)
    start_ts = int(datetime.combine(start_day, datetime.min.time()).timestamp())
    rows = db.execute(
        f"select date(created,'unixepoch','localtime') d, count(*), "
        f"coalesce(sum(price),0) from orders where {paid} and created>=? "
        f"group by d", (start_ts,)).fetchall()
    by_day = {r[0]: (r[1], float(r[2])) for r in rows}
    series = []
    for i in range(days):
        d = start_day + timedelta(days=i)
        c, rev = by_day.get(d.isoformat(), (0, 0.0))
        series.append({"date": d.isoformat(), "count": c,
                       "revenue": round(rev, 4)})

    top = [{"item": r[0], "count": r[1], "revenue": round(float(r[2]), 4)}
           for r in db.execute(
               f"select item, count(*), coalesce(sum(price),0) from orders "
               f"where {paid} group by item order by 3 desc, 2 desc limit 6")]
    recent = [_order_dict(r, now) for r in db.execute(
        f"select {ORDER_COLS} from orders order by created desc, "
        f"invoice_id desc limit 8")]
    return {
        "revenue_total": round(revenue_total, 4),
        "paid_count": paid_count, "done_count": done_count,
        "waiting_count": waiting_count, "new_count": counts["new"],
        "all_orders": counts["all"], "users": users,
        "revenue_24h": round(rev24, 4), "revenue_7d": round(rev7, 4),
        "orders_24h": cnt24, "orders_7d": cnt7,
        "avg_check": round(avg_check, 4), "conversion": conversion,
        "series": series, "top_items": top, "recent": recent,
        "now": now,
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
             where o.user_id=u.id and o.status in ('paid','done')) as spent,
            (select max(o.created) from orders o where o.user_id=u.id)
              as last_order
            from users u{where}
            order by spent desc, u.id asc limit ? offset ?""",
        (*args, limit, (page - 1) * limit)).fetchall()
    items = [{"id": r[0], "since": r[1], "uname": r[2], "paid_count": r[3],
              "spent": round(float(r[4]), 4), "last_order": r[5]}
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


def _file(path, cache="no-cache"):
    resp = web.FileResponse(path, headers={"Cache-Control": cache})
    return resp


async def _health(request):
    return web.Response(text="ok")


async def _index(request):
    return _file(os.path.join(SITE_DIR, "index.html"))


async def _admin_page(request):
    return _file(os.path.join(SITE_DIR, "admin.html"))


async def _robots(request):
    return web.Response(text="User-agent: *\nAllow: /$\nDisallow: /admin\n",
                        content_type="text/plain")


async def _favicon(request):
    return _file(os.path.join(ASSETS_DIR, "favicon.svg"),
                 cache="public, max-age=86400")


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
    try:
        stars, prem = _validate_prices(body)
    except ValueError as e:
        return _json({"error": str(e)}, 400)
    try:
        db.execute("delete from prices")
        db.executemany("insert into prices values('stars',?,?)", stars)
        db.executemany("insert into prices values('prem',?,?)", prem)
        db.commit()
    except Exception:
        db.rollback()
        raise
    ctx.reload_prices()
    return _json({"ok": True, "prices": _prices_payload(db)})


def create_app(ctx):
    """ctx: db, admin_id, secret, reload_prices(), mark_done(iid),
    support_url, ton_rate() (опционально), bot_username (опционально)."""
    app = web.Application(middlewares=[_errors_mw, _auth_mw])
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
    app.router.add_static("/assets/", ASSETS_DIR, name="assets")
    return app
