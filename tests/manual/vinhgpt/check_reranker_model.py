from docsgpt.core.settings import settings
from docsgpt.retriever.stages.vinhgpt_reranker import (
    score_passages,
    rerank_passages,
)

documents = [
    {
        "text": "Quy định về đăng ký học phần.",
        "source": "quy_che.pdf",
        "id": "d1",
    },
    {
        "text": "Điều kiện xét công nhận tốt nghiệp đại học.",
        "source": "quy_che.pdf",
        "id": "d2",
    },
    {
        "text": "Quy định về học phí và lệ phí.",
        "source": "quy_che.pdf",
        "id": "d3",
    },
]

question = "Sinh viên cần điều kiện gì để tốt nghiệp?"

print("Cache:", settings.VINHGPT_RERANKER_CACHE_DIR)
print("Default enabled:", settings.VINHGPT_RERANKER_ENABLED)

scores = score_passages(
    question,
    [d["text"] for d in documents],
)

assert len(scores) == 3
print("PASS | Score count")

print("Scores:", scores)

ranked = rerank_passages(question, documents, keep=2)

assert len(ranked) == 2
print("PASS | Top-k")

assert ranked[0]["id"] == "d2"
print("PASS | Relevant passage ranked first")

assert ranked[0]["source"] == "quy_che.pdf"
print("PASS | Metadata preserved")

assert "vinhgpt_rerank_score" in ranked[0]
print("PASS | Reranker score stored")

assert "vinhgpt_rerank_score" not in documents[1]
print("PASS | Original documents unchanged")

assert rerank_passages(question, []) == []
print("PASS | Empty documents")

assert rerank_passages(question, documents, keep=0) == []
print("PASS | Zero top-k")

assert rerank_passages("", documents, keep=2) == documents[:2]
print("PASS | Empty query fallback")

assert settings.VINHGPT_RERANKER_ENABLED is False
print("PASS | Disabled by default")

print("\nALL 10 RERANKER CHECKS PASSED")
