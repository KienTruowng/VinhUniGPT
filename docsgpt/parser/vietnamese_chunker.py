"""Structure-aware Vietnamese administrative document chunking."""

from docsgpt.parser.chunking_creator import ChunkerCreator
from docsgpt.parser.chunking_strategies import (
    _BaseStrategyChunker,
    RecursiveChunker,
)
from docsgpt.parser.schema.base import Document
from docsgpt.parser.vietnamese_text import (
    normalize_vietnamese,
    detect_structure,
)
from docsgpt.parser.vietnamese_metadata import extract_metadata


class VietnameseLegalChunker(_BaseStrategyChunker):
    """Split Vietnamese regulations along legal structure boundaries."""

    def chunk(self, documents: list[Document]) -> list[Document]:
        output = []

        for doc in documents:
            if not doc.text or not doc.text.strip():
                continue

            text = normalize_vietnamese(doc.text)
            metadata = extract_metadata(text)
            structures = detect_structure(text)

            has_articles = any(
                item["type"] == "article"
                for item in structures
            )

            extra = dict(doc.extra_info or {})

            for key in (
                "document_number",
                "issued_date",
                "document_type",
            ):
                if metadata[key] is not None:
                    extra[f"vn_candidate_{key}"] = metadata[key]

            extra["vn_metadata_verified"] = False
            extra["vn_chunking_strategy"] = "vietnamese_legal_chunk"

            if not has_articles:
                fallback = RecursiveChunker(
                    max_tokens=self.max_tokens,
                    min_tokens=self.min_tokens,
                    chunk_overlap=self.chunk_overlap,
                )

                output.extend(fallback.chunk([
                    Document(
                        text=text,
                        doc_id=doc.doc_id,
                        extra_info=extra,
                    )
                ]))
                continue

            headings = {
                item["line"]: item
                for item in structures
            }

            levels = [
                "chapter",
                "section",
                "article",
                "clause",
                "point",
            ]

            context = {}
            buffer = []
            part_index = 0

            def flush():
                nonlocal part_index

                body = "\n".join(buffer).strip()

                if not body:
                    buffer.clear()
                    return

                for piece in self._split_by_tokens(body):
                    if not piece.strip():
                        continue

                    output.append(
                        Document(
                            text=piece,
                            doc_id=(
                                f"{doc.doc_id}-{part_index}"
                                if doc.doc_id else None
                            ),
                            extra_info={
                                **extra,
                                **{
                                    f"vn_{key}": value
                                    for key, value in context.items()
                                },
                                "token_count": self._token_count(piece),
                            },
                        )
                    )
                    part_index += 1

                buffer.clear()

            for line_number, line in enumerate(
                text.splitlines(), 1
            ):
                heading = headings.get(line_number)

                if heading:
                    kind = heading["type"]

                    if kind == "clause" and "article" not in context:
                        heading = None

                    if kind == "point" and "clause" not in context:
                        heading = None

                if heading:
                    flush()

                    kind = heading["type"]
                    level = levels.index(kind)

                    for lower in levels[level + 1:]:
                        context.pop(lower, None)

                    context[kind] = heading["identifier"]

                buffer.append(line)

            flush()

        return output


ChunkerCreator.register(
    "vietnamese_legal_chunk",
    VietnameseLegalChunker,
)