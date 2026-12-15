"""Konfigurasi bot dari environment. Rahasia (token, secret) tidak pernah di-commit."""

import os
from dataclasses import dataclass, field


def _env(name: str, default: str = "") -> str:
    return os.environ.get(name, default).strip()


@dataclass(frozen=True)
class Settings:
    ai_url: str = field(default_factory=lambda: _env("AI_URL", "http://localhost:8000"))
    api_url: str = field(default_factory=lambda: _env("API_URL", "http://localhost:3000"))
    backend_mode: str = field(default_factory=lambda: _env("BACKEND_MODE", "mock"))
    # Sama dengan SERVICE_API_KEY di API (header x-api-key). Minta ke Irfan, jangan di-commit.
    service_api_key: str = field(default_factory=lambda: _env("SERVICE_API_KEY"))
    # 1 setelah API utama menerima source=telegram (tanpa customerWa).
    api_accepts_telegram: bool = field(default_factory=lambda: _env("API_ACCEPTS_TELEGRAM") == "1")
    # kasir = pembeli bayar di kasir; qris = bot kirim gambar QRIS setelah pesanan dibuat.
    bot_payment: str = field(default_factory=lambda: _env("BOT_PAYMENT", "kasir").lower())
    # Akun kasir khusus bot untuk POST /v1/orders/{id}/payments (QRIS online). Jangan di-commit.
    bot_cashier_username: str = field(default_factory=lambda: _env("BOT_CASHIER_USERNAME"))
    bot_cashier_password: str = field(default_factory=lambda: _env("BOT_CASHIER_PASSWORD"))
    # Catat pesan masuk/keluar ke POST /v1/wa/messages (hanya mode http).
    wa_log_enabled: bool = field(default_factory=lambda: _env("WA_LOG", "1") != "0")
    web_url: str = field(default_factory=lambda: _env("WEB_URL", "http://localhost:4321"))
    http_timeout_s: float = field(default_factory=lambda: float(_env("HTTP_TIMEOUT_S", "10")))
    # Harus > GEMINI_TIMEOUT_S di ai/ (8 dtk) + waktu intent, supaya cadangan aturan sempat jalan.
    ai_timeout_s: float = field(default_factory=lambda: float(_env("AI_TIMEOUT_S", "20")))
    pending_ttl_s: float = field(default_factory=lambda: float(_env("PENDING_TTL_S", "1200")))

    wa_access_token: str = field(default_factory=lambda: _env("WA_ACCESS_TOKEN"))
    wa_phone_number_id: str = field(default_factory=lambda: _env("WA_PHONE_NUMBER_ID"))
    wa_verify_token: str = field(default_factory=lambda: _env("WA_VERIFY_TOKEN"))
    wa_app_secret: str = field(default_factory=lambda: _env("WA_APP_SECRET"))
    # Hanya untuk uji lokal tanpa App Secret. Jangan dipakai di deploy.
    wa_skip_signature: bool = field(default_factory=lambda: _env("WA_SKIP_SIGNATURE") == "1")
    wa_graph_version: str = field(default_factory=lambda: _env("WA_GRAPH_VERSION", "v27.0"))

    tg_bot_token: str = field(default_factory=lambda: _env("TG_BOT_TOKEN"))
    tg_webhook_secret: str = field(default_factory=lambda: _env("TG_WEBHOOK_SECRET"))
