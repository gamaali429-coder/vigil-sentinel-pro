#!/usr/bin/env python3
# Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved
"""
Strict Voice & Transcription Script Guard
=========================================
Interface language is English. Voice / STT outputs may ONLY contain English or
Roman Urdu (Latin ASCII). Devanagari (Hindi) and Urdu/Arabic scripts are
phonetically transliterated to Roman Urdu so they NEVER appear in output.
"""

from __future__ import annotations

import re

# Devanagari block: U+0900..U+097F
_DEVANAGARI_RE = re.compile(r"[\u0900-\u097F]+")
# Arabic / Urdu / Presentation forms: U+0600..U+06FF, U+0750..U+077F, U+FB50..U+FDFF, U+FE70..U+FEFF
_URDU_ARABIC_RE = re.compile(r"[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]+")

_DEVANAGARI_MAP: dict[str, str] = {
    "अ": "a", "आ": "aa", "इ": "i", "ई": "ee", "उ": "u", "ऊ": "oo", "ए": "e", "ऐ": "ai", "ओ": "o", "औ": "au",
    "क": "k", "ख": "kh", "ग": "g", "घ": "gh", "ङ": "n",
    "च": "ch", "छ": "chh", "ज": "j", "झ": "jh", "ञ": "n",
    "ट": "t", "ठ": "th", "ड": "d", "ढ": "dh", "ण": "n",
    "त": "t", "थ": "th", "द": "d", "ध": "dh", "न": "n",
    "प": "p", "फ": "ph", "ब": "b", "भ": "bh", "म": "m",
    "य": "y", "र": "r", "ल": "l", "व": "w", "श": "sh", "ष": "sh", "स": "s", "ह": "h",
    "क़": "q", "ख़": "kh", "ग़": "gh", "ज़": "z", "फ़": "f", "ड़": "r", "ढ़": "rh",
    "ा": "a", "ि": "i", "ी": "ee", "ु": "u", "ू": "oo", "े": "e", "ै": "ai", "ो": "o", "ौ": "au",
    "ं": "n", "ँ": "n", "ः": "h", "्": "", "।": ".", "॥": ".",
}

_URDU_MAP: dict[str, str] = {
    "آ": "aa", "ا": "a", "ب": "b", "پ": "p", "ت": "t", "ٹ": "t", "ث": "s",
    "ج": "j", "چ": "ch", "ح": "h", "خ": "kh", "د": "d", "ڈ": "d", "ذ": "z",
    "ر": "r", "ڑ": "r", "ز": "z", "ژ": "zh", "س": "s", "ش": "sh", "ص": "s",
    "ض": "z", "ط": "t", "ظ": "z", "ع": "a", "غ": "gh", "ف": "f", "ق": "q",
    "ک": "k", "ك": "k", "گ": "g", "ل": "l", "م": "m", "ن": "n", "ں": "n",
    "و": "o", "ہ": "h", "ھ": "h", "ۃ": "t", "ه": "h", "ء": "", "ی": "y", "ي": "y", "ے": "e",
    "َ": "a", "ِ": "i", "ُ": "u", "ّ": "", "ْ": "", "ً": "an", "،": ",", "۔": ".", "؟": "?",
}

_COMMON_PHRASE_REPLACEMENTS: list[tuple[str, str]] = [
    ("بچاؤ", "bachao"),
    ("مدد", "madad"),
    ("آگ", "aag"),
    ("چور", "chor"),
    ("خطرہ", "khatra"),
    ("روکو", "roko"),
    ("بھاگو", "bhago"),
    ("بचाओ", "bachao"),
    ("बचाओ", "bachao"),
    ("मदद", "madad"),
    ("आग", "aag"),
    ("चोर", "chor"),
    ("खतरा", "khatra"),
    ("रुको", "ruko"),
    ("भागो", "bhago"),
]


def enforce_english_or_roman_urdu(text: str) -> str:
    """Guarantees output contains NO Devanagari (Hindi) and NO Urdu/Arabic script."""
    if not text:
        return ""
    out = text
    for src, dst in _COMMON_PHRASE_REPLACEMENTS:
        if src in out:
            out = out.replace(src, dst)

    def _trans_dev(match: re.Match[str]) -> str:
        s = match.group(0)
        return "".join(_DEVANAGARI_MAP.get(ch, "") for ch in s)

    def _trans_ur(match: re.Match[str]) -> str:
        s = match.group(0)
        return "".join(_URDU_MAP.get(ch, "") for ch in s)

    out = _DEVANAGARI_RE.sub(_trans_dev, out)
    out = _URDU_ARABIC_RE.sub(_trans_ur, out)
    out = re.sub(r"\s+", " ", out).strip()
    return out


def has_blocked_script(text: str) -> bool:
    return bool(_DEVANAGARI_RE.search(text or "") or _URDU_ARABIC_RE.search(text or ""))
