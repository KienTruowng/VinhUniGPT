import unicodedata

from docsgpt.vectorstore.vietnamese_tokenizer import (
    tokenize_vietnamese,
)
from docsgpt.vectorstore.vietnamese_bm25 import VietnameseBM25

documents = {
    "d1": "Điều 12. Điều kiện xét tốt nghiệp đại học.",
    "d2": "Điều 15. Quy định về học phí và lệ phí.",
    "d3": "Điều 8. Sinh viên đăng ký học phần.",
    "d4": "Điều 20. Quy định về cảnh báo học tập.",
    "d5": "Quyết định 3596/QĐ-ĐHV về quy chế đào tạo.",
}

index = VietnameseBM25(documents)

cases = [
    ("điều kiện xét tốt nghiệp", "d1"),
    ("dieu kien xet tot nghiep", "d1"),
    ("học phí", "d2"),
    ("đăng ký học phần", "d3"),
    ("cảnh báo học tập", "d4"),
    ("3596", "d5"),
    ("CẢNH BÁO HỌC TẬP", "d4"),
    (unicodedata.normalize(
        "NFD", "điều kiện xét tốt nghiệp"
    ), "d1"),
]

for question, expected in cases:
    results = index.search(question, k=3)

    assert results, question
    assert results[0][0] == expected, (
        question, expected, results
    )

    print(
        f"PASS | {question} | "
        f"top1={results[0][0]} | "
        f"score={results[0][1]:.4f}"
    )

assert index.search("xyzabc987") == []
print("PASS | No matching keyword")

assert index.search("") == []
print("PASS | Empty query")

assert VietnameseBM25({}).search("hoc phi") == []
print("PASS | Empty corpus")

assert index.search("hoc phi", k=0) == []
print("PASS | Invalid result count")

assert len(index.search("dieu", k=2)) == 2
print("PASS | Top-k limit")

assert tokenize_vietnamese("ĐẠI HỌC") == ["dai", "hoc"]
print("PASS | Vietnamese normalization")

assert tokenize_vietnamese(
    "ĐẠI HỌC",
    accent_sensitive=True
) == ["đại", "học"]
print("PASS | Accent-sensitive tokenization")

print("\nALL 15 CHECKS PASSED")


def test_legal_phrase_boost_prefers_a_contiguous_subject_in_unaccented_queries():
    passages = {
        "a": "Học tập và kết quả đào tạo.",
        "b": "Kết quả học tập và đào tạo.",
    }
    assert VietnameseBM25(passages).search("ket qua hoc tap", k=1)[0][0] == "a"
    index = VietnameseBM25(passages, phrase_boost=True)
    assert index.search("ket qua hoc tap", k=1)[0][0] == "b"
