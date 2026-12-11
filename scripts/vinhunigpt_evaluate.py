"""Measure Vietnamese retrieval modes against a reviewed single-document question set."""

from __future__ import annotations

import argparse
import csv
import math
import re
import sys
import time
from pathlib import Path
from uuid import UUID

import httpx

from docsgpt.retriever.hybrid_rag import fuse_with_scores
from docsgpt.retriever.stages.vinhgpt_reranker import rerank_passages
from docsgpt.security.vinhgpt_authorization import authorize_source
from docsgpt.storage.db.repositories.vinhgpt_acl import VinhGPTACLRepository
from docsgpt.storage.db.repositories.vinhgpt_local_auth import LocalAuthRepository
from docsgpt.storage.db.session import db_readonly
from docsgpt.vectorstore.faiss import FaissStore
from docsgpt.vectorstore.vietnamese_tokenizer import tokenize_vietnamese


def evidence(text: str, metadata: dict, *, cover_passage: str) -> str:
    """Identify the decision header, its effective-date provision, or a regulation article."""
    if text == cover_passage:
        return "bia"
    tokens = " ".join(tokenize_vietnamese(text))
    if tokens.startswith("dieu 2 quyet dinh nay co hieu luc"):
        return "quyet_dinh_2"
    # The three articles in the signing decision and the similarly numbered
    # articles in the attached regulation are separate sets of provisions.
    if tokens.startswith(("dieu 1 ban hanh kem theo quyet dinh", "dieu 3 truong cac don vi")):
        return "quyet_dinh"
    return str(metadata.get("vn_article") or "")


def measures(flags: list[bool], relevant: int, k: int) -> dict:
    """Return the binary relevance measures at a fixed cutoff, excluding unanswerable cases."""
    if not relevant:
        return {key: "" for key in ("recall", "precision", "mrr", "ndcg")}
    top = flags[:k]
    hits = sum(top)
    dcg = sum(1 / math.log2(rank + 2) for rank, hit in enumerate(top) if hit)
    ideal = sum(1 / math.log2(rank + 2) for rank in range(min(relevant, k)))
    return {
        "recall": round(hits / relevant, 6),
        "precision": round(hits / k, 6),
        "mrr": round(next((1 / (rank + 1) for rank, hit in enumerate(top) if hit), 0.0), 6),
        "ndcg": round(dcg / ideal, 6),
    }


def answer_sample(query: str, documents: list, labels: list[str], client: httpx.Client) -> dict:
    """Measure one grounded answer from the local Ollama model with fixed decoding settings."""
    context = "\n\n".join(f"[{position}] {doc.page_content[:1200]}" for position, doc in enumerate(documents, 1))
    started = time.perf_counter()
    response = client.post("/api/chat", json={
        "model": "qwen3.5:2b", "stream": False, "think": False,
        "options": {"temperature": 0, "seed": 3596, "num_predict": 160, "num_ctx": 4096},
        "messages": [{
            "role": "system",
            "content": (
                "Trả lời ngắn gọn bằng tiếng Việt, dựa vào các đoạn được đánh số. "
                "Dẫn nguồn bằng [1], [2] hoặc [3] ngay sau nhận định. "
                "Nếu các đoạn thiếu căn cứ, trả lời 'Tài liệu không đủ căn cứ để trả lời.'"
            ),
        }, {"role": "user", "content": f"Câu hỏi: {query}\n\nCác đoạn trong tài liệu:\n{context}"}],
    })
    response.raise_for_status()
    answer = response.json()["message"]["content"]
    citations = sorted({int(index) for index in re.findall(r"\[(\d+)\]", answer)})
    return {
        "response_ms": round((time.perf_counter() - started) * 1000, 2),
        "answer": answer, "provided_evidence": "|".join(labels),
        "cited_evidence": "|".join(labels[index - 1] if 1 <= index <= len(labels) else "invalid" for index in citations),
    }


def main() -> None:
    """Run BM25, FAISS, reciprocal-rank fusion and cross-encoder ranking on one authorized index."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=UUID, required=True)
    parser.add_argument("--operator", required=True, help="Local account allowed to read the benchmark source.")
    parser.add_argument("--questions", type=Path, required=True)
    parser.add_argument("--rerank-candidates", type=int, choices=range(10, 21), default=10)
    parser.add_argument("--answer-ids", help="Comma-separated question IDs to generate with local Ollama.")
    parser.add_argument("--answers-output", type=Path, help="Write generated answers separately for manual review.")
    args = parser.parse_args()
    source_id = str(args.source)
    with db_readonly() as conn:
        person = LocalAuthRepository(conn).account(args.operator)
        if not person or VinhGPTACLRepository(conn).get_role(person["user_id"]) != "admin" or not authorize_source(
            conn, person["user_id"], source_id,
        ):
            raise SystemExit("The operator does not have access to this benchmark source.")
    with args.questions.open(encoding="utf-8", newline="") as file:
        questions = list(csv.DictReader(file, delimiter="\t"))
    answer_ids = set(args.answer_ids.split(",")) if args.answer_ids else set()
    if answer_ids - {row["id"] for row in questions} or bool(answer_ids) != bool(args.answers_output):
        parser.error("Provide known question IDs and an answers output path together.")
    if answer_ids:
        questions = [row for row in questions if row["id"] in answer_ids]
    store = FaissStore(source_id, embeddings_key=None)
    first_id = store.index_to_docstore_id[0]
    cover = store.documents[first_id]["page_content"]
    corpus = {
        key: evidence(doc["page_content"], doc["metadata"], cover_passage=cover)
        for key, doc in store.documents.items()
    }
    # Initialize both models before recording measurements.
    warm_query = "Quy chế đào tạo đại học"
    store.embeddings.embed_query(warm_query)
    warmup = rerank_passages(warm_query, [{"text": cover}], keep=1, candidate_k=1)
    if "vinhgpt_rerank_score" not in warmup[0]:
        raise SystemExit("The BGE cross-encoder could not rerank the warm-up passage.")

    fields = ["id", "kind", "method", "k", "relevant_in_corpus", "hits", "recall", "precision", "mrr", "ndcg",
              "retrieval_ms", "embedding_ms", "top_evidence"]
    output = csv.DictWriter(sys.stdout, fieldnames=fields, lineterminator="\n")
    output.writeheader()
    with httpx.Client(base_url="http://host.docker.internal:11434", timeout=240) as client:
        evaluate(questions, store, cover, corpus, output, args, client)


def evaluate(
    questions: list[dict[str, str]], store: FaissStore, cover: str, corpus: dict[str, str],
    output: csv.DictWriter, args: argparse.Namespace, client: httpx.Client,
) -> None:
    """Run the four rankings and record optional answer samples."""
    answers = []
    for row in questions:
        query = row["cau_hoi"]
        targets = set(filter(None, row["moc_can_cu"].split(",")))
        relevant = sum(label in targets for label in corpus.values())
        if targets and not relevant:
            raise SystemExit(f"No reference evidence for {row['id']}: {targets}")

        started = time.perf_counter()
        keywords = store.keyword_search(query, k=20)
        bm25_time = time.perf_counter() - started
        started = time.perf_counter()
        embedding = store.embeddings.embed_query(query)
        embedding_time = time.perf_counter() - started
        started = time.perf_counter()
        vectors = store.search(query, k=20, query_vector=embedding)
        vector_time = time.perf_counter() - started
        started = time.perf_counter()
        fused = [doc for doc, _ in fuse_with_scores(vectors, keywords)]
        fusion_time = time.perf_counter() - started
        started = time.perf_counter()
        reranked = rerank_passages(
            query, [{"text": doc.page_content, "document": doc} for doc in fused],
            keep=10, candidate_k=args.rerank_candidates,
        )
        rerank_time = time.perf_counter() - started
        if not reranked or "vinhgpt_rerank_score" not in reranked[0]:
            raise SystemExit(f"BGE scoring failed for {row['id']}.")
        hybrid_time = bm25_time + embedding_time + vector_time + fusion_time
        for method, ranked, runtime, embeds in (
            ("bm25", keywords, bm25_time, 0.0),
            ("faiss", vectors, embedding_time + vector_time, embedding_time),
            ("hybrid", fused, hybrid_time, embedding_time),
            ("hybrid_bge", [entry["document"] for entry in reranked], hybrid_time + rerank_time, embedding_time),
        ):
            labels = [evidence(doc.page_content, doc.metadata, cover_passage=cover) for doc in ranked[:10]]
            flags = [label in targets for label in labels]
            for k in (3, 5, 10):
                output.writerow({
                    "id": row["id"], "kind": row["loai"], "method": method, "k": k, "relevant_in_corpus": relevant,
                    "hits": sum(flags[:k]), "top_evidence": "|".join(label or "-" for label in labels[:k]),
                    "retrieval_ms": round(1000 * runtime, 2), "embedding_ms": round(1000 * embeds, 2),
                    **measures(flags, relevant, k),
                })
            if args.answers_output:
                answers.append({
                    "id": row["id"], "kind": row["loai"], "method": method,
                    **answer_sample(query, ranked[:3], labels[:3], client),
                })
                with args.answers_output.open("w", encoding="utf-8", newline="") as file:
                    writer = csv.DictWriter(file, fieldnames=tuple(answers[0]), lineterminator="\n")
                    writer.writeheader()
                    writer.writerows(answers)
        print(f"Processed {row['id']}", file=sys.stderr, flush=True)


if __name__ == "__main__":
    main()
