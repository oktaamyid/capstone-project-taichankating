"""Kanal WhatsApp Cloud API: verifikasi webhook, terima pesan, kirim balasan.

Dokumentasi Meta: developers.facebook.com/documentation/business-messaging/whatsapp
- GET  /webhook/whatsapp  verifikasi (hub.mode, hub.verify_token, hub.challenge)
- POST /webhook/whatsapp  notifikasi pesan; tanda tangan `X-Hub-Signature-256` dicek dengan
                          App Secret. Balas 200 secepatnya, proses di background (Meta mengirim
                          ulang kalau lambat, jadi id pesan di-dedupe).
"""

from __future__ import annotations

import hashlib
import hmac
import json
import logging
from collections import OrderedDict
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

import httpx

from .replies import AskPhone, Choices, Image, Reply

log = logging.getLogger(__name__)


@dataclass(frozen=True)
class IncomingMessage:
    message_id: str
    wa_id: str  # nomor pengirim (format internasional tanpa +)
    text: str | None  # None untuk pesan non-teks (gambar, stiker, lokasi, ...)


def verify_signature(app_secret: str, body: bytes, header: str | None) -> bool:
    if not header or not header.startswith("sha256="):
        return False
    expected = hmac.new(app_secret.encode(), body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, header.removeprefix("sha256="))


def parse_messages(payload: dict) -> list[IncomingMessage]:
    """Ambil pesan dari payload webhook. Notifikasi status (sent/read) diabaikan."""
    out: list[IncomingMessage] = []
    for entry in payload.get("entry", []):
        for change in entry.get("changes", []):
            value = change.get("value", {})
            for msg in value.get("messages", []) or []:
                kind = msg.get("type")
                text = None
                if kind == "text":
                    text = msg.get("text", {}).get("body")
                elif kind == "interactive":
                    inter = msg.get("interactive", {})
                    reply = inter.get("button_reply") or inter.get("list_reply") or {}
                    text = reply.get("title") or reply.get("id")
                elif kind == "button":
                    text = msg.get("button", {}).get("text")
                out.append(IncomingMessage(msg.get("id", ""), msg.get("from", ""), text))
    return out


def customer_label(wa_id: str) -> str:
    """Nama di daftar antrean tanpa menyimpan nomor lengkap / nama profil (data pribadi)."""
    return f"WA ••{wa_id[-4:]}" if wa_id else "WA"


class Dedupe:
    def __init__(self, size: int = 1000):
        self._seen: OrderedDict[str, None] = OrderedDict()
        self._size = size

    def seen(self, key: str) -> bool:
        if key in self._seen:
            return True
        self._seen[key] = None
        if len(self._seen) > self._size:
            self._seen.popitem(last=False)
        return False


class WhatsAppSender:
    def __init__(
        self,
        token: str,
        phone_number_id: str,
        version: str = "v27.0",
        client: httpx.Client | None = None,
    ):
        base = f"https://graph.facebook.com/{version}/{phone_number_id}"
        self._url = f"{base}/messages"
        self._media_url = f"{base}/media"
        self._headers = {"Authorization": f"Bearer {token}"}
        self._http = client or httpx.Client(timeout=10)

    def send(self, to: str, reply: Reply) -> str | None:
        if isinstance(reply, Image):
            return self.send_image(to, reply.png, reply.caption)
        if isinstance(reply, AskPhone | Choices):
            return self.send_text(to, reply.text)
        return self.send_text(to, reply)

    def send_text(self, to: str, body: str) -> str | None:
        """Kirim teks; kembalikan id pesan dari Meta (wamid.*) untuk log, atau None kalau gagal."""
        return self._post_message(
            to, {"type": "text", "text": {"preview_url": False, "body": body[:4096]}}
        )

    def send_image(self, to: str, png: bytes, caption: str) -> str | None:
        """Upload PNG ke Media API (`POST /{phone-number-id}/media`), lalu kirim pakai media id."""
        res = self._http.post(
            self._media_url,
            headers=self._headers,
            data={"messaging_product": "whatsapp", "type": "image/png"},
            files={"file": ("qris.png", png, "image/png")},
        )
        try:
            media_id = res.json()["id"] if res.status_code < 400 else None
        except (ValueError, KeyError, TypeError):
            media_id = None
        if not media_id:
            log.error("Upload gambar WhatsApp gagal %s: %s", res.status_code, res.text[:300])
            return self.send_text(to, caption)  # minimal pembeli tetap dapat info bayar
        return self._post_message(
            to, {"type": "image", "image": {"id": media_id, "caption": caption[:1024]}}
        )

    def _post_message(self, to: str, content: dict) -> str | None:
        payload = {"messaging_product": "whatsapp", "recipient_type": "individual", "to": to}
        res = self._http.post(self._url, headers=self._headers, json=payload | content)
        if res.status_code >= 400:
            # Error umum nomor uji: 131030 (nomor penerima belum didaftarkan di dashboard),
            # 190 (token kedaluwarsa, token sementara hanya 24 jam).
            log.error("Kirim WhatsApp gagal %s: %s", res.status_code, res.text[:300])
            return None
        try:
            return res.json()["messages"][0]["id"]
        except (ValueError, KeyError, IndexError, TypeError):
            return None


def handle_payload(
    payload: dict,
    handle: Callable[[IncomingMessage], Any],
    send: Callable[[str, Reply], str | None],
    dedupe: Dedupe,
    after: Callable[[IncomingMessage, Any, list[str | None]], None] | None = None,
) -> None:
    for msg in parse_messages(payload):
        if dedupe.seen(msg.message_id):
            continue
        try:
            # `handle` mengembalikan list balasan atau objek dengan `.replies` (conversation.Turn).
            result = handle(msg)
            replies = getattr(result, "replies", result)
            sent_ids = [send(msg.wa_id, reply) for reply in replies]
        except Exception:  # satu pesan gagal tidak boleh menghentikan yang lain
            log.exception("Gagal memproses pesan %s", msg.message_id)
            continue
        if after is not None:
            try:
                after(msg, result, sent_ids)
            except Exception:  # log tidak boleh mengganggu balasan
                log.exception("Gagal mencatat log pesan %s", msg.message_id)


def loads(body: bytes) -> dict:
    try:
        data = json.loads(body or b"{}")
    except ValueError:
        return {}
    return data if isinstance(data, dict) else {}
