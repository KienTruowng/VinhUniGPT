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


ARTICLE_HEADING = re.compile(r"^đi[ềêe]u\s+(\d+[a-z]?)\s*[.:]\s*\S", re.IGNORECASE)


STRUCTURE_PATTERNS = (
    ("chapter", r"^Ch\u01b0\u01a1ng\s+([IVXLCDM]+|\d+)\b"),
    ("section", r"^M\u1ee5c\s+(\d+)\b"),
    ("article", ARTICLE_HEADING.pattern),
    # DOCX conversion to Markdown can escape a literal period after a clause number.
    ("clause", r"^(\d+)(?:\\?\.|,)\s+"),
    ("point", r"^([a-z\u0111])\)\s+"),
)


def detect_structure(text: str) -> list[dict[str, Any]]:
    """Detect candidate legal structure headings."""

    results = []
    clause = None

    for number, line in enumerate(text.splitlines(), 1):
        candidate = line.strip()
        if clause == "7" and re.match(r"^§\.\s+\S", candidate):
            results.append({"type": "clause", "identifier": "8", "line": number, "text": line})
            clause = "8"
            continue

        for kind, pattern in STRUCTURE_PATTERNS:
            match = re.match(pattern, candidate, flags=re.IGNORECASE)

            if match:
                if kind == "clause":
                    clause = match.group(1)
                elif kind != "point":
                    clause = None
                results.append({
                    "type": kind,
                    "identifier": match.group(1),
                    "line": number,
                    "text": line,
                })
                break

    return results
