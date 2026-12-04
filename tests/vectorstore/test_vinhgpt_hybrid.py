from docsgpt.vectorstore.faiss import FaissStore
from docsgpt.retriever.hybrid_rag import fuse_with_scores

store = FaissStore.__new__(FaissStore)

store.documents = {
    "d1": {
        "page_content": "Điều 12. Điều kiện xét tốt nghiệp.",
        "metadata": {"source": "quy_che.pdf", "vn_article": "12"}
    },
    "d2": {
        "page_content": "Điều 15. Quy định về học phí.",
        "metadata": {"source": "quy_che.pdf", "vn_article": "15"}
    },
    "d3": {
        "page_content": "Điều 8. Đăng ký học phần.",
        "metadata": {"source": "quy_che.pdf", "vn_article": "8"}
    }
}

store.index_to_docstore_id = {
    0: "d1", 1: "d2", 2: "d3"
}

hits = store.keyword_search("dieu kien tot nghiep", k=2)

assert hits[0].metadata["vn_article"] == "12"
print("PASS | Vietnamese keyword retrieval")

assert hits[0].metadata["source"] == "quy_che.pdf"
print("PASS | Source metadata preserved")

assert store.keyword_search("xyz987") == []
print("PASS | Unknown keyword")

assert store.keyword_search("") == []
print("PASS | Empty query")

assert len(store.keyword_search("dieu", k=1)) == 1
print("PASS | Top-k")

vector_hits = [
    store._to_document("d2"),
    store._to_document("d1")
]

keyword_hits = [
    store._to_document("d1"),
    store._to_document("d3")
]

fused = fuse_with_scores(vector_hits, keyword_hits)

assert fused[0][0].metadata["vn_article"] == "12"
print("PASS | Hybrid RRF fusion")

store.documents.pop("d1")
store.index_to_docstore_id = {0: "d2", 1: "d3"}

assert store.keyword_search("tot nghiep") == []
print("PASS | Deleted chunk excluded")

print("\nALL 7 INTEGRATION CHECKS PASSED")
