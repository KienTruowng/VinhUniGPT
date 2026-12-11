"""Extract citable provisions and relationships without treating OCR as a legal decision."""

import re
from collections import Counter, defaultdict
from datetime import date
from difflib import SequenceMatcher
from hashlib import sha256

from docsgpt.retriever.labels import chunk_key
from docsgpt.retriever.legal_context import legal_heading, restore_legal_boundaries
from docsgpt.vectorstore.vietnamese_tokenizer import remove_accents, tokenize_vietnamese

_INSTRUMENT = re.compile(
    r"(?i)\b(Quyết định|Thông tư|Nghị định|Nghị quyết)\s+(?:số\s+)?"
    r"(\d{1,6}(?:\s*/\s*\d{4})?\s*/\s*[A-ZĐ]+(?:[-–][A-ZĐ0-9]+)*)",
)
_RELATION = {
    "thay the": "replaces", "sua doi": "amends", "bo sung": "supplements", "bai bo": "repeals",
}
_CAMPUS_DECISION = re.compile(r"(2018|3299|3596)\s*/\s*Q[ĐD]\s*[-‐‑‒–—−]\s*[ĐD]HV", re.I)


def campus_decision_number(number: object) -> str | None:
    """Identify a campus training decision by its full catalog identifier."""
    match = _CAMPUS_DECISION.fullmatch(number.strip()) if isinstance(number, str) else None
    return match[1] if match else None


def campus_cohort_decision(cohort: int) -> str | None:
    """Read the cohort scope established in the transition provisions of Decision 3596."""
    if cohort >= 2026:
        return "3596"
    if cohort >= 2024:
        return "3299"
    if cohort >= 2021:
        return "2018"
    return None


def regulation_view(source_id: str, chunks: list[dict], catalog: dict) -> dict:
    """Build an extractive outline, document hash, and evidence for external references."""
    digest = sha256()
    structure: dict[tuple[str, ...], list[dict]] = defaultdict(list)
    references = []
    for row in restore_legal_boundaries(chunks, "text"):
        text = row["text"]
        digest.update(len(text.encode()).to_bytes(8, "big"))
        digest.update(text.encode())
        meta = row["metadata"]
        article = str(meta.get("vn_article") or "")
        if not article or not text.strip():
            continue
        clause, point = (str(meta.get(field) or "") for field in ("vn_clause", "vn_point"))
        key = (str(meta.get("vn_chapter") or ""), article, clause, point)
        passage = {"source_id": source_id, "chunk_key": chunk_key(text), "text": text}
        structure[key].append(passage)
        for match in _INSTRUMENT.finditer(text):
            prefix = " ".join(tokenize_vietnamese(text[max(0, match.start() - 64):match.start()]))
            relation = next((kind for cue, kind in _RELATION.items() if prefix.endswith(cue)), "cites")
            references.append({"number": re.sub(r"\s+", "", match[2]), "instrument": match[1],
                               "relation": relation, "status": "proposed", "evidence": passage})
    provisions = [
        {"chapter": key[0], "article": key[1], "clause": key[2], "point": key[3], "evidence": passages,
         "heading": legal_heading(passages[0]["text"]) if not key[2] else None}
        for key, passages in structure.items()
    ]
    return {"source_id": source_id, "catalog": catalog, "index_text_sha256": digest.hexdigest(),
            "provisions": provisions, "references": references}


def _provision_key(provision: dict) -> tuple[str, ...]:
    """Disambiguate identical article numbers in issuing decisions and attachments."""
    return tuple(provision[field] for field in ("chapter", "article", "clause", "point"))


def compare_regulations(left: dict, right: dict, *, offset: int, limit: int) -> dict:
    """Compare positions and text using both documents' authorized original passages."""
    old = {_provision_key(item): item for item in left["provisions"]}
    new = {_provision_key(item): item for item in right["provisions"]}
    found = []
    totals: Counter[str] = Counter()
    for key in dict.fromkeys([*old, *new]):
        before, after = old.get(key), new.get(key)
        a, b = (" ".join(cite["text"] for cite in item["evidence"]) if item else "" for item in (before, after))
        status = ("added" if before is None else "removed" if after is None else
                  "same" if " ".join(a.split()) == " ".join(b.split()) else "changed")
        totals[status] += 1
        if status == "same":
            continue
        numbers = [re.findall(r"\d+(?:[,.]\d+)?\s*%?", text) for text in (a, b)]
        # Similarity is descriptive. Disjoint content at the same provision
        # number may have been renumbered and needs reviewer confirmation.
        similarity = SequenceMatcher(None, tokenize_vietnamese(a), tokenize_vietnamese(b)).ratio() if a and b else None
        found.append({"status": status, "aligned_by": "provision_number", "similarity": similarity,
                      "numeric_change": numbers[0] != numbers[1], "before": before, "after": after})
    return {"left": left["source_id"], "right": right["source_id"], "counts": dict(totals),
            "total": len(found), "changes": found[offset:offset + limit]}


def reference_graph(documents: list[dict]) -> dict:
    """Build graph edges only among documents already read by the authorized caller."""
    by_number = defaultdict(list)
    for document in documents:
        number = document["catalog"].get("number")
        if isinstance(number, str) and number.strip():
            by_number[remove_accents(re.sub(r"\s+", "", number)).casefold()].append(document)
    edges = {}
    for document in documents:
        for edge in document["references"]:
            candidates = by_number.get(remove_accents(edge["number"]).casefold(), ())
            if len(candidates) != 1 or candidates[0]["source_id"] == document["source_id"]:
                continue
            target = candidates[0]
            origin_id, target_id = document["source_id"], target["source_id"]
            origin_version, target_version = document["index_text_sha256"], target["index_text_sha256"]
            edge_id = sha256("\0".join((origin_id, target_id, origin_version, target_version,
                                       edge["relation"], edge["evidence"]["chunk_key"])).encode()).hexdigest()
            edges[edge_id] = {**edge, "id": edge_id, "from": origin_id, "to": target_id,
                              "from_version": origin_version, "to_version": target_version, "review_revision": 0}
    return {"nodes": [{k: value for k, value in doc.items() if k not in {"provisions", "references"}}
                      for doc in documents], "edges": list(edges.values())}


def document_applicability(catalog: dict, on_date: date, cohort: int | None) -> str:
    """Use verified dates and cohorts, preserving uncertainty about missing scope."""
    start, end = catalog.get("effective_on"), catalog.get("expires_on")
    if isinstance(start, str) and start > on_date.isoformat():
        return "upcoming"
    if isinstance(end, str) and end < on_date.isoformat():
        return "expired"
    if cohort is not None:
        cohorts = catalog.get("cohorts")
        decision = campus_decision_number(catalog.get("number"))
        if decision and decision != campus_cohort_decision(cohort):
            return "other_cohort"
        if cohorts and cohort not in cohorts:
            return "other_cohort"
        if not cohorts and decision is None:
            return "unverified"
    state = catalog.get("effective_state")
    return state if state in {"in_force", "upcoming", "expired", "partially_amended", "superseded"} else "unverified"
