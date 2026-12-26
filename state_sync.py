"""Сохранение базы shop.db в GitHub-репозиторий.

Нужно для бесплатных хостингов без постоянного диска (например, Render Free):
локальные файлы там теряются при каждом перезапуске/засыпании сервиса.
База восстанавливается при старте и выгружается после каждого изменения.

Включается переменными окружения:
  GITHUB_TOKEN — токен GitHub с доступом на чтение/запись к STATE_REPO
  STATE_REPO   — "owner/repo" (лучше приватный!)
  STATE_PATH   — путь к файлу в репозитории (по умолчанию shop.db)
Если переменные не заданы, модуль ничего не делает (локальный запуск).
"""
import asyncio
import base64
import json
import os
import sqlite3
import time
import urllib.error
import urllib.parse
import urllib.request

GITHUB_TOKEN = os.environ.get("GITHUB_TOKEN", "").strip()
STATE_REPO = os.environ.get("STATE_REPO", "").strip()
STATE_PATH = os.environ.get("STATE_PATH", "shop.db").strip() or "shop.db"
DB_FILE = os.environ.get("DB_FILE", "shop.db").strip() or "shop.db"
ENABLED = bool(GITHUB_TOKEN and "/" in STATE_REPO)

API = "https://api.github.com"
_sha = None
_dirty = None
_last_pushed_changes = None  # db.total_changes на момент последней успешной выгрузки


def _contents_url():
    path = "/".join(urllib.parse.quote(part) for part in STATE_PATH.split("/"))
    return f"{API}/repos/{STATE_REPO}/contents/{path}"


def _req(method, url, payload=None):
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {
        "Authorization": "Bearer " + GITHUB_TOKEN,
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "ahegaostars-bot",
    }
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            body = r.read().decode("utf-8") or "{}"
            return r.status, json.loads(body)
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", "replace")
        try:
            parsed = json.loads(body)
        except Exception:
            parsed = {"message": body}
        return e.code, parsed


def restore_sync(retries=5):
    """Вызывается ДО открытия shop.db: скачивает сохранённую базу, если она есть."""
    global _sha
    if not ENABLED:
        return False
    url = _contents_url() + "?ref=main"
    for attempt in range(retries):
        try:
            code, data = _req("GET", url)
        except Exception as e:  # сеть недоступна и т.п.
            code, data = 0, {"message": repr(e)}
        if code == 200 and data.get("content"):
            raw = base64.b64decode(data["content"])
            if raw[:16] != b"SQLite format 3\x00":
                print("state: файл в репозитории не похож на SQLite, игнорирую")
                return False
            with open(DB_FILE, "wb") as f:
                f.write(raw)
            for suffix in ("-journal", "-wal", "-shm"):
                try:
                    os.remove(DB_FILE + suffix)
                except OSError:
                    pass
            _sha = data.get("sha")
            print(f"state: база восстановлена из {STATE_REPO}/{STATE_PATH} ({len(raw)} байт)")
            return True
        if code == 404:
            print("state: сохранённой базы ещё нет — стартуем с чистой")
            return False
        print(f"state: не удалось получить базу (HTTP {code}: {str(data)[:160]}), "
              f"попытка {attempt + 1}/{retries}")
        time.sleep(2 + attempt * 2)
    # Без восстановленной базы лучше не стартовать, чтобы не перезаписать данные.
    raise SystemExit("state: не удалось восстановить базу из GitHub")


def _snapshot():
    """Консистентная копия текущей базы (bytes)."""
    src = sqlite3.connect(DB_FILE, timeout=15)
    try:
        dst = sqlite3.connect(":memory:")
        try:
            src.backup(dst)
            return dst.serialize()
        finally:
            dst.close()
    finally:
        src.close()


def _put(data, message):
    payload = {
        "message": message,
        "content": base64.b64encode(data).decode("ascii"),
        "branch": "main",
    }
    if _sha:
        payload["sha"] = _sha
    code, resp = _req("PUT", _contents_url(), payload)
    if code in (200, 201):
        return True, code, resp
    return False, code, resp


def _refresh_sha():
    global _sha
    code, data = _req("GET", _contents_url() + "?ref=main")
    if code == 200:
        _sha = data.get("sha")
    elif code == 404:
        _sha = None


def push_snapshot():
    """Выгружает копию базы в GitHub. Бросает исключение при неудаче."""
    if not ENABLED:
        return
    data = _snapshot()
    for attempt in range(3):
        ok, code, resp = _put(
            data, f"state: {time.strftime('%Y-%m-%d %H:%M:%S')} ({len(data)} байт)")
        if ok:
            return
        if code in (409, 422):
            # кто-то (или прошлый запуск) обновил файл — берём актуальный sha
            _refresh_sha()
            continue
        raise RuntimeError(f"GitHub contents API: HTTP {code} {str(resp)[:200]}")
    raise RuntimeError("GitHub contents API: не удалось обновить файл (конфликт версий)")


def dirty():
    """Сигнал «база изменилась» (вызывается из db.commit())."""
    if _dirty is not None:
        _dirty.set()


async def run_sync(db):
    """Фоновая задача: выгружает базу вскоре после каждого коммита."""
    global _dirty, _last_pushed_changes
    if not ENABLED:
        return
    _dirty = asyncio.Event()
    last = db.total_changes
    # начальный снимок, чтобы файл в репозитории существовал сразу после старта
    try:
        await asyncio.to_thread(push_snapshot)
        print(f"state: синхронизация с {STATE_REPO}/{STATE_PATH} активна")
        _last_pushed_changes = db.total_changes
    except Exception as e:
        print("state initial push error:", e)
        last = -1  # заставит повторить выгрузку в фоне
    while True:
        try:
            await asyncio.wait_for(_dirty.wait(), timeout=60)
        except asyncio.TimeoutError:
            pass
        if not _dirty.is_set() and db.total_changes == last:
            continue
        await asyncio.sleep(0.4)
        _dirty.clear()
        ok = False
        for attempt in range(3):
            try:
                await asyncio.to_thread(push_snapshot)
                ok = True
                break
            except Exception as e:
                print("state push error:", e)
                await asyncio.sleep(2 + attempt * 3)
        if ok:
            last = db.total_changes
            _last_pushed_changes = last
        else:
            await asyncio.sleep(5)
            _dirty.set()


async def flush(db=None):
    """Финальный сброс при штатной остановке процесса.

    Выгружаем, только если после последней выгрузки были изменения: иначе
    старый инстанс при редеплое мог бы перезаписать более свежий снимок,
    который уже успел сделать новый инстанс.
    """
    if not ENABLED:
        return
    pending = db is not None and (
        _last_pushed_changes is None or db.total_changes != _last_pushed_changes)
    if _dirty is not None and _dirty.is_set():
        pending = True
    if not pending:
        print("state: несохранённых изменений нет, финальный сброс не нужен")
        return
    try:
        await asyncio.to_thread(push_snapshot)
        print("state: финальный сброс выполнен")
    except Exception as e:
        print("state flush error:", e)
