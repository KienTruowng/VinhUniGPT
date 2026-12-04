from unittest.mock import patch
from docsgpt.retriever.stages.vinhgpt_reranker import (
    rerank_passages,
    score_passages,
)

module = "docsgpt.retriever.stages.vinhgpt_reranker"

docs = [
    {"id": str(i), "text": f"Document {i}"}
    for i in range(30)
]

with patch(
    module + ".score_passages",
    side_effect=RuntimeError("Simulated model failure")
):
    assert rerank_passages("test", docs, keep=6) == docs[:6]

print("PASS | Model failure fallback")

with patch(module + ".score_passages") as mock:
    assert rerank_passages("test", docs, keep=25) == docs[:25]
    mock.assert_not_called()

print("PASS | Candidate limit protection")

with patch(
    module + ".score_passages",
    return_value=[0.0] * 20
) as mock:
    result = rerank_passages(
        "test", docs, keep=6, candidate_k=100
    )
    assert len(mock.call_args.args[1]) == 20
    assert [d["id"] for d in result] == [
        d["id"] for d in docs[:6]
    ]

print("PASS | Stable ties and candidate cap")

for invalid_scores in ([1.0], [float("nan"), 1.0]):
    with patch(module + ".get_reranker") as mock:
        mock.return_value.rerank.return_value = invalid_scores

        try:
            score_passages("test", ["A", "B"])
        except ValueError:
            pass
        else:
            raise AssertionError("Invalid scores accepted")

print("PASS | Invalid score validation")

print("\nALL 4 ADDITIONAL CHECKS PASSED")
