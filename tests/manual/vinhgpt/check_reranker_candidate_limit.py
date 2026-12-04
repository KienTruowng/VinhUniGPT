from unittest.mock import patch
from docsgpt.retriever.stages.relevance import (
    RelevancePolicy,
    RelevanceStage,
)

docs = [
    {"id": str(i), "text": f"Document {i}", "_base": i < 6}
    for i in range(20)
]

stage = RelevanceStage(
    RelevancePolicy(keep=6, threshold=0.0, min_keep=0)
)

module = "docsgpt.retriever.stages.vinhgpt_reranker"

with patch(module + ".score_passages", return_value=list(range(10))) as mock:
    result = stage(docs, {
        "query": "test",
        "vinhgpt_candidate_k": 10,
    })

    assert len(mock.call_args.args[1]) == 10
    assert len(result) == 6
    assert result[0]["id"] == "9"

print("PASS | Source candidate limit respected")

with patch(module + ".score_passages") as mock:
    result = stage(docs, {
        "query": "test",
        "vinhgpt_candidate_k": 3,
    })

    assert result == docs[:6]
    mock.assert_not_called()

print("PASS | Insufficient candidate pool fallback")

print("ALL 2 CHECKS PASSED")
