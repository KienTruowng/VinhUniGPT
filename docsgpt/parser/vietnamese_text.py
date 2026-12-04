"""Vietnamese administrative text processing for VinhGPT."""

import re
import unicodedata
from typing import Any


def normalize_vietnamese(text: str) -> str:
    """Normalize Vietnamese text without changing legal content."""

    text = unicodedata.normalize("NFC", text)
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = text.replace("\u00a0", " ")

    text = re.sub(
        r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]",
        "",
        text,
    )

    text = re.sub(r"[ \t]+", " ", text)
    text = "\n".join(
        line.strip() for line in text.split("\n")
    )
    text = re.sub(r"\n{3,}", "\n\n", text)

    return text.strip()


STRUCTURE_PATTERNS = (
    ("chapter", r"^Ch\u01b0\u01a1ng\s+([IVXLCDM]+|\d+)\b"),
    ("section", r"^M\u1ee5c\s+(\d+)\b"),
    ("article", r"^\u0110i\u1ec1u\s+(\d+[a-z]?)\b"),
    ("clause", r"^(\d+)\.\s+"),
    ("point", r"^([a-z\u0111])\)\s+"),
)


def detect_structure(text: str) -> list[dict[str, Any]]:
    """Detect candidate legal structure headings."""

    results = []

    for number, line in enumerate(text.splitlines(), 1):
        candidate = line.strip()

        for kind, pattern in STRUCTURE_PATTERNS:
            match = re.match(
                pattern,
                candidate,
                flags=re.IGNORECASE,
            )

            if match:
                results.append({
                    "type": kind,
                    "identifier": match.group(1),
                    "line": number,
                    "text": line,
                })
                break

    return results