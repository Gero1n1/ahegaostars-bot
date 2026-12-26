# @ahegaostars_bot — продажа Telegram Stars и Premium за TON

Telegram-бот на aiogram 3 (long polling): продаёт звёзды и Telegram Premium,
принимает оплату в TON через Crypto Pay (@CryptoBot), ведёт учёт заказов и
показывает живой график курса TON.

## Что умеет

- Меню: ⭐ звёзды, 🎁 Premium, 👤 профиль, 💬 поддержка.
- Покупка: юзернейм получателя → выбор пакета → счёт Crypto Pay в TON →
  автоматическая проверка оплаты (фондовый поллер раз в 15 сек + кнопка «Я оплатил»).
- Оплаченный заказ приходит в `ORDERS_CHAT` (или админу в личку) с кнопкой
  «✅ Выдано»; после нажатия покупателю уходит уведомление.
- Профиль: история заказов, лидерборд (день/неделя/всё время), живой график
  TON/USD, RUB, UAH (TonAPI + Pillow, автообновление каждые 5 сек до 30 минут).
- Админ: `/admin`, `/cena` (прайс, пакеты, `%`, `prem`, `del`), `/stats`,
  `/broadcast`, `/banners`, `/id`. Баннеры — фото с подписью-ключом
  (`welcome`, `stars`, `prem`, `user`, `order`, `profile`, `history`, `lb`,
  `paid`, `done`) или файлы `<key>.png` рядом с `bot.py`.

## Файлы

| Файл | Назначение |
| --- | --- |
| `bot.py` | весь бот |
| `config.py` | настройки из переменных окружения (и `.env` локально) |
| `state_sync.py` | бэкап/восстановление `shop.db` через приватный GitHub-репозиторий |
| `requirements.txt` | зависимости (aiogram, aiohttp, Pillow) |
| `render.yaml` | Blueprint для Render (free web service) |
| `.github/workflows/keepalive.yml` | пинг сервиса каждые 5 минут, чтобы Render не засыпал |

## Переменные окружения

| Переменная | Обязательно | Описание |
| --- | --- | --- |
| `BOT_TOKEN` | да | токен от @BotFather |
| `CRYPTO_TOKEN` | да (для оплаты) | токен приложения Crypto Pay |
| `ADMIN_ID` | да | Telegram ID админа (узнать: `/id` в боте) |
| `SUPPORT_URL` | нет | ссылка кнопки «Поддержка» |
| `ORDERS_CHAT` | нет | ID группы для заказов; пусто — заказы идут админу |
| `TONAPI_KEY` | нет | ключ TonAPI (без него меньше лимиты) |
| `GITHUB_TOKEN` | на хостинге | токен с доступом к `STATE_REPO` |
| `STATE_REPO` | на хостинге | `owner/repo` приватного репозитория для `shop.db` |
| `STATE_PATH` | нет | путь файла в репозитории (по умолчанию `shop.db`) |
| `PORT` | задаёт Render | если задан — бот поднимает HTTP-сервер `/health` |
| `PYTHON_VERSION` | на Render | `3.12.7` |
| `TZ` | нет | часовой пояс для времени в истории и на графиках (`Europe/Moscow`) |

## Локальный запуск

```powershell
pip install -r requirements.txt
copy .env.example .env   # заполнить BOT_TOKEN, CRYPTO_TOKEN, ADMIN_ID
python bot.py
```

## Хостинг: Render Free + GitHub

Бесплатный Render не даёт постоянного диска и усыпляет web service после
15 минут без входящего HTTP-трафика. Поэтому:

1. **Веб-сервер.** Если задан `PORT` (Render задаёт его сам), бот слушает
   `/health` — это нужно Render'у и пингеру.
2. **База.** `shop.db` после каждого изменения выгружается в приватный
   GitHub-репозиторий (`STATE_REPO`) и восстанавливается при старте
   (`state_sync.py`). Без `GITHUB_TOKEN`/`STATE_REPO` синхронизация выключена.
3. **Не засыпать.** Workflow `keep-alive` дёргает `$APP_URL/health` каждые
   5 минут; раз в сутки коммитит `.keepalive`, чтобы GitHub не отключил
   расписание после 60 дней без активности.
4. **Лимиты Render Free:** 750 инстанс-часов в месяц (одного постоянно
   бодрствующего сервиса хватает: 720–744 ч), 512 MB RAM.

## Админ-команды

```
/admin                 список команд
/cena                  показать цены
/cena 100 1.95         цена пакета звёзд
/cena 600 9.5          новый пакет
/cena del 600          удалить пакет
/cena prem 3 13.5      Premium (3/6/12 мес.)
/cena % 5              все цены +5%
/stats                 статистика продаж
/broadcast текст       рассылка (или ответом на сообщение)
/banners               список баннеров
/id                    ID чата
```
