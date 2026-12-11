"""Select citable neighbours from one structurally chunked Vietnamese legal document."""

import re
from collections.abc import Sequence
from datetime import date
from decimal import Decimal
from functools import cache
from itertools import groupby

from docsgpt.parser.vietnamese_text import ARTICLE_HEADING
from docsgpt.retriever.legal_application import application_summary, provision_excerpt
from docsgpt.vectorstore.vietnamese_bm25 import VietnameseBM25
from docsgpt.vectorstore.vietnamese_tokenizer import normalize_query, remove_accents, tokenize_vietnamese


def legal_heading(text: str) -> str | None:
    """Read a heading at either edge of a stored passage."""
    lines = text.strip().splitlines()
    if not lines:
        return None
    return next((line.strip() for line in (lines[0], lines[-1]) if ARTICLE_HEADING.match(line.strip())), None)


def restore_legal_boundaries(rows: Sequence[dict], text_key: str) -> list[dict]:
    """Correct old OCR labels without changing any stored text or citation keys.

    A missed heading must end a clause, advance to the next article and precede
    clause one. A stranded cross-reference must follow its citing clause.
    """
    corrected = []
    scope = None
    successor = None
    for index, row in enumerate(rows):
        meta = row.get("metadata") or {}
        if corrected and meta.get("vn_article") and not (meta.get("vn_clause") or meta.get("vn_point")):
            previous = corrected[-1]
            prior = previous.get("metadata") or {}
            shared = ("source", "vn_chapter", "vn_section", "vn_chunking_strategy")
            if (prior.get("vn_article") and prior.get("vn_clause") and meta.get("source")
                    and meta.get("vn_chunking_strategy") == "vietnamese_legal_chunk"
                    and all(meta.get(key) == prior.get(key) for key in shared)
                    and _continues_clause_reference(previous[text_key], row[text_key])):
                meta = {**meta, **{key: prior.get(key) for key in ("vn_article", "vn_clause", "vn_point")}}
                row = {**row, "metadata": meta}
        location = (meta.get("source"), meta.get("vn_chapter"), meta.get("vn_section"), meta.get("vn_article"))
        if location != scope:
            successor = None
        if successor is None and meta.get("vn_chunking_strategy") == "vietnamese_legal_chunk" and meta.get("vn_clause"):
            text = row[text_key].rstrip()
            stem, separator, last = text.rpartition("\n")
            match = ARTICLE_HEADING.match(last.strip()) if separator and stem.strip() else None
            following = (rows[index + 1].get("metadata") or {}) if index + 1 < len(rows) else {}
            scope_keys = ("source", "vn_chapter", "vn_section", "vn_article")
            if (
                match and str(meta.get("vn_article")).isdigit() and match[1] == str(int(meta["vn_article"]) + 1)
                and str(following.get("vn_clause")) == "1" and not following.get("vn_point")
                and following.get("vn_chunking_strategy") == "vietnamese_legal_chunk"
                and tuple(following.get(key) for key in scope_keys) == location
            ):
                scope, successor = location, match[1]
                meta = {**meta, "vn_clause": None, "vn_point": None}
        if successor is not None:
            row = {**row, "metadata": {**meta, "vn_article": successor}}
        corrected.append(row)
    return _restore_clause_boundaries(corrected, text_key)


def _restore_clause_boundaries(rows: Sequence[dict], text_key: str) -> list[dict]:
    """Repair old OCR clause labels where a run of lettered points visibly restarts."""
    corrected = []
    scope = None
    next_clause = None
    for index, row in enumerate(rows):
        meta = row.get("metadata") or {}
        keys = ("source", "vn_chapter", "vn_section", "vn_article", "vn_clause")
        location = tuple(meta.get(key) for key in keys)
        if location != scope:
            next_clause = None
        if next_clause is not None:
            row = {**row, "metadata": {**meta, "vn_clause": next_clause}}
        corrected.append(row)
        article, clause = location[-2:]
        if not article or not str(clause).isdigit() or meta.get("vn_chunking_strategy") != "vietnamese_legal_chunk":
            continue
        stem, separator, last = row[text_key].rstrip().rpartition("\n")
        match = re.match(r"^([0-9]+|§)[.,]\s+\S", last.strip()) if separator and stem.strip() else None
        if not match or index + 1 == len(rows):
            continue
        found = "8" if match[1] == "§" else match[1]
        following = rows[index + 1].get("metadata") or {}
        if (
            found == str(int(next_clause or clause) + 1) and following.get("vn_point") == "a"
            and tuple(following.get(key) for key in keys) == location
        ):
            scope, next_clause = location, found
    return corrected


_CONDITION_QUESTION = re.compile(r"\b(?:dieu kien|khi nao|truong hop nao|khi (?:the nao|bi))\b")
_CONDITION_LIST = re.compile(r"\b(?:(?:cac |nhung )?truong hop sau|dieu kien sau)\b")
_FALSE_CREDENTIAL_RULE = re.compile(
    r"\bsu dung ho so van bang chung chi gia\b.*\bdieu kien tot nghiep\b.*\bbuoc thoi hoc\b"
    r".*\bthu hoi huy bo\b",
)
_BEFORE_EFFECTIVE = re.compile(r"\btruoc (?:ngay|thoi diem)\b.{0,55}\bhieu luc\b")
_CONTENT_SCOPE = re.compile(r"\b(?:noi dung|quy dinh) nao\b")
_NAMED_COHORT = re.compile(r"\bkhoa (?:tuyen sinh )?(?:nam )?(20\d{2})\b")
_COMPETENCY_TRANSITION = re.compile(r"\btiep tuc thuc hien quy che\b.*\btru quy dinh ve diem nang luc\b")
_REGULAR_TEACHING_HOURS = re.compile(
    r"\bkhung gio ban ngay\b.*\bbat dau tu \d+ (?:gio|gid)\b.*\bket thuc truoc \d+ (?:gio|gid)\b"
    r".*\bhoat dong dac thu\b.*\bhieu truong phe duyet\b",
)
_RETAKE_FAILED_COURSE = re.compile(r"\bphai hoc lai hoc phan neu hoc phan (?:do )?bi diem f\b")
_DISMISSAL_DURATION = re.compile(
    r"\bvuot qua thoi gian toi da duoc phep hoc\b.*\btheo quy dinh tai khoan \d+ dieu \d+\b",
)
_DIRECT_RULES = (
    (("dao tao", "nien che", "tin chi"), re.compile(
        r"\b(?:thuc hien|to chuc|trien khai) dao tao (?:trinh do dai hoc )?"
        r"theo (?:he thong|che do) (?:tin chi|nien che)\b",
    )),
    (("hoc phan", "khai niem"), re.compile(r"\bhoc phan la don vi hoc tap cau thanh\b")),
    (("cong khai", "tuyen sinh", "hoc phi"), re.compile(r"\bhoc phi\b.*\bcong khai truoc tuyen sinh\b")),
    (("ky chinh", "tuan thuc hoc"), re.compile(
        r"\bmoi hoc ky chinh co \d+ tuan thuc hoc va \d+ tuan thi\b",
    )),
    (("chuyen chuong trinh", "mien tru"), re.compile(
        r"\b(?:thuc hien|hoc theo) (?:ctdt|chuong trinh(?: dao tao)?) moi\b.*"
        r"\bmien tru (?:cac )?hoc phan tuong ung\b",
    )),
    (("chuyen hinh thuc dao tao", "lap ho so", "ket qua hoc tap"), re.compile(
        r"\bcung cap ket qua hoc tap\b.*\btiep nhan lap ho so\b.*\bchuyen hinh thuc dao tao\b",
    )),
    (("so goc cap bang", "bao lau"), re.compile(
        r"\bbao quan vinh vien\b.*\bso goc cap bang\b",
    )),
    (("ho so tot nghiep gia",), _FALSE_CREDENTIAL_RULE),
    (("tot nghiep", "chung chi gia"), _FALSE_CREDENTIAL_RULE),
    (("chuyen tiep", "diem nang luc"), _COMPETENCY_TRANSITION),
    (("trach nhiem", "ben lien quan"), re.compile(
        r"\bhoat dong dao tao\b.*\btrach nhiem giai trinh voi cac ben lien quan\b",
    )),
    (("hoc tap linh hoat", "chuyen doi"), re.compile(
        r"\bhoc tap linh hoat\b.*\bcong nhan va chuyen doi ket qua hoc tap\b.*\btheo quy dinh\b",
    )),
    (("cong nhan ket qua", "trong nuoc", "quoc te"), re.compile(
        r"\bcong nhan ket qua hoc tap giua\b.*\bco so giao duc trong nuoc va quoc te\b",
    )),
    (("chinh quy", "gio hoc", "gioi han"), _REGULAR_TEACHING_HOURS),
    (("chinh quy", "hoat dong dac thu", "khung gio"), _REGULAR_TEACHING_HOURS),
    (("hoc phan", "diem f", "giu nguyen"), _RETAKE_FAILED_COURSE),
    (("hoc phan", "diem f", "hoc lai"), _RETAKE_FAILED_COURSE),
    (("diem f", "cam thi cuoi ky"), re.compile(r"\bphai nhan diem f\b.*\bbi cam thi cuoi ky\b")),
    (("buoc thoi hoc", "canh bao", "lien tiep"), re.compile(
        r"\bco so lan canh bao (?:ket qua )?hoc tap vuot qua (?:\d+|hai) lan lien tiep\b",
    )),
    (("buoc thoi hoc", "vuot thoi gian"), _DISMISSAL_DURATION),
    (("buoc thoi hoc", "vuot qua thoi gian"), _DISMISSAL_DURATION),
)
_SECOND_PROGRAM_ENTRY = re.compile(
    r"\bdang ky (?:xet tuyen )?hoc (?:ctdt|chuong trinh(?: dao tao)?) thu hai som nhat\b"
    r".*\bxep trinh do nam thu hai\b"
)
_GRADUATE_ENTRY = re.compile(r"\bdang ky hoc toi da \d+\b.*\bthac si\b.*\btich luy du toi thieu (\d+)\b")
_GRADUATE_RETENTION = re.compile(
    r"\bdung hoc truoc\b.*\bthac si\b.*\bkhong tich luy du toi thieu \d+ khoi luong dang ky hoc\b",
)
_GRADUATION_REQUIREMENTS = re.compile(
    r"(?:theo quy che )?dieu kien (?:xet va cong nhan |cong nhan )?tot nghiep"
    r"(?: (?:cua |cho )?(?:sinh vien )?khoa(?: tuyen sinh)?(?: nam)? \d{4})?"
    r"(?: la gi| gom nhung gi| gom nhung dieu kien nao)?"
)
_GRADUATION_CRITERION = (
    re.compile(r"\b(?:dieu kien (?:de )?|xet (?:va cong nhan )?|cong nhan )tot nghiep\b"),
    re.compile(r"\b(?:ngoai ngu|tin hoc|cong nghe thong tin|nghia vu (?:tai chinh|tai san)|ky luat)\b"),
)


def _condition_words(text: str) -> list[str]:
    """Normalize common abbreviations in condition questions and source text."""
    text = re.sub(r"\bctdt\b", "chuong trinh", text)
    text = re.sub(r"\bxep hang\b", "hang", text)
    return re.sub(r"\bbi ha\b", "bi giam", text).split()


def _condition_terms(words: list[str]) -> set[tuple[str, ...]]:
    """Match subject phrases independently of frequent legal boilerplate."""
    common = {
        ("sinh", "vien"), ("nguoi", "hoc"), ("dieu", "kien"), ("truong", "hop"),
        ("chuong", "trinh"), ("cac", "dieu"), ("ap", "dung"), ("mot", "trong"),
        ("dap", "ung"), ("khi", "nao"),
    }
    return (set(zip(words, words[1:])) | set(zip(words, words[1:], words[2:]))) - common


_AVERAGE_RULE = re.compile(
    r"\bdiem trung binh hoc ky duoi (\d+[,.]\d+) doi voi hoc ky dau[^,;]*,"
    r"\s*duoi (\d+[,.]\d+) doi voi (?:cac )?hoc ky tiep theo\b",
)
_AVERAGE_CASE = re.compile(r"\b(?:hoc )?ky dau\s*(\d+[,.]\d+)\s*,\s*(?:hoc )?ky (?:sau|tiep theo)\s*(\d+[,.]\d+)")
_SHARED_AVERAGE = re.compile(
    r"\bcung (?:gpa|diem trung binh) hoc ky (?:bang |la )?([0-3][,.]\d+|4[,.]0+)\b"
    r"[^.!?]{0,90}\bhoc ky dau va (?:mot |cac )?hoc ky (?:tiep theo|sau)\b",
)
_AVERAGE_FOCUS = re.compile(r"\b(?:xet rieng|chi xet)\b.{0,80}\bhoc ky\b")
_ONE_AVERAGE = re.compile(
    r"\b(?:hoc )?ky (dau|sau|tiep theo|thu (?:nhat|hai|ba|tu|bon|nam|sau|bay|tam|chin|muoi|[1-9]\d*)) "
    r"(?:co |dat )?(?:diem(?: trung binh)?|gpa) (?:bang |la )?(\d+[,.]\d+)\b",
)
_AVERAGE_WARNING = re.compile(r"\b(?:xet|bi) (?:vao dien )?canh bao\b")
_GPA_VALUE = re.compile(r"\b(?:gpa|diem trung binh tich luy) (\d+[,.]\d+)\b")
_GPA_BRANCH = re.compile(r"\bdiem trung binh tich luy dat (\d+[,.]\d+) tro len va dap ung (.+)")


def _stated_gpa_branch(question: str, text: str) -> tuple[str, str] | None:
    """Read a GPA and an explicitly satisfied requirement of one alternative."""
    rule = _GPA_BRANCH.search(remove_accents(normalize_query(text)).rstrip(".;"))
    premises, separator, followup = question.partition(". ")
    gpa = _GPA_VALUE.search(premises)
    if not separator or not followup.endswith("?") or not gpa or not rule:
        return None
    if f", co dap ung {rule[2]}" not in premises:
        return None
    return gpa[1], rule[1]


def _period_average_lookup(question: str) -> bool:
    """Recognize a request to evaluate the named semester's GPA criterion."""
    return bool(_SHARED_AVERAGE.search(question) or (
        (_AVERAGE_CASE.search(question) or _ONE_AVERAGE.search(question))
        and (_AVERAGE_FOCUS.search(question) or _AVERAGE_WARNING.search(question))
    ))


def _period_average_answer(query: str, ordered: list[tuple[int, dict]]) -> str | None:
    """Apply cited first-period and later-period minima to explicit averages."""
    question = remove_accents(normalize_query(query))
    values = _AVERAGE_CASE.search(question)
    shared = _SHARED_AVERAGE.search(question)
    single = _ONE_AVERAGE.search(question)
    if not _period_average_lookup(question):
        return None
    evidence = [(cite, match) for cite, doc in ordered
                if (match := _AVERAGE_RULE.search(remove_accents(normalize_query(doc["text"]))))]
    if len(evidence) != 1:
        return None
    cite, rule = evidence[0]
    if values:
        facts = list(zip(("Kỳ đầu", "Kỳ sau"), values.groups(), rule.groups()))
    elif shared:
        facts = [("Kỳ đầu", shared[1], rule[1]), ("Kỳ sau", shared[1], rule[2])]
    else:
        assert single is not None
        threshold = rule[1] if single[1] in {"dau", "thu nhat", "thu 1"} else rule[2]
        facts = [("Học kỳ được hỏi", single[2], threshold)]
    decisions = []
    for period, value, limit in facts:
        below = Decimal(value.replace(",", ".")) < Decimal(limit.replace(",", "."))
        result = "thuộc diện cảnh báo theo tiêu chí này" if below else "chưa thuộc diện cảnh báo theo tiêu chí này"
        decisions.append(f"- {period} ({value}) {result}, với ngưỡng dưới {limit} [{cite}].")
    return "Nếu các số điểm đã nêu là điểm trung bình học kỳ:\n\n" + "\n".join(decisions)


def legal_provision_reference(query: str) -> tuple[str, str] | None:
    """Find an unambiguous Vietnamese clause/article pair in the current question."""
    words = " ".join(tokenize_vietnamese(query))
    articles = set(re.findall(r"\bdieu (\d+)\b", words))
    clauses = set(re.findall(r"\bkhoan (\d+)\b", words))
    if len(articles) == len(clauses) == 1:
        return next(iter(articles)), next(iter(clauses))
    return None


def legal_article_reference(query: str) -> str | None:
    """Find a single article without mistaking an explicit clause for a whole article."""
    words = " ".join(tokenize_vietnamese(query))
    articles = set(re.findall(r"\bdieu (\d+)\b", words))
    return next(iter(articles)) if len(articles) == 1 and not re.search(r"\bkhoan \d+\b", words) else None


def _provision_topic_matches(words: str, excerpt: str) -> bool:
    """Keep a numbered provision on topic when the question names its subject."""
    subjects = ("tot nghiep", "hoc bong", "tuyen sinh", "ky luat", "chuyen nganh", "hoc phi")
    requested = [subject for subject in subjects if subject in words]
    return not requested or all(subject in excerpt for subject in requested)


def _continues_clause_reference(previous: str, current: str) -> bool:
    """Detect a split cross-reference that OCR mistook for the next article heading."""
    tail = remove_accents(normalize_query(previous))
    head = remove_accents(normalize_query(current))
    return bool(
        re.search(r"\b(?:khoan\s+[0-9ilvx|]+|(?:thuc hien|ap dung|quy dinh) theo)$", tail)
        and re.match(r"^dieu\s+\d+\s+cua\s+(?:quy che|van ban|thong tu|nghi dinh|quyet dinh)\b", head)
    )


def _legal_point(query: str) -> str | None:
    """Keep the original Vietnamese point letter, including đ."""
    from docsgpt.retriever.campus_query import explicit_provisions

    points = {point for _, _, point in explicit_provisions(query) if point}
    if len(points) == 1:
        return next(iter(points))
    match = re.search(r"\b(?:điểm|diem)\s+([a-zđ])\b", normalize_query(query).casefold())
    return match[1] if match else None


def legal_date_question(query: str) -> str | None:
    """Identify date requests about a legal instrument, independently of other dates in a clause."""
    words = " ".join(tokenize_vietnamese(query))
    if _NAMED_COHORT.search(words) and _BEFORE_EFFECTIVE.search(words) and _CONTENT_SCOPE.search(words):
        return None
    if any(cue in words for cue in ("ngay ap dung", "ap dung tu ngay nao", "ap dung tu khi nao", "bao gio ap dung")):
        return "applicable"
    if "hieu luc" in words and any(cue in words for cue in ("ngay", "khi nao", "thoi diem", "bao gio")):
        return "effective"
    if "ngay ban hanh" in words or "ban hanh ngay" in words:
        return "issued"
    if any(cue in words for cue in ("ngay ky", "ky ngay", "ky khi nao", "ky vao ngay")):
        return "signed"
    return None


def replacement_question(query: str) -> bool:
    """Recognize a request for the instruments an operative clause replaces."""
    words = " ".join(tokenize_vietnamese(query))
    return bool(re.search(r"\bthay the (?:(?:nhung|cac) )?(?:quyet dinh|van ban|thong tu|nghi dinh) (?:so )?nao\b", words))


_ISSUED_SUBJECT_REQUEST = re.compile(r"\bquyet dinh\b.{0,90}\bban hanh (?:quy che|quy dinh|van ban) (?:gi|nao)$")
_ISSUED_SUBJECT_CLAUSE = re.compile(r"^dieu 1 ban hanh kem theo quyet dinh nay (?:quy che|quy dinh|van ban)\b")


def _replacement_answer(text: str, citation: int) -> str | None:
    """Read explicit instrument identifiers from an operative replacement clause."""
    _, separator, replacement = remove_accents(normalize_query(text)).partition(";")
    if not separator or not re.match(r"\s*thay the\b", replacement):
        return None
    if re.search(r"\b(?:tru|ngoai tru|doi voi|tung phan|mot phan)\b", replacement):
        return None
    ids = re.findall(
        r"\b(?:quyet dinh|van ban|thong tu|nghi dinh) so (\d+\s*/\s*[a-z]+(?:\s*[-/]\s*[a-z0-9]+)+)\b",
        replacement,
    )
    numbers = list(dict.fromkeys(re.sub(r"\s+", "", value).upper() for value in ids))
    if not numbers:
        return None
    return f"Điều khoản hiệu lực ghi thay thế các văn bản số {', '.join(numbers)} [{citation}]."


def _operative_date(text: str) -> date | str | None:
    """Read an unqualified effective date in the instrument's own operative sentence."""
    start, _, rest = remove_accents(normalize_query(text)).partition(";")
    if re.match(r"\s*(?:tru|ngoai tru|doi voi|rieng|tuy nhien)\b", rest):
        return None
    match = re.match(
        r"^dieu \d+[.:]\s+(?:quyet dinh|van ban|thong tu|nghi dinh|quy che) nay "
        r"co hieu luc(?: thi hanh)?\s+(?:ke\s+)?tu\s+ngay\s+(.+?)[.!]?\s*$", start,
    )
    if not match:
        return None
    value = match[1]
    if value == "ky":
        return "signature"
    dates = re.fullmatch(r"(\d{1,2})(?:\s*/\s*|\s+thang\s+)(\d{1,2})(?:\s*/\s*|\s+nam\s+)(\d{4})", value)
    if dates:
        try:
            return date(int(dates[3]), int(dates[2]), int(dates[1]))
        except ValueError:
            return None
    return None


def _signed_from_cover(cover: str, issued: date, effective_on: str | None) -> bool:
    """Check the original decision dateline against reviewed publication dates.

    A day damaged by OCR needs the independently reviewed effective date of
    an instrument whose operative clause explicitly ties effect to signing.
    A readable but conflicting day is never overwritten.
    """
    head = remove_accents(normalize_query(cover[:320])).partition("can cu")[0]
    if not re.search(r"\bquyet dinh\b", head):
        return False
    observed = re.search(r"\bngay\s*(\w{1,3})\s+thang\s*(\d{1,2})\s+nam\s+(\d{4})\b", head)
    if not observed or (int(observed[2]), int(observed[3])) != (issued.month, issued.year):
        return False
    if re.fullmatch(r"[0-9]{1,2}", observed[1]):
        return int(observed[1]) == issued.day
    return effective_on == issued.isoformat()


def _specific_lexical_passage(words: str, rows: Sequence[dict]) -> int | None:
    """Find a clause with distinctive wording and a clear score lead.

    Require a stronger lead for list requests so their full clause can be retained.
    """
    if re.search(
        r"\b(?:vi sao|tai sao|so sanh|phan tich|tom tat|hoac|hay co the|hay khong)\b", words,
    ):
        return None
    metadata = {str(position): row.get("metadata") or {} for position, row in enumerate(rows)}
    index = VietnameseBM25(
        {str(position): row.get("page_content", "") for position, row in enumerate(rows)
         if metadata[str(position)].get("vn_clause")},
        phrase_boost=True,
    )
    matches = index.search(words, k=12)
    if not matches:
        return None

    def provision(key: str) -> tuple:
        """Identify the original clause shared by its points."""
        return tuple(metadata[key].get(field) for field in ("source", "vn_chapter", "vn_article", "vn_clause"))

    key, leading_score = matches[0]
    leading_provision = provision(key)
    distinct_score = next((score for candidate, score in matches[1:] if provision(candidate) != leading_provision), None)
    lists = re.search(r"\b(?:dieu kien nao|nhung dieu kien|cac truong hop)\b", words)
    if distinct_score is not None and leading_score < (1.25 if lists else 1.10) * distinct_score:
        return None
    distinct = sum(
        len(phrase) - 1 for phrase in _condition_terms(words.split())
        if (hits := index.phrase_postings.get(phrase)) and len(hits) <= 3 and key in hits
    )
    return int(key) if distinct >= 2 else None


def provision_indices(query: str, rows: Sequence[dict]) -> list[int]:
    """Return original chunk positions for a focused question, or defer to normal ranking.

    Only operate on a single indexed file. The caller retains each original passage
    and applies the usual authorization, selection limit and token budget.
    """
    words = " ".join(tokenize_vietnamese(query))
    complex_query = re.search(
        r"\b(?:so sanh|doi chieu|phan tich|tom tat|tong hop|tai sao|ngoai tru|vi du)\b|(?<!hoc )\bdong thoi\b", words,
    )
    if not rows or len(rows) > 4096 or len(words) > 260 or complex_query:
        return []
    metadata = [row.get("metadata") or {} for row in rows]
    if any(m.get("vn_chunking_strategy") != "vietnamese_legal_chunk" for m in metadata):
        return []
    files = {m.get("source") for m in metadata}
    if len(files) != 1 or not all(files):
        return []

    @cache
    def phrase(i: int) -> str:
        text = rows[i].get("page_content", "")
        if metadata[i].get("vn_article") and not metadata[i].get("vn_clause"):
            heading = legal_heading(text)
            if heading and not text.lstrip().startswith(heading):
                text = heading
        return " ".join(tokenize_vietnamese(text[:650]))

    def article_body(heading: int) -> list[int]:
        article = metadata[heading]["vn_article"]
        end = heading + 1
        while end < len(rows) and metadata[end].get("vn_article") == article and metadata[end].get("vn_clause"):
            end += 1
        return list(range(heading + 1, end))

    def clause_title(index: int) -> str:
        """Read the clause's opening line without mixing in the text beneath it."""
        text = rows[index].get("page_content", "").lstrip().partition("\n")[0]
        return re.sub(r"^\d+ ", "", " ".join(tokenize_vietnamese(text)))

    def with_article_heading(index: int) -> list[int]:
        """Attach the heading only within the contiguous article containing this point."""
        article = metadata[index].get("vn_article")
        for heading in range(index - 1, -1, -1):
            if metadata[heading].get("vn_article") != article:
                break
            if not metadata[heading].get("vn_clause"):
                return [heading, index]
        return []

    cover = phrase(0)
    decision = "quyet dinh" in words and "quyet dinh" in cover and "cong hoa" in cover
    requested_date = legal_date_question(query)
    if decision and _ISSUED_SUBJECT_REQUEST.search(words):
        matches = [i for i in range(1, min(len(rows), 12)) if _ISSUED_SUBJECT_CLAUSE.match(phrase(i))]
        return [matches[0], 0] if len(matches) == 1 else []
    if decision and (requested_date in {"effective", "signed"} or replacement_question(query)) and "dieu kien" not in words:
        operative = [i for i in range(1, len(rows)) if re.match(
            r"dieu \d+ (?:quyet dinh|van ban|thong tu|nghi dinh|quy che) nay co hieu luc", phrase(i),
        )]
        if len(operative) == 1:
            return [operative[0], 0]
    if decision and (requested_date in {"issued", "signed"} or "so hieu" in words) and "dieu kien" not in words:
        return [0]

    if reference := legal_provision_reference(query):
        article, clause = reference
        matches = [
            i for i, m in enumerate(metadata)
            if str(m.get("vn_article")) == article and str(m.get("vn_clause")) == clause
        ]
        if matches and matches == list(range(matches[0], matches[-1] + 1)):
            excerpt = " ".join(phrase(i) for i in matches)
            if _provision_topic_matches(words, excerpt):
                if point := _legal_point(query):
                    points = [i for i in matches if metadata[i].get("vn_point") == point]
                    if points and re.match(rf"^\s*{re.escape(point)}\s*[.)]", rows[points[0]]["page_content"], re.I):
                        return points
                elif not metadata[matches[0]].get("vn_point"):
                    return matches
        return []

    if article := legal_article_reference(query):
        headings = [
            i for i, m in enumerate(metadata[:-1])
            if str(m.get("vn_article")) == article and not m.get("vn_clause")
            and phrase(i).startswith(f"dieu {article} ")
            and str(metadata[i + 1].get("vn_article")) == article and metadata[i + 1].get("vn_clause")
        ]
        if len(headings) == 1:
            heading = headings[0]
            body = article_body(heading)
            if len(body) < 12:
                return [heading, *body]
            tokens = words.split()
            phrases = set(zip(tokens, tokens[1:], tokens[2:]))
            clauses = [list(indices) for _, indices in groupby(body, lambda i: metadata[i]["vn_clause"])]
            options = []
            for clause in clauses:
                title_words = clause_title(clause[0]).split()
                if not metadata[clause[0]].get("vn_point") and 3 <= len(title_words) <= 18:
                    score = len(phrases & set(zip(title_words, title_words[1:], title_words[2:])))
                    if score >= 2 and len(clause) < 12:
                        options.append((score, clause))
            options.sort(key=lambda match: match[0], reverse=True)
            if options and (len(options) == 1 or options[0][0] > options[1][0]):
                return [heading, *options[0][1]]

    if not legal_article_reference(query):
        outcomes = set(re.findall(r"\b(?:plo|clo)\b", words))
        if len(outcomes) == 1 and re.search(r"\b(?:khoang|toi da|toi thieu|gioi han|nguong|bao nhieu)\b", words):
            outcome = next(iter(outcomes))
            bounds = [r"tu \d+ den \d+"]
            if not re.search(r"\bkhoang\b", words):
                scopes = re.findall(r"\btoi (da|thieu)\b", words)
                bounds.extend(rf"toi {scope} \d+" for scope in (scopes or ("da", "thieu")))
            quantity = re.compile(rf"\b(?:{'|'.join(bounds)}) (?:\w+ ){{0,4}}{outcome}\b")
            matches = [i for i, meta in enumerate(metadata) if meta.get("vn_clause") and quantity.search(phrase(i))]
            if len(matches) == 1 and (indices := with_article_heading(matches[0])):
                return indices
        if (cohort := _NAMED_COHORT.search(words)) and _BEFORE_EFFECTIVE.search(words) and _CONTENT_SCOPE.search(words):
            points = [i for i, meta in enumerate(metadata) if meta.get("vn_point")
                      and (named := _NAMED_COHORT.search(phrase(i))) and named[1] == cohort[1]
                      and _BEFORE_EFFECTIVE.search(phrase(i)) and "duoc ap dung" in phrase(i)]
            if len(points) == 1:
                return with_article_heading(points[0])
        for terms, rule in _DIRECT_RULES:
            if all(f" {term} " in f" {words} " for term in terms):
                matches = [i for i, meta in enumerate(metadata) if meta.get("vn_clause") and rule.search(phrase(i))]
                if len(matches) == 1:
                    return with_article_heading(matches[0])
        eligibility_rule = None
        if re.search(r"\b(?:dang ky|xet tuyen)\b.*\bchuong trinh (?:dao tao )?thu hai\b", words) and (
            "tich luy" in words or "nam nhat" in words or "nam thu nhat" in words
        ):
            eligibility_rule = _SECOND_PROGRAM_ENTRY
        elif "tich luy" in words and re.search(r"\bhoc truoc\b.*\b(?:thac si|cao hoc)\b", words):
            already_registered = re.search(r"\bkhoi luong (?:da )?dang ky\b|\bbi dung\b", words)
            eligibility_rule = _GRADUATE_RETENTION if already_registered else _GRADUATE_ENTRY
        if eligibility_rule:
            entries = [i for i, meta in enumerate(metadata) if meta.get("vn_clause")
                       and not meta.get("vn_point") and eligibility_rule.search(phrase(i))]
            if len(entries) == 1:
                selected = with_article_heading(entries[0])
                if selected:
                    heading, lead = selected
                    body = [i for i in article_body(heading) if metadata[i]["vn_clause"] == metadata[lead]["vn_clause"]]
                    return [heading, *body]

    if re.search(r"\bcai thien diem\b", words) and not legal_article_reference(query):
        grading_clauses = []
        for heading, meta in enumerate(metadata):
            if not meta.get("vn_article") or meta.get("vn_clause"):
                continue
            for _, indices in groupby(article_body(heading), lambda i: metadata[i]["vn_clause"]):
                clause = list(indices)
                if (2 <= len(clause) <= 8 and not metadata[clause[0]].get("vn_point")
                        and clause_title(clause[0]) == "hoc lai hoc cai thien diem"
                        and any("diem cao nhat" in phrase(i) and "diem chinh thuc" in phrase(i) for i in clause[1:])):
                    grading_clauses.append(clause)
        if len(grading_clauses) == 1:
            return grading_clauses[0]

    asks_location = re.search(r"\b(?:quy dinh (?:o|tai) dau|(?:o|tai) dieu nao|(?:o|tai) khoan nao)\b", words)
    if asks_location and "chuan dau ra" in words and "ngoai ngu" in words and not legal_article_reference(query):
        headings = [i for i, meta in enumerate(metadata) if not meta.get("vn_clause")
                    and re.match(r"^dieu \d+ chuan dau ra\b.*\bngoai ngu\b", phrase(i))]
        if len(headings) == 1:
            return headings
    asks_graduation_criterion = not asks_location and all(pattern.search(words) for pattern in _GRADUATION_CRITERION)
    if _GRADUATION_REQUIREMENTS.fullmatch(words) or (asks_graduation_criterion and not legal_article_reference(query)):
        requirement_clauses = []
        for heading, meta in enumerate(metadata):
            if meta.get("vn_clause") or not re.fullmatch(
                r"dieu \d+ cong nhan tot nghiep va cap bang(?: tot nghiep)?", phrase(heading),
            ):
                continue
            for _, indices in groupby(article_body(heading), lambda i: metadata[i]["vn_clause"]):
                clause = list(indices)
                if (len(clause) >= 3 and not metadata[clause[0]].get("vn_point")
                        and all(metadata[i].get("vn_point") for i in clause[1:])
                        and re.search(r"\bcong nhan tot nghiep\b.*\bdieu kien sau$", phrase(clause[0]))):
                    requirement_clauses.append(clause)
        if len(requirement_clauses) == 1:
            clause = requirement_clauses[0]
            return [*with_article_heading(clause[0])[:1], *clause] if asks_graduation_criterion else clause

    if eligibility := re.fullmatch(
        r"(?:sinh vien|nguoi hoc) co the (?:duoc )?((?:[a-z]+ ){4,16}[a-z]+) khong", words,
    ):
        topic = f" {eligibility[1]} "
        matches = []
        for heading, meta in enumerate(metadata):
            if not meta.get("vn_article") or meta.get("vn_clause") or topic not in f" {phrase(heading)} ":
                continue
            for _, indices in groupby(article_body(heading), lambda i: metadata[i].get("vn_clause")):
                clause = list(indices)
                title = clause_title(clause[0])
                if len(clause) < 12 and title.startswith("nguyen tac ") and topic in f" {title} ":
                    matches.append([heading, *clause])
        if len(matches) == 1:
            return matches[0]

    # A qualifying group named before the question narrows obligations that
    # appear under a common title for multiple groups.
    scope_match = re.match(r"doi voi ([^,]{8,65}),", remove_accents(normalize_query(query)))
    publication = re.compile(r"\b(?:cong khai|cong bo|thong bao)\b")
    if scope_match and publication.search(words):
        scope = " ".join(tokenize_vietnamese(scope_match[1]))
        if len(scope.split()) >= 3:
            scoped = []
            for heading, meta in enumerate(metadata):
                number = meta.get("vn_article")
                if not number or meta.get("vn_clause") or not phrase(heading).startswith(f"dieu {number} "):
                    continue
                for _, indices in groupby(article_body(heading), lambda i: metadata[i]["vn_clause"]):
                    clause = list(indices)
                    lead = phrase(clause[0])
                    if not publication.search(lead):
                        continue
                    for point, positions in groupby(clause[1:], lambda i: metadata[i].get("vn_point")):
                        parts = list(positions)
                        start = phrase(parts[0])
                        if point and publication.search(start) and f" {scope} " in f" {start} ":
                            scoped.append([heading, clause[0], *parts])
            if len(scoped) == 1:
                return scoped[0]

    plain_query = remove_accents(normalize_query(query))
    if _period_average_lookup(plain_query):
        matches = [i for i, row in enumerate(rows) if metadata[i].get("vn_point") and _AVERAGE_RULE.search(
            remove_accents(normalize_query(row.get("page_content", "")))
        )]
        if len(matches) == 1:
            return matches

    if comparison := re.search(r"\bco giong (?:(?:yeu cau|dieu kien) )?([a-z]+ [a-z]+)\b", words):
        definitions = []
        for i, meta in enumerate(metadata):
            if not meta.get("vn_point"):
                continue
            label = re.match(r"^[a-z] (.{6,60}?) la\b", phrase(i))
            if label:
                terms = label[1].split()
                topic = " ".join(terms[-2:])
                if topic != "hoc phan" and f" {topic} " in f" {words} ":
                    definitions.append((meta.get("vn_article"), meta.get("vn_clause"), topic, i))
        mentioned = {item[:2] for item in definitions if item[2] == comparison[1]}
        related = [item for item in definitions if item[:2] in mentioned]
        if len(related) == 2 and len(mentioned) == 1 and related[0][2] != related[1][2]:
            return [item[-1] for item in related]

    cohort = re.search(r"\b(?:tuyen sinh|sinh vien tuyen) nam (\d{4})\b", words)
    if cohort and (re.search(r"\bquyet dinh nao\b", words) or "loai tru" in words):
        matches = []
        for i, meta in enumerate(metadata):
            lead = re.search(r"\bkhoa tuyen sinh (.{0,70}?) tiep tuc thuc hien .+\bquyet dinh\b", phrase(i))
            if (lead and cohort[1] in lead[1].split()
                    and not re.search(r"\b(?:tu|den) nam\b", lead[1]) and meta.get("vn_point")):
                matches.append(i)
        if len(matches) == 1:
            return with_article_heading(matches[0])

    if re.search(r"\b(?:duoc |bi )?xu ly\b", words):
        case = re.search(r"\bvang (?:buoi )?thi (cuoi ky|ket thuc hoc phan)\b", words)
        if case:
            matches = [i for i, meta in enumerate(metadata) if meta.get("vn_point") and re.search(
                r"\bvang (?:buoi )?thi (?:cuoi ky|ket thuc hoc phan)\b", phrase(i),
            )]
            if len(matches) == 1:
                return with_article_heading(matches[0])

    if action := re.fullmatch(
        r"khi nao (?:(?:sinh vien|nguoi hoc) )?(?:(?:phai|duoc|bi) )?((?:[a-z]+ ){2,8}[a-z]+)", words,
    ):
        phrase_match = f" {action[1]} "
        matches = [i for i, meta in enumerate(metadata) if meta.get("vn_clause") and (
            phrase_match in f" {phrase(i)} " and re.search(r"\b(?:neu|truong hop|khi)\b", phrase(i))
            and not rows[i].get("page_content", "").rstrip().endswith(":")
        )]
        if len(matches) == 1:
            return matches

    if purpose := re.fullmatch(
        r"(.{8,140}) duoc (?:thu thap|lay|to chuc|ghi nhan|luu tru|cap nhat) de lam gi", words,
    ):
        topic = re.split(r"\b(?:cua|ve|trong)\b", purpose[1], maxsplit=1)[0].strip()
        terms = set(topic.split())
        if 3 <= len(terms) <= 6:
            matches = []
            for heading, meta in enumerate(metadata):
                if not meta.get("vn_article") or meta.get("vn_clause") or f" {topic} " not in f" {phrase(heading)} ":
                    continue
                body = [i for i in article_body(heading) if terms <= set(phrase(i).split())]
                if body:
                    matches.append([heading, *body])
            if len(matches) == 1:
                return matches[0]

    if re.search(r"\bdiem trung binh (?:tich luy )?toan khoa\b", words) and re.search(
        r"\bxep (?:loai|hang) hoc luc\b", words,
    ):
        for heading, meta in enumerate(metadata):
            if not meta.get("vn_article") or meta.get("vn_clause"):
                continue
            body = article_body(heading)
            calculation = [i for i in body if metadata[i].get("vn_point") and re.search(
                r"\bdiem trung binh (?:tich luy )?toan khoa\b.*\btrong so la so tin chi\b", phrase(i),
            )]
            classification = []
            for _, indices in groupby(body, lambda i: metadata[i].get("vn_clause")):
                clause = list(indices)
                if "xep loai hoc luc" in phrase(clause[0]) and "diem trung binh" in phrase(clause[0]):
                    points = [metadata[i].get("vn_point") for i in clause[1:]]
                    if "a" in points[1:]:
                        clause = clause[: points.index("a", 1) + 1]
                    classification.append(clause)
            if len(calculation) == len(classification) == 1:
                return [heading, *calculation, *classification[0]]

    scope = re.search(r"\bxet rieng\s+([^,;?]{6,100})[,;]", plain_query)
    if scope or re.search(r"\b(?:bao nhieu|hay chi)\b", words):
        subject = scope[1] if scope else words
        tokens = list(tokenize_vietnamese(re.sub(r"\bgpa\b", "diem trung binh", subject)))
        pairs = set(zip(tokens, tokens[1:])) - {
            ("bao", "nhieu"), ("sinh", "vien"), ("hoc", "phan"), ("dieu", "kien"), ("co", "the"),
            ("duoc", "hoc"), ("co", "giong"), ("hay", "chi"), ("chuong", "trinh"),
        }
        options = []
        for heading, meta in enumerate(metadata):
            number = meta.get("vn_article")
            if not number or meta.get("vn_clause") or not phrase(heading).startswith(f"dieu {number} "):
                continue
            for _, indices in groupby(article_body(heading), lambda i: metadata[i]["vn_clause"]):
                point_hits = []
                for index in indices:
                    if metadata[index].get("vn_point"):
                        terms = phrase(index).split()
                        overlap = pairs & set(zip(terms, terms[1:]))
                        if overlap:
                            point_hits.append((index, overlap))
                matched = []
                hits = set()
                for index, overlap in sorted(point_hits, key=lambda hit: len(hit[1]), reverse=True):
                    if overlap - hits:
                        matched.append(index)
                        hits.update(overlap)
                if len(hits) >= 2 and 1 <= len(matched) <= 3:
                    options.append((len(hits), heading, sorted(matched)))
        options.sort(key=lambda item: item[0], reverse=True)
        if options and (len(options) == 1 or options[0][0] > options[1][0]):
            _, heading, matched = options[0]
            if re.search(r"\bhay chi\b", words):
                for index in tuple(matched):
                    reference = re.search(
                        r"\b(?:điểm|diem) ([a-zđ]) (?:khoản|khoan) (\d+) (?:điều|dieu) (?:này|nay)\b",
                        normalize_query(rows[index]["page_content"]),
                    )
                    if reference:
                        matched.extend(i for i in article_body(heading)
                                       if metadata[i].get("vn_point") == reference[1]
                                       and str(metadata[i].get("vn_clause")) == reference[2])
                matched = sorted(set(matched))
            return [heading, *matched]

    # A single choice question may mention two formats together. Use the
    # original clause only when one point has the strongest match to both.
    alternatives = re.split(r"\bhay\b", words)
    if len(alternatives) == 2:
        # Identify the subject using headings before matching phrases in the
        # choices. Otherwise either choice can match a different procedure.
        lead = f" {alternatives[0].strip()} "
        heading_scores = []
        for heading, meta in enumerate(metadata):
            if not meta.get("vn_article") or meta.get("vn_clause"):
                continue
            raw_title = phrase(heading)
            title = re.sub(r"^dieu \d+ ", "", raw_title)
            if title == raw_title:
                continue
            terms = title.split()
            triples = sum(f" {' '.join(part)} " in lead for part in zip(terms, terms[1:], terms[2:]))
            prefix = " ".join(terms[:2])
            named = len(terms) >= 3 and f" {title} " in lead
            if named or triples or (prefix not in {"hoc phan", "chuong trinh", "hinh thuc", "sinh vien"}
                                   and len(terms) >= 3 and f" {prefix} " in lead):
                heading_scores.append(((named, triples), heading))
        heading_scores.sort(reverse=True)
        scoped = (
            heading_scores[0][1] if heading_scores
            and (len(heading_scores) == 1 or heading_scores[0][0] > heading_scores[1][0]) else None
        )
        ignored_pairs = {("sinh", "vien"), ("co", "the"), ("dao", "tao"), ("duoc", "hoc")}
        choices_by_side = []
        for alternative in alternatives:
            terms = alternative.split()
            choices_by_side.append(set(zip(terms, terms[1:])) - ignored_pairs)
        scores = []
        for heading, meta in enumerate(metadata):
            number = meta.get("vn_article")
            if not number or meta.get("vn_clause") or not phrase(heading).startswith(f"dieu {number} "):
                continue
            if scoped is not None and heading != scoped:
                continue
            for _, indices in groupby(article_body(heading), lambda i: metadata[i]["vn_clause"]):
                clause = list(indices)
                if len(clause) >= 12:
                    continue
                for index in clause:
                    if not metadata[index].get("vn_point") and (scoped is None or len(clause) != 1):
                        continue
                    terms = phrase(index).split()
                    actual = set(zip(terms, terms[1:]))
                    hits = [len(actual & cues) for cues in choices_by_side]
                    if (scoped is not None or min(hits)) and sum(hits) >= 3:
                        scores.append((sum(hits), heading, clause))
        scores.sort(key=lambda score: score[0], reverse=True)
        if scores and (len(scores) == 1 or scores[0][0] > scores[1][0]):
            _, heading, clause = scores[0]
            return [heading, *clause]

    # Prefer the lead that states the requested condition, with all of its
    # alternatives. An article title or a nearby, similar procedure is too broad.
    if _CONDITION_QUESTION.search(words) or _GPA_VALUE.search(plain_query):
        query_words = _condition_words(words)
        subject = set(query_words) - {
            "ap", "bi", "cac", "can", "cho", "co", "cua", "dap", "de", "dieu", "doi", "dong", "duoc", "gi",
            "hop", "khi", "kien", "la", "nao", "nguoi", "nhung", "phai", "quy", "sinh", "the", "theo",
            "thi", "thoi", "trong", "truong", "ung", "vien", "voi",
        }
        requested = _condition_terms(query_words)
        choices = []
        for i, m in enumerate(metadata):
            if not m.get("vn_clause") or m.get("vn_point"):
                continue
            lead = phrase(i)
            if not _CONDITION_LIST.search(lead) or not rows[i].get("page_content", "").rstrip().endswith(":"):
                continue
            neighbours = [i]
            for j in range(i + 1, min(i + 20, len(rows))):
                other = metadata[j]
                if any(other.get(k) != m.get(k) for k in ("vn_chapter", "vn_article", "vn_clause")):
                    break
                neighbours.append(j)
            if len(neighbours) < 2 or not metadata[neighbours[1]].get("vn_point"):
                continue
            if "mot trong" in lead and any(
                _stated_gpa_branch(plain_query, rows[j]["page_content"]) for j in neighbours[1:]
            ):
                choices.append(((True, 0), neighbours))
                continue
            lead_words = _condition_words(lead)
            if not subject or not subject <= set(lead_words):
                continue
            overlap = requested & _condition_terms(lead_words)
            score = sum(len(phrase) - 1 for phrase in overlap)
            if score >= 2:
                choices.append(((False, score), neighbours))
        choices.sort(key=lambda item: item[0], reverse=True)
        if choices and (len(choices) == 1 or choices[0][0] > choices[1][0]):
            return choices[0][1]
        if activity := re.fullmatch(
            r"(?:sinh vien|nguoi hoc) (tham gia (?:[a-z]+ ){2,8}[a-z]+) theo (?:nhung )?dieu kien nao", words,
        ):
            matches = [i for i, meta in enumerate(metadata) if meta.get("vn_point") and (
                f" {activity[1]} " in f" {phrase(i)} " and "dieu kien" in phrase(i)
            )]
            if len(matches) == 1:
                return with_article_heading(matches[0])

    # A unique subject phrase can identify the provision even when the question
    # uses only part of its title. Ignore grammatical and campus-wide phrases.
    # In a procedure question these verbs ask for the recipient, not the topic.
    title_query = re.sub(r"\b(?:trao doi|lien he|lam viec|phan hoi|bao cao) voi ai\b", " ", words)
    tokens = title_query.split()
    ignored = {("sinh", "vien"), ("nha", "truong"), ("quy", "che"), ("quy", "dinh"), ("dieu", "kien"),
               ("doi", "voi"), ("to", "chuc"), ("dao", "tao"), ("co", "so")}
    generic_words = {"voi", "cho", "cua", "doi", "cac", "sinh", "vien", "duoc", "nhung", "va", "theo", "ve"}
    pairs = {pair for pair in zip(tokens, tokens[1:]) if not set(pair) <= generic_words} - ignored
    headings = []
    for i, m in enumerate(metadata):
        article = m.get("vn_article")
        if not article or m.get("vn_clause") or not phrase(i).startswith(f"dieu {article} "):
            continue
        title = phrase(i).split(" ", 2)[2]
        terms = title.split()
        overlap = len(pairs & set(zip(terms, terms[1:])))
        exact = len(terms) >= 2 and f" {title} " in f" {title_query} "
        if not exact and not overlap:
            continue
        body = article_body(i)
        if not body or not _provision_topic_matches(words, " ".join(phrase(j) for j in [i, *body])):
            continue
        positions = [i, *body]
        if len(positions) > 12:
            clauses = [list(indices) for _, indices in groupby(positions[1:], lambda j: metadata[j]["vn_clause"])]
            focus = re.search(r"\btheo (?:(?:nhung|cac) )?([a-z]+ [a-z]+) nao\b", words)
            focused = [part for part in clauses if focus and part and len(part) < 12
                       and f" {focus[1]} " in f" {phrase(part[0])} "]
            if "tinh tu" in words:
                focused = [part for part in clauses if len(part) < 12 and "tinh tu" in phrase(part[0])]
            duration = "thoi gian" in title and "thoi gian" in words and "toi da" in words
            limits = [j for j in body if duration and "thoi gian" in phrase(j) and "toi da" in phrase(j)]
            if len(focused) == 1:
                positions = [i, *focused[0]]
            elif 1 <= len(limits) <= 5:
                positions = [i]
                for index in limits:
                    positions.append(index)
                    if index + 1 < len(rows) and _continues_clause_reference(
                        rows[index]["page_content"], rows[index + 1]["page_content"],
                    ):
                        positions.append(index + 1)
                positions = list(dict.fromkeys(positions))
            elif re.search(r"\b(?:thong bao|cong bo)\b", words):
                # Preserve each clause that covers publication, including
                # different schedules for different groups of students.
                published = [j for part in clauses if any(
                    re.search(r"\b(?:thong bao|cong bo)\b", phrase(j)) for j in part
                ) for j in part]
                if not published or len(published) > 23:
                    continue
                positions = [i, *published]
            elif len(positions) > 24:
                continue
        headings.append(((exact, overlap), positions))
    headings.sort(key=lambda pair: pair[0], reverse=True)
    winner = headings[0] if headings and (len(headings) == 1 or headings[0][0] > headings[1][0]) else None
    if winner and (winner[0][0] or any(
        _continues_clause_reference(rows[i]["page_content"], rows[j]["page_content"])
        for i, j in zip(winner[1], winner[1][1:])
    )):
        return winner[1]
    focused = re.search(
        r"\b(?:bao nhieu|khi nao|o dau|bao lau|toi da|toi thieu|diem nao|khoan nao|thuoc (?:ai|don vi nao)|"
        r"don vi nao|ai (?:ky|duyet|quyet dinh)|tinh tu|xu ly the nao|thanh lap|neu)\b", words,
    )
    categories = re.search(r"\b(?:cac|nhung) loai\b", words)
    if winner and winner[0][1] >= 3 and (not focused or categories):
        return winner[1]
    if not legal_article_reference(query) and (position := _specific_lexical_passage(words, rows)) is not None:
        match = metadata[position]
        if match.get("vn_clause") and _provision_topic_matches(words, phrase(position)):
            indices = with_article_heading(position)
            if indices:
                heading = indices[0]
                same_clause = [i for i in article_body(heading) if metadata[i].get("vn_clause") == match["vn_clause"]]
                enumerates = re.search(r"\b(?:dieu kien nao|nhung dieu kien|cac truong hop)\b", words)
                if (not match.get("vn_point") or enumerates) and any(metadata[i].get("vn_point") for i in same_clause):
                    # A list introduction does not answer the question without its points.
                    return winner[1] if winner and winner[1][0] == heading else [heading, *same_clause]
                if match.get("vn_point") and same_clause and same_clause[0] < position:
                    lead = same_clause[0]
                    if not metadata[lead].get("vn_point"):
                        indices.insert(1, lead)
                if position + 1 < len(rows) and _continues_clause_reference(
                    rows[position]["page_content"], rows[position + 1]["page_content"],
                ):
                    indices.append(position + 1)
                return indices
    return winner[1] if winner else []


def provision_answer(query: str, docs: list[dict], identities: dict[str, dict]) -> str | None:
    """Render a short single-document lookup with citations to the actual returned positions.

    Defer interpretation, comparisons, ambiguous sources and incomplete provisions to the model.
    Original passage text stays in the citation service and is never overwritten.
    """
    from docsgpt.retriever.campus_query import requested_document_number
    from docsgpt.utils import num_tokens_from_string

    words = " ".join(tokenize_vietnamese(query))
    reference = legal_provision_reference(query)
    # The numbered path verifies a single address independently of the
    # surrounding scenario and has the same input limit as the chunk selector.
    if (not docs or len(words) > (260 if reference else 180) or re.search(
        r"\b(?:so sanh|doi chieu|tai sao|vi sao|phan tich|tom tat|tong hop|giai thich|vi du|gia su|tieng anh)\b", words
    )):
        return None
    sources = {doc.get("source_id") for doc in docs}
    if len(sources) != 1 or not all(sources) or any(
        not doc.get("legal_excerpt") or doc.get("withheld") for doc in docs
    ):
        return None
    source_id = next(iter(sources))
    identity = identities.get(source_id, {})
    number = identity.get("number", "")
    asked = requested_document_number(query)
    if asked and number.partition("/")[0] != asked:
        return None
    ordered = sorted(enumerate(docs, 1), key=lambda pair: pair[1]["legal_excerpt"]["position"])
    for pos, (_, doc) in enumerate(ordered):
        info = doc["legal_excerpt"]
        if info["total"] != len(docs) or info["position"] != pos:
            return None

    if _ISSUED_SUBJECT_REQUEST.search(words) and len(ordered) == 2:
        (citation, doc), (cover_citation, cover) = ordered
        clause = " ".join(doc["text"].split())
        clause_words = " ".join(tokenize_vietnamese(clause))
        cover_words = " ".join(tokenize_vietnamese(cover["text"]))
        if (len(clause) <= 400 and _ISSUED_SUBJECT_CLAUSE.match(clause_words)
                and clause_words.partition("quyet dinh nay ")[2] in cover_words):
            escaped = re.sub(r"([\\*_\[\]<>~`])", r"\\\1", clause)
            return f"{escaped} [{citation}] [{cover_citation}]"

    date_kind = legal_date_question(query)
    asks_replacement = replacement_question(query)
    if date_kind or asks_replacement or "so hieu" in words:
        if not number or re.search(
            r"\b(?:doi voi|doi tuong|tung nhom|cac khoa|khoa (?:tuyen sinh )?\d{4}|chuyen tiep|ngoai le)\b", words,
        ):
            return None
        if len(ordered) == 2:
            (provision, doc), (cover_index, cover) = ordered
            operative = _operative_date(doc["text"])
            effective_on = identity.get("effective_on")
            replacement = _replacement_answer(doc["text"], provision) if asks_replacement and operative else None
            if asks_replacement and not date_kind:
                return replacement
            if asks_replacement and not replacement:
                return None
            if isinstance(operative, date) and date_kind == "effective":
                if not effective_on or effective_on == operative.isoformat():
                    answer = f"Văn bản số {number} có hiệu lực từ ngày {operative:%d/%m/%Y} [{provision}]."
                    return f"{answer}\n\n{replacement}" if replacement else answer
            if operative == "signature" and identity.get("issued_on"):
                try:
                    issued = date.fromisoformat(identity["issued_on"])
                except ValueError:
                    return None
                if (not effective_on or effective_on == issued.isoformat()) and _signed_from_cover(
                    cover["text"], issued, effective_on,
                ):
                    if date_kind == "signed":
                        return f"Quyết định số {number} được ký ngày {issued:%d/%m/%Y} [{cover_index}] [{provision}]."
                    if date_kind == "effective":
                        answer = (f"Quyết định số {number} có hiệu lực kể từ ngày ký [{provision}], "
                                  f"tức ngày {issued:%d/%m/%Y} [{cover_index}].")
                        return f"{answer}\n\n{replacement}" if replacement else answer
        if len(ordered) == 1 and date_kind == "issued" and identity.get("issued_on"):
            try:
                issued = date.fromisoformat(identity["issued_on"])
            except ValueError:
                return None
            return f"Văn bản số {number} có ngày ban hành {issued:%d/%m/%Y} [{ordered[0][0]}]."
        if len(ordered) == 1 and not date_kind and "so hieu" in words:
            return f"Số hiệu văn bản là {number} [{ordered[0][0]}]."
        return None

    article_reference = legal_article_reference(query)
    asks_scope = bool(re.search(r"\b(?:quy dinh (?:o |tai )?dau|doi tuong|cac khoa|chuyen tiep)\b", words))
    plain_query = remove_accents(normalize_query(query))
    asks_conditions = bool(_CONDITION_QUESTION.search(words) or _GPA_VALUE.search(plain_query))
    asks_procedure = bool(re.search(r"\b(?:nhu the nao|phuong thuc nao|thu tuc)\b", words))
    continuations = {cite for (_, previous), (cite, current) in zip(ordered, ordered[1:])
                     if _continues_clause_reference(previous["text"], current["text"])}
    primary = [doc for cite, doc in ordered if cite not in continuations]
    articles = {doc["legal_excerpt"]["article"] for doc in primary}
    if len(articles) != 1 or not str(article := next(iter(articles))).isdigit():
        return None
    clauses = {doc["legal_excerpt"]["clause"] for doc in primary}
    excerpt = " ".join(tokenize_vietnamese(" ".join(doc["text"] for _, doc in ordered)))
    if "ngoai le" in words:
        named_exception = reference and re.search(r"\b(?:ngoai le|truong hop khac)\b", excerpt)
        cohort_exception = ("chuyen tiep" in words and "diem nang luc" in words
                            and _COMPETENCY_TRANSITION.search(excerpt))
        if not (named_exception or cohort_exception):
            return None
    if _period_average_lookup(plain_query):
        return _period_average_answer(query, ordered)
    asks_comparison = bool(re.search(r"\bco giong\b", words))
    if not reference and not article_reference and not (asks_scope or asks_conditions or asks_procedure or asks_comparison):
        lead = ordered[0][1]
        title = " ".join(tokenize_vietnamese(legal_heading(lead["text"]) or lead["text"]))
        if lead["legal_excerpt"]["clause"] is not None or not title.startswith(f"dieu {article} "):
            return None
    if article_reference and (
        str(article) != article_reference or len(clauses) < 2 or None not in clauses
        or not _provision_topic_matches(words, excerpt)
    ):
        return None
    if reference and (
        str(article) != reference[0] or {str(value) for value in clauses} != {reference[1]}
        or (not _legal_point(query) and not _provision_topic_matches(words, excerpt))
    ):
        return None
    heading = f"Điều {article}"
    numbered_clauses = clauses - {None}
    if len(numbered_clauses) == 1 and str(clause := next(iter(numbered_clauses))).isdigit() and (
        reference or any(re.match(rf"^\s*{clause}[.)]\s+", doc["text"]) for _, doc in ordered)
    ):
        heading = f"Khoản {clause} Điều {article}"
    # A letter grade such as "điểm F" is not a legal point. Points belong
    # to a numbered provision, so generic grade questions can render evidence.
    if (reference or article_reference) and (point := _legal_point(query)):
        if not reference or any(doc["legal_excerpt"].get("point") != point for _, doc in ordered):
            return None
        heading = f"Điểm {point} {heading[0].lower() + heading[1:]}"
    if asks_conditions and not (reference or article_reference) and None in clauses:
        condition_leads = [
            doc["legal_excerpt"]["clause"] for _, doc in ordered
            if not doc["legal_excerpt"].get("point") and doc["text"].rstrip().endswith(":")
            and re.search(r"\b(?:cac truong hop sau|dieu kien sau)\b", " ".join(tokenize_vietnamese(doc["text"])))
        ]
        if len(condition_leads) == 1 and condition_leads[0] is not None:
            ordered = [(cite, doc) for cite, doc in ordered
                       if doc["legal_excerpt"]["clause"] == condition_leads[0]]
    preface = ""
    if re.search(r"\b(?:con |dang |duoc )?xep (?:trinh do )?nam (?:nhat|thu nhat)\b", words):
        for cite, doc in ordered:
            if _SECOND_PROGRAM_ENTRY.search(" ".join(tokenize_vietnamese(doc["text"]))):
                preface = f"Nếu vẫn được xếp năm thứ nhất, bạn chưa đáp ứng yêu cầu về trình độ năm thứ hai [{cite}].\n\n"
                break
    if completed := re.search(r"\b(?:da|moi) tich luy (?:duoc )?(\d{1,3})\s*%", plain_query):
        for cite, doc in ordered:
            minimum = _GRADUATE_ENTRY.search(" ".join(tokenize_vietnamese(doc["text"])))
            if minimum and int(completed[1]) < int(minimum[1]):
                preface = (f"Mức {completed[1]}% chưa đáp ứng tỷ lệ tích lũy tối thiểu {minimum[1]}% "
                           f"để đăng ký theo khoản này [{cite}].\n\n")
                break
    if "mot trong" in remove_accents(normalize_query(ordered[0][1]["text"])):
        for cite, doc in ordered[1:]:
            stated = _stated_gpa_branch(plain_query, doc["text"])
            if stated and Decimal(stated[0].replace(",", ".")) >= Decimal(stated[1].replace(",", ".")):
                preface = f"GPA {stated[0]} đạt ngưỡng {stated[1]} của một nhánh theo điều kiện bạn nêu [{cite}].\n\n"
                break
    if reference and not preface:
        for cite, doc in ordered:
            info = doc["legal_excerpt"]
            text = provision_excerpt(doc["text"], info["clause"], info.get("point"))
            if summary := application_summary(query, text):
                preface = f"{summary} [{cite}].\n\n"
                break
    lines = []
    for cite, doc in ordered:
        info = doc["legal_excerpt"]
        passage = " ".join(provision_excerpt(doc["text"], info["clause"], info.get("point")).split())
        if cite not in continuations and doc["legal_excerpt"]["clause"] is None:
            titles = legal_heading(doc["text"])
            if titles and not doc["text"].startswith(titles):
                passage = titles  # An older OCR chunk also contains the preceding article's tail.
        if not passage or len(passage) > 1600:
            return None
        # These are verbatim excerpts. Escape Markdown links, HTML and delimiters in the source.
        passage = re.sub(r"([\\*_\[\]<>~`])", r"\\\1", passage)
        passage = re.sub(r"^(\d+)([.)])(?=\s)", r"\1\\\2", passage)
        if cite in continuations and lines:
            lines[-1] += f" {passage} [{cite}]"
        else:
            lines.append(f"- {passage} [{cite}]")
    answer = f"Trích đoạn liên quan từ {heading}.\n\n{preface}" + "\n".join(lines)
    title = legal_heading(ordered[0][1]["text"])
    title_words = " ".join(tokenize_vietnamese(title or ""))
    title_topic = re.sub(r"^dieu \d+ ", "", title_words)
    query_topic = re.sub(r"\b(?:viec|lam)\s+", "", words)
    full_title = len(title_topic.split()) >= 4 and f" {title_topic} " in f" {query_topic} "
    return answer if num_tokens_from_string(answer) <= (1950 if full_title else 1500) else None
