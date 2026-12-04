"""Vietnamese lexical tokenization for VinhGPT."""

import re
import unicodedata
from typing import List

_TOKEN_PATTERN = re.compile(r"[^\W_]+", re.UNICODE)


def normalize_query(text: str) -> str:
    """Normalize Unicode and case without changing the original document."""
    text = unicodedata.normalize("NFC", text or "")
    text = text.casefold()
    return " ".join(text.split())


def remove_accents(text: str) -> str:
    """Support Vietnamese queries entered without accents."""
    text = unicodedata.normalize("NFD", text)
    text = "".join(
        char for char in text
        if unicodedata.category(char) != "Mn"
    )
    return text.replace("đ", "d").replace("Đ", "D")


def tokenize_vietnamese(
    text: str,
    accent_sensitive: bool = False,
) -> List[str]:
    """Return lexical tokens for Vietnamese keyword retrieval."""
    text = normalize_query(text)

    if not accent_sensitive:
        text = remove_accents(text)

    return _TOKEN_PATTERN.findall(text)
