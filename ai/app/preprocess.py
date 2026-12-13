"""Preprocessing teks chat Bahasa Indonesia untuk klasifikasi intent dan ekstraksi pesanan."""

import re

SLANG_MAP: dict[str, str] = {
    "yg": "yang",
    "ga": "tidak",
    "gak": "tidak",
    "gk": "tidak",
    "ngga": "tidak",
    "nggak": "tidak",
    "enggak": "tidak",
    "tdk": "tidak",
    "brp": "berapa",
    "brapa": "berapa",
    "pesen": "pesan",
    "mesen": "pesan",
    "pedes": "pedas",
    "bks": "bungkus",
    "sampe": "sampai",
    "udah": "sudah",
    "udh": "sudah",
    "blm": "belum",
    "blum": "belum",
    "skrg": "sekarang",
    "antrian": "antrean",
    "ori": "original",
    "sambel": "sambal",
    "kalo": "kalau",
    "kl": "kalau",
    "dgn": "dengan",
    "pake": "pakai",
    "dtg": "datang",
    "malem": "malam",
    "jam brp": "jam berapa",
    "bgt": "banget",
    "telor": "telur",
}

_RE_REPEAT = re.compile(r"(.)\1{2,}")
_RE_NON_ALNUM = re.compile(r"[^a-z0-9\s\-/]")
_RE_SPACE = re.compile(r"\s+")


def normalize_text(text: str) -> str:
    """Normalisasi teks chat: lowercase, huruf berulang, tanda baca, dan slang umum."""
    cleaned = text.lower().strip()
    cleaned = _RE_REPEAT.sub(r"\1", cleaned)
    cleaned = _RE_NON_ALNUM.sub(" ", cleaned)
    tokens = [SLANG_MAP.get(tok, tok) for tok in cleaned.split()]
    return _RE_SPACE.sub(" ", " ".join(tokens)).strip()
