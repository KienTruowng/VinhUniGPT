"""Review confusable characters in identifiers using independent OCR readings."""

import csv
import io
import re
from collections import defaultdict
from collections.abc import Iterator, Sequence
from difflib import SequenceMatcher
from itertools import combinations
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from PIL.Image import Image

_WORD = re.compile(r"[^\W_]+", re.UNICODE)
_CODE = re.compile(r"(?=[A-Za-z0-9]{3,15}$)(?=.*[0-9])(?=.*[Il1Oo0])[A-Za-z0-9]+")
_CONFUSABLE = str.maketrans({"I": "1", "l": "1", "O": "0", "o": "0"})
_NUMERIC_WORD = re.compile(r"([0-9]{3,15})[.,;:!?)]?")
_GLYPH_WIDTH, _GLYPH_HEIGHT = 24, 32
_AGREEMENT = 0.06
_DISAGREEMENT = 0.10
_BIT_COUNT = _GLYPH_WIDTH * _GLYPH_HEIGHT * 8
OCR_IDENTIFIER_UNVERIFIED = "[Mã OCR cần xác minh trên bản gốc]"
Box = tuple[int, int, int, int]


def _glyph_masks(image: "Image") -> list[int]:
    """Extract comparable glyph silhouettes only when vertical gaps separate them."""
    mask = image.convert("L").point(lambda value: 255 if value < 128 else 0)
    columns = "".join("1" if mask.crop((x, 0, x + 1, mask.height)).getbbox() else "0" for x in range(mask.width))
    glyphs = []
    for run in re.finditer("1+", columns):
        glyph = mask.crop((run.start(), 0, run.end(), mask.height))
        normalized = glyph.crop(glyph.getbbox()).resize((_GLYPH_WIDTH, _GLYPH_HEIGHT))
        glyphs.append(int.from_bytes(normalized.point(lambda value: 255 if value >= 128 else 0).tobytes(), "big"))
    return glyphs


def _suspect_numeric_words(rows: list[dict[str, str]], boxes: list[Box], image: "Image") -> frozenset[int]:
    """Flag a numeric token when a repeated digit is a visual outlier within the line.

    Only compare occurrences within the same recognized value. A flag requires
    two other glyphs that closely agree with each other. No alternate spelling
    is inferred from the outlier.
    """
    groups: dict[tuple[str, str], list[tuple[int, int]]] = defaultdict(list)
    word_index = 0
    for row, (left, top, width, height) in zip(rows, boxes, strict=True):
        text = row["text"]
        if (word := _NUMERIC_WORD.fullmatch(text)) and {"0", "1"} & set(word[1]):
            glyphs = _glyph_masks(image.crop((left, top, left + width, top + height)))
            if len(glyphs) == len(text):
                for digit, mask in zip(word[1], glyphs):
                    if digit in "01":
                        groups[(word[1], digit)].append((word_index, mask))
        word_index += len(_WORD.findall(text))
    suspect = set()
    for group in groups.values():
        for position, (index, mask) in enumerate(group):
            distant = [
                other for offset, (_, other) in enumerate(group)
                if offset != position and (mask ^ other).bit_count() >= _DISAGREEMENT * _BIT_COUNT
            ]
            if any((first ^ second).bit_count() <= _AGREEMENT * _BIT_COUNT for first, second in combinations(distant, 2)):
                suspect.add(index)
    return frozenset(suspect)


def tesseract_identifier_lines(tsv: str, image: "Image | None" = None) -> Iterator[tuple[str, Box, frozenset[int]]]:
    """Yield line bounds and visual outliers for potentially ambiguous identifiers."""
    grouped: dict[tuple[str, ...], list[dict[str, str]]] = defaultdict(list)
    for row in csv.DictReader(io.StringIO(tsv), delimiter="\t", quoting=csv.QUOTE_NONE):
        if row.get("level") == "5" and row.get("text"):
            grouped[tuple(row[key] for key in ("page_num", "block_num", "par_num", "line_num"))].append(row)
    for rows in grouped.values():
        line = " ".join(row["text"] for row in rows)
        if not _has_identifier(line):
            continue
        boxes = [tuple(int(row[key]) for key in ("left", "top", "width", "height")) for row in rows]
        box = (
            min(left for left, _, _, _ in boxes),
            min(top for _, top, _, _ in boxes),
            max(left + width for left, _, width, _ in boxes),
            max(top + height for _, top, _, height in boxes),
        )
        yield line, box, _suspect_numeric_words(rows, boxes, image) if image is not None else frozenset()


def _is_identifier(text: str, word: re.Match[str]) -> bool:
    return bool(_CODE.fullmatch(word[0])) and not (
        text[word.start() - 1:word.start()] == "/" or text[word.end():word.end() + 1] == "/"
    )


def _has_identifier(text: str) -> bool:
    return any(_is_identifier(text, word) for word in _WORD.finditer(text))


def _aligned_words(base: Sequence[str], reading: str) -> dict[int, str]:
    words = _WORD.findall(reading)
    matcher = SequenceMatcher(
        a=[word.translate(_CONFUSABLE) for word in base],
        b=[word.translate(_CONFUSABLE) for word in words],
        autojunk=False,
    )
    return {a + index: words[b + index] for a, b, size in matcher.get_matching_blocks() for index in range(size)}


def review_identifier_line(
    primary: str, native_mono: str, native_mixed: str, reference: str,
    *, suspect_words: frozenset[int] = frozenset(),
) -> str:
    """Change corroborated glyphs and label unresolved text or visual disagreements."""
    words = list(_WORD.finditer(primary))
    base = [word[0] for word in words]
    mono, mixed, careful = (_aligned_words(base, reading) for reading in (native_mono, native_mixed, reference))
    revised = primary
    for index in reversed(range(len(words))):
        word = words[index]
        if not _is_identifier(primary, word):
            continue
        witnesses = (mono.get(index), mixed.get(index), careful.get(index))
        if witnesses[2] and witnesses[2] in witnesses[:2]:
            resolved = witnesses[2]
        elif witnesses[:2] == (word[0], word[0]):
            resolved = word[0]
        elif any(witness and witness != word[0] for witness in witnesses):
            resolved = OCR_IDENTIFIER_UNVERIFIED
        else:
            resolved = word[0]
        if index in suspect_words and resolved == word[0]:
            resolved = OCR_IDENTIFIER_UNVERIFIED
        revised = revised[:word.start()] + resolved + revised[word.end():]
    return revised
