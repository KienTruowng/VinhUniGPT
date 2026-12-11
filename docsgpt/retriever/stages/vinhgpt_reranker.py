"""Local multilingual cross-encoder reranking for VinhGPT."""

import logging
import math
import threading
from typing import List

logger = logging.getLogger(__name__)

MODEL_NAME = "BAAI/bge-reranker-v2-m3-int8"

_model = None
_model_lock = threading.Lock()
_inference_lock = threading.Lock()


def get_reranker():
    """Load the local cross-encoder once per process."""
    global _model

    with _model_lock:
        if _model is None:
            from fastembed.rerank.cross_encoder import TextCrossEncoder
            from docsgpt.core.settings import settings

            _model = TextCrossEncoder(
                model_name=MODEL_NAME,
                cache_dir=settings.VINHGPT_RERANKER_CACHE_DIR,
                threads=4,
            )

            logger.info("VinhGPT BGE reranker loaded")

    return _model


def score_passages(
    question: str,
    passages: List[str],
) -> List[float]:
    """Return raw cross-encoder scores in input order."""

    if not passages:
        return []

    model = get_reranker()

    with _inference_lock:
        scores = [
            float(score)
            for score in model.rerank(
                question,
                passages,
                batch_size=4,
            )
        ]

    if len(scores) != len(passages):
        raise ValueError("Invalid reranker score count")

    if not all(math.isfinite(score) for score in scores):
        raise ValueError("Non-finite reranker scores")

    return scores


def rerank_passages(
    question: str,
    documents: List[dict],
    keep: int = 6,
    candidate_k: int = 20,
) -> List[dict]:
    """Rerank candidates, preserving the original order on failure."""

    if keep <= 0:
        return []

    if not documents or not question.strip():
        return documents[:keep]

    limit = min(max(candidate_k, 1), 20)

    if keep > limit:
        return documents[:keep]

    candidates = documents[:limit]

    try:
        scores = score_passages(
            question,
            [str(doc.get("text") or "") for doc in candidates],
        )

        order = sorted(
            range(len(candidates)),
            key=lambda i: -scores[i],
        )

        return [
            {
                **candidates[i],
                "vinhgpt_rerank_score": scores[i],
            }
            for i in order[:keep]
        ]

    except Exception as exc:
        logger.warning(
            "VinhGPT reranking failed: %s",
            type(exc).__name__,
        )
        return documents[:keep]


class VinhGPTRelevanceStage:
    """Cross-encoder ranking over the existing retrieval candidate pool."""

    def __init__(self, policy):
        self.policy = policy

    def __call__(self, docs, context):
        from docsgpt.core.settings import settings

        if not docs:
            return docs

        if any("_base" in doc for doc in docs):
            fallback = [doc for doc in docs if doc.get("_base")]
        else:
            fallback = list(docs)

        keep = self.policy.keep

        if keep is None:
            keep = max(
                len(fallback),
                context.get("selection_size") or 0,
            )

        if self.policy.threshold > 0 or any(
            value > 0
            for value in self.policy.thresholds_by_source.values()
        ):
            logger.warning(
                "VinhGPT BGE supports ranking only, not probability filtering"
            )
            return fallback[:keep]

        query = context.get("search_query") or context.get("query") or ""

        limit = settings.VINHGPT_RERANKER_CANDIDATES

        requested = context.get("vinhgpt_candidate_k")
        if requested:
            limit = min(limit, max(1, int(requested)))

        if not query.strip() or keep <= 0 or keep > limit:
            return fallback[:keep]

        candidates = docs[:limit]

        if len(candidates) < keep:
            return fallback[:keep]

        try:
            scores = score_passages(
                query,
                [str(doc.get("text") or "") for doc in candidates],
            )

            order = sorted(
                range(len(candidates)),
                key=lambda i: -scores[i],
            )

            result = [
                {
                    **candidates[i],
                    "vinhgpt_rerank_score": scores[i],
                }
                for i in order[:keep]
            ]

            context["vinhgpt_rerank_applied"] = True

            logger.info(
                "VinhGPT BGE rerank applied: candidates=%d kept=%d",
                len(candidates),
                len(result),
            )

            return result

        except Exception as exc:
            logger.warning(
                "VinhGPT BGE stage fallback: %s",
                type(exc).__name__,
            )

            return fallback[:keep]
