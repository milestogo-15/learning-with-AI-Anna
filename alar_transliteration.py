"""Alar phonetic keys and deterministic Kannada orthographic Roman forms."""

import re
import unicodedata as ud


JOINERS = dict.fromkeys(map(ord, "\u200c\u200d"))
PHONE_SYMBOLS = str.maketrans({
    "ṭ": "t", "ḍ": "d", "ṇ": "n", "ɳ": "n", "ḷ": "l", "ł": "l", "ś": "sh",
    "ṣ": "sh", "š": "sh", "ŋ": "ng", "ṅ": "ng", "ñ": "ny", "ř": "r", "ṛ": "ri",
    "ṝ": "ri", "ə": "a", "ḥ": "h", "ṃ": "m", "ṁ": "m", "ḻ": "l",
})
LONG = str.maketrans({"ā": "aa", "ī": "ee", "ū": "oo", "ē": "ee", "ō": "oo"})
SHORT = str.maketrans({"ā": "a", "ī": "i", "ū": "u", "ē": "e", "ō": "o"})
ASCII = re.compile(r"[a-z]+(?:[ -][a-z]+)*\Z")
VOWELS = dict(zip("ಅಆಇಈಉಊಋೠಌೡಎಏಐಒಓಔ", (
    "a", "ā", "i", "ī", "u", "ū", "ṛ", "ṝ", "ḷ", "ḹ", "e", "ē", "ai", "o", "ō", "au")))
SIGNS = dict(zip("ಾಿೀುೂೃೄೢೣೆೇೈೊೋೌ", (
    "ā", "i", "ī", "u", "ū", "ṛ", "ṝ", "ḷ", "ḹ", "e", "ē", "ai", "o", "ō", "au")))
CONSONANTS = dict(zip("ಕಖಗಘಙಚಛಜಝಞಟಠಡಢಣತಥದಧನಪಫಬಭಮಯರಱಲಳವಶಷಸಹೞ", (
    "k", "kh", "g", "gh", "ŋ", "c", "ch", "j", "jh", "ñ", "ṭ", "ṭh", "ḍ", "ḍh",
    "ṇ", "t", "th", "d", "dh", "n", "p", "ph", "b", "bh", "m", "y", "r", "ř",
    "l", "ḷ", "v", "ś", "ṣ", "s", "h", "ḻ")))
DISPLAY_SYMBOLS = {"ಂ": "m", "ಃ": "h", "ಁ": "m", "ಽ": "'"}
ROMAN_RANK = {"source_phone": 0, "phone_keyboard": 1, "script_keyboard": 2,
              "phone_short_vowels": 3, "script_short_vowels": 4}


def has_kannada(text):
    return any("\u0c80" <= char <= "\u0cff" for char in text)


def normalized_native(text):
    return " ".join(ud.normalize("NFC", text).translate(JOINERS).split())


def normalized_roman(text):
    return " ".join(ud.normalize("NFC", text).casefold().split())


def source_phone_key(text):
    key = normalized_roman(text)
    if key and all(c in " -'" or (c.isalpha() and "LATIN" in ud.name(c, "")) for c in key):
        return key
    return None


def keyboard(text, short=False):
    key = text.translate(SHORT if short else LONG).translate(PHONE_SYMBOLS).replace("'", "")
    return key if ASCII.fullmatch(key) else None


def script_roman(text):
    """Transliterate letters and signs, preserving the inherent vowel rule."""
    text = normalized_native(text)
    output = []
    for index, char in enumerate(text):
        following = text[index + 1:index + 2]
        if char in CONSONANTS:
            output.append(CONSONANTS[char])
            if following not in SIGNS and following != "್":
                output.append("a")
        elif char == "ಂ":
            nasal = "ŋ" if following in "ಕಖಗಘಙ" and following else "n" if following and following in "ಚಛಜಝಞಟಠಡಢಣತಥದಧನ" else "m"
            output.append(nasal)
        elif char == "್":
            continue
        elif char in VOWELS:
            output.append(VOWELS[char])
        elif char in SIGNS:
            output.append(SIGNS[char])
        elif char in DISPLAY_SYMBOLS or char in " -":
            output.append(DISPLAY_SYMBOLS.get(char, char))
        else:
            return None
    return "".join(output) or None


def roman_keys(word, phone):
    source = source_phone_key(phone)
    script = script_roman(word)
    aliases = {}
    for key, kind in (
        (source, "source_phone"),
        (keyboard(source) if source else None, "phone_keyboard"),
        (keyboard(script) if script else None, "script_keyboard"),
        (keyboard(source, short=True) if source else None, "phone_short_vowels"),
        (keyboard(script, short=True) if script else None, "script_short_vowels"),
    ):
        if key:
            aliases.setdefault(key, kind)
    phone_display = keyboard(source) if source else None
    script_display = keyboard(script) if script else None
    display = phone_display or script_display
    method = "generated_from_alar_phone" if phone_display else "generated_from_kannada" if script_display else None
    return display, method, aliases
