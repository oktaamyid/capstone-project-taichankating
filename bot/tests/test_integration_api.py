"""Bot (HttpBackend + Conversation) terhadap API utama sungguhan, bukan tiruan.

Dilewati kecuali `BOT_IT_API_URL` diisi. Paling mudah pakai API di atas PGlite (seed master):

    bun apps/api/scripts/serve-test.ts                      # dari root repo, port 3999
    cd bot && BOT_IT_API_URL=http://127.0.0.1:3999 pytest tests/test_integration_api.py

`BOT_IT_API_KEY` default = BOT_KEY di apps/api/test/helpers.ts. Akun kasir seed (kasir1) dipakai
untuk memajukan tahap pesanan. Jangan arahkan ke production: test ini membuat pesanan.
"""

import os
import uuid

import httpx
import pytest

from app.backend import BackendError, HttpBackend
from app.conversation import Conversation
from app.replies import Choices, Image
from tests.test_bot import FakeAI

API = os.environ.get("BOT_IT_API_URL", "").rstrip("/")
KEY = os.environ.get("BOT_IT_API_KEY", "bot-key-".ljust(40, "k"))
SEED_PASSWORD = os.environ.get("BOT_IT_SEED_PASSWORD", "kating123")
WA = "6281234568111"

pytestmark = pytest.mark.skipif(not API, reason="BOT_IT_API_URL kosong (test integrasi)")


@pytest.fixture(scope="module")
def backend():
    return HttpBackend(API, KEY)


@pytest.fixture(scope="module")
def kasir():
    res = httpx.post(f"{API}/v1/auth/login", json={"username": "kasir1", "password": SEED_PASSWORD})
    res.raise_for_status()
    return {"authorization": f"Bearer {res.json()['token']}"}


def menu_id(backend, name):
    return next(m["id"] for m in backend.list_menus() if m["name"] == name)


def draft(backend, **extra):
    return {
        "type": "bungkus",
        "items": [
            {"menuId": menu_id(backend, "Taichan Crispy"), "quantity": 2,
             "spiceLevel": "pedas", "sambalDipisah": True, "note": None},
            {"menuId": menu_id(backend, "Teh Manis"), "quantity": 1,
             "spiceLevel": None, "sambalDipisah": None, "note": None},
        ],
        "customerName": None,
        "note": "jangan pakai kol",
        **extra,
    }  # fmt: skip


def create(backend, d=None, key=None, wa=WA):
    return backend.create_order(
        d or draft(backend),
        source="whatsapp",
        customer_name="WA ••8111",
        customer_wa=wa,
        idempotency_key=key or str(uuid.uuid4()),
    )


def test_menus_map_to_ai_categories(backend):
    menus = backend.list_menus()
    assert menus and {m["category"] for m in menus} <= {"sate", "minuman", "pelengkap", "add_on"}
    crispy = next(m for m in menus if m["name"] == "Taichan Crispy")
    assert crispy["category"] == "sate" and crispy["price"] == 23000


def test_order_total_note_and_ticket(backend, kasir):
    order = create(backend)
    assert order["queueNumber"] >= 1 and order["totalPrice"] == 2 * 23000 + 5000
    full = httpx.get(f"{API}/v1/orders/{order['id']}", headers={"x-api-key": KEY}).json()
    assert full["items"][0]["note"] == "pedas, sambal dipisah"
    assert full["notes"] == "jangan pakai kol" and full["type"] == "takeaway"
    ticket = backend.get_queue_ticket(order["id"])
    assert ticket["status"] == "queued" and isinstance(ticket["ordersAhead"], int)


def test_retry_with_same_key_returns_same_order(backend):
    key = str(uuid.uuid4())
    assert create(backend, key=key)["id"] == create(backend, key=key)["id"]


def test_business_rejections_are_not_transient(backend):
    bad = draft(backend)
    bad["items"] = [{"menuId": str(uuid.uuid4()), "quantity": 1}]
    with pytest.raises(BackendError) as err:
        create(backend, bad)
    assert err.value.status == 422 and not err.value.transient


def test_draft_id_must_be_uuid(backend):
    # Bot memakai uuid4 untuk draft_id; API menolak key bukan UUID.
    with pytest.raises(BackendError) as err:
        create(backend, key="draft-1")
    assert err.value.status == 422


def test_wrong_key_is_transient_config_error():
    with pytest.raises(BackendError) as err:
        create(HttpBackend(API, "x" * 40), draft(HttpBackend(API, KEY)))
    assert err.value.status == 401 and err.value.transient


def test_ticket_follows_kitchen_stages(backend, kasir):
    order = create(backend)
    for stage, status in [("processing", "processing"), ("ready", "ready")]:
        r = httpx.post(f"{API}/v1/orders/{order['id']}/stage", headers=kasir, json={"stage": stage})
        assert r.status_code == 200, r.text
        t = backend.get_queue_ticket(order["id"])
        assert t["status"] == status
    assert t["ordersAhead"] is None


def test_log_messages_accept_bot_shapes(backend):
    order = create(backend)
    backend.log_message({"waMessageId": f"wamid.{uuid.uuid4()}", "direction": "inbound",
                         "waPhone": WA, "body": "ya", "intent": "place_order",
                         "intentConfidence": 0.9, "orderId": order["id"]})  # fmt: skip
    mid = f"wamid.{uuid.uuid4()}"
    entry = {"waMessageId": mid, "direction": "outbound", "waPhone": WA, "body": "ok"}
    backend.log_message(entry)
    backend.log_message(entry)  # duplikat dari Meta → 200, tidak error


def test_full_conversation_against_real_api(backend):
    menus = backend.list_menus()
    extract = {"order": draft(backend), "unmatched": [], "confidence": 0.9,
               "outOfScope": False, "engine": "gemini"}  # fmt: skip
    c = Conversation(ai=FakeAI(extract=extract), backend=backend, web_url="https://web.test")
    key = f"wa:{WA}"

    def say(text):
        return "\n".join(c.handle(key, "whatsapp", text, "WA ••8111", customer_wa=WA))

    assert "Taichan Crispy" in say("menu") and len(menus) > 0
    summary = say("crispy 2 pedes sambal pisah, teh 1, bungkus")
    assert "Perkiraan total: *Rp51.000*" in summary
    done = say("ya")
    assert "Pesanan diterima" in done and "Total: *Rp51.000*" in done
    assert "masih antre" in say("cek antrean")


def test_telegram_without_number_is_refused_with_clear_message(backend):
    with pytest.raises(BackendError) as err:
        backend.create_order(draft(backend), source="telegram", customer_name="TG",
                             customer_wa=None, idempotency_key=str(uuid.uuid4()))  # fmt: skip
    assert err.value.code == "WHATSAPP_REQUIRED"
    # Dengan flag dinyalakan, API sungguhan yang menolak (source enum belum punya telegram).
    tg = HttpBackend(API, KEY, accepts_telegram=True)
    with pytest.raises(BackendError) as err:
        tg.create_order(draft(backend), source="telegram", customer_name="TG",
                        customer_wa=None, idempotency_key=str(uuid.uuid4()))  # fmt: skip
    assert err.value.status == 422


def test_telegram_with_number_is_sent_as_whatsapp(backend):
    order = backend.create_order(draft(backend), source="telegram", customer_name="TG",
                                 customer_wa=WA, idempotency_key=str(uuid.uuid4()))  # fmt: skip
    assert order["queueNumber"] >= 1


def crispy_extract(backend):
    return {"order": draft(backend), "unmatched": [], "confidence": 0.9,
            "outOfScope": False, "engine": "gemini"}  # fmt: skip


def test_qris_conversation_against_real_api(backend):
    c = Conversation(ai=FakeAI(extract=crispy_extract(backend)), backend=backend,
                     web_url="https://web.test", payment_mode="qris")  # fmt: skip
    key = f"wa:{uuid.uuid4()}"

    def say(text):
        return c.handle(key, "whatsapp", text, "WA ••8111", customer_wa=WA)

    say("crispy 2")
    text, choice = say("ya")
    assert "Pesanan diterima" in text and isinstance(choice, Choices)
    [image] = say("QRIS")
    assert isinstance(image, Image)
    assert image.png.startswith(b"\x89PNG")
    order_id = c.state(key).last_order_id
    [p] = backend.get_order(order_id)["payments"]
    assert p["method"] == "gateway" and p["status"] == "pending" and p["qrContent"]
    # "bayar" memakai ulang QRIS yang sama.
    assert isinstance(say("bayar")[0], Image)
    assert len(backend.get_order(order_id)["payments"]) == 1
    # Simulasi pembeli membayar (route hanya ada di provider mock).
    ref = p["id"]
    res = httpx.post(f"{API}/v1/payments/mock/{ref}/pay", json={})
    if res.status_code == 404:
        pytest.skip("provider gateway bukan mock")
    assert "lunas" in say("bayar")[0]


def test_bot_key_cannot_record_cash(backend):
    order = backend.create_order(draft(backend), source="whatsapp", customer_name="WA",
                                 customer_wa=WA, idempotency_key=str(uuid.uuid4()))  # fmt: skip
    with pytest.raises(BackendError) as err:
        backend._req("POST", f"/v1/orders/{order['id']}/payments", json={"method": "cash"})
    assert err.value.status == 403
