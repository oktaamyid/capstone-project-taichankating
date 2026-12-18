import hashlib
import hmac
import json

import pytest
from fastapi.testclient import TestClient

from app import replies as R
from app.ai_client import AIError
from app.backend import BackendError, MockBackend
from app.config import Settings
from app.conversation import Conversation
from app.main import create_app
from app.replies import AskPhone, Choices, Image
from app.whatsapp import customer_label, parse_messages, verify_signature


class FakeAI:
    def __init__(self, intent=None, extract=None, fail=False):
        self._intent = intent or {"intent": "pesan", "confidence": 0.9, "outOfScope": False}
        self._extract = extract
        self.fail = fail
        self.extract_calls = 0

    def intent(self, text):
        if self.fail:
            raise AIError("down")
        return self._intent

    def extract_order(self, text, menus):
        self.extract_calls += 1
        if self.fail:
            raise AIError("down")
        return self._extract


CRISPY_BUNGKUS = {
    "order": {
        "type": "bungkus",
        "items": [
            {
                "menuId": "M04",
                "quantity": 2,
                "spiceLevel": "pedas",
                "sambalDipisah": True,
                "note": None,
            },
            {
                "menuId": "M07",
                "quantity": 2,
                "spiceLevel": None,
                "sambalDipisah": None,
                "note": None,
            },
        ],
        "customerName": None,
        "note": None,
    },
    "unmatched": [],
    "confidence": 0.9,
    "outOfScope": False,
    "engine": "gemini",
}


def convo(ai, backend=None):
    return Conversation(ai=ai, backend=backend or MockBackend(), web_url="https://web.test")


def say(c, text, key="wa:6281234568111"):
    replies = c.handle(key, "whatsapp", text, "WA ••8111", customer_wa="6281234568111")
    return "\n".join(R.text_of(r) for r in replies)


def test_order_flow_summary_confirm_and_queue():
    backend = MockBackend()
    c = convo(FakeAI(extract=CRISPY_BUNGKUS), backend)

    out = say(c, "crispy 2 pedes sambel pisah es teh 2 bungkus")
    assert "2x Taichan Crispy (pedas, sambal dipisah) — Rp46.000" in out
    assert "2x Teh Manis — Rp10.000" in out
    assert "Bungkus" in out and "Rp56.000" in out and "YA" in out
    assert backend.orders == {}  # belum dibuat sebelum konfirmasi

    out = say(c, "Iya!")
    order = next(iter(backend.orders.values()))
    body = order["body"]  # body POST /v1/orders (API v2)
    assert body["source"] == "whatsapp"
    assert body["type"] == "takeaway"
    assert body["customerName"] == "WA ••8111"
    assert body["customerWa"] == "6281234568111"
    assert body["items"] == [
        {"menuId": "M04", "quantity": 2, "note": "pedas, sambal dipisah"},
        {"menuId": "M07", "quantity": 2},
    ]
    assert order["totalPrice"] == 56000
    assert "#1" in out and "Rp56.000" in out
    assert f"https://web.test/antrean?order={order['id']}" in out

    out = say(c, "cek antrean")
    assert "#1" in out and "0 pesanan di depan" in out


def test_cancel_pending_order():
    backend = MockBackend()
    c = convo(FakeAI(extract=CRISPY_BUNGKUS), backend)
    say(c, "crispy 2")
    assert "dibatalkan" in say(c, "batal")
    assert backend.orders == {}


@pytest.mark.parametrize(
    "ai",
    [
        FakeAI(intent={"intent": "di_luar_konteks", "confidence": 0.3, "outOfScope": True}),
        FakeAI(
            extract={
                "order": None,
                "unmatched": [],
                "confidence": 0.9,
                "outOfScope": True,
                "engine": "gemini",
            }
        ),
    ],
)
def test_out_of_scope_is_refused(ai):
    out = say(convo(ai), "siapa presiden indonesia")
    assert "cuma bisa bantu soal" in out


def test_unknown_menu_is_reported():
    ai = FakeAI(
        extract={
            "order": None,
            "unmatched": ["bakso urat"],
            "confidence": 0.5,
            "outOfScope": False,
            "engine": "gemini",
        }
    )
    out = say(convo(ai), "bakso urat 1")
    assert "bakso urat" in out and "tidak ada di menu" in out


def test_info_intents_use_templates_without_extraction():
    ai = FakeAI(intent={"intent": "tanya_harga", "confidence": 0.9, "outOfScope": False})
    out = say(convo(ai), "harga crispy berapa")
    assert "Taichan Crispy — Rp23.000" in out
    assert ai.extract_calls == 0
    assert "18.00" in say(
        convo(FakeAI(intent={"intent": "tanya_jam_buka", "outOfScope": False})), "buka jam berapa"
    )


def test_ai_down_gives_clear_error():
    out = say(convo(FakeAI(fail=True)), "crispy 2")
    assert "gangguan" in out


def test_api_down_keeps_pending_order_for_retry():
    class DownBackend(MockBackend):
        down = True

        keys: list[str] = []

        def create_order(self, draft, **kw):
            self.keys.append(kw["idempotency_key"])
            if self.down:
                raise BackendError(503, "API_UNREACHABLE", "x")
            return super().create_order(draft, **kw)

    backend = DownBackend()
    c = convo(FakeAI(extract=CRISPY_BUNGKUS), backend)
    say(c, "crispy 2")
    assert "belum* tercatat" in say(c, "ya")
    backend.down = False
    assert "Pesanan diterima" in say(c, "ya")
    # Coba ulang memakai Idempotency-Key yang sama: API mengembalikan pesanan yang sama.
    assert len(backend.keys) == 2 and backend.keys[0] == backend.keys[1]


def test_menu_unavailable_from_api():
    class Unavailable(MockBackend):
        def create_order(self, draft, **kw):
            raise BackendError(409, "RULE_VIOLATION", "Stok Taichan Crispy habis hari ini")

    c = convo(FakeAI(extract=CRISPY_BUNGKUS), Unavailable())
    say(c, "crispy 2")
    out = say(c, "ya")
    assert "Stok Taichan Crispy habis hari ini" in out
    assert "Belum ada pesanan yang menunggu" in say(c, "ya")  # draf dibuang


# ---- WhatsApp webhook -----------------------------------------------------------------

WA_PAYLOAD = {
    "object": "whatsapp_business_account",
    "entry": [
        {
            "changes": [
                {
                    "field": "messages",
                    "value": {
                        "messaging_product": "whatsapp",
                        "contacts": [{"profile": {"name": "Raka"}, "wa_id": "6281234568111"}],
                        "messages": [
                            {
                                "from": "6281234568111",
                                "id": "wamid.1",
                                "type": "text",
                                "text": {"body": "crispy 2 bungkus"},
                            },
                            {
                                "from": "6281234568111",
                                "id": "wamid.2",
                                "type": "image",
                                "image": {},
                            },
                        ],
                    },
                }
            ]
        }
    ],
}


def test_parse_messages_and_label():
    msgs = parse_messages(WA_PAYLOAD)
    assert [(m.message_id, m.text) for m in msgs] == [
        ("wamid.1", "crispy 2 bungkus"),
        ("wamid.2", None),
    ]
    assert customer_label("6281234568111") == "WA ••8111"
    assert parse_messages({"entry": [{"changes": [{"value": {"statuses": [{}]}}]}]}) == []


def test_signature():
    body = b'{"a":1}'
    sig = "sha256=" + hmac.new(b"s3cret", body, hashlib.sha256).hexdigest()
    assert verify_signature("s3cret", body, sig)
    assert not verify_signature("s3cret", body, "sha256=00")
    assert not verify_signature("s3cret", body, None)


def make_client(**kw):
    sent: list[tuple[str, str]] = []
    settings = Settings(wa_verify_token="vt", wa_app_secret="s3cret", tg_webhook_secret="tg", **kw)
    app = create_app(
        settings,
        conversation=convo(FakeAI(extract=CRISPY_BUNGKUS)),
        wa_send=lambda to, body: sent.append((to, body)),
        tg_send=lambda chat, body: sent.append((str(chat), body)),
    )
    return TestClient(app), sent


def test_webhook_verification():
    c, _ = make_client()
    params = {"hub.mode": "subscribe", "hub.verify_token": "vt", "hub.challenge": "12345"}
    res = c.get("/webhook/whatsapp", params=params)
    assert res.status_code == 200 and res.text == "12345"
    res = c.get("/webhook/whatsapp", params=params | {"hub.verify_token": "salah"})
    assert res.status_code == 403


def test_webhook_receives_and_replies_once():
    c, sent = make_client()
    body = json.dumps(WA_PAYLOAD).encode()
    sig = "sha256=" + hmac.new(b"s3cret", body, hashlib.sha256).hexdigest()
    headers = {"x-hub-signature-256": sig, "content-type": "application/json"}

    assert c.post("/webhook/whatsapp", content=body, headers=headers).status_code == 200
    assert c.post("/webhook/whatsapp", content=body, headers=headers).status_code == 200  # retry

    assert len(sent) == 2  # 1 ringkasan + 1 balasan non-teks, retry tidak diproses ulang
    assert sent[0][0] == "6281234568111" and "Taichan Crispy" in sent[0][1]
    assert "pesan teks" in sent[1][1]


def test_webhook_rejects_bad_signature():
    c, sent = make_client()
    res = c.post(
        "/webhook/whatsapp",
        content=json.dumps(WA_PAYLOAD),
        headers={"x-hub-signature-256": "sha256=00"},
    )
    assert res.status_code == 401 and sent == []


def test_telegram_webhook():
    c, sent = make_client()
    update = {"update_id": 7, "message": {"chat": {"id": 99}, "text": "crispy 2"}}
    assert c.post("/webhook/telegram", json=update).status_code == 401
    res = c.post(
        "/webhook/telegram", json=update, headers={"x-telegram-bot-api-secret-token": "tg"}
    )
    assert res.status_code == 200
    assert sent[0][0] == "99" and "Taichan Crispy" in sent[0][1]


# ---- perbaikan dari review PR 10 -------------------------------------------------------


def test_double_yes_creates_only_one_order():
    backend = MockBackend()
    c = convo(FakeAI(extract=CRISPY_BUNGKUS), backend)
    say(c, "crispy 2")
    assert "Pesanan diterima" in say(c, "ya")
    assert "Belum ada pesanan yang menunggu" in say(c, "ya")
    assert len(backend.orders) == 1


def test_concurrent_yes_is_serialized_per_chat():
    import threading

    backend = MockBackend()
    c = convo(FakeAI(extract=CRISPY_BUNGKUS), backend)
    say(c, "crispy 2")
    threads = [threading.Thread(target=say, args=(c, "ya")) for _ in range(5)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert len(backend.orders) == 1


def test_expired_draft_is_not_ordered(monkeypatch):
    import app.conversation as conv

    backend = MockBackend()
    c = convo(FakeAI(extract=CRISPY_BUNGKUS), backend)
    now = [1000.0]
    monkeypatch.setattr(conv.time, "monotonic", lambda: now[0])
    say(c, "crispy 2")
    now[0] += c.pending_ttl_s + 1
    assert "kedaluwarsa" in say(c, "ok")
    assert backend.orders == {}


def test_yes_without_draft_does_not_call_ai():
    ai = FakeAI(extract=CRISPY_BUNGKUS)
    assert "Belum ada pesanan" in say(convo(ai), "gas")
    assert ai.extract_calls == 0


def test_menu_down_message_is_not_about_orders():
    class MenuDown(MockBackend):
        def list_menus(self):
            raise BackendError(503, "API_UNREACHABLE", "x")

    ai = FakeAI(intent={"intent": "tanya_menu", "outOfScope": False}, extract=CRISPY_BUNGKUS)
    c = convo(ai, MenuDown())
    assert "daftar menu belum bisa diambil" in say(c, "menu apa aja")
    assert "daftar menu belum bisa diambil" in say(c, "crispy 2")


def test_webhook_fails_closed_without_app_secret():
    sent: list = []
    app = create_app(
        Settings(wa_verify_token="vt", wa_app_secret=""),
        conversation=convo(FakeAI(extract=CRISPY_BUNGKUS)),
        wa_send=lambda to, body: sent.append(body),
    )
    res = TestClient(app).post("/webhook/whatsapp", json=WA_PAYLOAD)
    assert res.status_code == 401 and sent == []

    app = create_app(
        Settings(wa_verify_token="vt", wa_app_secret="", wa_skip_signature=True),
        conversation=convo(FakeAI(extract=CRISPY_BUNGKUS)),
        wa_send=lambda to, body: sent.append(body),
    )
    assert TestClient(app).post("/webhook/whatsapp", json=WA_PAYLOAD).status_code == 200
    assert sent


def test_telegram_ignores_edited_message_and_keeps_url_underscores():
    from app.telegram import parse_update, plain

    assert (
        parse_update({"update_id": 1, "edited_message": {"chat": {"id": 1}, "text": "ya"}}) is None
    )
    out = plain("Ketik _menu_ ya. Pantau: https://web.test/antrean?order=a_b_c *Total*")
    assert out == "Ketik menu ya. Pantau: https://web.test/antrean?order=a_b_c Total"


def test_webhook_logs_inbound_and_outbound_to_api():
    backend = MockBackend()
    ai = FakeAI(intent={"intent": "pesan", "confidence": 0.93, "outOfScope": False},
                extract=CRISPY_BUNGKUS)  # fmt: skip
    app = create_app(
        Settings(wa_verify_token="vt", wa_app_secret="s3cret"),
        conversation=Conversation(ai=ai, backend=backend, web_url="https://web.test"),
        wa_send=lambda to, body: "wamid.out1",
    )
    payload = json.loads(json.dumps(WA_PAYLOAD))
    payload["entry"][0]["changes"][0]["value"]["messages"] = payload["entry"][0]["changes"][0][
        "value"
    ]["messages"][:1]
    body = json.dumps(payload).encode()
    sig = "sha256=" + hmac.new(b"s3cret", body, hashlib.sha256).hexdigest()
    TestClient(app).post("/webhook/whatsapp", content=body, headers={"x-hub-signature-256": sig})

    inbound, outbound = backend.wa_log
    assert inbound["waMessageId"] == "wamid.1" and inbound["direction"] == "inbound"
    assert inbound["intent"] == "place_order" and inbound["intentConfidence"] == 0.93
    assert outbound["waMessageId"] == "wamid.out1" and outbound["direction"] == "outbound"
    assert "Taichan Crispy" in outbound["body"]


def test_telegram_asks_phone_then_orders_as_whatsapp():
    backend = MockBackend()  # API belum menerima source=telegram
    c = convo(FakeAI(extract=CRISPY_BUNGKUS), backend)
    c.handle("tg:99", "telegram", "crispy 2", "TG ••99")
    [ask] = c.handle("tg:99", "telegram", "ya", "TG ••99")
    assert isinstance(ask, AskPhone) and "nomor WhatsApp" in ask.text
    assert backend.orders == {}
    [bad] = c.handle("tg:99", "telegram", "besok aja", "TG ••99")
    assert isinstance(bad, AskPhone) and "belum valid" in bad.text
    out = c.handle("tg:99", "telegram", "0812-3456-8111", "TG ••99")
    assert "Pesanan diterima" in out[0]
    body = next(iter(backend.orders.values()))["body"]
    assert body["source"] == "whatsapp" and body["customerWa"] == "6281234568111"
    assert body["notes"].startswith("[via Telegram]")
    # Nomor diingat untuk pesanan berikutnya di chat yang sama.
    c.handle("tg:99", "telegram", "crispy 2", "TG ••99")
    assert "Pesanan diterima" in c.handle("tg:99", "telegram", "ya", "TG ••99")[0]


def test_telegram_phone_step_can_be_cancelled():
    backend = MockBackend()
    c = convo(FakeAI(extract=CRISPY_BUNGKUS), backend)
    c.handle("tg:99", "telegram", "crispy 2", "TG ••99")
    c.handle("tg:99", "telegram", "ya", "TG ••99")
    assert c.handle("tg:99", "telegram", "batal", "TG ••99") == [R.CANCELLED]
    assert backend.orders == {}


def test_telegram_contact_only_from_sender():
    from app.telegram import parse_update

    own = {"update_id": 1, "message": {"chat": {"id": 5}, "from": {"id": 5},
           "contact": {"phone_number": "+6281234568111", "user_id": 5}}}  # fmt: skip
    other = {"update_id": 2, "message": {"chat": {"id": 5}, "from": {"id": 5},
             "contact": {"phone_number": "+6289999999999", "user_id": 77}}}  # fmt: skip
    assert parse_update(own).contact_phone == "+6281234568111"
    assert parse_update(other).contact_phone is None


def qris_convo(backend, mode="qris"):
    return Conversation(
        ai=FakeAI(extract=CRISPY_BUNGKUS),
        backend=backend,
        web_url="https://web.test",
        payment_mode=mode,
    )


def test_qris_mode_sends_qr_image_after_order():
    backend = MockBackend()
    c = qris_convo(backend)
    say(c, "crispy 2")
    text, choice = c.handle("wa:6281234568111", "whatsapp", "ya", "WA", "6281234568111")
    assert "Pesanan diterima" in text
    # Pembeli memilih dulu: QRIS sekarang atau bayar di kasir.
    assert isinstance(choice, Choices) and len(choice.options) == 2
    order = next(iter(backend.orders.values()))
    assert order["payments"] == []  # belum ada QRIS sebelum dipilih
    [image] = c.handle("wa:6281234568111", "whatsapp", choice.options[0], "WA", "6281234568111")
    assert isinstance(image, Image) and image.png.startswith(b"\x89PNG")
    assert "Rp56.000" in image.caption and "WIB" in image.caption
    # "bayar" memakai ulang QRIS yang sama (tidak membuat pembayaran baru).
    [again] = c.handle("wa:6281234568111", "whatsapp", "bayar", "WA", "6281234568111")
    assert isinstance(again, Image)
    order = next(iter(backend.orders.values()))
    assert len(order["payments"]) == 1
    backend.mark_paid(order["id"])
    assert "lunas" in say(c, "bayar")


def test_kasir_mode_shows_qris_made_by_cashier():
    backend = MockBackend()
    c = qris_convo(backend, mode="kasir")
    say(c, "crispy 2")
    assert "bayar di kasir" in say(c, "ya")
    assert "bayar di kasir" in say(c, "bayar")  # kasir belum membuat QRIS
    order_id = next(iter(backend.orders))
    backend.start_payment(order_id)  # kasir membuat QRIS dari dasbor
    [image] = c.handle("wa:6281234568111", "whatsapp", "bayar", "WA", "6281234568111")
    assert isinstance(image, Image)


def test_qris_failure_still_confirms_order():
    class PayDown(MockBackend):
        def start_payment(self, order_id):
            raise BackendError(503, "PAYMENT_GATEWAY_DOWN", "Gateway gangguan")

    c = qris_convo(PayDown())
    say(c, "crispy 2")
    assert "Pesanan diterima" in say(c, "ya")
    out = say(c, "qris")
    assert "QRIS sedang tidak tersedia" in out and "kasir" in out


def test_buyer_can_choose_to_pay_at_cashier():
    backend = MockBackend()
    c = qris_convo(backend)
    say(c, "crispy 2")
    say(c, "ya")
    assert "bayar di kasir" in say(c, "🏪 Bayar di kasir").lower()
    order = next(iter(backend.orders.values()))
    assert order["payments"] == []  # tidak membuat QRIS
    # Masih bisa minta QRIS belakangan.
    [image] = c.handle("wa:6281234568111", "whatsapp", "bayar", "WA", "6281234568111")
    assert isinstance(image, Image)


def test_gateway_failed_payment_is_reported_not_hidden():
    class FailedQris(MockBackend):
        def start_payment(self, order_id):
            p = super().start_payment(order_id)
            for q in self._order(order_id)["payments"]:
                q["status"] = "failed"
                q["qrContent"] = None
            return p

    c = qris_convo(FailedQris())
    say(c, "crispy 2")
    say(c, "ya")
    out = say(c, "qris")
    assert "QRIS sedang tidak tersedia" in out


def test_bayar_without_order():
    assert "belum punya pesanan" in say(convo(FakeAI()), "bayar")


def test_whatsapp_image_is_uploaded_then_sent():
    import httpx

    from app.whatsapp import WhatsAppSender

    calls = []

    def handler(req):
        calls.append(req)
        if req.url.path.endswith("/media"):
            return httpx.Response(200, json={"id": "media-1"})
        return httpx.Response(200, json={"messages": [{"id": "wamid.img"}]})

    sender = WhatsAppSender(
        "tok", "PNID", client=httpx.Client(transport=httpx.MockTransport(handler))
    )
    assert sender.send("6281234568111", Image(b"\x89PNG...", "Scan QRIS")) == "wamid.img"
    assert calls[0].url.path == "/v27.0/PNID/media" and b"image/png" in calls[0].content
    sent = json.loads(calls[1].content)
    assert sent["type"] == "image" and sent["image"] == {"id": "media-1", "caption": "Scan QRIS"}


def test_telegram_sends_photo_and_contact_keyboard():
    import httpx

    from app.telegram import TelegramSender

    calls = []

    def handler(req):
        calls.append(req)
        return httpx.Response(200, json={"ok": True})

    tg = TelegramSender("T", client=httpx.Client(transport=httpx.MockTransport(handler)))
    tg.send(5, AskPhone("kirim nomor"))
    ask = json.loads(calls[0].content)
    assert ask["reply_markup"]["keyboard"][0][0]["request_contact"] is True
    tg.send(5, Image(b"\x89PNG", "*Scan* QRIS"))
    assert calls[1].url.path.endswith("/sendPhoto")
    assert b'name="photo"' in calls[1].content and b"remove_keyboard" in calls[1].content


def test_wrong_api_key_keeps_draft_and_hides_raw_error():
    class BadKey(MockBackend):
        bad = True

        def create_order(self, draft, **kw):
            if self.bad:
                raise BackendError(401, "UNAUTHORIZED", "Token tidak berlaku")
            return super().create_order(draft, **kw)

    backend = BadKey()
    c = convo(FakeAI(extract=CRISPY_BUNGKUS), backend)
    say(c, "crispy 2")
    out = say(c, "ya")
    assert "belum* tercatat" in out and "Token tidak berlaku" not in out
    backend.bad = False
    assert "Pesanan diterima" in say(c, "ya")  # draf masih ada


def test_source_is_passed_to_backend():
    backend = MockBackend(accepts_telegram=True)
    c = convo(FakeAI(extract=CRISPY_BUNGKUS), backend)
    c.handle("tg:99", "telegram", "crispy 2", "TG ••99")
    c.handle("tg:99", "telegram", "ya", "TG ••99")
    order = next(iter(backend.orders.values()))
    assert order["body"]["source"] == "telegram" and "customerWa" not in order["body"]


def test_handle_turn_returns_log_info_for_that_message():
    ai = FakeAI(intent={"intent": "pesan", "confidence": 0.81, "outOfScope": False},
                extract=CRISPY_BUNGKUS)  # fmt: skip
    c = convo(ai)
    first = c.handle_turn("wa:6281234568111", "whatsapp", "crispy 2", "WA", "6281234568111")
    assert first.intent == "pesan" and first.confidence == 0.81 and first.created_order_id is None
    second = c.handle_turn("wa:6281234568111", "whatsapp", "ya", "WA", "6281234568111")
    assert second.intent is None and second.created_order_id is not None
