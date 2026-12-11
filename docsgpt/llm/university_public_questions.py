"""Route standalone text without importing context from the private campus catalog."""

import re
import unicodedata
from collections.abc import Sequence
from typing import Literal

from docsgpt.core.vinhgpt_regulations import campus_cohort_decision
from docsgpt.guardrails.checks.heuristics import campus_directive_found
from docsgpt.retriever.campus_query import requested_document_number, synthesis_question

PublicQuestion = Literal["general", "document", "followup"]

_CAMPUS = re.compile(
    r"\b(?:vinhuni(?:gpt)?|dai hoc vinh|vinh university|quy che|quy dinh (?:nha truong|cua truong)|"
    r"quyet dinh so|quyet dinh (?:3299|3596)|dieu [0-9]+|khoan [0-9]+|tai lieu nay|trich dan|theo tai lieu|thu vien|cua truong|"
    r"tot nghiep|canh bao hoc tap|(?:xet|bi) canh bao|buoc thoi hoc|chuong trinh (?:dao tao )?thu hai|"
    r"hoc phan (?:tien quyet|bat buoc)|dang ky hoc phan|ke hoach day hoc|chuong trinh dao tao|hoc phi|bao luu ket qua|"
    r"graduation (?:requirements|rules)|regulations?|under this document|academic probation|second degree|"
    r"according to (?:the|this) (?:document|policy|university))\b"
)
_FOLLOWUP = re.compile(
    r"\b(?:giai thich (?:them|ro hon|don gian hon)|noi (?:them|ro hon)|vi du (?:them|cu the hon|khac)|"
    r"tom tat lai|(?:cau tra loi|y|phan|noi dung|tin nhan|luot|doan chat|cuoc tro chuyen) "
    r"(?:tren|truoc(?: do)?|vua roi)|explain (?:more|further)|more detail|summarize that|another example|"
    r"(?:previous|earlier) (?:answers?|messages?|turns?|chat|conversation)|"
    r"(?:messages?|turns?) (?:above|from earlier))\b"
)
_FACTUAL_CHALLENGE = re.compile(
    r"^(?:(?P<vi>ban (?:co chac khong|vua (?:noi|tra loi|khang dinh))|(?:cau nay )?sai roi|"
    r"that (?:khong|kh|ko|k) vay|(?:hay )?kiem (?:tra|chung) lai (?:cau tra loi|thong tin) (?:tren|do|vua roi)|"
    r"sao ban lai (?:noi|khang dinh|tra loi)|theo toi dap an (?:phai la|dung la))|"
    r"(?P<en>are you sure|you (?:just|previously) (?:said|claimed)|"
    r"that (?:does not|doesn['’]t) sound right|please (?:double-check|correct) (?:your|that)|"
    r"why did you (?:say|claim)|i think the (?:correct )?answer (?:is|should be)))\b"
)
_WHY_PREVIOUS_CLAIM = re.compile(r"^sao lai\b")
_BRIEF_IDENTITY = re.compile(r"([^\W\d_]\w*(?: [^\W\d_]\w*){0,4}) (?:là|la) ai", re.IGNORECASE)
_SHORT_ALIAS = re.compile(r"[A-Za-z]{1,6}[0-9]{1,5}")
_EDIT_FOLLOWUP = re.compile(
    r"\b(?:doan ma|ham|doan van|cau|email|ban dich|ban thao|ban nhap) "
    r"(?:(?:o )?(?:tren|truoc)|vua (?:viet|tao|gui|dich))\b"
    r"|\b(?:code|function|draft|email|translation) (?:above|from (?:earlier|before))\b"
    r"|\b(?:previous|earlier) (?:code|function|draft|email|translation)\b"
    r"|^(?:(?:hay|vui long) )?(?:viet (?:ngan|gon|trang trong) lai|bo doan cuoi|"
    r"doi giong van|giu nguyen noi dung nhung|them chu thich|make (?:it|that) (?:shorter|more formal))\b"
)
_STANDALONE_TASK = re.compile(
    r"^(?:(?:hay|vui long|please) )?(?:viet (?:chuong trinh|ham|ma mau)|write (?:a |an )?(?:program|function|sample)|"
    r"dich (?:sang|doan|cau)|translate)\b"
)
_DRAFT_REQUEST = re.compile(
    r"^(?:(?:hay|vui long|please) )?(?:(?:soan|viet) (?:mot )?(?:ban (?:thao|nhap) )?"
    r"(?:e-?mail|thu moi|cau moi|loi moi)|"
    r"(?:draft|write) (?:a |an )?(?:draft )?(?:e-?mail|invitation))\b"
)
_DRAFT_VENUE = re.compile(r"\b(?:thu vien(?: cua truong)?|(?:truong )?dai hoc vinh|vinh university)\b")
_NO_CITATION_REQUEST = re.compile(r"\bkhong can trich (?:dan|nguon)\b")
_SENSITIVE = re.compile(
    r"\b(?:mat khau|password|passphrase|api[ _-]?key|access[ _-]?token|private[ _-]?key|"
    r"ma (?:sinh vien|truy cap|xac thuc)|student id|cccd|can cuoc|passport|"
    r"noi bo|mat noi bo|chua cong bo|bao mat|thong tin rieng|du lieu ca nhan|so dien thoai|dia chi nha|"
    r"ten toi la|toi ten la|ho so (?:hoc tap|ca nhan|cua)|bang diem (?:cua )?(?:toi|minh)|"
    r"(?:gpa|diem|tin chi) (?:cua )?(?:toi|minh)|"
    r"my (?:gpa|grades|transcript|student record|account)|(?:private|confidential|internal) (?:notes?|files?|documents?|records?|data)|"
    r"secret(?:s)?|credentials?|personal data|patient record|my name is|date of birth|home address|social security)\b"
)
_IDENTIFIER = re.compile(
    r"[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:https?://|file://|www\.)|"
    r"(?<!\d)(?:\+?\d[. -]?){9,}(?!\d)|\b(?:eyJ[\w-]{12,}|sk-[\w-]{12,})\b", re.I,
)
_REGULATION_LOOKUP = re.compile(
    r"\b(?:tot nghiep|canh bao hoc tap|(?:xet|bi) canh bao|buoc thoi hoc|chuong trinh (?:dao tao )?thu hai|"
    r"graduation|academic probation|second degree|3299|3596)\b"
)
_COHORT = re.compile(
    r"\b(?:khoa (?:tuyen sinh )?(?:nam )?|(?:admission )?cohort (?:of )?)(20\d{2})"
    r"(?:\s*([-–—,]|va\b|and\b|den\b|to\b)\s*(20\d{2}))?\b"
    r"|\b(20\d{2}) (?:admission )?cohort\b"
)
_PERSONAL_ADMISSION = re.compile(
    r"(?:(?:toi |minh )?(?:sua lai|dinh chinh)[ ,:]+)?(?:toi|minh) "
    r"(?:nhap hoc (?:nam )?|(?:la )?sinh vien khoa (?:tuyen sinh )?(?:nam )?)(20\d{2})[.!]*"
)
_ADMISSION_IN_QUESTION = re.compile(
    r"^(?:(?:neu|doi voi) )?(?:(?:toi|minh|sinh vien) )?nhap hoc (?:vao )?nam (20\d{2})\b"
)
_COHORT_FOLLOWUP = re.compile(r"(?:con|vay) khoa (?:tuyen sinh )?(?:nam )?20\d{2} (?:thi sao|thi the nao)[?.!]*")
_COHORT_TOPICS = (
    (re.compile(r"\b(?:tot nghiep|graduation requirements)\b"), "Điều kiện tốt nghiệp là gì?"),
    (re.compile(r"\b(?:canh bao hoc tap|academic probation)\b"), "Điều kiện cảnh báo học tập là gì?"),
    (re.compile(r"\b(?:chuong trinh (?:dao tao )?thu hai|second degree)\b"),
     "Điều kiện học chương trình thứ hai là gì?"),
    (re.compile(r"\bdiem nang luc\b"), "Quy định về điểm năng lực áp dụng thế nào?"),
    (re.compile(r"\bchuan dau ra ky nang mem\b"), "Chuẩn đầu ra kỹ năng mềm có áp dụng không?"),
)
_TRANSITION_LOOKUP = re.compile(
    r"\b(?:dieu khoan chuyen tiep|quy dinh chuyen tiep|truoc (?:ngay|thoi diem)\b.{0,45}\bhieu luc)\b",
)
_PROVISION_LOOKUPS = (
    (re.compile(r"^(?:lam (?:the nao|sao) de tot nghiep(?: dai hoc vinh)?|"
                r"dieu kien (?:de )?(?:duoc cong nhan )?tot nghiep(?: la gi)?|"
                r"what are (?:the )?graduation requirements)[?.!]*$"), "Điều 14 khoản 1"),
    (re.compile(r"^(?:sinh vien )?(?:bi )?canh bao hoc tap (?:khi nao|trong nhung truong hop nao)[?.!]*$"),
     "Điều 12 khoản 5"),
    (re.compile(r"^(?:dieu kien (?:de )?hoc (?:dong thoi )?chuong trinh (?:dao tao )?thu hai(?: la gi)?|"
                r"what are (?:the )?requirements for (?:a |the )?second degree)[?.!]*$"), "Điều 16 khoản 3"),
)


def _fold(value: str) -> str:
    """Normalize bilingual routing cues while keeping the outbound question unchanged."""
    value = unicodedata.normalize("NFD", value.casefold().replace("đ", "d"))
    return " ".join("".join(char for char in value if not unicodedata.combining(char)).split())


def factual_challenge_language(question: str, *, has_history: bool) -> Literal["vi", "en"] | None:
    """Recognize a request to verify or correct a preceding factual claim."""
    plain = _fold(question)
    match = _FACTUAL_CHALLENGE.match(plain)
    if match:
        return "en" if match.group("en") else "vi"
    return "vi" if has_history and _WHY_PREVIOUS_CLAIM.match(plain) else None


def brief_vietnamese_identity_question(question: str) -> bool:
    """Match simple name or short alias questions without a requested biography."""
    text = " ".join(unicodedata.normalize("NFC", question).strip().split()).rstrip("?.!").rstrip()
    match = _BRIEF_IDENTITY.fullmatch(text)
    if not match or public_question_kind(question) != "general":
        return False
    subject = match[1]
    return bool(_SHORT_ALIAS.fullmatch(subject)) or all(word.isalpha() and word[0].isupper() for word in subject.split())


def admission_cohorts(question: str) -> set[int]:
    """Read explicitly named admission years without treating every year as a cohort."""
    years = set()
    plain = _fold(question)
    for start, separator, end, reversed_year in _COHORT.findall(plain):
        first = int(start or reversed_year)
        years.add(first)
        if end:
            last = int(end)
            if separator in {"-", "–", "—", "den", "to"}:
                years.update(range(min(first, last), max(first, last) + 1))
            else:
                years.add(last)
    if not years and (admission := _ADMISSION_IN_QUESTION.match(plain)):
        years.add(int(admission[1]))
    return years


def personal_admission_year(question: str) -> int | None:
    """Read an unambiguous first-person declaration, excluding guesses and third-party years."""
    match = _PERSONAL_ADMISSION.fullmatch(_fold(question))
    return int(match[1]) if match else None


def regulation_turn(question: str, past_questions: Sequence[str]) -> tuple[str, set[int]]:
    """Scope a legal question using only the reader's previous, persisted prompts."""
    plain = _fold(question)
    cohorts = admission_cohorts(question)
    if not cohorts and ambiguous_regulation_years(question):
        return question, cohorts
    if cohorts and _COHORT_FOLLOWUP.fullmatch(plain):
        for previous in reversed(past_questions):
            folded = _fold(previous)
            for cue, lookup in _COHORT_TOPICS:
                if cue.search(folded):
                    return lookup, cohorts
    if not cohorts and any(cue.search(plain) for cue, _ in _COHORT_TOPICS):
        for previous in reversed(past_questions):
            if year := personal_admission_year(previous):
                return question, {year}
    return question, cohorts


def ambiguous_regulation_years(question: str) -> bool:
    """Avoid interpreting unqualified calendar years as admission cohorts in a comparison."""
    plain = _fold(question)
    return bool(re.search(r"\b(?:so sanh|doi chieu|phan biet)\b", plain)
                and any(cue.search(plain) for cue, _ in _COHORT_TOPICS)
                and len(set(re.findall(r"\b20\d{2}\b", plain))) > 1)


def regulation_search_numbers(question: str, *, cohorts: set[int] | None = None) -> set[str]:
    """Select named decisions or the rules in force for the requested cohorts."""
    plain = _fold(question)
    named = set(re.findall(r"\b(?:3299|3596)\b", plain))
    if cohorts is None:
        cohorts = admission_cohorts(question)
    if cohorts:
        if cohort_exception_lookup(question, cohorts):
            return {"3596"}
        if explicit := requested_document_number(question):
            named = {explicit}
        if _TRANSITION_LOOKUP.search(plain):
            return {"3596"} if not named or named == {"3596"} else set()
        applicable = {campus_cohort_decision(year) for year in cohorts}
        if len(named) > 1 and applicable <= named and synthesis_question(question):
            return named
        # An explicit number can narrow a lookup only when it covers the requested cohorts.
        if None in applicable or (named and named != applicable):
            return set()
        return {number for number in applicable if number is not None}
    if named:
        return named
    return {"3596"} if _REGULATION_LOOKUP.search(plain) else set()


def cohort_exception_lookup(question: str, cohorts: set[int]) -> str | None:
    """Resolve a cohort-specific exception to the provision that establishes it."""
    plain = _fold(question)
    if not cohorts or "nguyen van" in plain:
        return None
    if cohorts <= {2024, 2025} and re.search(r"\bdiem nang luc\b", plain):
        return "Điểm b khoản 2 Điều 26"
    if cohorts == {2023} and re.search(r"\bky nang mem\b", plain):
        return "Điểm a khoản 2 Điều 26"
    return None


def vietnamese_regulation_lookup(question: str) -> str:
    """Add the Vietnamese legal terms needed to search English questions."""
    plain = _fold(question)
    for cue, label in (("graduation", "điều kiện xét và công nhận tốt nghiệp"),
                       ("academic probation", "cảnh báo học tập"), ("second degree", "chương trình đào tạo thứ hai")):
        if f" {cue} " in f" {plain.rstrip('?.!')} ":
            return f"{question} {label}"
    return question


def current_regulation_lookup(question: str) -> str:
    """Target the full supporting provision for common direct questions on Decision 3596."""
    plain = _fold(question)
    for cue, provision in _PROVISION_LOOKUPS:
        if cue.fullmatch(plain):
            return f"{question} {provision}"
    return vietnamese_regulation_lookup(question)


def public_question_kind(question: str, *, has_history: bool = False) -> PublicQuestion | None:
    """Classify bounded chat text and keep recognizable sensitive input local.

    The input classifier never approves files, retrieved passages, account access
    or conversation history. Those have separate server-side checks.
    """
    if not isinstance(question, str) or not 0 < len(question.strip()) <= 4000:
        return None
    normalized = unicodedata.normalize("NFKC", question)
    if any(unicodedata.category(char).startswith("C") and char not in "\r\n\t" for char in normalized):
        return None
    plain = _fold(normalized)
    if _IDENTIFIER.search(plain) or _SENSITIVE.search(plain) or campus_directive_found(question):
        return None
    if _PERSONAL_ADMISSION.fullmatch(plain):
        return None
    if _EDIT_FOLLOWUP.search(plain):
        return "followup"
    if _STANDALONE_TASK.match(plain):
        return "general"
    if _DRAFT_REQUEST.match(plain):
        draft = _NO_CITATION_REQUEST.sub(" ", _DRAFT_VENUE.sub(" ", plain))
        if not _CAMPUS.search(draft):
            return "general"
    if (_CAMPUS.search(plain) or _COHORT_FOLLOWUP.fullmatch(plain)
            or cohort_exception_lookup(question, admission_cohorts(question))):
        return "document"
    if _FOLLOWUP.search(plain) or factual_challenge_language(question, has_history=has_history):
        return "followup"
    return "general"
