import unicodedata

import numpy as np
import pytest
from PIL import Image, ImageDraw, ImageFont

from docsgpt.parser.vietnamese_preprocessor import preprocess_image
from docsgpt.parser.vietnamese_text import (
    normalize_vietnamese,
    detect_structure,
)
from docsgpt.parser.vietnamese_metadata import extract_metadata
from docsgpt.parser.chunking_creator import ChunkerCreator
from docsgpt.parser.schema.base import Document
from docsgpt.parser.vietnamese_chunker import chunk_local_upload
from docsgpt.storage.db.source_config import ChunkingConfig


@pytest.mark.parametrize("name,campus,strategy,expected", [
    ("quy-che.pdf", True, "classic_chunk", True),
    ("quy-che.docx", True, "classic_chunk", False),
    ("quy-che.pdf", False, "classic_chunk", False),
    ("quy-che.pdf", True, "recursive", False),
])
def test_local_upload_detects_structured_regulation_pdfs(name, campus, strategy, expected):
    text = (
        "QUY CHẾ TỔ CHỨC HỘI THẢO\nChương I\nĐiều 1. Phạm vi\n1. Phạm vi tổ chức\n"
        "a) Các tổ chức được tham dự.\nĐiều 2. Đối tượng\nĐiều 3. Trách nhiệm"
    )
    document = Document(text=text, extra_info={"source": name})
    chunks = chunk_local_upload([document], ChunkingConfig(strategy=strategy), campus=campus)
    addresses = [(c.extra_info.get("vn_article"), c.extra_info.get("vn_clause"),
                  c.extra_info.get("vn_point")) for c in chunks]
    assert (("1", "1", "a") in addresses) is expected


def test_local_pdf_with_isolated_article_heading_keeps_standard_chunking():
    document = Document(
        text="Báo cáo có nhắc đến quy chế.\nĐiều 1. Ví dụ tham khảo.\nHết ví dụ.",
        extra_info={"source": "bao-cao.pdf"},
    )
    chunks = chunk_local_upload([document], ChunkingConfig(), campus=True)
    assert all("vn_chunking_strategy" not in chunk.extra_info for chunk in chunks)


def test_image_preprocessing():
    image = Image.new("RGBA", (100, 100), (0, 0, 0, 0))
    result = preprocess_image(image)

    assert result.mode == "L"
    assert result.size == image.size
    assert result.getpixel((0, 0)) == 255
    assert image.mode == "RGBA"


@pytest.fixture
def scanned_text_page():
    page = Image.new("L", (940, 760), 255)
    ImageDraw.Draw(page).multiline_text(
        (110, 150),
        "Equipment inventory\nRoom C108, unit 02\nCheck the reference date\nReturn signed copy",
        font=ImageFont.load_default(size=32),
        fill=0,
        spacing=22,
    )
    return page


@pytest.mark.parametrize("angle", [-6, 4])
def test_preprocessing_straightens_a_clear_scan_angle(scanned_text_page, angle):
    tilted = scanned_text_page.rotate(angle, Image.Resampling.BICUBIC, fillcolor=255)
    corrected = preprocess_image(tilted)

    def projection_strength(image):
        rows = (np.asarray(image) < 100).sum(axis=1)
        return float(np.inner(rows, rows))

    assert projection_strength(corrected) > 1.35 * projection_strength(tilted)
    assert (np.asarray(corrected) < 100).sum() >= 0.9 * (np.asarray(tilted) < 100).sum()


@pytest.mark.parametrize("angle", [0, 11])
def test_preprocessing_keeps_straight_and_large_angle_pages(scanned_text_page, angle):
    page = scanned_text_page.rotate(angle, Image.Resampling.BICUBIC, fillcolor=255)
    assert preprocess_image(page).size == page.size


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


def test_legal_chunking_recognizes_ocr_heading_but_not_cross_reference():
    chunker = ChunkerCreator.create_chunker("vietnamese_legal_chunk")
    chunks = chunker.chunk([Document(text=(
        "Điều 4. Hỗ trợ học tập\n1. Việc hỗ trợ được thực hiện theo\n"
        "Điều 5 của Thông tư này.\n\nĐiêu 5. Tiếp nhận hồ sơ\n1. Nộp hồ sơ tại đơn vị."
    ))])

    assert [chunk.extra_info["vn_article"] for chunk in chunks] == ["4", "4", "5", "5"]
    assert chunks[1].text.endswith("Điều 5 của Thông tư này.")


def test_legal_chunking_keeps_escaped_docx_number_as_a_citable_clause():
    chunker = ChunkerCreator.create_chunker("vietnamese_legal_chunk")
    chunks = chunker.chunk([Document(text=(
        "Chương I. Kiểm thử\nĐiều 2. Mã đánh dấu ô màu lam\n\n"
        r"1\. Mã đánh dấu ô màu lam là QALAMLUC6803."
    ))])

    assert [chunk.extra_info.get("vn_clause") for chunk in chunks] == [None, None, "1"]
    assert chunks[-1].extra_info["vn_article"] == "2"
    assert chunks[-1].text == r"1\. Mã đánh dấu ô màu lam là QALAMLUC6803."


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
