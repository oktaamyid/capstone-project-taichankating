"""Ekstraksi draf pesanan berbasis aturan & katalog menu dinamis (tanpa LLM eksternal)."""

import re

from .preprocess import normalize_text
from .schemas import (
    ExtractResult,
    MenuRef,
    OrderDraft,
    OrderItemDraft,
    OrderType,
    SpiceLevel,
)

NUMBER_WORDS: dict[str, int] = {
    "satu": 1,
    "se": 1,
    "seporsi": 1,
    "sebungkus": 1,
    "dua": 2,
    "tiga": 3,
    "empat": 4,
    "lima": 5,
    "enam": 6,
    "tujuh": 7,
    "delapan": 8,
    "sembilan": 9,
    "sepuluh": 10,
}

EXTRA_ALIASES: dict[str, list[str]] = {
    "teh manis/tawar": ["es teh manis", "teh manis", "es teh", "teh tawar", "teh"],
    "extra mozzarella": ["extra mozzarella", "mozzarella", "mozarella", "keju mozzarella", "keju"],
    # Nama menu API v2 (seed apps/api/seed/01_master.sql)
    "teh manis": ["es teh manis", "teh manis", "es teh", "teh"],
    "teh tawar": ["es teh tawar", "teh tawar"],
    "extra mozarella": ["extra mozarella", "extra mozzarella", "mozzarella", "mozarella", "keju"],
    "air mineral": ["air mineral", "mineral", "aqua"],
    "jeruk": ["es jeruk", "jeruk hangat", "jeruk"],
    "cappucino": ["cappucino", "capucino", "cappuccino", "kapucino"],
    "taichan telur gulung": [
        "sate taichan telur gulung",
        "sate taichan telor gulung",
        "taichan telur gulung",
        "taichan telor gulung",
        "telur gulung",
        "telor gulung",
    ],
    # "sate taichan" / "taichan" tanpa varian = menu default Taichan Original (sama dengan Gemini).
    # Alias lebih panjang dicocokkan dulu, jadi "taichan crispy" tetap ke Crispy. Bentuk
    # "sate taichan <varian>" ditulis eksplisit supaya selalu lebih panjang dari "sate taichan".
    "taichan original": [
        "sate taichan original",
        "taichan original",
        "sate original",
        "original",
        "sate taichan",
        "taichan",
    ],
    "taichan crispy": ["sate taichan crispy", "taichan crispy", "sate crispy", "crispy"],
    "taichan kulit": ["sate taichan kulit", "taichan kulit", "sate kulit", "kulit"],
    "taichan mix": ["sate taichan mix", "taichan mix", "sate mix", "mix"],
}

_SHOP_NAME = re.compile(r"\btaichan\s+kating\b")

_QTY_BEFORE = re.compile(
    r"(?:^|\s)(\d{1,2}|satu|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|seporsi|sebungkus)"
    r"(?:\s+(?:porsi|bungkus|buah|cup|gelas))?\s+$"
)
_QTY_AFTER = re.compile(
    r"^\s*(\d{1,2}|satu|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh)"
    r"(?:\s+(?:porsi|bungkus|buah|cup|gelas))?"
)

_FILLER_TOKENS = {
    "kak",
    "min",
    "bang",
    "mas",
    "mba",
    "mbak",
    "mau",
    "pesan",
    "order",
    "beli",
    "tambah",
    "pakai",
    "sama",
    "dan",
    "atau",
    "buat",
    "untuk",
    "yang",
    "ya",
    "dong",
    "deh",
    "aja",
    "tolong",
    "saya",
    "aku",
    "di",
    "tempat",
    "makan",
    "sini",
    "bungkus",
    "bungkusin",
    "takeaway",
    "take",
    "away",
    "dibawa",
    "bawa",
    "pulang",
    "gojek",
    "gofood",
    "grab",
    "grabfood",
    "shopee",
    "ojol",
    "pickup",
    "pick",
    "up",
    "diambil",
    "pedas",
    "extra",
    "ekstra",
    "super",
    "sangat",
    "banget",
    "tidak",
    "tanpa",
    "cabe",
    "sedang",
    "normal",
    "sambal",
    "dipisah",
    "pisah",
    "porsi",
    "buah",
    "cup",
    "gelas",
}


def _parse_qty(token: str) -> int:
    if token.isdigit():
        val = int(token)
        return max(1, min(val, 100))
    return NUMBER_WORDS.get(token, 1)


def detect_order_type(norm_text: str) -> OrderType:
    if any(
        kw in norm_text
        for kw in ("gojek", "gofood", "grab", "grabfood", "shopee", "ojol", "pickup", "pick up")
    ):
        return "pickup_gojek"
    if any(
        kw in norm_text
        for kw in ("bungkus", "bungkusin", "takeaway", "take away", "dibawa pulang", "bawa pulang")
    ):
        return "bungkus"
    return "makan_di_tempat"


def detect_spice_level(norm_text: str) -> SpiceLevel | None:
    if any(
        kw in norm_text
        for kw in (
            "extra pedas",
            "ekstra pedas",
            "super pedas",
            "sangat pedas",
            "pedas banget",
        )
    ):
        return "extra_pedas"
    if any(
        kw in norm_text for kw in ("tidak pedas", "tanpa pedas", "tanpa cabe", "tidak pakai sambal")
    ):
        return "tidak_pedas"
    if "pedas" in norm_text:
        return "pedas"
    if "sedang" in norm_text or "normal" in norm_text:
        return "sedang"
    return None


def detect_sambal_dipisah(norm_text: str) -> bool | None:
    if any(kw in norm_text for kw in ("sambal dipisah", "sambal pisah", "pisah sambal", "dipisah")):
        return True
    return None


def _build_alias_index(menus: list[MenuRef]) -> list[tuple[str, MenuRef]]:
    pairs: list[tuple[str, MenuRef]] = []
    for menu in menus:
        norm_name = normalize_text(menu.name)
        aliases = {norm_name}
        if norm_name.startswith("taichan "):
            aliases.add(norm_name.removeprefix("taichan ").strip())
        for extra in EXTRA_ALIASES.get(norm_name, []):
            aliases.add(extra)
        for alias in aliases:
            if alias:
                pairs.append((alias, menu))
    pairs.sort(key=lambda pair: len(pair[0]), reverse=True)
    return pairs


def _overlaps(span: tuple[int, int], occupied: list[tuple[int, int]]) -> bool:
    start, end = span
    return any(not (end <= s or start >= e) for s, e in occupied)


def _extract_unmatched(norm: str, occupied: list[tuple[int, int]]) -> list[str]:
    """Sisa teks yang bukan menu/jumlah/kata pengisi, satu potongan per item yang tidak dikenal.

    Menu yang cocok, angka, dan kata pengisi ("sama", "dan", ...) memisahkan potongan, jadi
    "bakso 1 sama kopi susu 1" -> ["bakso", "kopi susu"], bukan ["bakso kopi susu"].
    """
    chars = list(norm)
    for start, end in occupied:
        for i in range(start, min(end, len(chars))):
            chars[i] = "|"
    pieces: list[str] = []
    for segment in "".join(chars).split("|"):
        current: list[str] = []
        for tok in segment.split():
            if tok in _FILLER_TOKENS or tok.isdigit() or tok in NUMBER_WORDS:
                if current:
                    pieces.append(" ".join(current))
                    current = []
                continue
            current.append(tok)
        if current:
            pieces.append(" ".join(current))
    return pieces


class RuleOrderExtractor:
    """Ekstraktor pesanan deterministik berbasis katalog `MenuRef`."""

    def extract(self, text: str, menus: list[MenuRef]) -> ExtractResult:
        # Nama warung "Taichan Kating" bukan pesanan: buang sebelum mencocokkan alias "taichan".
        norm = _SHOP_NAME.sub(" ", normalize_text(text))
        norm = re.sub(r"\s+", " ", norm).strip()
        order_type = detect_order_type(norm)
        global_spice = detect_spice_level(norm)
        sambal_dipisah = detect_sambal_dipisah(norm)

        aliases = _build_alias_index(menus)
        menu_occupied: list[tuple[int, int]] = []
        raw_matches: list[tuple[int, int, MenuRef]] = []

        for alias, menu in aliases:
            pattern = re.compile(rf"\b{re.escape(alias)}\b")
            for match in pattern.finditer(norm):
                span = match.span()
                if _overlaps(span, menu_occupied):
                    continue
                menu_occupied.append(span)
                raw_matches.append((span[0], span[1], menu))

        raw_matches.sort(key=lambda m: m[0])
        used_spans: list[tuple[int, int]] = list(menu_occupied)
        matched_items: dict[str, OrderItemDraft] = {}

        for idx, (start, end, menu) in enumerate(raw_matches):
            prev_end = raw_matches[idx - 1][1] if idx > 0 else 0
            next_start = raw_matches[idx + 1][0] if idx + 1 < len(raw_matches) else len(norm)

            before = norm[prev_end:start]
            after = norm[end:next_start]

            qty = 1
            # Bukan `qty == 1`: "1 lontong 2 aqua" punya angka 1 eksplisit di depan lontong,
            # jadi angka sesudahnya ("2") milik aqua, bukan lontong.
            found_before = False
            if m_before := _QTY_BEFORE.search(before):
                qty_span = (prev_end + m_before.start(1), prev_end + m_before.end(1))
                if not _overlaps(qty_span, used_spans):
                    qty = _parse_qty(m_before.group(1))
                    used_spans.append(qty_span)
                    found_before = True
            if not found_before:
                if m_after := _QTY_AFTER.search(after):
                    qty_span = (end + m_after.start(1), end + m_after.end(1))
                    if not _overlaps(qty_span, used_spans):
                        qty = _parse_qty(m_after.group(1))
                        used_spans.append(qty_span)

            if menu.id in matched_items:
                existing = matched_items[menu.id]
                existing.quantity = min(100, existing.quantity + qty)
                continue

            spice: SpiceLevel | None = None
            dipisah: bool | None = None
            if menu.category == "sate":
                local_window = norm[max(prev_end, start - 20) : min(next_start, end + 35)]
                spice = detect_spice_level(local_window) or global_spice or "sedang"
                dipisah = sambal_dipisah

            matched_items[menu.id] = OrderItemDraft(
                menu_id=menu.id,
                quantity=qty,
                spice_level=spice,
                sambal_dipisah=dipisah,
            )

        items = list(matched_items.values())
        unmatched = _extract_unmatched(norm, used_spans)
        if not items:
            return ExtractResult(order=None, unmatched=[norm] if norm else [], confidence=0.1)

        confidence = min(0.95, 0.72 + 0.06 * len(items))
        if unmatched:
            confidence = max(0.5, confidence - 0.1)
        return ExtractResult(
            order=OrderDraft(type=order_type, items=items),
            unmatched=unmatched,
            confidence=round(confidence, 2),
        )
