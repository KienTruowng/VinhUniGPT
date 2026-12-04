"""Vietnamese BM25 lexical retrieval for VinhGPT."""

import math
from collections import Counter, defaultdict
from typing import Dict, List, Tuple

from docsgpt.vectorstore.vietnamese_tokenizer import (
    tokenize_vietnamese,
)


class VietnameseBM25:
    """In-memory BM25 index over a single source's document chunks."""

    def __init__(
        self,
        documents: Dict[str, str],
        k1: float = 1.2,
        b: float = 0.75,
        accent_sensitive: bool = False,
    ):
        if k1 <= 0 or not 0 <= b <= 1:
            raise ValueError("Invalid BM25 parameters")

        self.k1 = k1
        self.b = b
        self.accent_sensitive = accent_sensitive
        self.document_count = len(documents)

        self.lengths = {}
        self.postings = defaultdict(list)
        self.idf = {}

        for doc_id, text in documents.items():
            tokens = tokenize_vietnamese(
                text,
                accent_sensitive=self.accent_sensitive,
            )

            self.lengths[doc_id] = len(tokens)

            for term, frequency in Counter(tokens).items():
                self.postings[term].append(
                    (doc_id, frequency)
                )

        self.average_length = (
            sum(self.lengths.values())
            / self.document_count
            if self.document_count
            else 0.0
        )

        for term, entries in self.postings.items():
            df = len(entries)

            self.idf[term] = math.log1p(
                (self.document_count - df + 0.5)
                / (df + 0.5)
            )

    def search(
        self,
        question: str,
        k: int = 10,
    ) -> List[Tuple[str, float]]:
        """Return matching chunk IDs and BM25 scores."""

        if k <= 0 or not self.average_length:
            return []

        terms = set(tokenize_vietnamese(
            question,
            accent_sensitive=self.accent_sensitive,
        ))

        scores = defaultdict(float)

        for term in sorted(terms):
            if term not in self.postings:
                continue

            for doc_id, frequency in self.postings[term]:
                length = self.lengths[doc_id]

                denominator = frequency + self.k1 * (
                    1 - self.b
                    + self.b * length / self.average_length
                )

                score = self.idf[term] * (
                    frequency * (self.k1 + 1)
                    / denominator
                )

                scores[doc_id] += score

        return sorted(
            scores.items(),
            key=lambda item: (-item[1], item[0]),
        )[:k]
