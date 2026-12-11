"""Read-only regulation workflow with bounded graph traversal and evidence checks."""

import re
from collections import deque
from time import perf_counter
from uuid import uuid4

from docsgpt.guardrails.checks.heuristics import campus_directive_found
from docsgpt.retriever.campus_query import requested_document_number
from docsgpt.retriever.labels import chunk_key
from docsgpt.retriever.legal_brief import make_legal_brief

_CITATION = re.compile(r"(?<!\\)\[(\d+)\]")
_QUOTED_BULLET = re.compile(r"^- (.+) (?<!\\)\[(\d+)\]$")
_MARKDOWN_ESCAPE = re.compile(r"\\([\\*_\[\]<>~`!|.)])")


def _graph_scope(sources: dict[str, list[dict]], graph: dict, question: str) -> list[str]:
    """Prioritize a named instrument and walk at most two reviewed links in scope."""
    number = requested_document_number(question)
    anchors = [node["source_id"] for node in graph["nodes"] if node["source_id"] in sources
               and number and str(node["catalog"].get("number") or "").partition("/")[0].strip() == number]
    if not anchors:
        return list(sources)
    visited = dict.fromkeys(anchors)
    queue = deque((source, 0) for source in anchors)
    while queue:
        source, depth = queue.popleft()
        if depth == 2:
            continue
        for edge in graph["edges"]:
            target = edge["to"]
            if edge.get("status") == "verified" and edge["from"] == source and target in sources and target not in visited:
                visited[target] = None
                queue.append((target, depth + 1))
    return list(visited)


def _verify_excerpts(answer: str, evidence: list[dict], corpus: dict[str, list[dict]]) -> tuple[bool, int]:
    """Match each quoted bullet to its cited original and validate citation addresses."""
    known = {(sid, chunk_key(row["text"])): row["text"] for sid, rows in corpus.items() for row in rows}
    references = [int(match[1]) for match in _CITATION.finditer(answer)]
    if not references or any(not 1 <= position <= len(evidence) for position in references):
        return False, 0
    if any(known.get((cite["source_id"], cite["chunk_key"])) != cite["text"] for cite in evidence):
        return False, 0
    checked = 0
    for line in answer.splitlines():
        if not line.startswith("- "):
            continue
        match = _QUOTED_BULLET.fullmatch(line)
        if not match or not 1 <= int(match[2]) <= len(evidence):
            return False, checked
        excerpt = _MARKDOWN_ESCAPE.sub(r"\1", match[1])
        original = evidence[int(match[2]) - 1]["text"]
        if " ".join(excerpt.split()) != " ".join(original.split()):
            return False, checked + 1
        checked += 1
    return bool(checked), checked


def answer_regulation(question: str, sources: dict[str, list[dict]], graph: dict, *, lookup: str | None = None) -> dict:
    """Route the request, select provisions, verify citations and return measured stage data."""
    if campus_directive_found(question):
        raise ValueError("unsafe_instruction")
    stages = []
    started = perf_counter()
    source_ids = _graph_scope(sources, graph, lookup or question)
    retrieved = perf_counter()
    stages.append({"stage": "route", "milliseconds": round((retrieved - started) * 1000)})
    # Entire suspect rows are omitted before analysis; no model or tool ever
    # sees their instructions. Identifiers are checked against the selected corpus.
    corpus = {sid: [row for row in sources[sid] if not campus_directive_found(row["text"])] for sid in source_ids}
    analyzed = perf_counter()
    answer, evidence = make_legal_brief(lookup or question, corpus)
    verifying = perf_counter()
    stages.append({"stage": "retrieve_and_analyze", "milliseconds": round((verifying - retrieved) * 1000)})
    verified, checked = _verify_excerpts(answer, evidence, corpus)
    responding = perf_counter()
    stages.append({"stage": "verify", "milliseconds": round((responding - verifying) * 1000)})
    citations = [{field: cite[field] for field in ("source_id", "chunk_key", "text")} for cite in evidence] if verified else []
    response = {
        "trace_id": str(uuid4()), "stages": stages, "model_calls": 0, "source_ids": source_ids,
        "status": "cited" if verified else "insufficient_evidence",
        "answer": answer if verified else "Chưa có đủ đoạn trích được xác minh để trả lời câu hỏi này.",
        "citations": citations, "verification": {"checked_excerpts": checked, "status": "matched" if verified else "missing"},
    }
    completed = perf_counter()
    response["workflow_steps"] = [
        {"stage": name, "milliseconds": round((end - start) * 1000)} for name, start, end in (
            ("route", started, retrieved), ("retrieve", retrieved, analyzed), ("analyze", analyzed, verifying),
            ("verify", verifying, responding), ("respond", responding, completed),
        )
    ]
    return response
