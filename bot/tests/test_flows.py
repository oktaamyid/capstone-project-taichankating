"""Alur percakapan yang belum tercakup test_bot.py: perintah cepat, cek antrean per status,
draf diganti, fallback AI, hook link bayar, dan log WhatsApp."""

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
from tests.test_bot import CRISPY_BUNGKUS, WA_PAYLOAD, FakeAI, convo, say


class CountingAI(FakeAI):
    def __init__(self, **kw):
        super().__init__(**kw)
        self.intent_calls = 0

    def intent(self, text):
        self.intent_calls += 1
        return super().intent(text)


def order_once(c, backend):
    say(c, "crispy 2 bungkus")
    out = say(c, "ya")
    assert "Pesanan diterima" in out
    return next(iter(backend.orders.values()))


# ---- perintah cepat (tanpa AI) ---------------------------------------------------------
@pytest.mark.parametrize("text", ["menu", "Menu!", "daftar menu", "harga", "list menu"])
def test_menu_shortcuts_skip_ai(text):
    ai = CountingAI(extract=CRISPY_BUNGKUS)
    out = say(convo(ai), text)
    assert "Menu Taichan Kating" in out and "Taichan Crispy" in out and "Rp23.000" in out
    assert ai.intent_calls == 0 and ai.extract_calls == 0


@pytest.mark.parametrize("text", ["help", "bantuan", "/start", "start"])
def test_help_shortcuts(text):
    ai = CountingAI()
    assert say(convo(ai), text) == R.GREETING
    assert ai.intent_calls == 0


@pytest.mark.parametrize("text", ["", "   ", "!!!", "🙂"])
def test_empty_or_symbol_only_message(text):
    ai = CountingAI()
    assert say(convo(ai), text) == R.NOT_UNDERSTOOD
    assert ai.intent_calls == 0


@pytest.mark.parametrize(
    ("intent", "expected"),
    [
        ("sapaan", R.GREETING),
        ("tanya_jam_buka", R.HOURS),
        ("di_luar_konteks", R.OUT_OF_SCOPE),
    ],
)
def test_template_intents(intent, expected):
    ai = FakeAI(intent={"intent": intent, "confidence": 0.9, "outOfScope": False})
    assert say(convo(ai), "apa aja") == expected
    assert ai.extract_calls == 0


def test_menu_categories_are_grouped_in_order():
    out = say(convo(FakeAI()), "menu")
    positions = [out.index(label) for label in R.CATEGORY_LABEL.values()]
    assert positions == sorted(positions)


# ---- cek antrean -----------------------------------------------------------------------
@pytest.mark.parametrize("text", ["cek antrean", "antrian", "status"])
def test_queue_before_any_order(text):
    assert say(convo(FakeAI()), text) == R.NO_ORDER_YET


def test_queue_via_intent_model():
    backend = MockBackend()
    ai = FakeAI(extract=CRISPY_BUNGKUS)
    c = convo(ai, backend)
    order_once(c, backend)
    ai._intent = {"intent": "cek_antrean", "confidence": 0.8, "outOfScope": False}
    assert "#1" in say(c, "pesanan saya udah sampe mana ya")


@pytest.mark.parametrize(
    ("status", "text", "shows_ahead"),
    [
        ("queued", "masih antre", True),
        ("processing", "sedang dibakar", False),
        ("ready", "SUDAH SIAP", False),
        ("completed", "sudah selesai", False),
        ("cancelled", "dibatalkan", False),
    ],
)
def test_queue_text_per_status(status, text, shows_ahead):
    backend = MockBackend()
    c = convo(FakeAI(extract=CRISPY_BUNGKUS), backend)
    order = order_once(c, backend)
    order["status"] = status
    out = say(c, "cek antrean")
    assert text in out
    assert ("pesanan di depan" in out) is shows_ahead
    assert f"https://web.test/antrean?order={order['id']}" in out


def test_queue_counts_orders_from_other_chats_ahead():
    backend = MockBackend()
    ai = FakeAI(extract=CRISPY_BUNGKUS)
    c = convo(ai, backend)
    for n in ("6281111111111", "6282222222222"):
        c.handle(f"wa:{n}", "whatsapp", "crispy 2", "WA", customer_wa=n)
        c.handle(f"wa:{n}", "whatsapp", "ya", "WA", customer_wa=n)
    out = "\n".join(c.handle("wa:6282222222222", "whatsapp", "cek antrean", "WA", "6282222222222"))
    assert "#2" in out and "Ada 1 pesanan di depan" in out


def test_queue_backend_error_is_friendly():
    class Down(MockBackend):
        def get_queue_ticket(self, order_id):
            raise BackendError(503, "API_UNREACHABLE", "x")

    backend = Down()
    c = convo(FakeAI(extract=CRISPY_BUNGKUS), backend)
    order_once(c, backend)
    assert "belum bisa dicek" in say(c, "cek antrean")


def test_queue_tracks_only_latest_order():
    backend = MockBackend()
    c = convo(FakeAI(extract=CRISPY_BUNGKUS), backend)
    order_once(c, backend)
    say(c, "crispy 2 lagi")
    say(c, "ya")
    assert "#2" in say(c, "cek antrean")


# ---- draf & konfirmasi -----------------------------------------------------------------
@pytest.mark.parametrize("yes", ["YA", "Ya!", "ok kak", "oke", "gas", "konfirmasi"])
def test_yes_variants_confirm(yes):
    backend = MockBackend()
    c = convo(FakeAI(extract=CRISPY_BUNGKUS), backend)
    say(c, "crispy 2")
    assert "Pesanan diterima" in say(c, yes)


@pytest.mark.parametrize("no", ["BATAL", "ga jadi", "cancel", "tidak"])
def test_no_variants_cancel(no):
    backend = MockBackend()
    c = convo(FakeAI(extract=CRISPY_BUNGKUS), backend)
    say(c, "crispy 2")
    assert say(c, no) == R.CANCELLED
    assert backend.orders == {}


def test_no_without_draft():
    assert say(convo(FakeAI()), "batal") == R.NOTHING_TO_CONFIRM


def test_new_order_text_replaces_draft_with_new_idempotency_key():
    keys = []

    class Spy(MockBackend):
        def create_order(self, draft, **kw):
            keys.append(kw["idempotency_key"])
            return super().create_order(draft, **kw)

    backend = Spy()
    ai = FakeAI(extract=CRISPY_BUNGKUS)
    c = convo(ai, backend)
    say(c, "crispy 2")
    first_draft = c.state("wa:6281234568111").draft_id
    say(c, "eh ganti, crispy 2 sama teh")
    assert ai.extract_calls == 2
    assert c.state("wa:6281234568111").draft_id != first_draft
    say(c, "ya")
    assert len(backend.orders) == 1 and keys == [keys[0]]


def test_summary_shows_items_options_type_and_total():
    out = say(convo(FakeAI(extract=CRISPY_BUNGKUS)), "crispy 2 pedes sambal pisah, teh 2, bungkus")
    assert "2x Taichan Crispy (pedas, sambal dipisah) — Rp46.000" in out
    assert "2x Teh Manis — Rp10.000" in out
    assert "Jenis: Bungkus" in out
    assert "Perkiraan total: *Rp56.000*" in out
    assert "Balas *YA*" in out


def test_confirmed_total_comes_from_backend_not_summary():
    class Pricier(MockBackend):
        def create_order(self, draft, **kw):
            out = super().create_order(draft, **kw)
            return out | {"totalPrice": 99000}

    c = convo(FakeAI(extract=CRISPY_BUNGKUS), Pricier())
    say(c, "crispy 2")
    assert "Total: *Rp99.000*" in say(c, "ya")


def test_customer_name_from_ai_is_used_when_present():
    extract = json.loads(json.dumps(CRISPY_BUNGKUS))
    extract["order"]["customerName"] = "Raka"
    backend = MockBackend()
    c = convo(FakeAI(extract=extract), backend)
    say(c, "crispy 2 atas nama raka")
    say(c, "ya")
    assert next(iter(backend.orders.values()))["body"]["customerName"] == "Raka"


def test_customer_label_is_default_name():
    backend = MockBackend()
    c = convo(FakeAI(extract=CRISPY_BUNGKUS), backend)
    order = order_once(c, backend)
    assert order["body"]["customerName"] == "WA ••8111"
    assert order["body"]["customerWa"] == "6281234568111"


def test_extraction_without_items_or_with_only_unmatched():
    empty = {"order": None, "unmatched": [], "outOfScope": False, "engine": "rules"}
    assert say(convo(FakeAI(extract=empty)), "pesen dong") == R.NOT_UNDERSTOOD
    gemini = {"order": None, "unmatched": ["bakso urat"], "outOfScope": False, "engine": "gemini"}
    assert "_bakso urat_ tidak ada di menu" in say(convo(FakeAI(extract=gemini)), "bakso urat 1")


def test_partial_unmatched_is_shown_under_summary():
    extract = CRISPY_BUNGKUS | {"unmatched": ["es kopi susu"]}
    out = say(convo(FakeAI(extract=extract)), "crispy 2, es kopi susu")
    assert "Taichan Crispy" in out and "_es kopi susu_ tidak ada di menu" in out


def test_extract_out_of_scope():
    extract = {"order": None, "unmatched": [], "outOfScope": True, "engine": "gemini"}
    assert say(convo(FakeAI(extract=extract)), "buatin puisi") == R.OUT_OF_SCOPE


def test_intent_down_falls_back_to_extraction():
    class IntentDown(FakeAI):
        def intent(self, text):
            raise AIError("timeout")

    ai = IntentDown(extract=CRISPY_BUNGKUS)
    turn = convo(ai).handle_turn("wa:1", "whatsapp", "crispy 2", "WA", "6281234568111")
    assert ai.extract_calls == 1 and "Taichan Crispy" in turn.replies[0]
    assert turn.intent is None


def test_menu_down_during_extraction():
    class MenuDown(MockBackend):
        def list_menus(self):
            raise BackendError(503, "API_UNREACHABLE", "x")

    assert say(convo(FakeAI(extract=CRISPY_BUNGKUS), MenuDown()), "crispy 2") == R.MENU_DOWN


def test_validation_rejection_drops_draft_and_shows_api_message():
    class Rejects(MockBackend):
        def create_order(self, draft, **kw):
            raise BackendError(422, "VALIDATION", "Jumlah maksimal 99 per item")

    c = convo(FakeAI(extract=CRISPY_BUNGKUS), Rejects())
    say(c, "crispy 200")
    out = say(c, "ya")
    assert "Jumlah maksimal 99 per item" in out and R.MENU_HINT in out
    assert c.state("wa:6281234568111").pending is None


@pytest.mark.parametrize("status", [500, 502, 503, 429])
def test_transient_errors_keep_draft(status):
    code = "RATE_LIMITED" if status == 429 else "INTERNAL"

    class Flaky(MockBackend):
        def create_order(self, draft, **kw):
            raise BackendError(status, code, "boom")

    c = convo(FakeAI(extract=CRISPY_BUNGKUS), Flaky())
    say(c, "crispy 2")
    assert say(c, "ya") == R.API_DOWN
    assert c.state("wa:6281234568111").pending is not None


def test_qris_mode_sends_qr_instead_of_cashier_hint():
    c = Conversation(
        ai=FakeAI(extract=CRISPY_BUNGKUS),
        backend=MockBackend(),
        web_url="https://web.test",
        payment_mode="qris",
    )
    say(c, "crispy 2")
    out = c.handle("wa:6281234568111", "whatsapp", "ya", "WA ••8111", "6281234568111")
    assert isinstance(out[-1], R.Choices)
    assert "bayar di kasir" not in out[0]
    [image] = c.handle("wa:6281234568111", "whatsapp", "QRIS", "WA ••8111", "6281234568111")
    assert isinstance(image, R.Image)


def test_default_tells_buyer_to_pay_at_cashier():
    c = convo(FakeAI(extract=CRISPY_BUNGKUS))
    say(c, "crispy 2")
    assert R.PAY_AT_CASHIER in say(c, "ya")


def test_chats_are_isolated():
    backend = MockBackend()
    c = convo(FakeAI(extract=CRISPY_BUNGKUS), backend)
    c.handle("wa:6281111111111", "whatsapp", "crispy 2", "WA", "6281111111111")
    out = "\n".join(c.handle("wa:6282222222222", "whatsapp", "ya", "WA", "6282222222222"))
    assert out == R.NOTHING_TO_CONFIRM and backend.orders == {}


# ---- webhook & log WhatsApp ------------------------------------------------------------
def _signed(payload):
    body = json.dumps(payload).encode()
    sig = "sha256=" + hmac.new(b"s3cret", body, hashlib.sha256).hexdigest()
    return body, {"x-hub-signature-256": sig, "content-type": "application/json"}


def _wa_app(backend, ai=None, send=lambda to, body: "wamid.out", **settings):
    return TestClient(
        create_app(
            Settings(wa_verify_token="vt", wa_app_secret="s3cret", **settings),
            conversation=Conversation(
                ai=ai or FakeAI(extract=CRISPY_BUNGKUS), backend=backend, web_url="https://w.t"
            ),
            wa_send=send,
        )
    )


def _text_payload(text, wa_id="6281234568111", msg_id="wamid.x"):
    p = json.loads(json.dumps(WA_PAYLOAD))
    p["entry"][0]["changes"][0]["value"]["messages"] = [
        {"from": wa_id, "id": msg_id, "type": "text", "text": {"body": text}}
    ]
    return p


def test_log_links_order_id_on_confirming_message():
    backend = MockBackend()
    client = _wa_app(backend)
    body, headers = _signed(_text_payload("crispy 2", msg_id="wamid.a"))
    client.post("/webhook/whatsapp", content=body, headers=headers)
    body, headers = _signed(_text_payload("ya", msg_id="wamid.b"))
    client.post("/webhook/whatsapp", content=body, headers=headers)
    yes_log = next(e for e in backend.wa_log if e["waMessageId"] == "wamid.b")
    assert yes_log["orderId"] == next(iter(backend.orders))


@pytest.mark.parametrize(
    ("model_intent", "api_intent"),
    [
        ("pesan", "place_order"),
        ("tanya_menu", "ask_menu"),
        ("tanya_harga", "ask_menu"),
        ("cek_antrean", "check_queue"),
        ("sapaan", "other"),
        ("tanya_jam_buka", "other"),
        ("di_luar_konteks", "other"),
    ],
)
def test_intent_mapping_in_log(model_intent, api_intent):
    backend = MockBackend()
    ai = FakeAI(intent={"intent": model_intent, "confidence": 0.7, "outOfScope": False},
                extract=CRISPY_BUNGKUS)  # fmt: skip
    body, headers = _signed(_text_payload("halo kak"))
    _wa_app(backend, ai).post("/webhook/whatsapp", content=body, headers=headers)
    assert backend.wa_log[0]["intent"] == api_intent


def test_shortcut_messages_are_logged_as_other_without_confidence():
    backend = MockBackend()
    body, headers = _signed(_text_payload("menu"))
    _wa_app(backend).post("/webhook/whatsapp", content=body, headers=headers)
    assert backend.wa_log[0]["intent"] == "other"
    assert "intentConfidence" not in backend.wa_log[0]


def test_failed_send_is_not_logged_as_outbound():
    backend = MockBackend()
    body, headers = _signed(_text_payload("menu"))
    _wa_app(backend, send=lambda to, b: None).post(
        "/webhook/whatsapp", content=body, headers=headers
    )
    assert [e["direction"] for e in backend.wa_log] == ["inbound"]


def test_non_indonesian_number_is_answered_but_not_logged():
    backend = MockBackend()
    sent = []
    body, headers = _signed(_text_payload("menu", wa_id="15551234567"))
    _wa_app(backend, send=lambda to, b: sent.append(to) or "wamid.o").post(
        "/webhook/whatsapp", content=body, headers=headers
    )
    assert sent == ["15551234567"] and backend.wa_log == []


def test_wa_log_can_be_disabled(monkeypatch):
    monkeypatch.setenv("WA_LOG", "0")
    backend = MockBackend()
    body, headers = _signed(_text_payload("menu"))
    _wa_app(backend).post("/webhook/whatsapp", content=body, headers=headers)
    assert backend.wa_log == []


def test_log_failure_does_not_block_reply():
    class LogDown(MockBackend):
        def log_message(self, entry):
            raise BackendError(503, "API_UNREACHABLE", "x")

    sent = []
    body, headers = _signed(_text_payload("menu"))
    _wa_app(LogDown(), send=lambda to, b: sent.append(b) or "wamid.o").post(
        "/webhook/whatsapp", content=body, headers=headers
    )
    assert len(sent) == 1 and "Menu Taichan Kating" in sent[0]


def test_whatsapp_order_end_to_end_over_webhook():
    backend = MockBackend()
    sent = []
    client = _wa_app(backend, send=lambda to, b: sent.append(b) or f"wamid.o{len(sent)}")
    for i, text in enumerate(["crispy 2 bungkus", "ya", "cek antrean"]):
        body, headers = _signed(_text_payload(text, msg_id=f"wamid.{i}"))
        assert client.post("/webhook/whatsapp", content=body, headers=headers).status_code == 200
    assert "Perkiraan total" in sent[0]
    assert "Nomor antrean: *#1*" in sent[1]
    assert "Pesanan *#1* masih antre" in sent[2]
    assert len(backend.orders) == 1


def test_whatsapp_without_send_credentials_ignores_messages():
    backend = MockBackend()
    client = TestClient(
        create_app(
            Settings(wa_verify_token="vt", wa_app_secret="s3cret"),
            conversation=convo(FakeAI(extract=CRISPY_BUNGKUS), backend),
            wa_send=None,
        )
    )
    body, headers = _signed(_text_payload("crispy 2"))
    assert client.post("/webhook/whatsapp", content=body, headers=headers).status_code == 200
    assert backend.wa_log == []


def test_telegram_non_text_and_plain_formatting():
    sent = []
    client = TestClient(
        create_app(
            Settings(tg_webhook_secret="tg"),
            conversation=convo(FakeAI(extract=CRISPY_BUNGKUS)),
            tg_send=lambda chat, body: sent.append(body),
        )
    )
    h = {"x-telegram-bot-api-secret-token": "tg"}
    client.post(
        "/webhook/telegram", json={"update_id": 1, "message": {"chat": {"id": 5}}}, headers=h
    )
    client.post(
        "/webhook/telegram",
        json={"update_id": 1, "message": {"chat": {"id": 5}, "text": "menu"}},
        headers=h,
    )  # update_id sama → diabaikan
    assert sent == [R.NON_TEXT]


def test_health_reports_channels():
    client = TestClient(
        create_app(Settings(), conversation=convo(FakeAI()), wa_send=None, tg_send=None)
    )
    assert client.get("/health").json() == {
        "status": "ok",
        "backend": "mock",
        "whatsapp": False,
        "telegram": False,
    }


@pytest.mark.parametrize(
    "text", ["halo taichan kating, pesan crispy 2", "halo kak, crispy 2", "halo min mau order"]
)
def test_greeting_with_order_content_goes_to_extraction(text):
    ai = FakeAI(intent={"intent": "sapaan", "confidence": 0.36, "outOfScope": False},
                extract=CRISPY_BUNGKUS)  # fmt: skip
    out = say(convo(ai), text)
    assert ai.extract_calls == 1 and "Taichan Crispy" in out


@pytest.mark.parametrize("text", ["halo", "halo taichan kating", "selamat malam min"])
def test_plain_greeting_stays_greeting(text):
    ai = FakeAI(intent={"intent": "sapaan", "confidence": 0.7, "outOfScope": False})
    assert say(convo(ai), text) == R.GREETING and ai.extract_calls == 0
