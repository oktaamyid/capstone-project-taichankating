"""Template balasan bot (Bahasa Indonesia). Format *tebal* ala WhatsApp.

Balasan biasanya `str`. Dua bentuk lain dikirim berbeda oleh tiap kanal:
- `Image`: gambar PNG + caption (QRIS pembayaran).
- `AskPhone`: minta nomor WA; Telegram menampilkan tombol "Bagikan nomor".
- `Choices`: pertanyaan dengan pilihan; Telegram menampilkan tombol, kanal lain cukup teksnya.
"""

from dataclasses import dataclass


@dataclass(frozen=True)
class Image:
    png: bytes
    caption: str


@dataclass(frozen=True)
class AskPhone:
    text: str


@dataclass(frozen=True)
class Choices:
    text: str
    options: tuple[str, ...]


Reply = str | Image | AskPhone | Choices


def text_of(reply: Reply) -> str:
    """Teks untuk log / kanal yang hanya bisa teks."""
    if isinstance(reply, Image):
        return f"[gambar QRIS] {reply.caption}"
    if isinstance(reply, AskPhone | Choices):
        return reply.text
    return reply


ORDER_TYPE_LABEL = {
    "makan_di_tempat": "Makan di tempat",
    "bungkus": "Bungkus",
    "pickup_gojek": "Pick-up Gojek",
}
SPICE_LABEL = {
    "tidak_pedas": "tidak pedas",
    "sedang": "sedang",
    "pedas": "pedas",
    "extra_pedas": "extra pedas",
}
CATEGORY_LABEL = {
    "sate": "Sate Taichan",
    "minuman": "Minuman",
    "pelengkap": "Pelengkap",
    "add_on": "Tambahan",
}

HOURS = "Taichan Kating buka setiap hari pukul *18.00–23.59 WIB*, di seberang Pom Bensin Dramaga."

HELP = (
    "Contoh pesan:\n"
    "• _taichan crispy 2 pedas, es teh 2, bungkus_\n"
    "• _menu_ untuk lihat menu & harga\n"
    "• _cek antrean_ untuk lihat posisi pesananmu\n"
    "• _bayar_ untuk minta QRIS pesanan terakhir"
)

GREETING = "Halo kak, selamat datang di *Taichan Kating*! 🍢\nMau pesan apa hari ini?\n\n" + HELP

OUT_OF_SCOPE = (
    "Maaf kak, aku asisten pemesanan Taichan Kating, jadi cuma bisa bantu soal *pesanan, menu, "
    "harga, jam buka, dan antrean* ya 🙏\nKetik _menu_ kalau mau lihat daftar menu."
)

NOT_UNDERSTOOD = (
    "Maaf kak, aku belum menangkap pesanannya. Tulis nama menu dan jumlahnya ya.\n\n" + HELP
)

AI_DOWN = (
    "Maaf kak, asisten pesanan sedang gangguan. Pesanmu belum tercatat. "
    "Coba kirim ulang beberapa menit lagi atau pesan langsung di warung ya 🙏"
)

API_DOWN = (
    "Maaf kak, sistem antrean sedang gangguan jadi pesanan *belum* tercatat. "
    "Balas *YA* lagi beberapa saat lagi untuk mencoba ulang, atau *BATAL*."
)

MENU_DOWN = "Maaf kak, daftar menu belum bisa diambil sekarang. Coba lagi beberapa menit lagi ya 🙏"

NOTHING_TO_CONFIRM = "Belum ada pesanan yang menunggu konfirmasi kak. Mau pesan apa? 😊"

DRAFT_EXPIRED = (
    "Ringkasan pesanan sebelumnya sudah kedaluwarsa, jadi belum dipesan. "
    "Kirim ulang pesanannya ya kak."
)

MENU_HINT = "Ketik _menu_ untuk lihat menu yang tersedia, lalu kirim ulang pesanannya ya."

NON_TEXT = "Maaf kak, untuk sekarang aku hanya bisa membaca pesan teks ya."

CANCELLED = "Oke kak, pesanan dibatalkan. Kalau mau pesan lagi tinggal ketik menunya ya."

NO_ORDER_YET = "Kakak belum punya pesanan lewat chat ini hari ini. Mau pesan apa? 😊"

ASK_PHONE = (
    "Satu langkah lagi kak: kirim *nomor WhatsApp* kakak (contoh 0812xxxxxxx) supaya pesanan bisa "
    "dicatat dan kasir bisa menghubungi kalau perlu. Di Telegram bisa juga tekan tombol "
    "*Bagikan nomor* di bawah. Ketik *BATAL* untuk membatalkan."
)

BAD_PHONE = (
    "Nomornya belum valid kak. Kirim nomor WhatsApp Indonesia, contoh *0812xxxxxxx* atau "
    "*62812xxxxxxx*, atau ketik *BATAL*."
)

PAY_AT_CASHIER = "Pembayaran: bayar di kasir saat ambil (tunai atau QRIS)."

PAY_QRIS_OPTION = "💳 Bayar QRIS sekarang"
PAY_CASHIER_OPTION = "🏪 Bayar di kasir"
PAY_CHOICE = (
    "Mau bayar pakai apa kak?\n"
    "• *QRIS sekarang*: bot kirim kode QRIS, scan pakai m-banking/e-wallet.\n"
    "• *Di kasir*: bayar tunai atau QRIS saat ambil pesanan.\n"
    "Balas *QRIS* atau *KASIR*."
)
PAY_CASHIER_CHOSEN = (
    "Oke kak, bayar di kasir saat ambil pesanan ya (tunai atau QRIS). "
    "Kalau berubah pikiran, ketik *bayar* untuk minta QRIS."
)

PAY_DOWN = (
    "Maaf kak, QRIS sedang tidak tersedia dari penyedia pembayaran. Pesanan tetap tercatat: "
    "bisa bayar di kasir saat ambil, atau ketik *bayar* beberapa saat lagi untuk coba QRIS."
)

CONFIRM_HINT = "Balas *YA* untuk pesan, atau *BATAL* untuk membatalkan."


def rupiah(n: int) -> str:
    return "Rp" + f"{n:,}".replace(",", ".")


def menu_list(menus: list[dict]) -> str:
    lines = ["*Menu Taichan Kating*"]
    for cat, label in CATEGORY_LABEL.items():
        rows = [m for m in menus if m.get("category") == cat]
        if rows:
            lines.append(f"\n_{label}_")
            lines += [f"• {m['name']} — {rupiah(m['price'])}" for m in rows]
    lines.append("\nLevel pedas sate: tidak pedas / sedang / pedas / extra pedas.")
    return "\n".join(lines)
