"""Assemble extractive briefs from the original, ordered passages of campus regulations."""

import re
from collections import defaultdict
from dataclasses import dataclass, field
from itertools import groupby

from docsgpt.retriever.campus_query import explicit_provisions, legal_mention_subject, literal_detail_request
from docsgpt.retriever.labels import labels_from_metadata
from docsgpt.retriever.legal_application import application_summary, provision_excerpt
from docsgpt.retriever.legal_context import legal_heading, restore_legal_boundaries
from docsgpt.vectorstore.vietnamese_bm25 import VietnameseBM25
from docsgpt.vectorstore.vietnamese_tokenizer import normalize_query, remove_accents, tokenize_vietnamese

MAX_LEGAL_CHUNKS = 4096
MAX_BRIEF_CHARS = 6800
MAX_EXCERPT_CHARS = 1650
_HEADING = re.compile(r"^dieu\s+(\d+)\s*[.:]\s+\S")
_TASK = re.compile(
    r"^(?:(?:hãy|hay|vui lòng|vui long)\s+)?"
    r"(?:tóm tắt|tom tat|tổng hợp|tong hop|đối chiếu|doi chieu|so sánh|so sanh|phân tích|phan tich|"
    r"phân biệt|phan biet|kết hợp|ket hop)\s+",
)
_GENERIC_TERMS = {"va", "cua", "cho", "dieu", "khoan", "quy", "dinh", "kien", "cac", "ve", "nhung", "theo",
                  "ap", "dung", "truong", "hop", "la", "bao", "ngay", "nao", "neu", "cu"}


@dataclass
class Article:
    """One verified heading and its subsequent passages from the same file and chapter."""

    source_id: str
    heading: dict
    body: list[dict] = field(default_factory=list)

    @property
    def title(self) -> str:
        """The original article heading, unaffected by catalog enrichment."""
        return legal_heading(self.heading["text"]) or self.heading["text"].strip().splitlines()[0]

    @property
    def chapter(self) -> str:
        """Chapter from the indexed heading, when the document has chapters."""
        return self.heading["metadata"].get("vn_chapter") or ""

    @property
    def number(self) -> str:
        """Article number checked against the text of the heading."""
        return str(self.heading["metadata"]["vn_article"])

    def clauses(self) -> list[list[dict]]:
        """Return contiguous clauses, preserving each introductory row and its points."""
        return [list(rows) for _, rows in groupby(self.body, lambda row: row["metadata"].get("vn_clause"))]


def _articles(source_id: str, rows: list[dict]) -> list[Article]:
    """Group only legal-index rows and recognize headings from their actual line text."""
    if not rows or len(rows) > MAX_LEGAL_CHUNKS:
        return []
    files = defaultdict(list)
    for row in rows:
        meta = row.get("metadata") or {}
        if (meta.get("vn_chunking_strategy") == "vietnamese_legal_chunk" and meta.get("source")
                and isinstance(row.get("text"), str) and row["text"].strip()):
            files[meta["source"]].append(row)

    found = []
    for document in files.values():
        has_chapters = any(row["metadata"].get("vn_chapter") for row in document)
        current = None
        for row in restore_legal_boundaries(document, "text"):
            meta = row["metadata"]
            chapter = meta.get("vn_chapter") or ""
            if has_chapters and not chapter:
                continue  # The decision wrapper is not a chapter of its attached regulation.
            title = legal_heading(row["text"]) if not meta.get("vn_clause") else None
            heading = _HEADING.match(remove_accents(normalize_query(title))) if title else None
            if heading and not meta.get("vn_clause") and heading[1] == str(meta.get("vn_article")):
                current = Article(source_id, row)
                found.append(current)
            elif current and chapter == current.chapter and str(meta.get("vn_article")) == current.number:
                current.body.append(row)
    return found


def _topics(question: str) -> list[str]:
    """Split common Vietnamese compound requests into at most three focused searches."""
    text = normalize_query(question)
    questions = [part.strip() for part in text.split("?") if part.strip()]
    if len(questions) > 1 and text.count("?") > 1:
        return questions[:3]
    comparative = re.search(r"\b(?:so sanh|doi chieu|phan biet|quan he the nao voi)\b", remove_accents(text))
    text = _TASK.sub("", text)
    text = re.split(r"[.!?]\s+(?=nêu |neu |trích |trich |dẫn |dan )", text, maxsplit=1)[0]
    words = " ".join(tokenize_vietnamese(text))
    articles = re.findall(r"\bdieu \d+\b", words)
    clauses = re.findall(r"\bkhoan \d+\b", words)
    if len(articles) == len(clauses) == 1 and not re.search(
        r"\b(?:so sanh|doi chieu|so voi)\b|"
        r"\b(?:va|dong thoi) (?:ai|khi nao|o dau|bao lau|bao nhieu|cach nao)\b", words,
    ):
        return [text.strip(" .,:?!")]
    # A bare exception request qualifies the preceding topic rather than forming an independent search.
    separator = r"[;\n]|\b(?:và|va|đồng thời|dong thoi|so với|so voi)\b"
    if comparative:
        # "X với Y" separates topics only in a comparison, not in a qualification such as "đối với khóa A".
        separator += r"|\b(?:có quan hệ thế nào với|co quan he the nao voi|quan hệ thế nào với|quan he the nao voi)\b"
        separator += r"|(?<!đối )(?<!doi )\b(?:với|voi)\b"
    parts = re.split(separator, text, maxsplit=2)
    topics = [part.strip(" .,:?!") for part in parts if part.strip(" .,:?!")]
    if len(topics) > 1 and remove_accents(topics[-1]) in {"ngoai le", "cac ngoai le", "dieu kien ap dung"}:
        qualifier = topics.pop()
        topics[-1] = f"{topics[-1]} ({qualifier})"
    return topics


def _matching_articles(articles: list[Article], topic: str) -> list[Article]:
    """Require a named article or a topical match to its heading before ranking with BM25."""
    explicit = re.search(r"\bdieu\s+(\d+)\b", remove_accents(topic))
    if explicit:
        return [article for article in articles if article.number == explicit[1]]
    significant = set(tokenize_vietnamese(topic)) - _GENERIC_TERMS
    index = VietnameseBM25({str(i): article.title for i, article in enumerate(articles)})
    candidates = []
    for key, _ in index.search(topic, k=len(articles)):
        article = articles[int(key)]
        heading_words = set(tokenize_vietnamese(article.title))
        if significant and len(significant & heading_words) >= min(2, len(significant)):
            candidates.append(article)
    return candidates


def _repeated_subject(topics: list[str]) -> tuple[str | None, list[tuple[str, str]]] | None:
    """Identify a subject repeated in two comparison topics within one document."""
    if len(topics) != 2:
        return None
    left, right = (" ".join(tokenize_vietnamese(topic)) for topic in topics)
    intro = re.match(r"^(?:dieu (\d+) )?phan biet ", left)
    article = intro[1] if intro else None
    if intro:
        left = left[intro.end():]
    terms = [re.sub(r" (?:nhu )?the nao$", "", text).split() for text in (left, right)]
    shared = []
    for one, two in zip(*terms):
        if one != two:
            break
        shared.append(one)
    focuses = [part[len(shared):] for part in terms]
    if len(shared) < 2 or min(map(len, focuses)) < 2:
        return None
    return article, [(" ".join(shared[:2]), " ".join(focus)) for focus in focuses]


def _focused_clauses(
    articles: list[Article], subject: str, focus: str, primary: str | None,
) -> list[tuple[Article, list[list[dict]]]]:
    """Find a clause whose text supports this particular aspect of a repeated subject."""
    matches = []
    detail = focus.removeprefix("tung ")
    for article in articles:
        for clause in article.clauses():
            passages = [" " + " ".join(tokenize_vietnamese(row["text"])) + " " for row in clause]
            if any(f" {subject} " in text and f" {focus} " in text for text in passages):
                relevant = [row for row, text in zip(clause[1:], passages[1:])
                            if f" {subject} " in text and f" {detail} " in text]
                exact = any(f" {subject} {detail} " in text for text in passages)
                matches.append(((article.number == primary, exact), article, [clause[:1] + relevant]))
    matches.sort(key=lambda match: match[0], reverse=True)
    return [(article, clauses) for _, article, clauses in matches]


def _matching_clauses(article: Article, topic: str) -> list[list[dict]]:
    """Keep whole clauses, favoring list introductions when the question names conditions."""
    clauses = article.clauses()
    point = re.search(r"\b(?:điểm|diem)\s+([a-zđ])(?=\s+khoan\b|\s+khoản\b)", topic.casefold())
    topic = remove_accents(topic)
    if clause := re.search(r"\bkhoan\s+(\d+)\b", topic):
        matches = [rows for rows in clauses if str(rows[0]["metadata"].get("vn_clause")) == clause[1]]
        if point:
            return [[row for row in rows if row["metadata"].get("vn_point") == point[1]] for rows in matches]
        return matches
    if re.search(r"\bcach tinh diem\b", topic):
        formulas = [rows for rows in clauses if (
            "tinh" in tokenize_vietnamese(rows[0]["text"])
            and any(re.search(r"\bcong thuc\b", " ".join(tokenize_vietnamese(row["text"]))) for row in rows)
        )]
        if len(formulas) == 1:
            return formulas
    if "dieu kien" in topic or "ngoai le" in topic:
        terms = tokenize_vietnamese(re.sub(r"\([^)]*\)", "", topic))
        pairs = set(zip(terms, terms[1:])) - {("dieu", "kien"), ("ngoai", "le")}
        choices = []
        for rows in clauses:
            lead = tokenize_vietnamese(rows[0]["text"])
            lead_text = " ".join(lead)
            if len(rows) < 2 or not any(hint in lead_text for hint in ("dieu kien", "truong hop", "neu")):
                continue
            overlap = len(pairs & set(zip(lead, lead[1:])))
            if overlap:
                score = (overlap, int("truong hop" in lead_text if "ngoai le" in topic else "dieu kien" in lead_text))
                choices.append((score, rows))
        if choices:
            return [max(choices, key=lambda pair: pair[0])[1]]
    if len(clauses) <= 6:
        return clauses
    index = VietnameseBM25({str(i): rows[0]["text"] for i, rows in enumerate(clauses)})
    best = sorted(int(key) for key, _ in index.search(topic, k=2))
    return [clauses[i] for i in best]


def _topic_phrases(text: str) -> set[tuple[str, ...]]:
    """Use specific contiguous phrases rather than isolated legal terms."""
    words = " ".join(tokenize_vietnamese(text))
    tokens = re.sub(r"\bcua (?:mot|tung|moi)\b", " ", words).split()
    return {
        phrase for phrase in (set(zip(tokens, tokens[1:])) | set(zip(tokens, tokens[1:], tokens[2:])))
        if not set(phrase) <= _GENERIC_TERMS
    } - {("chuong", "trinh"), ("sinh", "vien"), ("dai", "hoc"), ("don", "vi"), ("hoc", "phan")}


def _continues_previous_topic(words: str, previous_clause: list[dict]) -> bool:
    """Keep a previously verified passage for an elliptical follow-up it covers."""
    text = " ".join(tokenize_vietnamese(" ".join(row["text"] for row in previous_clause)))
    if re.match(r"^(?:(?:hau qua|xu ly|muc xu ly) neu )?(?:tai pham|vi pham lai)\b", words):
        return bool(re.search(r"\b(?:tai pham|vi pham lai|lan (?:thu )?(?:hai|2))\b", text))
    count = re.search(r"\b(?:co )?(?:may|bao nhieu) ([a-z]+) (?:do|nay|tren)\b", words)
    if not count:
        return False
    unit = r"(?:dot|hoc ky|ky)" if count[1] in {"dot", "ky"} else count[1]
    return bool(re.search(rf"\b(?:gom|co|bao gom) (?:\d+|mot|hai|ba|bon|nam|sau|bay|tam|chin) {unit}\b", text))


def _best_topic_clause(
    articles: list[Article], topic: str, *, focus_point: bool = False,
) -> tuple[Article, list[dict]] | None:
    """Rank clause bodies and, for a focused question, preserve the directly matching point."""
    phrases = _topic_phrases(topic)
    words = " ".join(tokenize_vietnamese(topic))
    signed_record = bool(re.search(r"\bai (?:phai )?ky\b.{0,36}\bbien ban\b", words))
    fits = []
    for article in articles:
        title_score = sum(len(phrase) - 1 for phrase in phrases & _topic_phrases(article.title))
        for clause in article.clauses():
            text = " ".join(row["text"] for row in clause)
            clause_phrases = _topic_phrases(text)
            overlap = phrases & clause_phrases
            names_signer = signed_record and {("bien", "ban"), ("chu", "ky")} <= clause_phrases
            if names_signer or len(overlap) >= 2:
                score = sum(len(phrase) - 1 for phrase in overlap)
                selected = clause
                if focus_point and len(clause) > 1 and not clause[0]["metadata"].get("vn_point"):
                    # A list heading remains attached to the point. Any continuation
                    # with the same point label belongs to that original evidence.
                    groups = [
                        list(group) for _, group in groupby(clause[1:], key=lambda row: row["metadata"].get("vn_point"))
                    ]
                    lead_overlap = len(phrases & _topic_phrases(clause[0]["text"]))
                    focus = [
                        group for group in groups if group[0]["metadata"].get("vn_point")
                        and len(phrases & _topic_phrases(" ".join(row["text"] for row in group))) >= max(2, lead_overlap + 1)
                    ]
                    if len(focus) == 1:
                        selected = [clause[0], *focus[0]]
                fits.append(((names_signer, title_score, score), article, selected))
    fits.sort(key=lambda fit: fit[0], reverse=True)
    return (fits[0][1], fits[0][2]) if fits and (len(fits) == 1 or fits[0][0] > fits[1][0]) else None


def _overview(articles: list[Article]) -> list[tuple[Article, list[list[dict]]]]:
    """Sample topical anchors and the remaining chapters in document order."""
    anchors = ("pham vi", "hinh thuc", "ke hoach", "danh gia", "tot nghiep", "ngoai ngu", "chuyen tiep")
    chosen = set()
    chapters = set()
    for index, article in enumerate(articles):
        title = " ".join(tokenize_vietnamese(article.title))
        if any(re.search(rf"\b{anchor}\b", title) for anchor in anchors):
            chosen.add(index)
            chapters.add((article.source_id, article.chapter))
    for index, article in enumerate(articles):
        chapter = (article.source_id, article.chapter)
        if chapter not in chapters:
            chapters.add(chapter)
            chosen.add(index)
    result = []
    selection = range(len(articles)) if len(articles) <= 8 else sorted(chosen)[:10]
    for index in selection:
        article = articles[index]
        if "chuyen tiep" in " ".join(tokenize_vietnamese(article.title)):
            # Keep the general rule with the groups it qualifies, or omit the package together.
            result.append((article, [article.body]))
            continue
        clauses = []
        for rows in article.clauses()[:2]:
            lead = rows[0]["text"].strip()
            # A short clause title is itself an exact depiction of scope. Do not detach prose/list introductions.
            title_only = len(rows) > 1 and len(lead) <= 108 and re.fullmatch(r"\d+\. [^\n.:;]+", lead)
            clauses.append(rows[:1] if title_only else rows)
        result.append((article, clauses))
    return result


def _escape(text: str) -> str:
    """Prevent the source or question from adding active links, markup, or citation numerals."""
    return re.sub(r"([\\*_\[\]<>~`!|])", r"\\\1", " ".join(text.split()))


def make_legal_brief(question: str, corpora: dict[str, list[dict]]) -> tuple[str, list[dict]]:
    """Render a bounded answer whose claims are exact quotations with original citation keys.

    Args:
        question: Campus synthesis request. No model-generated instructions or history are used.
        corpora: Original rows, ordered within each store and permission-checked by the caller.

    Returns:
        The answer and its quoted passages in citation order, or an empty pair if no legal index is available.
    """
    articles = [article for source_id, rows in corpora.items() for article in _articles(source_id, rows)]
    if not articles:
        return "", []
    detail_lookup = literal_detail_request(question)
    subject, detail = detail_lookup or (legal_mention_subject(question), None)
    if subject:
        terms = set(subject.split()) - {"cua", "co", "tai", "trong", "den", "o", "hay", "theo", "va", "ve", "gi"}
        if len(terms) < 3:
            return "", []
        for article in articles:
            for row in [article.heading, *article.body]:
                words = tokenize_vietnamese(row["text"])
                if detail and f" {detail} " not in f" {' '.join(words)} ":
                    continue
                if len(terms & set(words)) * 4 >= 3 * len(terms):
                    return "", []
        return "Tài liệu hiện có chưa đủ căn cứ để trả lời câu hỏi này.", []
    summary = bool(re.search(r"\btom tat\b", " ".join(tokenize_vietnamese(question))))
    lines = ([f"Tóm tắt một phần từ các trích đoạn. Đã rà soát {len(articles)} điều nhận diện được trong chỉ mục."]
             if summary else ["Các đoạn có căn cứ cho từng ý được trích dưới đây."])
    passages: list[dict] = []
    headings: list[int] = []
    seen: dict[tuple[str, str, str], int] = {}
    remaining = MAX_BRIEF_CHARS

    def key_for(article: Article, row: dict) -> tuple[str, str, str]:
        """A passage may be reused only within the same source and indexed file."""
        return article.source_id, row["metadata"]["source"], normalize_query(row["text"])

    def add_article(article: Article, clauses: list[list[dict]], allowance: int, *, topic: str = "") -> bool:
        """Render verified headings and complete clauses within this section's budget."""
        nonlocal remaining
        heading = article.heading
        text = heading["text"]
        heading_key = key_for(article, heading)
        citation = seen.get(heading_key, len(passages) + 1)
        heading_line = f"### {_escape(article.title)} [{citation}]"
        accepted = []
        used = len(heading_line) + 4
        for clause in clauses:
            size = sum(len(row["text"]) + 10 for row in clause)
            if any(len(row["text"]) > MAX_EXCERPT_CHARS for row in clause) or used + size > min(remaining, allowance):
                continue
            accepted.extend(clause)
            used += size
        if not accepted:
            return False
        lines.append(heading_line)
        if heading_key not in seen:
            passages.append({"text": text, **labels_from_metadata(heading["metadata"], text, article.source_id)})
            seen[heading_key] = len(passages)
            headings.append(len(passages))
        quoted = False
        summary = None
        summary_position = len(lines)
        for row in accepted:
            original = row["text"]
            key = key_for(article, row)
            metadata = row["metadata"]
            text = provision_excerpt(original, metadata.get("vn_clause"), metadata.get("vn_point"))
            reference = seen.get(key, len(passages) + 1)
            if topic and summary is None and (conclusion := application_summary(topic, text)):
                summary = f"{conclusion} [{reference}]."
            if key in seen:
                continue
            passages.append({"text": original, **labels_from_metadata(row["metadata"], original, article.source_id)})
            seen[key] = len(passages)
            passage = re.sub(r"^(\d+)([.)])(?=\s)", r"\1\\\2", _escape(text))
            lines.append(f"- {passage} [{len(passages)}]")
            quoted = True
        if summary:
            lines.insert(summary_position, summary)
        elif not quoted:
            cited = sorted({seen[key_for(article, row)] for row in accepted})
            lines.append("Căn cứ đã trích ở trên " + " ".join(f"[{index}]" for index in cited) + ".")
        if len(accepted) < sum(len(clause) for clause in clauses):
            lines.append("Phạm vi trích dẫn của mục này chưa bao gồm các khoản còn lại đã chọn để đọc.")
        remaining -= used
        return True

    if summary:
        sections = _overview(articles)
        for article, clauses in sections:
            allowance = MAX_BRIEF_CHARS // max(5, len(sections))
            if "chuyen tiep" in " ".join(tokenize_vietnamese(article.title)):
                allowance = min(2200, remaining)
            add_article(article, clauses, allowance)
        if not passages:
            lines.append("Chưa đủ đoạn nguyên vẹn trong phạm vi có thể trình bày để tóm tắt.")
    else:
        plain = remove_accents(normalize_query(question))
        comparison = bool(re.search(r"\b(?:so sanh|doi chieu)\b", plain) and (
            len(corpora) > 1 or re.search(r"\b(?:hai|nhieu|cac) (?:nguon|van ban|quy che)\b", plain)
        ))
        addresses = explicit_provisions(question) if not comparison and len(corpora) == 1 else []
        topics = _topics(question)
        if 1 < len(addresses) <= 3:
            topics = [(f"điểm {point} " if point else "") + f"khoản {clause} điều {article}"
                      for article, clause, point in addresses]
        repeated = _repeated_subject(topics) if not comparison and re.search(r"\bphan biet\b", plain) else None
        previous_article = None
        previous_match = None
        named_match = None
        for number, topic in enumerate(topics, 1):
            lines.append(f"## Ý {number} — {_escape(topic)}")
            if repeated:
                primary, focuses = repeated
                matches = _focused_clauses(articles, *focuses[number - 1], primary)
                if matches and matches[0][0].number == primary:
                    matches = matches[:1]
                else:
                    matches = matches[:2]
                allowance = MAX_BRIEF_CHARS // (len(topics) * max(1, len(matches)))
                accepted = [add_article(article, clauses, allowance) for article, clauses in matches]
                if not any(accepted):
                    lines.append("Chưa tìm được đoạn nguyên vẹn đủ căn cứ cho ý này.")
                continue
            candidates = _matching_articles(articles, topic)
            topic_words = " ".join(tokenize_vietnamese(topic))
            enumerates = re.search(
                r"\b(?:dieu kien|ngoai le|cac truong hop|liet ke|nhung truong hop|yeu cau bao dam chat luong)\b",
                topic_words,
            )
            explicit_provision = re.search(r"\b(?:dieu|khoan) \d+\b", topic_words)
            prior_named_match, named_match = named_match, None
            if not comparison and not explicit_provision and prior_named_match:
                article, rows = prior_named_match
                evidence = " ".join(row["text"] for row in rows)
                shared = _topic_phrases(topic) & _topic_phrases(evidence)
                disclosure = re.fullmatch(r"(?:con )?(?:phai )?(?:duoc )?thong tin (?:ve )?(?:nhung )?gi", topic_words)
                answers_disclosure = disclosure and re.search(
                    r"\bthong tin (?:day du )?ve\b", " ".join(tokenize_vietnamese(evidence)),
                )
                if (len(shared) >= 3 or answers_disclosure) and add_article(
                    article, [rows], MAX_BRIEF_CHARS // len(topics), topic=topic,
                ):
                    continue
            if (not comparison and not explicit_provision and previous_match
                    and _continues_previous_topic(topic_words, previous_match[1])
                    and add_article(previous_match[0], [previous_match[1]], MAX_BRIEF_CHARS // len(topics))):
                continue
            if not comparison and not enumerates and not explicit_provision and len(topic_words.split()) > 5:
                match = _best_topic_clause(articles, topic, focus_point=True)
                if match and add_article(match[0], [match[1]], MAX_BRIEF_CHARS // len(topics)):
                    previous_article = match[0]
                    previous_match = match
                    continue
            if not comparison and not explicit_provision and question.count("?") >= 2:
                if not candidates and previous_article:
                    candidates = [previous_article]
                match = _best_topic_clause(candidates, topic)
                if match and add_article(match[0], [match[1]], MAX_BRIEF_CHARS // len(topics)):
                    previous_article = match[0]
                    continue
            if comparison:
                # Keep the strongest match within each source. Use distinct citations even for identical wording.
                by_source = defaultdict(list)
                for article in candidates:
                    by_source[article.source_id].append(article)
                groups = list(by_source.values())[:3]
            else:
                groups = [candidates]
            allowance = MAX_BRIEF_CHARS // max(1, len(topics) * len(groups))
            found = 0
            for group in groups:
                for article in group:
                    start = len(lines)
                    clauses = _matching_clauses(article, topic)
                    if add_article(article, clauses, allowance, topic=topic):
                        previous_article = article
                        if explicit_provision and len(clauses) == 1:
                            named_match = (article, clauses[0])
                        found += 1
                        if len(corpora) > 1:
                            name = labels_from_metadata(article.heading["metadata"], article.title, article.source_id)
                            lines.insert(start, f"**Nguồn được trích:** {_escape(name['filename'])}")
                        break
            if not found:
                lines.append("Chưa tìm được đoạn nguyên vẹn đủ căn cứ cho ý này.")
            elif comparison and found < 2:
                lines.append("Chưa đủ căn cứ từ hai nguồn để đối chiếu ý này.")
    # Show distinct provision headings before multiple points from the first
    # provision. Renumber the rendered links against exactly the same evidence.
    answer = "\n\n".join(lines)
    order = list(dict.fromkeys([*headings, *range(1, len(passages) + 1)]))
    positions = {original: new for new, original in enumerate(order, 1)}
    answer = re.sub(r"(?<!\\)\[([0-9]+)\]", lambda match: f"[{positions[int(match[1])]}]", answer)
    return answer, [passages[index - 1] for index in order]
