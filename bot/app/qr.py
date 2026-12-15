"""Render isi QRIS (`payments[].qrContent` dari API) jadi gambar PNG untuk dikirim di chat.

WhatsApp dan Telegram menerima file gambar (upload multipart), jadi yang dikirim adalah byte PNG;
`qr_png_base64` tersedia kalau kanal lain butuh data URL.
"""

from __future__ import annotations

import base64
import io

import segno


def qr_png(content: str, scale: int = 8) -> bytes:
    buf = io.BytesIO()
    # Error correction M: cukup tahan untuk layar HP yang di-scan dari HP lain.
    segno.make(content, error="m", micro=False).save(buf, kind="png", scale=scale, border=4)
    return buf.getvalue()


def qr_png_base64(content: str) -> str:
    return "data:image/png;base64," + base64.b64encode(qr_png(content)).decode()
