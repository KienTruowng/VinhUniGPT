"""Policy-aware generation for personal VinhUniGPT chat."""

from collections.abc import Callable, Iterator
from contextlib import closing
from dataclasses import dataclass
import logging
import re
from time import monotonic, sleep
from typing import Any
from uuid import UUID

from redis.exceptions import RedisError
from sqlalchemy import select

from docsgpt.agents.university_grounding import grounded_quantities
from docsgpt.cache import get_redis_instance
from docsgpt.core.run_budget import is_budget_exhausted
from docsgpt.llm.university import (
    GEMINI_FALLBACK,
    GEMINI_PRIMARY,
    MAX_CLOUD_CHARS,
    CloudPolicyError,
    GeminiModel,
    Mode,
    UniversityLLMPolicy,
    account_gemini_status,
    cloud_account_error,
    cloud_history_proof,
    cloud_messages,
    gemini_status,
    load_account_ai,
    load_policy,
)
from docsgpt.parser.file.ocr_identifiers import OCR_IDENTIFIER_UNVERIFIED
from docsgpt.retriever.campus_query import refuses_entire_question
from docsgpt.llm.university_public_questions import public_question_kind
from docsgpt.security.vinhgpt_authorization import filter_authorized_sources
from docsgpt.security.vinhgpt_local_auth import allow_demo
from docsgpt.storage.db.models import vinhgpt_source_acl_table
from docsgpt.storage.db.repositories.vinhgpt_local_auth import LocalAuthRepository
from docsgpt.storage.db.session import db_readonly
from docsgpt.vectorstore.vietnamese_tokenizer import tokenize_vietnamese

logger = logging.getLogger(__name__)

ACCESS_CHANGED = "Quyền đọc tài liệu đã thay đổi. Vui lòng gửi lại câu hỏi với nguồn bạn được phép đọc."
INSUFFICIENT_EVIDENCE = "Tài liệu hiện có chưa đủ căn cứ để trả lời câu hỏi này."
HYDROGEN_COOLDOWN_KEY = "vinhgpt:gemini:hydrogen:503"
HYDROGEN_COOLDOWN_SECONDS = 60
GROUNDED_RETRY = (
    "\nExtract the shortest exact wording that answers the question from the numbered passages. "
    "Keep labels, positions, dates, and units attached to the same item as in the passage. "
    "Report each supported part with its citation, and omit any unsupported inference."
)
_OCR_IDENTIFIER = re.compile(
    r"\b(?:ma (?:so|xac nhan|tham chieu|ho so|van ban|dinh danh|dieu khoan)|"
    r"ma (?:gi|nao|duoc ghi|tren (?:phieu|ho so|tai lieu|van ban))|"
    r"so (?:hieu|se ri|dinh danh)|ky hieu|(?:serial|reference|document|form) (?:number|code)|"
    r"code (?:on|in) (?:the )?(?:form|document)|"
    r"identifier|confirmation code)\b"
)
_OCR_EXACT_REQUEST = re.compile(
    r"\b(?:la gi|bao nhieu|nao|trich|doc|cho biet|ghi lai|what|which|give|read|extract)\b"
)


def unverified_ocr_identifier(question: str, passages: list[dict]) -> tuple[str, list[dict]] | None:
    """Return a cited abstention when an exact identifier has unresolved OCR evidence."""
    words = " ".join(tokenize_vietnamese(question))
    if not (_OCR_IDENTIFIER.search(words) and _OCR_EXACT_REQUEST.search(words)):
        return None
    for passage in passages:
        text = passage.get("text")
        if not passage.get("source_id") or not isinstance(text, str) or OCR_IDENTIFIER_UNVERIFIED not in text:
            continue
        english = re.search(r"\b(?:what|which|extract|give|number|identifier)\b", words)
        message = (
            "OCR could not verify an identifier in the cited passage. Check the original document [1]."
            if english else
            "OCR chưa xác minh được mã trong đoạn trích. Hãy đối chiếu văn bản gốc [1]."
        )
        return message, [passage]
    return None


def _gemini_in_cooldown(key: str) -> bool:
    """Check the shared cooldown across backend processes without caching chat data."""
    try:
        client = get_redis_instance()
        return client is not None and bool(client.exists(key))
    except RedisError:
        return False


def _cool_down_gemini(key: str, seconds: int, *, rate_limit: bool = False) -> None:
    """Store a short provider cooldown. Concurrent quota errors keep the first expiry."""
    try:
        client = get_redis_instance()
        if client is not None:
            options = {"nx": True} if rate_limit else {}
            client.set(key, "1", ex=seconds, **options)
    except RedisError:
        pass


def stop_after_refusal(events: Iterator[dict]) -> Iterator[dict]:
    """Hold a short first sentence so an explicit refusal cannot turn into an unsupported answer."""
    pending: list[dict] = []
    prefix = ""
    for event in events:
        if not isinstance(event.get("answer"), str) or event.get("structured"):
            if pending:
                yield from pending
                yield event
                break
            yield event
            continue
        pending.append(event)
        prefix += event["answer"]
        # A fragment can end at the dot within a decimal or room number.
        sentence_end = re.search(r"[!?]|[.](?=\s|[A-Z])|\n[ \t]*\n", prefix)
        first_sentence = prefix[:sentence_end.end()] if sentence_end else ""
        if first_sentence and refuses_entire_question(first_sentence):
            yield {"answer": INSUFFICIENT_EVIDENCE}
            return
        if sentence_end or len(prefix) >= 320:
            yield from pending
            break
    else:
        if prefix and refuses_entire_question(prefix):
            yield {"answer": INSUFFICIENT_EVIDENCE}
        else:
            yield from pending
        return
    yield from events


def source_ids(passages: list[dict]) -> set[str]:
    """Get the source dependencies of passages used by a turn."""
    return {str(row["source_id"]).lower() for row in passages if isinstance(row, dict) and row.get("source_id")}


def sources_readable(reader: str, dependencies: set[str]) -> bool:
    """Check source access from a fresh transaction and deny on any failure."""
    if not dependencies:
        return True
    try:
        with db_readonly() as conn:
            return set(filter_authorized_sources(conn, reader, dependencies)) == dependencies
    except Exception:
        logger.warning("Unable to recheck university source access for a streaming turn.")
        return False


def bind_stream_acl(agent: Any, reader: str, dependencies: set[str]) -> None:
    """Require current access before each SSE event that can expose university content."""
    if dependencies:
        agent.university_source_ids = dependencies
        agent.university_sources_readable = lambda: sources_readable(
            reader, dependencies | source_ids(agent.retrieved_docs),
        )


@dataclass(frozen=True)
class UniversityTurn:
    """Resolved mode and provenance for a single personal chat turn."""

    mode: Mode
    policy: UniversityLLMPolicy
    reader: str
    cloud_eligible: bool
    history: tuple[tuple[str, str], ...] = ()
    history_dependencies: frozenset[str] = frozenset()
    session_id: str | None = None
    saved_turns: tuple[dict, ...] = ()
    history_blocked: bool = False

    def _messages(self, question: str, passages: list[dict], model_id: GeminiModel) -> list[dict[str, str]]:
        """Verify current policy and document ACL, then produce a minimal outbound payload."""
        use_history = public_question_kind(question, has_history=bool(self.history)) == "followup"
        dependencies = (self.history_dependencies if use_history else frozenset()) | source_ids(passages)
        with db_readonly() as conn:
            policy = load_policy(conn)
            status = gemini_status(policy, model_id=model_id)
            if status != "ready":
                raise CloudPolicyError(cloud_account_error(status), reason=status)
            account = load_account_ai(conn, self.reader)
            status = account_gemini_status(policy, account)
            if status != "ready":
                raise CloudPolicyError(cloud_account_error(status), reason=status)
            if self.session_id and not LocalAuthRepository(conn).active_session(
                self.reader, self.session_id, allow_demo=allow_demo(),
            ):
                raise CloudPolicyError("Phiên đăng nhập đã hết hiệu lực.")
            if not self.cloud_eligible:
                if self.history_blocked:
                    raise CloudPolicyError(
                        "Lịch sử này cần xử lý nội bộ. Chọn Qwen hoặc mở hội thoại mới cho câu hỏi công khai.",
                        reason="history_ineligible",
                    )
                raise CloudPolicyError(
                    "Gemini không thể dùng tệp riêng, lịch sử chưa xác minh hoặc nguồn truy xuất bị lỗi.",
                    reason="context_ineligible",
                )
            if policy.gemini_model != self.policy.gemini_model:
                raise CloudPolicyError("Cấu hình Gemini đã đổi. Vui lòng gửi lại câu hỏi.")
            if self.mode == "auto" and not policy.gemini_accepted:
                raise CloudPolicyError("Gemini chưa được nghiệm thu cho chế độ Tự động.")
            if not policy.user_selection and self.mode != policy.default_mode:
                raise CloudPolicyError("Quản trị viên đã khóa lựa chọn mô hình.")
            if set(filter_authorized_sources(conn, self.reader, dependencies)) != dependencies:
                raise CloudPolicyError(ACCESS_CHANGED)
            if dependencies:
                acl = vinhgpt_source_acl_table
                published = conn.execute(select(acl.c.source_id).where(
                    acl.c.source_id.in_([UUID(sid) for sid in dependencies]), acl.c.in_library,
                    acl.c.access_level == "public",
                )).scalars()
                if {str(sid) for sid in published} != dependencies:
                    raise CloudPolicyError("Nguồn hạn chế chỉ được xử lý nội bộ.")
                from docsgpt.llm.university_source_approval import version_passage_hashes

                approved = version_passage_hashes(conn, dependencies)
                if approved:
                    policy = policy.model_copy(update={
                        "approved_passage_hashes": list(approved | set(policy.approved_passage_hashes)),
                    })
        return cloud_messages(policy, question, passages, self.history if use_history else (),
                              public_questions_allowed=True, saved_turns=self.saved_turns if use_history else ())

    def gemini_events(self, agent: Any, question: str) -> Iterator[dict]:
        """Stream Gemini, or return without emitting anything so Auto can run Qwen once."""
        if self.mode == "qwen" or (self.mode == "auto" and not self.policy.gemini_accepted):
            if self.mode == "auto":
                logger.info("University Auto request=%s cloud=skipped reason=not_accepted", getattr(agent, "request_id", None))
            return
        passages = agent.retrieved_docs
        started = False
        reply = []
        try:
            from docsgpt.llm.university_gemini import UniversityGemini, UniversityGeminiFailure

            primary = self.policy.gemini_model
            if primary != GEMINI_PRIMARY:
                attempts = (primary, primary, primary)
            elif _gemini_in_cooldown(HYDROGEN_COOLDOWN_KEY):
                logger.info("University Gemini Hydrogen cooldown active")
                attempts = (GEMINI_FALLBACK,)
            else:
                attempts = (primary, primary, GEMINI_FALLBACK)
            for index, model_id in enumerate(attempts):
                def check() -> list[dict[str, str]]:
                    return self._messages(question, passages, model_id)

                messages = check()
                rate_limit_key = f"vinhgpt:gemini:{model_id}:429"
                if _gemini_in_cooldown(rate_limit_key):
                    raise UniversityGeminiFailure(429)
                try:
                    # Leave time for two recovery attempts before the Web client's idle deadline.
                    transport = UniversityGemini(
                        model_id, check, agent.decoded_token, agent.request_id, initial_wait_s=20 if index == 0 else 10,
                    )
                    if model_id != primary:
                        transport._token_usage_source = "fallback"
                    next_check = monotonic() + 1
                    prefix = ""
                    with closing(transport.client), closing(transport.answer(messages)) as parts:
                        for part in parts:
                            if monotonic() >= next_check:
                                check()
                                next_check = monotonic() + 1
                            if not started:
                                prefix += part
                                if not re.sub(r"\[\s*\d*\s*]?(?=\s|$)", "", prefix).strip():
                                    continue
                                part = prefix
                                started = True
                                yield {"metadata": {"answer_origin": {"provider": "gemini", "model": transport.model_id}}}
                            reply.append(part)
                            if not passages:
                                yield {"answer": part}
                        if not started:
                            raise UniversityGeminiFailure(502)
                        if transport._last_finish_reason == "length":
                            yield error_event("output_truncated", "Gemini đã đạt giới hạn đầu ra. Hãy thu hẹp câu hỏi.")
                            return
                        answer = "".join(reply)
                        if passages:
                            check()
                            verified = grounded_quantities(answer, passages)
                            if verified is None:
                                verified = self._retry_grounded_reply(agent, model_id, check, passages)
                            if verified is None:
                                yield {"answer": INSUFFICIENT_EVIDENCE}
                                yield {"sources": []}
                                return
                            check()
                            answer = verified
                            yield {"answer": answer}
                        yield {"metadata": {"vinhgpt_cloud_history_proof": cloud_history_proof(
                            question, answer, transport.model_id, passages,
                        )}}
                        yield {"sources": passages}
                    return
                except (UniversityGeminiFailure, TimeoutError) as error:
                    code = getattr(error, "code", None)
                    logger.info("University Gemini attempt failed model=%s code=%s", model_id, code or "transport")
                    if code == 429:
                        _cool_down_gemini(rate_limit_key, error.retry_after, rate_limit=True)
                    if model_id == GEMINI_PRIMARY and code == 503 and (index > 0 or started):
                        _cool_down_gemini(HYDROGEN_COOLDOWN_KEY, HYDROGEN_COOLDOWN_SECONDS)
                    temporary = isinstance(error, TimeoutError) or code in {0, 500, 502, 503, 504}
                    if started or not temporary or is_budget_exhausted(error) or index == len(attempts) - 1:
                        raise
                    if code == 503:
                        sleep(0.75 * (2 ** index))
        except CloudPolicyError as error:
            logger.info("University routing request=%s mode=%s cloud=denied reason=%s",
                        getattr(agent, "request_id", None), self.mode, error.reason)
            if started or self.mode != "auto" or not self.policy.qwen_enabled:
                yield error_event("gemini_policy", str(error))
            else:
                agent.university_fallback = "local_context"
        except Exception as error:
            if is_budget_exhausted(error):
                raise
            code = getattr(error, "code", None)
            if (started or code == 422 or self.mode != "auto"
                    or not self.policy.auto_fallback_to_qwen or not self.policy.qwen_enabled):
                yield error_event("gemini_unavailable", {
                    401: "Xác thực Gemini thất bại.", 403: "Dự án Gemini chưa có quyền gọi mô hình.",
                    404: "Mô hình Gemini chưa khả dụng cho dự án.", 429: "Gemini đã đạt giới hạn sử dụng.",
                    422: "Gemini đã dừng phản hồi do giới hạn nội dung.",
                }.get(code, "Gemini tạm thời không khả dụng hoặc đã quá thời gian chờ."))
            else:
                agent.university_fallback = "provider_unavailable"
            logger.info("University routing request=%s mode=%s cloud=failed code=%s error_type=%s started=%s",
                        getattr(agent, "request_id", None), self.mode, code, type(error).__name__, started)

    @staticmethod
    def _retry_grounded_reply(
        agent: Any,
        model_id: GeminiModel,
        check: Callable[[], list[dict[str, str]]],
        passages: list[dict],
    ) -> str | None:
        """Try one extraction-only reply from a freshly authorized payload."""
        from docsgpt.llm.university_gemini import UniversityGemini, UniversityGeminiFailure

        messages = check()
        if sum(len(message["content"]) for message in messages) + len(GROUNDED_RETRY) > MAX_CLOUD_CHARS:
            return None

        def checked_extraction() -> list[dict[str, str]]:
            current = check()
            return [{**current[0], "content": current[0]["content"] + GROUNDED_RETRY}, *current[1:]]

        retry = UniversityGemini(model_id, checked_extraction, agent.decoded_token, agent.request_id, initial_wait_s=8)
        try:
            next_check = monotonic() + 1
            fragments = []
            with closing(retry.client), closing(retry.answer(checked_extraction())) as parts:
                for part in parts:
                    if monotonic() >= next_check:
                        check()
                        next_check = monotonic() + 1
                    fragments.append(part)
        except (UniversityGeminiFailure, TimeoutError) as error:
            if is_budget_exhausted(error):
                raise
            if getattr(error, "code", None) == 429:
                _cool_down_gemini(f"vinhgpt:gemini:{model_id}:429", error.retry_after, rate_limit=True)
            return None
        answer = "".join(fragments)
        return grounded_quantities(answer, passages) if answer.strip() and retry._last_finish_reason == "stop" else None


def error_event(code: str, message: str) -> dict[str, Any]:
    """Return a localized terminal error consumable by the shared SSE pipeline."""
    return {"type": "error", "user_facing": True, "code": code, "error": message}
