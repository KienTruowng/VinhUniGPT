import unicodedata

from PIL import Image

from docsgpt.parser.vietnamese_preprocessor import preprocess_image
from docsgpt.parser.vietnamese_text import (
    normalize_vietnamese,
    detect_structure,
)
from docsgpt.parser.vietnamese_metadata import extract_metadata
from docsgpt.parser.chunking_creator import ChunkerCreator
from docsgpt.parser.schema.base import Document


def test_image_preprocessing():
    image = Image.new("RGBA", (100, 100), (0, 0, 0, 0))
    result = preprocess_image(image)

    assert result.mode == "L"
    assert result.size == image.size
    assert result.getpixel((0, 0)) == 255
    assert image.mode == "RGBA"


def test_vietnamese_normalization():
    text = "\u0110i\u1ec1u 1. Quy \u0111\u1ecbnh"
    raw = unicodedata.normalize("NFD", text)

    assert normalize_vietnamese(raw) == text


def test_normalization_idempotent():
    text = "  Student   registration \r\n"
    result = normalize_vietnamese(text)

    assert normalize_vietnamese(result) == result


def test_structure_detection():
    text = (
        "Ch\u01b0\u01a1ng I\n"
        "\u0110i\u1ec1u 1. Rules\n"
        "1. Students\n"
        "a) Conditions"
    )

    result = detect_structure(text)

    assert [x["type"] for x in result] == [
        "chapter", "article", "clause", "point"
    ]


def test_metadata_extraction():
    text = (
        "S\u1ed1: 1234/Q\u0110-\u0110HV\n"
        "ng\u00e0y 07 th\u00e1ng 10 n\u0103m 2026\n"
        "QUY\u1ebeT \u0110\u1ecaNH"
    )

    result = extract_metadata(text)

    assert result["document_number"] == "1234/Q\u0110-\u0110HV"
    assert result["issued_date"] == "2026-10-07"
    assert result["document_type"] == "decision"
    assert result["verified"] is False


def test_invalid_date():
    result = extract_metadata(
        "ng\u00e0y 31 th\u00e1ng 2 n\u0103m 2026"
    )

    assert result["issued_date"] is None
    assert "issued_date_invalid" in result["warnings"]


def test_missing_metadata():
    result = extract_metadata("Normal text")

    assert result["document_number"] is None
    assert result["issued_date"] is None


def test_legal_chunking():
    chunker = ChunkerCreator.create_chunker(
        "vietnamese_legal_chunk",
        max_tokens=128,
    )

    doc = Document(
        text=(
            "\u0110i\u1ec1u 1. Rules\n"
            "1. Students\n"
            "a) Conditions\n"
            "\u0110i\u1ec1u 2. Training"
        ),
        extra_info={"source": "test.pdf"},
    )

    chunks = chunker.chunk([doc])

    assert len(chunks) == 4
    assert chunks[2].extra_info["vn_article"] == "1"
    assert chunks[2].extra_info["vn_clause"] == "1"
    assert chunks[2].extra_info["vn_point"] == "a"
    assert chunks[3].extra_info["vn_article"] == "2"
    assert "vn_clause" not in chunks[3].extra_info

    assert all(
        c.extra_info["source"] == "test.pdf"
        for c in chunks
    )


def test_token_budget():
    chunker = ChunkerCreator.create_chunker(
        "vietnamese_legal_chunk",
        max_tokens=128,
    )

    chunks = chunker.chunk([
        Document(
            text="\u0110i\u1ec1u 1. " + "student " * 500
        )
    ])

    assert len(chunks) > 1
    assert all(
        c.extra_info["token_count"] <= 128
        for c in chunks
    )


def test_recursive_fallback():
    chunker = ChunkerCreator.create_chunker(
        "vietnamese_legal_chunk"
    )

    chunks = chunker.chunk([
        Document(text="Text without legal headings.")
    ])

    assert chunks