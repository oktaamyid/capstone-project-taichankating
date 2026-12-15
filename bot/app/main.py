"""Bot Taichan Kating (T26): webhook WhatsApp Cloud API + Telegram.

Jalankan: uvicorn app.main:app --reload --port 8080 --env-file .env
"""

from __future__ import annotations

import hmac
import logging

from fastapi import BackgroundTasks, FastAPI, Query, Request, Response

from . import replies as R
from . import telegram as tg
from . import whatsapp as wa
from .ai_client import HttpAI
from .backend import INTENT_TO_API, WA_PHONE, BackendError, build_backend, normalize_wa
from .config import Settings
from .conversation import Conversation, Turn

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("bot")


def build_conversation(s: Settings) -> Conversation:
    return Conversation(
        ai=HttpAI(s.ai_url, s.ai_timeout_s),
        backend=build_backend(
            s.backend_mode,
            s.api_url,
            s.service_api_key,
            s.http_timeout_s,
            accepts_telegram=s.api_accepts_telegram,
            cashier_username=s.bot_cashier_username,
            cashier_password=s.bot_cashier_password,
        ),
        web_url=s.web_url,
        payment_mode=s.bot_payment,
        pending_ttl_s=s.pending_ttl_s,
    )


def create_app(
    settings: Settings | None = None,
    conversation: Conversation | None = None,
    wa_send=None,
    tg_send=None,
) -> FastAPI:
    s = settings or Settings()
    convo = conversation or build_conversation(s)
    if wa_send is None and s.wa_access_token and s.wa_phone_number_id:
        wa_send = wa.WhatsAppSender(
            s.wa_access_token, s.wa_phone_number_id, s.wa_graph_version
        ).send
    if tg_send is None and s.tg_bot_token:
        tg_send = tg.TelegramSender(s.tg_bot_token).send
    if s.bot_payment == "qris" and s.backend_mode == "http" and not s.bot_cashier_username:
        log.warning("BOT_PAYMENT=qris tapi BOT_CASHIER_USERNAME kosong: QRIS hanya dari kasir")
    if not s.wa_app_secret:
        if s.wa_skip_signature:
            log.warning("WA_SKIP_SIGNATURE=1: tanda tangan webhook TIDAK dicek (hanya untuk lokal)")
        else:
            log.error("WA_APP_SECRET kosong: semua POST /webhook/whatsapp akan ditolak (401)")

    app = FastAPI(title="Taichan Kating Bot", version="0.1.0")
    app.state.conversation = convo
    wa_dedupe, tg_dedupe = wa.Dedupe(), wa.Dedupe()

    def on_wa(msg: wa.IncomingMessage) -> Turn:
        if not msg.text:
            return Turn([R.NON_TEXT])
        return convo.handle_turn(
            f"wa:{msg.wa_id}",
            "whatsapp",
            msg.text,
            wa.customer_label(msg.wa_id),
            customer_wa=msg.wa_id,
        )

    def log_wa(msg: wa.IncomingMessage, turn: Turn, sent_ids: list[str | None]) -> None:
        """Riwayat pesan + intent ke POST /v1/wa/messages (T35). Best-effort, tidak memblokir.

        Info intent/pesanan diambil dari `turn` (disalin di dalam lock chat), bukan dari state
        yang bisa sudah diubah pesan berikutnya.
        """
        if not s.wa_log_enabled or not WA_PHONE.match(msg.wa_id):
            return
        inbound = {
            "waMessageId": msg.message_id,
            "direction": "inbound",
            "waPhone": msg.wa_id,
            "body": (msg.text or "[pesan non-teks]")[:4096],
        }
        if msg.text:
            inbound["intent"] = INTENT_TO_API.get(turn.intent or "", "other")
            if turn.confidence is not None:
                inbound["intentConfidence"] = round(float(turn.confidence), 4)
        if turn.created_order_id:
            inbound["orderId"] = turn.created_order_id
        entries = [inbound]
        for body, sent_id in zip(turn.replies, sent_ids, strict=True):
            if sent_id:
                out = {"waMessageId": sent_id, "direction": "outbound", "waPhone": msg.wa_id}
                entries.append(out | {"body": R.text_of(body)[:4096]})
        for entry in entries:
            try:
                convo.backend.log_message(entry)
            except BackendError as exc:
                log.warning("Log WA gagal (%s): %s", exc.code, exc.message)

    @app.get("/health")
    def health():
        return {
            "status": "ok",
            "backend": s.backend_mode,
            "whatsapp": wa_send is not None,
            "telegram": tg_send is not None,
        }

    @app.get("/webhook/whatsapp")
    def wa_verify(
        mode: str = Query("", alias="hub.mode"),
        token: str = Query("", alias="hub.verify_token"),
        challenge: str = Query("", alias="hub.challenge"),
    ):
        if (
            mode == "subscribe"
            and s.wa_verify_token
            and hmac.compare_digest(token, s.wa_verify_token)
        ):
            return Response(challenge, media_type="text/plain")
        return Response("Verifikasi gagal", status_code=403)

    @app.post("/webhook/whatsapp")
    async def wa_webhook(request: Request, tasks: BackgroundTasks):
        body = await request.body()
        if s.wa_app_secret:
            signed = wa.verify_signature(
                s.wa_app_secret, body, request.headers.get("x-hub-signature-256")
            )
        else:
            signed = s.wa_skip_signature  # fail closed kecuali eksplisit untuk lokal
        if not signed:
            return Response("Tanda tangan tidak valid", status_code=401)
        if wa_send is None:
            log.error("WA_ACCESS_TOKEN / WA_PHONE_NUMBER_ID belum diisi; pesan diabaikan")
            return {"ok": True}
        tasks.add_task(wa.handle_payload, wa.loads(body), on_wa, wa_send, wa_dedupe, log_wa)
        return {"ok": True}

    def on_tg(update: dict) -> None:
        msg = tg.parse_update(update)
        if msg is None or tg_send is None or tg_dedupe.seen(str(msg.update_id)):
            return
        try:
            phone = normalize_wa(msg.contact_phone) if msg.contact_phone else None
            text = phone or msg.text
            if not text:
                out = [R.NON_TEXT]
            else:
                out = convo.handle(
                    f"tg:{msg.chat_id}",
                    "telegram",
                    text,
                    tg.customer_label(msg.chat_id),
                    customer_wa=phone,
                )
            for reply in out:
                tg_send(msg.chat_id, reply)
        except Exception:
            log.exception("Gagal memproses update Telegram %s", msg.update_id)

    app.state.on_telegram_update = on_tg

    @app.post("/webhook/telegram")
    async def tg_webhook(request: Request, tasks: BackgroundTasks):
        secret = request.headers.get("x-telegram-bot-api-secret-token", "")
        if not s.tg_webhook_secret or not hmac.compare_digest(secret, s.tg_webhook_secret):
            return Response("Secret tidak valid", status_code=401)
        tasks.add_task(on_tg, wa.loads(await request.body()))
        return {"ok": True}

    return app


app = create_app()
