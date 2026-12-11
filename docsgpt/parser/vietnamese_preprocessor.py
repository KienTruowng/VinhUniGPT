"""Vietnamese administrative document preprocessing for VinhGPT."""

import math

import numpy as np
from PIL import Image, ImageFilter, ImageOps

Box = tuple[int, int, int, int]
Layout = tuple[str, list[tuple[int, list[Box]]]]


def preprocess_image(
    image: Image.Image,
    denoise: bool = False,
) -> Image.Image:
    """Prepare scanned document images for Vietnamese OCR."""

    processed = ImageOps.exif_transpose(image.copy())

    if "A" in processed.getbands() or (
        processed.mode == "P"
        and "transparency" in processed.info
    ):
        rgba = processed.convert("RGBA")
        background = Image.new("RGBA", rgba.size, "white")
        processed = Image.alpha_composite(background, rgba)

    processed = ImageOps.grayscale(processed)

    if denoise:
        processed = processed.filter(
            ImageFilter.MedianFilter(size=3)
        )

    processed = ImageOps.autocontrast(
        processed, cutoff=0
    )

    processed = processed.filter(
        ImageFilter.UnsharpMask(
            radius=1,
            percent=100,
            threshold=3,
        )
    )

    return _straighten_scan(processed)


def _straighten_scan(image: Image.Image) -> Image.Image:
    """Correct modest skew when one angle clearly aligns the text rows."""
    if min(image.size) < 300 or image.width * image.height > 10_000_000:
        return image

    sample = image.copy()
    sample.thumbnail((640, 640), Image.Resampling.BILINEAR)
    rows, columns = np.nonzero(np.asarray(sample) < 120)
    if not 180 <= columns.size <= sample.width * sample.height * 0.22:
        return image
    if np.ptp(columns) < sample.width * 0.20:
        return image

    centered = columns - sample.width / 2
    padding = sample.width // 10

    def projection_strength(angle: float) -> float:
        projected_rows = rows - centered * math.tan(math.radians(angle))
        line_counts = np.bincount(np.rint(projected_rows).astype(int) + padding)
        return float(np.inner(line_counts, line_counts))

    angles = np.arange(-7.0, 7.1, 0.5)
    strengths = np.array([projection_strength(angle) for angle in angles])
    peak = int(strengths.argmax())
    correction = float(angles[peak])
    if abs(correction) < 1.5 or peak in (0, len(angles) - 1):
        return image

    # Ignore adjacent estimates of the same peak. Require separation from
    # other plausible angles and a clear gain over leaving the page alone.
    other_peaks = strengths[np.abs(angles - correction) >= 1.5]
    if strengths[peak] < max(1.35 * strengths[len(angles) // 2], 1.08 * other_peaks.max()):
        return image

    return image.rotate(correction, Image.Resampling.BICUBIC, expand=True, fillcolor=255)


def _runs(mask: np.ndarray) -> list[tuple[int, int]]:
    boundaries = np.flatnonzero(np.diff(np.r_[0, mask, 0]))
    return [(int(start), int(end)) for start, end in zip(boundaries[::2], boundaries[1::2])]


def _grid_rows(dark: np.ndarray, minimum_rule_width: float) -> list[tuple[int, list[Box]]]:
    height, width = dark.shape
    horizontal = _runs(dark.sum(axis=1) > width * minimum_rule_width)
    if not 3 <= len(horizontal) <= 7:
        return []
    top, bottom = horizontal[0][0], horizontal[-1][1]
    vertical = _runs(dark[top:bottom].sum(axis=0) > (bottom - top) * 0.83)
    if not 3 <= len(vertical) <= 6:
        return []
    left, right = vertical[0][0], vertical[-1][1]
    if dark[top:bottom, :left].any() or dark[top:bottom, right:].any():
        return []
    if any(dark[start:end, left:right].any(axis=0).mean() < 0.98 for start, end in horizontal):
        return []
    columns = [(start + 2, end - 2) for (_, start), (end, _) in zip(vertical, vertical[1:])]
    bands = [(start + 2, end - 2) for (_, start), (end, _) in zip(horizontal, horizontal[1:])]
    if any(end - start < 24 for start, end in columns + bands):
        return []
    rows = [(7, [(start, y1, end, y2) for start, end in columns]) for y1, y2 in bands]
    if top and dark[:top].any():
        rows.insert(0, (6, [(0, 0, width, top)]))
    if bottom < height and dark[bottom:].any():
        rows.append((6, [(0, bottom, width, height)]))
    return rows


def _column_divider(dark: np.ndarray) -> int | None:
    """Locate a clear central gutter with aligned text on both sides."""
    height, width = dark.shape
    gaps = [(start, end) for start, end in _runs(~dark.any(axis=0))
            if end - start > width * 0.06 and width * 0.7 < start + end < width * 1.3]
    if not gaps:
        return None
    start, end = max(gaps, key=lambda gap: gap[1] - gap[0])
    divider = (start + end) // 2
    left = _runs(dark[:, :divider].any(axis=1))
    right = _runs(dark[:, divider:].any(axis=1))
    if len(left) < 4 or len(right) < 4 or abs(left[0][0] - right[0][0]) >= height * 0.03:
        return None
    return divider


def _titled_columns(dark: np.ndarray) -> Layout | None:
    """Keep an isolated page heading ahead of an independently clear two-column body."""
    height, width = dark.shape
    bands = _runs(dark.any(axis=1))
    for (start, end), (body_top, _) in zip(bands[:3], bands[1:4]):
        if end > height * 0.24:
            break
        if body_top - end < max(width * 0.025, 2 * (end - start)):
            continue
        heading = dark[:end]
        if heading.sum(axis=1).max() > width * 0.65:
            break  # A full-width rule or box is not a text heading.
        divider = _column_divider(dark[body_top:])
        if divider is not None and heading[:, :divider].any() and heading[:, divider:].any():
            return "\n\n", [(6, [(0, 0, width, end)]), (6, [(0, body_top, divider, height)]),
                             (6, [(divider, body_top, width, height)])]
    return None


def tesseract_layout(image: Image.Image) -> Layout | None:
    """Find a complete ruled table or two columns separated by a clear page gutter.

    The input is a preprocessed grayscale page. Mixed or ambiguous layouts
    are left to Tesseract's normal page segmentation.
    """
    width, height = image.size
    if min(width, height) < 250 or width * height > 10_000_000:
        return None
    dark = np.asarray(image) < 100
    # Keep the existing wide-table detection first. For narrower tables, the
    # same intersection, margin and minimum cell checks must still hold.
    if rows := _grid_rows(dark, 0.48) or _grid_rows(dark, 0.38):
        return "\n", rows
    if (divider := _column_divider(dark)) is not None:
        return "\n\n", [(6, [(0, 0, divider, height)]), (6, [(divider, 0, width, height)])]
    return _titled_columns(dark)
