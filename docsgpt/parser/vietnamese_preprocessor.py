"""Vietnamese administrative document preprocessing for VinhGPT."""

from PIL import Image, ImageOps, ImageFilter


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

    return processed