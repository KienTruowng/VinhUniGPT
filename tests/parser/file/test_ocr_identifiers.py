import pytest
from PIL import Image, ImageDraw

from docsgpt.parser.file.ocr_identifiers import (
    OCR_IDENTIFIER_UNVERIFIED,
    review_identifier_line,
    tesseract_identifier_lines,
)


@pytest.mark.parametrize(
    ("seen", "candidate"),
    [("11327", "II327"), ("0406", "O406"), ("O112", "Ol12")],
)
def test_corroborated_glyph_changes_preserve_original_prose(seen, candidate):
    original = f"Biên bản ghi mã {seen}, ngày 10/10/2025."
    mono = f"Biên bản ghi mã {candidate}, ngày 10/10/2025."
    reference = f"Biên bản ghi mã {candidate}, ngày 11/10/2025!"

    assert review_identifier_line(original, mono, original, reference) == mono


def test_disagreement_marks_the_code_without_indexing_the_guesses():
    original = "Reference 1103 and number 010."
    mono = "Reference Il03 and number 010."
    mixed = "Reference 1103 and number 010."
    reference = "Reference IlO3 and number 010."

    assert review_identifier_line(original, mono, mixed, reference) == (
        f"Reference {OCR_IDENTIFIER_UNVERIFIED} and number 010."
    )


def test_different_identifier_is_never_copied_from_a_supplemental_reading():
    original = "Case I109 was filed on 10/01/2025."
    alternate = "Gase I123 was filed on 10/01/2020."

    assert review_identifier_line(original, alternate, original, alternate) == original


def test_readings_keep_repeated_lookalikes_in_their_original_positions():
    original = "Mã I114 và số 1114."
    alternate = "Mã I114 và số 1114."
    reference = "Mã 1114 và số I114."

    assert review_identifier_line(original, alternate, original, reference) == original


def test_tesseract_tsv_keeps_complete_line_bounds_and_excludes_dates_only():
    tsv = (
        "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n"
        "5\t1\t1\t1\t1\t1\t4\t8\t10\t13\t95\tMã\n"
        "5\t1\t1\t1\t1\t2\t19\t11\t20\t10\t91\tI109\n"
        "5\t1\t1\t1\t2\t1\t4\t22\t42\t14\t94\t17/01/2025\n"
    )

    assert list(tesseract_identifier_lines(tsv)) == [("Mã I109", (4, 8, 39, 21), frozenset())]


def test_numeric_consensus_does_not_override_a_visual_outlier():
    tsv = (
        "level\tpage_num\tblock_num\tpar_num\tline_num\tleft\ttop\twidth\theight\ttext\n"
        "5\t1\t1\t1\t1\t0\t0\t33\t20\t1118\n"
    )
    image = Image.new("L", (33, 20), 255)
    draw = ImageDraw.Draw(image)
    for x in (0, 8, 16):
        draw.rectangle((x + 2, 1, x + 3, 15), fill=0)
        draw.rectangle((x, 1, x + 3, 3), fill=0)
    draw.rectangle((25, 1, 29, 15), fill=0)

    assert list(tesseract_identifier_lines(tsv, image))[0][2] == frozenset()
    draw.rectangle((0, 0, 5, 19), fill=255)
    draw.rectangle((2, 1, 3, 15), fill=0)
    line, _, suspect = next(tesseract_identifier_lines(tsv, image))

    assert suspect == frozenset({0})
    assert review_identifier_line(line, line, line, line, suspect_words=suspect) == OCR_IDENTIFIER_UNVERIFIED


def test_visual_outlier_does_not_override_a_corroborated_spelling():
    assert review_identifier_line(
        "Mã 1118", "Mã Il18", "Mã 1118", "Mã Il18", suspect_words=frozenset({1}),
    ) == "Mã Il18"
