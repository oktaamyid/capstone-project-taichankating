"""Kanal Telegram (cadangan demo di Project Plan), alur percakapan sama dengan WhatsApp.

Dua cara menjalankan:
- Webhook: POST /webhook/telegram (butuh URL publik), header
  `X-Telegram-Bot-Api-Secret-Token` dicek dengan TG_WEBHOOK_SECRET.
- Polling (paling mudah untuk lokal, tanpa URL publik): `python -m app.telegram_poll`.
"""

from __future__ import annotations

import json
import logging
import re
from dataclasses import dataclass

import httpx

from .replies import AskPhone, Choices, Image, Reply

log = logging.getLogger(__name__)


@dataclass(frozen=True)
class TgMessage:
    update_id: int
    chat_id: int
    text: str | None
    contact_phone: str | None = None  # dari tombol "Bagikan nomor" (hanya nomor milik pengirim)


def parse_update(update: dict) -> TgMessage | None:
    # edited_message sengaja diabaikan: mengedit pesan lama jadi "ya" tidak boleh mengonfirmasi.
    msg = update.get("message")
    if not msg or "chat" not in msg:
        return None
    contact = msg.get("contact") or {}
    sender = (msg.get("from") or {}).get("id")
    # Kontak orang lain yang diteruskan diabaikan: hanya nomor milik pengirim sendiri.
    phone = contact.get("phone_number") if sender and contact.get("user_id") == sender else None
    return TgMessage(update.get("update_id", 0), msg["chat"]["id"], msg.get("text"), phone)


def customer_label(chat_id: int) -> str:
    return f"TG ••{str(chat_id)[-4:]}"


def plain(text: str) -> str:
    """Telegram dikirim tanpa parse_mode; buang penanda *tebal* / _miring_ gaya WhatsApp."""
    # Hanya buang _miring_ yang membungkus kata; "_" di dalam URL/teks pembeli tetap utuh.
    return _ITALIC.sub(r"\1", text.replace("*", ""))


_ITALIC = re.compile(r"(?<![\w/])_([^_\n]+?)_(?![\w/])")


class TelegramSender:
    def __init__(self, token: str, client: httpx.Client | None = None):
        self._base = f"https://api.telegram.org/bot{token}"
        self._http = client or httpx.Client(timeout=35)
        self._keyboard_open: set[int] = set()  # chat yang sedang menampilkan tombol nomor

    def send(self, chat_id: int, reply: Reply) -> None:
        if isinstance(reply, Image):
            self.send_photo(chat_id, reply.png, reply.caption)
        elif isinstance(reply, AskPhone):
            self._keyboard_open.add(chat_id)
            keyboard = {
                "keyboard": [[{"text": "📱 Bagikan nomor", "request_contact": True}]],
                "one_time_keyboard": True,
                "resize_keyboard": True,
            }
            self.send_text(chat_id, reply.text, reply_markup=keyboard)
        elif isinstance(reply, Choices):
            self._keyboard_open.add(chat_id)
            keyboard = {
                "keyboard": [[{"text": option}] for option in reply.options],
                "one_time_keyboard": True,
                "resize_keyboard": True,
            }
            self.send_text(chat_id, reply.text, reply_markup=keyboard)
        else:
            self.send_text(chat_id, reply)

    def send_text(self, chat_id: int, body: str, reply_markup: dict | None = None) -> None:
        payload: dict = {"chat_id": chat_id, "text": plain(body)[:4096]}
        payload["reply_markup"] = reply_markup or self._close_keyboard(chat_id)
        if payload["reply_markup"] is None:
            del payload["reply_markup"]
        self._check(self._http.post(f"{self._base}/sendMessage", json=payload))

    def send_photo(self, chat_id: int, png: bytes, caption: str) -> None:
        data: dict = {"chat_id": str(chat_id), "caption": plain(caption)[:1024]}
        if markup := self._close_keyboard(chat_id):
            data["reply_markup"] = json.dumps(markup)
        res = self._http.post(
            f"{self._base}/sendPhoto", data=data, files={"photo": ("qris.png", png, "image/png")}
        )
        self._check(res)

    def _close_keyboard(self, chat_id: int) -> dict | None:
        if chat_id in self._keyboard_open:
            self._keyboard_open.discard(chat_id)
            return {"remove_keyboard": True}
        return None

    @staticmethod
    def _check(res: httpx.Response) -> None:
        if res.status_code >= 400:
            log.error("Kirim Telegram gagal %s: %s", res.status_code, res.text[:300])

    def get_updates(self, offset: int, timeout: int = 30) -> list[dict]:
        res = self._http.get(
            f"{self._base}/getUpdates", params={"offset": offset, "timeout": timeout}
        )
        res.raise_for_status()
        return res.json().get("result", [])
