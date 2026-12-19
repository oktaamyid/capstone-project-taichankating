"""Inti percakapan bot, tidak tergantung kanal (WhatsApp / Telegram).

Alur (docs/api-contract.md#bot-telegram--whatsapp-t35):
1. Pesan masuk -> `POST /v1/intent` (model intent tim).
2. `di_luar_konteks` -> tolak dengan sopan. Intent info (menu/harga/jam/antrean) -> jawab template.
3. `pesan` -> `POST /v1/extract-order` (Gemini + cadangan aturan) -> ringkasan + total perkiraan.
4. Pembeli balas YA -> `POST /v1/orders` -> nomor antrean + link cek antrean.
   Telegram (selama API belum menerima source=telegram): bot minta nomor WA dulu, lalu pesanan
   dikirim sebagai source=whatsapp + customerWa dengan catatan "[via Telegram]".
5. Pembayaran (BOT_PAYMENT): `kasir` = bayar di kasir; `qris` = bot membuat QRIS online
   (`POST /v1/orders/{id}/payments` method=gateway, x-api-key), lalu `GET /v1/orders/{id}`
   -> `payments[].qrContent` -> dikirim sebagai gambar QR.
   Ketik _bayar_ kapan saja untuk menampilkan QRIS pesanan terakhir (juga QRIS yang dibuat kasir).

State per chat disimpan di memori (cukup untuk MVP/demo).
"""

from __future__ import annotations

import logging
import re
import threading
import time
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta

from . import replies as R
from .ai_client import AI, AIError
from .backend import Backend, BackendError, normalize_wa
from .qr import qr_png

log = logging.getLogger(__name__)

YES = {
    "ya",
    "iya",
    "y",
    "yes",
    "ok",
    "oke",
    "okey",
    "betul",
    "benar",
    "lanjut",
    "sip",
    "gas",
    "jadi",
    "setuju",
    "konfirmasi",
    "ya kak",
    "iya kak",
    "ok kak",
}
NO = {
    "batal",
    "tidak",
    "nggak",
    "gak",
    "ga",
    "no",
    "cancel",
    "ga jadi",
    "gak jadi",
    "nggak jadi",
    "tidak jadi",
    "batalkan",
}
INFO_INTENTS = {"tanya_menu", "tanya_harga"}
# Kata yang menandakan pesanan walau model intent menilai pesan sebagai sapaan.
ORDER_WORDS = {"pesan", "pesen", "order", "beli"}
# Kata nama menu yang juga muncul di sapaan ("halo taichan kating"), jadi bukan tanda pesanan.
GENERIC_MENU_WORDS = {"taichan", "sate", "kating", "extra", "air", "es"}
PAY_WORDS = {"bayar", "qris", "link bayar", "cek bayar", "cek pembayaran", "pembayaran", "/bayar"}
# Jawaban atas pilihan pembayaran setelah pesanan dibuat (teks tombol sudah dinormalisasi).
CHOOSE_QRIS = {"qris", "bayar qris", "bayar qris sekarang", "qris sekarang", "bayar sekarang", "1"}
CHOOSE_CASHIER = {
    "kasir",
    "bayar di kasir",
    "di kasir",
    "tunai",
    "cash",
    "nanti",
    "bayar nanti",
    "2",
}
WIB = timedelta(hours=7)
# Status pesanan API v2 (diturunkan dari kolom tahapan).
STATUS_TEXT = {
    "awaiting_payment": "menunggu pembayaran",
    "queued": "masih antre",
    "processing": "sedang dibakar 🔥",
    "ready": "SUDAH SIAP ✅",
    "completed": "sudah selesai",
    "cancelled": "dibatalkan",
}


@dataclass(frozen=True)
class Turn:
    """Hasil satu pesan: balasan + info untuk log WA, disalin saat lock chat masih dipegang."""

    replies: list[R.Reply]
    intent: str | None = None
    confidence: float | None = None
    created_order_id: str | None = None


@dataclass
class ChatState:
    pending: dict | None = None  # draf OrderCreate menunggu konfirmasi
    pending_at: float = 0.0  # time.monotonic() saat draf dibuat
    draft_id: str | None = None  # calon idempotency key untuk POST /v1/orders (T35)
    last_order_id: str | None = None
    # Info pesan yang sedang diproses; hanya dibaca di dalam lock lewat `Turn`.
    last_intent: str | None = None
    last_confidence: float | None = None
    last_created_order_id: str | None = None
    customer_wa: str | None = None  # nomor WA pengirim (62...), wajib untuk POST /v1/orders
    awaiting_phone: bool = False  # draf menunggu nomor WA (Telegram)
    choosing_payment: str | None = None  # id pesanan yang menunggu pilihan QRIS / kasir
    # Satu pesan per chat diproses berurutan: "ya" dua kali cepat tidak membuat pesanan dobel.
    lock: threading.Lock = field(default_factory=threading.Lock)

    def set_pending(self, order: dict) -> None:
        self.pending, self.pending_at, self.draft_id = order, time.monotonic(), str(uuid.uuid4())

    def clear_pending(self) -> None:
        self.pending, self.pending_at, self.draft_id = None, 0.0, None
        self.awaiting_phone = False


@dataclass
class Conversation:
    ai: AI
    backend: Backend
    web_url: str
    # kasir = bayar di kasir; qris = bot membuat QRIS online setelah pesanan dibuat.
    payment_mode: str = "kasir"
    # Draf yang tidak dikonfirmasi dalam waktu ini dianggap batal (default 20 menit).
    pending_ttl_s: float = 20 * 60
    _states: dict[str, ChatState] = field(default_factory=dict)
    _lock: threading.Lock = field(default_factory=threading.Lock)

    def state(self, chat_key: str) -> ChatState:
        with self._lock:
            return self._states.setdefault(chat_key, ChatState())

    # ---- entry point -------------------------------------------------------------------
    def handle(
        self,
        chat_key: str,
        source: str,
        text: str,
        customer_label: str,
        customer_wa: str | None = None,
    ) -> list[R.Reply]:
        return self.handle_turn(chat_key, source, text, customer_label, customer_wa).replies

    def handle_turn(
        self,
        chat_key: str,
        source: str,
        text: str,
        customer_label: str,
        customer_wa: str | None = None,
    ) -> Turn:
        st = self.state(chat_key)
        with st.lock:
            st.last_intent = st.last_confidence = st.last_created_order_id = None
            if customer_wa:  # WhatsApp: nomor pengirim. Telegram: nomor yang diberikan pembeli.
                st.customer_wa = customer_wa
            replies = self._handle(st, source, text, customer_label)
            return Turn(replies, st.last_intent, st.last_confidence, st.last_created_order_id)

    def _handle(self, st: ChatState, source: str, text: str, customer_label: str) -> list[R.Reply]:
        norm = _norm(text)
        if not norm:
            return [R.NOT_UNDERSTOOD]

        expired = False
        if st.pending is not None and time.monotonic() - st.pending_at > self.pending_ttl_s:
            st.clear_pending()
            expired = True

        if st.pending is not None and st.awaiting_phone:
            if norm in NO:
                st.clear_pending()
                return [R.CANCELLED]
            phone = normalize_wa(text)
            if phone is None:
                return [R.AskPhone(R.BAD_PHONE)]
            st.customer_wa, st.awaiting_phone = phone, False
            return self._confirm(st, source, customer_label)

        if st.choosing_payment is not None and norm in CHOOSE_QRIS | CHOOSE_CASHIER:
            order_id, st.choosing_payment = st.choosing_payment, None
            if norm in CHOOSE_CASHIER:
                return [R.PAY_CASHIER_CHOSEN]
            return self._payment(order_id, create=True)

        if st.pending is not None:
            if norm in YES:
                return self._confirm(st, source, customer_label)
            if norm in NO:
                st.clear_pending()
                return [R.CANCELLED]
        elif norm in YES or norm in NO:
            # Balasan "ya"/"ok" tanpa draf aktif tidak boleh membuat pesanan.
            return [R.DRAFT_EXPIRED if expired else R.NOTHING_TO_CONFIRM]

        # Perintah cepat tanpa memanggil AI.
        if norm in {"menu", "daftar menu", "harga", "list menu"}:
            return [self._menu_text()]
        if norm in {"antrean", "antrian", "cek antrean", "cek antrian", "status"}:
            return [self._queue_text(st)]
        if norm in PAY_WORDS:
            if not st.last_order_id:
                return [R.NO_ORDER_YET]
            return self._payment(st.last_order_id, create=self.payment_mode == "qris")
        if norm in {"help", "bantuan", "/start", "start"}:
            return [R.GREETING]

        try:
            intent = self.ai.intent(text)
        except AIError as exc:
            log.warning("Intent gagal, langsung coba ekstraksi: %s", exc)
            intent = {"intent": "pesan", "outOfScope": False}
        else:
            st.last_intent = intent.get("intent")
            st.last_confidence = intent.get("confidence")

        if intent.get("outOfScope") or intent.get("intent") == "di_luar_konteks":
            return [R.OUT_OF_SCOPE]
        name = intent.get("intent")
        if name == "sapaan" and not self._has_order_signal(norm):
            # "halo taichan kating, pesan crispy 2" diklasifikasi sapaan oleh model intent;
            # kalau ada nama menu / kata pesan, tetap diproses sebagai pesanan.
            return [R.GREETING]
        if name == "tanya_jam_buka":
            return [R.HOURS]
        if name in INFO_INTENTS:
            return [self._menu_text()]
        if name == "cek_antrean":
            return [self._queue_text(st)]
        return self._extract(st, text)

    # ---- langkah-langkah ----------------------------------------------------------------
    def _menus(self) -> list[dict]:
        return list(self.backend.list_menus())

    def _has_order_signal(self, norm: str) -> bool:
        tokens = set(norm.split())
        if tokens & ORDER_WORDS:
            return True
        try:
            menus = self._menus()
        except BackendError:
            return False
        menu_words = {w for m in menus for w in _norm(m["name"]).split()} - GENERIC_MENU_WORDS
        return bool(tokens & menu_words)

    def _menu_text(self) -> str:
        try:
            return R.menu_list(self._menus())
        except BackendError:
            return R.MENU_DOWN

    def _queue_text(self, st: ChatState) -> str:
        if not st.last_order_id:
            return R.NO_ORDER_YET
        try:
            t = self.backend.get_queue_ticket(st.last_order_id)
        except BackendError as exc:
            log.warning("Gagal ambil tiket antrean: %s", exc)
            return "Maaf kak, status antrean belum bisa dicek sekarang. Coba lagi sebentar ya."
        status = STATUS_TEXT.get(t["status"], t["status"])
        ahead = ""
        if t["status"] == "queued" and t.get("ordersAhead") is not None:
            ahead = f"\nAda {t['ordersAhead']} pesanan di depan kakak."
        return (
            f"Pesanan *#{t['queueNumber']}* {status}.{ahead}\nPantau: {self._ticket_url(t['id'])}"
        )

    def _extract(self, st: ChatState, text: str) -> list[R.Reply]:
        try:
            menus = self._menus()
        except BackendError as exc:
            log.error("Menu tidak bisa diambil: %s", exc)
            return [R.MENU_DOWN]
        try:
            res = self.ai.extract_order(text, menus)
        except AIError as exc:
            log.error("Ekstraksi gagal: %s", exc)
            return [R.AI_DOWN]

        if res.get("outOfScope"):
            return [R.OUT_OF_SCOPE]
        order, unmatched = res.get("order"), res.get("unmatched") or []
        if not order or not order.get("items"):
            if unmatched and res.get("engine") == "gemini":
                return [_unmatched_text(unmatched) + "\n\nKetik _menu_ untuk lihat yang tersedia."]
            return [R.NOT_UNDERSTOOD]

        st.set_pending(order)
        summary = _summary(order, {m["id"]: m for m in menus})
        if unmatched and res.get("engine") == "gemini":
            summary += "\n\n" + _unmatched_text(unmatched)
        return [summary + "\n\n" + R.CONFIRM_HINT]

    def _confirm(self, st: ChatState, source: str, customer_label: str) -> list[R.Reply]:
        draft = st.pending or {}
        if not st.customer_wa and self.backend.needs_wa_number(source):
            st.awaiting_phone = True
            return [R.AskPhone(R.ASK_PHONE)]
        try:
            # draft_id tetap sama selama draf belum selesai, jadi "YA" ulang setelah timeout
            # mengembalikan pesanan yang sama (Idempotency-Key), bukan pesanan baru.
            order = self.backend.create_order(
                draft,
                source=source,
                customer_name=draft.get("customerName") or customer_label,
                customer_wa=st.customer_wa,
                idempotency_key=st.draft_id or str(uuid.uuid4()),
            )
        except BackendError as exc:
            log.error("Gagal membuat pesanan: %s %s %s", exc.status, exc.code, exc.message)
            if exc.status in (401, 403):
                log.error("Cek SERVICE_API_KEY bot: harus sama dengan SERVICE_API_KEY di API")
            if exc.transient:
                return [R.API_DOWN]
            # Ditolak aturan bisnis (menu tidak ada/stok habis/validasi): pesan API sudah
            # Bahasa Indonesia dan siap ditampilkan. Draf dibuang supaya pembeli pesan ulang.
            st.clear_pending()
            return [f"Maaf kak, pesanan belum bisa dibuat: {exc.message}\n\n" + R.MENU_HINT]

        st.clear_pending()
        st.last_order_id = st.last_created_order_id = order["id"]
        lines = [
            "Pesanan diterima! 🎉",
            f"Nomor antrean: *#{order['queueNumber']}*",
            f"Total: *{R.rupiah(order['totalPrice'])}*",
            f"Pantau antrean: {self._ticket_url(order['id'])}",
        ]
        lines.append("Ketik _cek antrean_ kapan saja untuk lihat posisi pesanan.")
        if self.payment_mode != "qris":
            return ["\n".join(lines[:-1] + [R.PAY_AT_CASHIER, lines[-1]])]
        # Pembeli memilih sendiri: QRIS sekarang atau bayar di kasir saat ambil.
        st.choosing_payment = order["id"]
        return [
            "\n".join(lines),
            R.Choices(R.PAY_CHOICE, (R.PAY_QRIS_OPTION, R.PAY_CASHIER_OPTION)),
        ]

    def _payment(self, order_id: str, *, create: bool) -> list[R.Reply]:
        """QRIS pesanan: baca detail pesanan, buat QRIS (method=gateway) kalau perlu.

        Detail pesanan juga menampilkan QRIS yang dibuat kasir dari dasbor (alur "kasir").
        Detail dibaca dulu supaya pesanan yang sudah lunas/batal tidak memicu 409 dari API.
        """
        try:
            detail = self.backend.get_order(order_id)
            if create and _needs_qris(detail):
                self.backend.start_payment(order_id)
                detail = self.backend.get_order(order_id)
        except BackendError as exc:
            log.warning("QRIS gagal (%s %s): %s", exc.status, exc.code, exc.message)
            return [R.PAY_DOWN]
        if detail.get("status") == "cancelled":
            return ["Pesanan ini sudah dibatalkan kak, jadi tidak perlu dibayar."]
        if _is_paid(detail):
            return [f"Pesanan *#{detail['queueNumber']}* sudah *lunas* ✅ Terima kasih kak!"]
        qris = _usable_qris(detail["payments"])
        if qris is None:
            # Diminta QRIS tapi penyedia tidak memberi kode (mis. status failed): bilang jujur.
            return [R.PAY_DOWN if create else R.PAY_AT_CASHIER]
        caption = [f"Scan QRIS ini untuk bayar *{R.rupiah(qris['amount'])}*."]
        if until := _wib_time(qris.get("expiresAt")):
            caption.append(f"Berlaku sampai {until} WIB.")
        if qris.get("paymentUrl"):
            caption.append(f"Atau bayar lewat link: {qris['paymentUrl']}")
        caption.append("Ketik _bayar_ untuk cek status / minta QRIS baru.")
        return [R.Image(qr_png(qris["qrContent"]), "\n".join(caption))]

    def _ticket_url(self, order_id: str) -> str:
        return f"{self.web_url.rstrip('/')}/antrean?order={order_id}"


def _parse_time(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None


def _is_paid(detail: dict) -> bool:
    return any(p.get("status") == "paid" for p in detail["payments"])


def _needs_qris(detail: dict) -> bool:
    return (
        detail.get("status") != "cancelled"
        and not _is_paid(detail)
        and _usable_qris(detail["payments"]) is None
    )


def _usable_qris(payments: list[dict]) -> dict | None:
    """QRIS gateway terbaru yang masih pending, punya qrContent, dan belum kedaluwarsa."""
    now = datetime.now(UTC)
    for p in reversed(payments):
        if p.get("method") != "gateway" or p.get("status") != "pending" or not p.get("qrContent"):
            continue
        exp = _parse_time(p.get("expiresAt"))
        if exp is None or exp > now:
            return p
    return None


def _wib_time(value: str | None) -> str | None:
    t = _parse_time(value)
    return (t.astimezone(UTC) + WIB).strftime("%H.%M") if t else None


def _norm(text: str) -> str:
    t = re.sub(r"[^\w\s/]", " ", text.lower())
    return re.sub(r"\s+", " ", t).strip()


def _unmatched_text(unmatched: list[str]) -> str:
    names = ", ".join(f"_{u}_" for u in unmatched[:5])
    return f"Maaf kak, {names} tidak ada di menu kami."


def _summary(order: dict, menus: dict[str, dict]) -> str:
    lines = ["Pesanan kakak:"]
    total = 0
    for item in order["items"]:
        menu = menus.get(item["menuId"], {"name": item["menuId"], "price": 0})
        sub = menu["price"] * item["quantity"]
        total += sub
        extra = []
        if item.get("spiceLevel"):
            extra.append(R.SPICE_LABEL.get(item["spiceLevel"], item["spiceLevel"]))
        if item.get("sambalDipisah"):
            extra.append("sambal dipisah")
        if item.get("note"):
            extra.append(item["note"])
        detail = f" ({', '.join(extra)})" if extra else ""
        lines.append(f"• {item['quantity']}x {menu['name']}{detail} — {R.rupiah(sub)}")
    lines.append(f"Jenis: {R.ORDER_TYPE_LABEL.get(order['type'], order['type'])}")
    if order.get("note"):
        lines.append(f"Catatan: {order['note']}")
    lines.append(f"Perkiraan total: *{R.rupiah(total)}*")
    return "\n".join(lines)
