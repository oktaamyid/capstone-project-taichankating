"""Jalankan bot Telegram dengan long polling (tanpa URL publik).

cd bot && python -m app.telegram_poll      # baca env dari shell / .env yang sudah di-export
"""

import logging
import time

from .config import Settings
from .main import create_app
from .telegram import TelegramSender

log = logging.getLogger("bot.telegram_poll")


def main() -> None:
    s = Settings()
    if not s.tg_bot_token:
        raise SystemExit("TG_BOT_TOKEN belum diisi")
    sender = TelegramSender(s.tg_bot_token)
    on_update = create_app(s, tg_send=sender.send).state.on_telegram_update
    offset = 0
    log.info("Polling Telegram dimulai. Ctrl+C untuk berhenti.")
    while True:
        try:
            for update in sender.get_updates(offset):
                offset = update["update_id"] + 1
                on_update(update)
        except Exception as exc:  # jaringan putus, dsb.
            log.warning("Polling gagal (%s), coba lagi 5 dtk", exc)
            time.sleep(5)


if __name__ == "__main__":
    main()
