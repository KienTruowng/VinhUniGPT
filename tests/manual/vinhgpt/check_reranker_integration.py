from unittest.mock import patch
from docsgpt.retriever.stages.relevance import (
    RelevancePolicy,
    RelevanceStage,
)
from docsgpt.retriever.dispatcher import Dispatcher

module = "docsgpt.retriever.stages.vinhgpt_reranker"

docs = [
    {"text": "A", "id": "1", "_base": True},
    {"text": "B", "id": "2", "_base": True},
    {"text": "C", "id": "3", "_base": False},
]

policy = RelevancePolicy(
    keep=2,
    threshold=0.0,
    min_keep=0,
)

stage = RelevanceStage(policy)

with patch(module + ".score_passages", return_value=[-5.0, -2.0, 4.0]):
    context = {"query": "test", "selection_size": 2}

    result = stage(docs, context)

    assert [d["id"] for d in result] == ["3", "2"]
    print("PASS | Cross-encoder integration")

    assert result[0]["vinhgpt_rerank_score"] == 4.0
    assert "relevance" not in result[0]
    print("PASS | Raw score isolated from probability")

    assert context["vinhgpt_rerank_applied"] is True
    print("PASS | Reranking applied marker")

    context = {"query": "test", "selection_size": 2}

    result = Dispatcher._run_stages(
        None, docs, context, [stage]
    )

    assert [d["id"] for d in result] == ["3", "2"]
    print("PASS | Dispatcher retains reranked candidates")

with patch(module + ".score_passages", side_effect=RuntimeError):
    result = Dispatcher._run_stages(
        None, docs, {"query": "test"}, [stage]
    )

    assert result == docs[:2]
    print("PASS | Dispatcher fallback")

filtered_policy = RelevancePolicy(
    keep=2,
    threshold=0.5,
    min_keep=0,
)

with patch(module + ".score_passages") as mock:
    result = RelevanceStage(filtered_policy)(
        docs,
        {"query": "test"},
    )

    assert result == docs[:2]
    mock.assert_not_called()
    print("PASS | Probability threshold protection")

assert Dispatcher._run_stages(
    None, docs, {}, []
) == docs[:2]

print("PASS | Unjudged candidates removed")

assert all("vinhgpt_rerank_score" not in d for d in docs)
print("PASS | Original documents unchanged")

print("\nALL 8 INTEGRATION CHECKS PASSED")
