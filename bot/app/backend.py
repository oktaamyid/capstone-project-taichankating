"""Klien API utama v2 (`/v1`, kontrak: docs/api-contract.md#bot-whatsapp--telegram-t35).

Bot tidak menulis ke DB langsung. Lapisan ini menerjemahkan antara bentuk API v2 dan bentuk
yang dipakai percakapan + layanan AI (`ai/` masih memakai nilai lama: `bungkus`, kategori `sate`):

- `HttpBackend`: API sungguhan. Header `x-api-key: SERVICE_API_KEY`, `Idempotency-Key` per draf.
- `MockBackend`: tiruan di memori (menu dari seed), supaya bot bisa dicoba tanpa API/DB.

Bentuk internal yang dikembalikan kedua backend:
- menu:   {id, name, category: sate|minuman|pelengkap|add_on, price: int}
- order:  {id, queueNumber, totalPrice}
- detail: {id, queueNumber, status, totalPrice, payments: [payment]}
- payment: {id, method: cash|qris_manual|gateway, status: pending|paid|..., amount,
            paymentUrl: str|None, qrContent: str|None, expiresAt: str|None}
- ticket: {id, queueNumber, status: queued|processing|ready|completed|cancelled|awaiting_payment,
           ordersAhead: int|None}
"""

from __future__ import annotations

import logging
import re
import threading
import time
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Protocol

import httpx

log = logging.getLogger(__name__)
WIB = timedelta(hours=7)

# Kategori API v2 (nama di tabel menu_categories) -> kategori layanan AI.
CATEGORY_TO_AI = {
    "taichan": "sate",
    "sate": "sate",
    "minuman": "minuman",
    "karbo": "pelengkap",
    "pelengkap": "pelengkap",
    "tambahan": "add_on",
    "add_on": "add_on",
}
# Jenis pesanan dari layanan AI -> API v2.
TYPE_TO_API = {"makan_di_tempat": "dine_in", "bungkus": "takeaway", "pickup_gojek": "gojek_pickup"}
SPICE_NOTE = {
    "tidak_pedas": "tidak pedas",
    "sedang": "pedas sedang",
    "pedas": "pedas",
    "extra_pedas": "extra pedas",
}
# Intent model tim -> enum log WA di API.
INTENT_TO_API = {
    "pesan": "place_order",
    "tanya_menu": "ask_menu",
    "tanya_harga": "ask_menu",
    "cek_antrean": "check_queue",
}
WA_PHONE = re.compile(r"^62[0-9]{8,13}$")
# Error yang layak dicoba ulang dengan Idempotency-Key yang sama (pesanan mungkin belum tercatat).
TRANSIENT_CODES = {"API_UNREACHABLE", "RETRY", "TIMEOUT", "RATE_LIMITED", "INTERNAL"}
# 401/403 = SERVICE_API_KEY kosong/salah (salah konfigurasi di sisi bot, bukan salah pembeli):
# pembeli cukup melihat "sistem gangguan" dan drafnya tetap disimpan.
CONFIG_ERROR_STATUS = {401, 403}


class BackendError(Exception):
    """Error dari API utama. `code`/`message` sama dengan kontrak; `message` siap ditampilkan."""

    def __init__(self, status: int, code: str, message: str, details: Any = None):
        super().__init__(message)
        self.status, self.code, self.message, self.details = status, code, message, details

    @property
    def transient(self) -> bool:
        return (
            self.status >= 500 or self.status in CONFIG_ERROR_STATUS or self.code in TRANSIENT_CODES
        )


class Backend(Protocol):
    def list_menus(self) -> list[dict]: ...
    def create_order(
        self,
        draft: dict,
        *,
        source: str,
        customer_name: str,
        customer_wa: str | None,
        idempotency_key: str,
    ) -> dict: ...
    def get_queue_ticket(self, order_id: str) -> dict: ...
    def log_message(self, entry: dict) -> None: ...
    def get_order(self, order_id: str) -> dict: ...
    def start_payment(self, order_id: str) -> dict | None: ...
    def needs_wa_number(self, source: str) -> bool: ...


def normalize_wa(text: str) -> str | None:
    """Nomor yang diketik pembeli (0812..., +62 812-..., 62812...) -> 62812..., atau None."""
    digits = re.sub(r"[\s\-().]", "", text.strip())
    if digits.startswith("+"):
        digits = digits[1:]
    if not digits.isdigit():
        return None
    if digits.startswith("0"):
        digits = "62" + digits[1:]
    elif digits.startswith("8"):
        digits = "62" + digits
    return digits if WA_PHONE.match(digits) else None


def resolve_source(source: str, accepts_telegram: bool) -> str:
    """Kanal yang dikirim ke API. Selama API belum menerima source=telegram, pesanan Telegram
    dikirim sebagai `whatsapp` dengan nomor WA yang diberikan pembeli (saran backend, PR 12)."""
    return "whatsapp" if source == "telegram" and not accepts_telegram else source


def clip(text: str, limit: int) -> str:
    """Potong ke `limit` unit UTF-16, sama dengan `maxLength` di validasi API (JavaScript).

    Emoji dihitung 2 unit di JS tapi 1 karakter di Python, jadi `text[:limit]` bisa lolos di sini
    tapi ditolak API (422 VALIDATION).
    """
    out, used = [], 0
    for ch in text:
        size = 2 if ord(ch) > 0xFFFF else 1
        if used + size > limit:
            break
        out.append(ch)
        used += size
    return "".join(out)


def item_note(item: dict) -> str | None:
    """Level pedas & sambal dipisah tidak punya kolom di API v2, jadi masuk catatan item."""
    parts = []
    if item.get("spiceLevel"):
        parts.append(SPICE_NOTE.get(item["spiceLevel"], item["spiceLevel"]))
    if item.get("sambalDipisah"):
        parts.append("sambal dipisah")
    if item.get("note"):
        parts.append(str(item["note"]))
    return clip(", ".join(parts), 100) or None


def build_order_body(
    draft: dict,
    source: str,
    customer_name: str,
    customer_wa: str | None,
    channel: str | None = None,
) -> dict:
    """Draf dari layanan AI -> body `POST /v1/orders` (OrderCreate v2).

    Batas sama dengan apps/api (orders/model.ts + CHECK SQL): quantity 1-99, note item <= 100,
    customerName <= 50, notes <= 200, maksimal 30 item.
    """
    items = []
    for it in draft["items"]:
        body = {"menuId": it["menuId"], "quantity": max(1, min(int(it["quantity"]), 99))}
        if note := item_note(it):
            body["note"] = note
        items.append(body)
    order = {
        "customerName": clip(customer_name.strip() or "Pembeli", 50),
        "source": source,
        "type": TYPE_TO_API.get(draft.get("type", ""), "dine_in"),
        "items": items,
    }
    if customer_wa:
        order["customerWa"] = customer_wa
    notes = str(draft.get("note") or "")
    if channel and channel != source:
        # Pesanan Telegram yang dikirim sebagai whatsapp: tandai supaya kasir tahu kanal aslinya.
        notes = f"[via {channel.capitalize()}] {notes}".strip()
    if notes:
        order["notes"] = clip(notes, 200)
    return order


def payment_view(p: dict) -> dict:
    return {
        "id": p["id"],
        "method": p.get("method"),
        "status": p.get("status"),
        "amount": _int(p.get("amount")),
        "paymentUrl": p.get("paymentUrl"),
        "qrContent": p.get("qrContent"),
        "expiresAt": p.get("expiresAt"),
    }


def order_view(o: dict) -> dict:
    return {
        "id": o["id"],
        "queueNumber": o.get("queueNumber"),
        "status": o.get("status"),
        "totalPrice": _int(o.get("totalAmount", o.get("totalPrice"))),
        "payments": [payment_view(p) for p in o.get("payments") or []],
    }


def _int(v: Any) -> int:
    return int(v) if v is not None else 0


@dataclass
class _Cache:
    value: list[dict] | None = None
    at: float = 0.0


class HttpBackend:
    MENU_TTL_S = 300  # kontrak: cache menu ±5 menit

    def __init__(
        self,
        base_url: str,
        api_key: str,
        timeout_s: float = 10,
        client: httpx.Client | None = None,
        accepts_telegram: bool = False,
        cashier_username: str = "",
        cashier_password: str = "",
    ):
        # API v2 saat ini hanya menerima source=whatsapp (+ customerWa). Set True (env
        # API_ACCEPTS_TELEGRAM=1) setelah API mengizinkan source=telegram tanpa customerWa.
        self.accepts_telegram = accepts_telegram
        # Akun kasir khusus bot (saran backend): hanya dipakai untuk POST /v1/orders/{id}/payments
        # method=gateway (QRIS online). Kosong = bot tidak membuat QRIS sendiri.
        self._cashier = (cashier_username, cashier_password)
        self._token: str | None = None
        self._token_lock = threading.Lock()
        headers = {"x-api-key": api_key} if api_key else {}
        self._http = client or httpx.Client(
            base_url=base_url.rstrip("/"), timeout=timeout_s, headers=headers
        )
        if client is not None and api_key:
            self._http.headers.update(headers)
        self._menus = _Cache()

    def _req(self, method: str, path: str, **kw) -> Any:
        try:
            res = self._http.request(method, path, **kw)
        except httpx.HTTPError as exc:
            raise BackendError(503, "API_UNREACHABLE", "API utama tidak bisa dihubungi") from exc
        if res.status_code >= 400:
            try:
                err = res.json()["error"]
            except Exception:  # noqa: BLE001 - bentuk error tidak sesuai kontrak
                err = {"code": "INTERNAL", "message": res.text[:200]}
            raise BackendError(
                res.status_code,
                err.get("code", "INTERNAL"),
                err.get("message", ""),
                err.get("details"),
            )
        return res.json()

    def list_menus(self) -> list[dict]:
        now = time.monotonic()
        if self._menus.value is None or now - self._menus.at > self.MENU_TTL_S:
            data = self._req("GET", "/v1/menus").get("data", [])
            menus = []
            for m in data:
                if not m.get("active", True):
                    continue
                cat = CATEGORY_TO_AI.get(str(m.get("category", "")).strip().lower())
                if cat is None:
                    log.warning(
                        "Kategori menu tidak dikenal, dianggap add_on: %s", m.get("category")
                    )
                    cat = "add_on"
                menus.append(
                    {"id": m["id"], "name": m["name"], "category": cat, "price": _int(m["price"])}
                )
            self._menus = _Cache(menus, now)
        return self._menus.value or []

    def create_order(
        self,
        draft: dict,
        *,
        source: str,
        customer_name: str,
        customer_wa: str | None,
        idempotency_key: str,
    ) -> dict:
        api_source = resolve_source(source, self.accepts_telegram)
        valid_wa = customer_wa if customer_wa and WA_PHONE.match(customer_wa) else None
        if api_source == "whatsapp" and not valid_wa:
            raise BackendError(
                422,
                "WHATSAPP_REQUIRED",
                "Nomor WhatsApp kakak dibutuhkan untuk mencatat pesanan (format 0812... atau "
                "62812...). Atau pesan langsung di kasir ya kak.",
            )
        order = self._req(
            "POST",
            "/v1/orders",
            json=build_order_body(draft, api_source, customer_name, valid_wa, channel=source),
            headers={"idempotency-key": idempotency_key},
        )
        return {
            "id": order["id"],
            "queueNumber": order.get("queueNumber"),
            "totalPrice": _int(order.get("totalAmount")),
        }

    def get_queue_ticket(self, order_id: str) -> dict:
        t = self._req("GET", f"/v1/queue/orders/{order_id}")
        ahead = t.get("ordersAhead")
        return {
            "id": t["id"],
            "queueNumber": t.get("queueNumber"),
            "status": t["status"],
            "ordersAhead": None if ahead is None else _int(ahead),
        }

    def log_message(self, entry: dict) -> None:
        self._req("POST", "/v1/wa/messages", json=entry)

    def needs_wa_number(self, source: str) -> bool:
        return resolve_source(source, self.accepts_telegram) == "whatsapp"

    def get_order(self, order_id: str) -> dict:
        """`GET /v1/orders/{id}` (x-api-key): status + `payments[]` berisi qrContent/paymentUrl."""
        return order_view(self._req("GET", f"/v1/orders/{order_id}"))

    def _login(self) -> str:
        user, password = self._cashier
        res = self._req("POST", "/v1/auth/login", json={"username": user, "password": password})
        return res["token"]

    def start_payment(self, order_id: str) -> dict | None:
        """Buat (atau pakai ulang) QRIS online lewat akun kasir bot. None kalau akun belum diatur.

        API sudah aman dipanggil berulang: QRIS pending yang masih berlaku dipakai ulang.
        """
        if not all(self._cashier):
            return None
        for attempt in range(2):
            with self._token_lock:
                if self._token is None:
                    self._token = self._login()
                token = self._token
            try:
                p = self._req(
                    "POST",
                    f"/v1/orders/{order_id}/payments",
                    json={"method": "gateway"},
                    headers={"authorization": f"Bearer {token}"},
                )
                return payment_view(p)
            except BackendError as exc:
                if exc.status == 401 and attempt == 0:
                    with self._token_lock:  # token kedaluwarsa / password diganti: login ulang
                        self._token = None
                    continue
                raise
        return None


# Salinan apps/api/seed/01_master.sql (menu & harga dari IG @taichankating) untuk mode mock.
MOCK_MENUS: list[dict] = [
    {"id": "M01", "name": "Taichan Original", "category": "sate", "price": 20000},
    {"id": "M02", "name": "Taichan Kulit", "category": "sate", "price": 20000},
    {"id": "M03", "name": "Taichan Mix", "category": "sate", "price": 20000},
    {"id": "M04", "name": "Taichan Crispy", "category": "sate", "price": 23000},
    {"id": "M05", "name": "Taichan Telur Gulung", "category": "sate", "price": 23000},
    {"id": "M06", "name": "Air Mineral", "category": "minuman", "price": 4000},
    {"id": "M07", "name": "Teh Manis", "category": "minuman", "price": 5000},
    {"id": "M14", "name": "Teh Tawar", "category": "minuman", "price": 5000},
    {"id": "M08", "name": "Cappucino", "category": "minuman", "price": 7000},
    {"id": "M09", "name": "Jeruk", "category": "minuman", "price": 7000},
    {"id": "M10", "name": "Nasi", "category": "pelengkap", "price": 4000},
    {"id": "M11", "name": "Lontong", "category": "pelengkap", "price": 4000},
    {"id": "M12", "name": "Mie", "category": "pelengkap", "price": 4000},
    {"id": "M13", "name": "Extra Mozarella", "category": "add_on", "price": 3000},
]


class MockBackend:
    """Tiruan API v2 di memori: nomor antrean per tanggal WIB, Idempotency-Key, log WA."""

    def __init__(
        self,
        menus: list[dict] | None = None,
        accepts_telegram: bool = False,
        payments_enabled: bool = True,
    ):
        self.menus = [dict(m) for m in (menus or MOCK_MENUS)]
        self.orders: dict[str, dict] = {}
        self.by_key: dict[str, str] = {}
        self.wa_log: list[dict] = []
        self.accepts_telegram = accepts_telegram
        self.payments_enabled = payments_enabled

    def list_menus(self) -> list[dict]:
        return self.menus

    def create_order(
        self,
        draft: dict,
        *,
        source: str,
        customer_name: str,
        customer_wa: str | None,
        idempotency_key: str,
    ) -> dict:
        if idempotency_key in self.by_key:
            o = self.orders[self.by_key[idempotency_key]]
            return {"id": o["id"], "queueNumber": o["queueNumber"], "totalPrice": o["totalPrice"]}
        api_source = resolve_source(source, self.accepts_telegram)
        if api_source == "whatsapp" and not (customer_wa and WA_PHONE.match(customer_wa)):
            raise BackendError(422, "WHATSAPP_REQUIRED", "Nomor WhatsApp wajib diisi (62...)")
        body = build_order_body(draft, api_source, customer_name, customer_wa, channel=source)
        by_id = {m["id"]: m for m in self.menus}
        missing = [i["menuId"] for i in body["items"] if i["menuId"] not in by_id]
        if missing:
            raise BackendError(422, "INVALID_INPUT", f"Menu tidak ditemukan: {', '.join(missing)}")
        now = datetime.now(UTC)
        business_date = (now + WIB).date().isoformat()
        queue = 1 + sum(1 for o in self.orders.values() if o["businessDate"] == business_date)
        order = {
            "id": str(uuid.uuid4()),
            "businessDate": business_date,
            "queueNumber": queue,
            "status": "queued",
            "body": body,
            "payments": [],
            "totalPrice": sum(by_id[i["menuId"]]["price"] * i["quantity"] for i in body["items"]),
        }
        self.orders[order["id"]] = order
        self.by_key[idempotency_key] = order["id"]
        return {"id": order["id"], "queueNumber": queue, "totalPrice": order["totalPrice"]}

    def get_queue_ticket(self, order_id: str) -> dict:
        order = self.orders.get(order_id)
        if order is None:
            raise BackendError(404, "NOT_FOUND", "Pesanan tidak ditemukan")
        ahead = sum(
            1
            for o in self.orders.values()
            if o["businessDate"] == order["businessDate"]
            and o["status"] in ("queued", "processing")
            and o["queueNumber"] < order["queueNumber"]
        )
        active = order["status"] in ("queued", "processing")
        return {
            "id": order["id"],
            "queueNumber": order["queueNumber"],
            "status": order["status"],
            "ordersAhead": ahead if active else None,
        }

    def log_message(self, entry: dict) -> None:
        self.wa_log.append(entry)

    def needs_wa_number(self, source: str) -> bool:
        return resolve_source(source, self.accepts_telegram) == "whatsapp"

    def _order(self, order_id: str) -> dict:
        order = self.orders.get(order_id)
        if order is None:
            raise BackendError(404, "NOT_FOUND", "Pesanan tidak ditemukan")
        return order

    def get_order(self, order_id: str) -> dict:
        o = self._order(order_id)
        return {
            "id": o["id"],
            "queueNumber": o["queueNumber"],
            "status": o["status"],
            "totalPrice": o["totalPrice"],
            "payments": [dict(p) for p in o["payments"]],
        }

    def start_payment(self, order_id: str) -> dict | None:
        """Tiru gateway mock API (`MOCK-QRIS|ref|nominal`), pakai ulang QRIS yang masih pending."""
        if not self.payments_enabled:
            return None
        o = self._order(order_id)
        for p in o["payments"]:
            if p["method"] == "gateway" and p["status"] == "pending":
                return dict(p)
        expires = datetime.now(UTC) + timedelta(minutes=15)
        p = {
            "id": str(uuid.uuid4()),
            "method": "gateway",
            "status": "pending",
            "amount": o["totalPrice"],
            "paymentUrl": None,
            "qrContent": f"MOCK-QRIS|{o['id']}|{o['totalPrice']}",
            "expiresAt": expires.isoformat().replace("+00:00", "Z"),
        }
        o["payments"].append(p)
        return dict(p)

    def mark_paid(self, order_id: str) -> None:
        """Hanya untuk demo/test: simulasi pembeli membayar QRIS."""
        for p in self._order(order_id)["payments"]:
            if p["status"] == "pending":
                p["status"] = "paid"


def build_backend(
    mode: str,
    api_url: str,
    api_key: str,
    timeout_s: float,
    accepts_telegram: bool = False,
    cashier_username: str = "",
    cashier_password: str = "",
) -> Backend:
    if mode == "http":
        if not api_key:
            log.error("BACKEND_MODE=http tapi SERVICE_API_KEY kosong: POST /v1/orders akan 401")
        return HttpBackend(
            api_url,
            api_key,
            timeout_s,
            accepts_telegram=accepts_telegram,
            cashier_username=cashier_username,
            cashier_password=cashier_password,
        )
    return MockBackend(accepts_telegram=accepts_telegram)
