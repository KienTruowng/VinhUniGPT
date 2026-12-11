"""Vietnamese query cues for personal campus chat."""

import re
import unicodedata

from docsgpt.vectorstore.vietnamese_tokenizer import tokenize_vietnamese


_ARITHMETIC = re.compile(
    r"(?:(?:what is|calculate|compute|tinh) )?"
    r"[+-]?[0-9]+(?:[.,][0-9]+)?(?:\s*[+−*/×÷=\-]\s*[+-]?[0-9]+(?:[.,][0-9]+)?)+"
    r"(?: bang bao nhieu)?[?!.]?(?: (?:reply|answer) with only the number[.!]?)?"
)
_PLACE = r"[a-z]+(?:[ -][a-z]+){0,3}"
_CAPITAL = re.compile(rf"(?:what is the capital of {_PLACE}|thu do cua {_PLACE} la gi)\??")
_CONTEXT_TERMS = re.compile(r"\b(?:and|va|truong|dai hoc|university|college|vinhunigpt|quy che|regulations?)\b")
_CITATION = re.compile(r"(?<!\\)\[\d+\]")
_TRAILING_CITATIONS = re.compile(r"(?:\s*(?<!\\)\[\d+\])+[.!?]?\s*\Z")
_DOCUMENT_PREFACE = (
    r"dua tren (?:cac )?(?:tai lieu|van ban|nguon|du lieu)(?: tham khao)?"
    r"(?: (?:(?:da )?(?:duoc )?(?:cung cap|tra cuu|kiem tra)|hien co))? "
)
_CORPUS_SCOPE = (
    r"trong (?:kho du lieu(?: hien tai| hien co)?|(?:cac )?(?:tai lieu|van ban|nguon) "
    r"(?:hien co|(?:da )?(?:duoc )?(?:cung cap|tra cuu|kiem tra)))"
)
_REFUSAL_WORD = r"(?!(?:tuy nhien|nhung)\b)\S+"
_REFUSAL_SUBJECT = rf"{_REFUSAL_WORD}(?: {_REFUSAL_WORD}){{0,39}}"
_DIRECT_ABSENCE = (
    r"(?:(?:toi|minh|vinhunigpt) )?(?:khong co|khong tim thay|chua tim thay) "
    r"(?:thong tin|noi dung)(?: nao)? (?:ve|lien quan den|xac nhan(?: ve)?|(?:quy dinh|de cap) ve) "
)
_CORPUS_REFUSAL = re.compile(
    rf"{_DOCUMENT_PREFACE}{_DIRECT_ABSENCE}{_REFUSAL_SUBJECT}|"
    rf"(?:{_DOCUMENT_PREFACE})?(?:{_DIRECT_ABSENCE}{_REFUSAL_SUBJECT}|"
    rf"(?:thong tin|noi dung|du lieu) ve {_REFUSAL_SUBJECT} "
    rf"(?:khong|chua) duoc (?:ghi nhan|neu|de cap|tim thay)) {_CORPUS_SCOPE}"
)
_LITERAL_DETAIL = re.compile(
    r"(?P<subject>(?P<detail>mat khau|ma truy cap|ma xac thuc|so dien thoai ca nhan|email ca nhan|"
    r"dia chi nha rieng) .{3,200}?) (?:la gi|la bao nhieu|o dau)"
)
_COORDINATE_JOIN = r"(?:và|va|hoặc|hoac)"
_POINT_LABEL = r"(?:điểm|diem)"
_POINT_LIST = rf"{_POINT_LABEL} [a-zđ](?: {_COORDINATE_JOIN} (?:{_POINT_LABEL} )?[a-zđ])*"
_CLAUSE_LABEL = r"(?:khoản|khoan)"
_CLAUSE_ADDRESS = rf"(?:{_POINT_LIST} )?{_CLAUSE_LABEL} \d+"
_COORDINATE = re.compile(
    rf"\b(?P<clauses>{_CLAUSE_ADDRESS}(?: {_COORDINATE_JOIN} {_CLAUSE_ADDRESS})*) "
    r"(?:điều|dieu) (?P<article>\d+)\b"
)
_CLAUSE_COORDINATE = re.compile(rf"(?:(?P<points>{_POINT_LIST}) )?{_CLAUSE_LABEL} (?P<clause>\d+)")
_QUESTION_WORD = r"(?:ai|bao nhieu|khi nao|o dau|don vi nao|co quan nao|cach nao|the nao)"
_COORDINATED_ASK = re.compile(rf"\b{_QUESTION_WORD}\b.+?\b(?:va|dong thoi) {_QUESTION_WORD}\b")


def social_question(question: str) -> bool:
    """Match the entire utterance so a greeting followed by a policy question still searches."""
    words = " ".join(tokenize_vietnamese(question))
    salutation = r"(?:(?:xin )?chao(?: ban| thay| co| vinhunigpt)?|hello|hi|cam on(?: ban)?(?: rat nhieu)?)"
    identity = r"(?:ban la ai|ban ten (?:la )?gi|gioi thieu (?:ve )?ban(?: than)?|vinhunigpt la gi)"
    return bool(re.fullmatch(rf"(?:{salutation}(?: {identity})?|{identity})(?: a| nhe)?", words))


def general_knowledge_question(question: str) -> bool:
    """Recognize standalone arithmetic and simple geography without approving cloud use."""
    if len(question) > 160:
        return False
    text = unicodedata.normalize("NFD", question.casefold().replace("đ", "d"))
    text = " ".join("".join(char for char in text if not unicodedata.combining(char)).split())
    if _ARITHMETIC.fullmatch(text):
        return True
    return bool(_CAPITAL.fullmatch(text) and not _CONTEXT_TERMS.search(text))


def refers_to_previous_document(question: str) -> bool:
    """Recognize a document reference without importing text from an assistant answer."""
    words = " ".join(tokenize_vietnamese(question))
    reference = r"\b(?:quyet dinh|van ban|quy che|quy dinh|thong tu|nghi dinh|dieu khoan) (?:nay|do|tren)\b"
    return bool(re.search(reference, words))


def requested_document_number(question: str) -> str | None:
    """Return a single explicit number following a document type, preserving leading zeros."""
    words = " ".join(tokenize_vietnamese(question))
    numbers = re.findall(r"\b(?:quyet dinh|van ban|thong tu|nghi dinh) (?:so )?(\d+)\b", words)
    return numbers[0] if len(numbers) == 1 else None


def synthesis_question(question: str) -> bool:
    """Recognize requests that need a synthesis of evidence rather than an isolated provision."""
    words = " ".join(tokenize_vietnamese(question))
    return (
        question.count("?") >= 2 or len(explicit_provisions(question)) > 1 or bool(_COORDINATED_ASK.search(words))
        or bool(re.search(
            r"\b(?:tom tat|tong hop|so sanh|doi chieu|phan tich|phan biet|quan he the nao voi)\b"
            r"|^(?:(?:hay|vui long) )?ket hop\b", words,
        ))
    )


def explicit_provisions(question: str) -> list[tuple[str, str, str | None]]:
    """Read numbered provisions, including clauses or points that share an address."""
    words = " ".join(tokenize_vietnamese(question, accent_sensitive=True))
    addresses = []
    for match in _COORDINATE.finditer(words):
        for clause in _CLAUSE_COORDINATE.finditer(match["clauses"]):
            points = re.findall(r"\b[a-zđ]\b", clause["points"] or "")
            addresses.extend((match["article"], clause["clause"], point) for point in (points or [None]))
    return list(dict.fromkeys(addresses))


def legal_mention_subject(question: str) -> str | None:
    """Extract the subject of an explicit question about what this document covers."""
    words = " ".join(tokenize_vietnamese(question))
    bounded = re.fullmatch(
        r"(?:neu )?chi (?:co|tu|dua vao) (?:quy che|quyet dinh|van ban|tai lieu)"
        r"(?: nay| (?:so )?\d+)? (?:co the (?:ket luan|xac dinh)|co can cu de (?:ket luan|xac dinh))"
        r" (.{8,220}) khong", words,
    )
    if bounded:
        return bounded[1]
    match = re.fullmatch(
        r"(?:quy che|quyet dinh|van ban|tai lieu)(?: nay)? "
        r"(?:(?:co )?(?:quy dinh|neu|de cap|cong bo|noi(?: den| ve| ro)?|ghi(?: ro)?) (.{8,220}) khong"
        r"|co ((?:bang gia|don gia|muc phi|so hieu|lich) .{4,200}) khong"
        r"|(?:an dinh|quy dinh) (.{8,220}) bao nhieu)", words,
    )
    return next((subject for subject in match.groups() if subject), None) if match else None


def literal_detail_request(question: str) -> tuple[str, str] | None:
    """Return the subject and required wording for a direct detail lookup."""
    words = " ".join(tokenize_vietnamese(question))
    match = _LITERAL_DETAIL.fullmatch(words)
    return (match["subject"], match["detail"]) if match else None


def refusal_without_citations(answer: str) -> bool:
    """Identify an evidence refusal whose source cards should be omitted."""
    if refuses_entire_question(answer):
        return True
    if _CITATION.search(answer):
        return False
    words = " ".join(tokenize_vietnamese(answer))
    return bool(re.match(
        r"(?:(?:xin loi|thua ban) )?(?:(?:toi|minh|vinhunigpt) )?"
        r"(?:khong tim thay|chua tim thay|khong co du|chua co du|khong du (?:thong tin|can cu)|"
        r"chua co can cu de tra loi|"
        r"(?:tai lieu|nguon)(?: hien co)? (?:khong|chua) (?:neu|cung cap|du))\b", words,
    ))


def refuses_entire_question(sentence: str) -> bool:
    """Recognize an explicit lack of evidence for the question as a whole."""
    if _CITATION.search(sentence):
        # A whole-corpus refusal cannot cite a clause as positive support.
        trailing = _TRAILING_CITATIONS.search(sentence)
        if trailing is None or _CITATION.search(sentence, 0, trailing.start()):
            return False
        return bool(_CORPUS_REFUSAL.fullmatch(" ".join(tokenize_vietnamese(sentence[:trailing.start()]))))
    words = " ".join(tokenize_vietnamese(sentence))
    return bool(_CORPUS_REFUSAL.fullmatch(words) or re.match(
        rf"(?:{_DOCUMENT_PREFACE})?"
        r"(?:(?:toi|minh|vinhunigpt) )?(?:(?:khong the|chua the) tra loi(?: duoc)? "
        r"(?:cau hoi|yeu cau)\b.*\b(?:vi|do) (?:tai lieu|nguon|du lieu)\b|"
        r"khong co thong tin nao (?:xac nhan(?: ve)?|de tra loi)\b|"
        r"khong tim thay (?:thong tin|noi dung) ve .+? trong (?:cac )?(?:tai lieu|nguon) "
        r"da (?:duoc )?(?:tra cuu|kiem tra)\b|"
        r"da tim (?:kiem )?(?:thong tin )?ve .+? nhung (?:cac )?(?:ket qua|nguon) "
        r"(?:(?:tra ve|da cung cap) )?khong co (?:noi dung|thong tin) (?:lien quan|cu the)\b|"
        r"da kiem tra (?:cac )?tai lieu (?:co san )?va khong tim thay (?:thong tin|noi dung) nao lien quan\b|"
        r"khong co (?:thong tin|noi dung)(?: nao)?(?: cu the| lien quan)? (?:ve|den)\b|"
        r"khong co quy dinh nao (?:trong .{1,140} )?(?:neu|de cap|quy dinh)\b|"
        r".{1,160}\bkhong duoc (?:neu|de cap)(?: ro)? trong "
        r"(?:(?:noi dung |cac |nhung )?(?:van ban|tai lieu|dieu khoan)|noi dung hien co)\b|"
        r".{1,160}\bkhong co trong (?:noi dung (?:cua )?)?(?:cac |nhung )?(?:van ban|tai lieu|dieu khoan|quy che)\b|"
        r"khong (?:quy che|van ban|tai lieu) .{1,120}\bkhong co quy dinh (?:cu the )?ve\b|"
        r"(?:tai lieu|nguon|du lieu)(?: hien co)? (?:chua|khong) du can cu de tra loi cau hoi\b|"
        r"noi dung ve .+? khong chua thong tin lien quan den quy dinh ve\b)", words,
    ))
