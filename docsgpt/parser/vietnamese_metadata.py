"""Administrative document metadata extraction for VinhGPT."""

import re
from datetime import date

from docsgpt.parser.vietnamese_text import normalize_vietnamese


def extract_metadata(text: str) -> dict:
    """Extract candidate metadata without guessing missing values."""

    text = normalize_vietnamese(text)
    header = "\n".join(text.splitlines()[:40])

    result = {
        "document_number": None,
        "issued_date": None,
        "document_type": None,
        "verified": False,
        "warnings": [],
    }

    number = re.search(
        r"(?im)^S\u1ed1\s*:\s*(\d+\s*/\s*[\w-]+)",
        header,
    )

    if number:
        result["document_number"] = re.sub(
            r"\s+", "", number.group(1)
        )
    else:
        result["warnings"].append("document_number_missing")

    issued = re.search(
        r"ng\u00e0y\s+(\d{1,2})\s+"
        r"th\u00e1ng\s+(\d{1,2})\s+"
        r"n\u0103m\s+(\d{4})",
        header,
        re.IGNORECASE,
    )

    if issued:
        try:
            day, month, year = map(int, issued.groups())
            result["issued_date"] = date(
                year, month, day
            ).isoformat()
        except ValueError:
            result["warnings"].append("issued_date_invalid")
    else:
        result["warnings"].append("issued_date_missing")

    document_types = {
        "decision": "QUY\u1ebeT \u0110\u1ecaNH",
        "regulation": "QUY CH\u1ebe",
        "notice": "TH\u00d4NG B\u00c1O",
        "official_letter": "C\u00d4NG V\u0102N",
    }

    for line in header.splitlines():
        for kind, title in document_types.items():
            if line.strip().upper() == title:
                result["document_type"] = kind
                break

        if result["document_type"]:
            break

    if not result["document_type"]:
        result["warnings"].append("document_type_missing")

    return result