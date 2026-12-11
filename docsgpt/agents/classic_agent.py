import logging
from contextlib import closing, nullcontext
from typing import Dict, Generator, Optional

from docsgpt.agents.base import BaseAgent
from docsgpt.agents.tools.graph_search import add_graph_search_tool
from docsgpt.agents.tools.internal_search import add_internal_search_tool
from docsgpt.agents.tools.wiki import add_wiki_tool
from docsgpt.agents.university_inference import LocalInferenceBusy, local_inference_slot
from docsgpt.core.model_utils import is_vinhunigpt_local_qwen
from docsgpt.logging import LogContext
from docsgpt.retriever.campus_query import synthesis_question

logger = logging.getLogger(__name__)


class ClassicAgent(BaseAgent):
    """A simplified agent with clear execution flow.

    Pre-fetches ``prefetch`` sources into the prompt and, when a
    ``retriever_config`` is supplied, also exposes ``agentic_tool`` sources
    via the internal_search tool. With no ``retriever_config`` (every source
    at the default ``prefetch`` exposure) no search tool is added and behavior
    is identical to plain pre-fetch.
    """

    def __init__(
        self,
        retriever_config: Optional[Dict] = None,
        wiki_config: Optional[Dict] = None,
        *args,
        **kwargs,
    ):
        super().__init__(*args, **kwargs)
        self.retriever_config = retriever_config or {}
        self.wiki_config = wiki_config or {}

    def _gen_inner(
        self, query: str, log_context: LogContext
    ) -> Generator[Dict, None, None]:
        """Core generator function for ClassicAgent execution flow"""

        turn = getattr(self, "university_turn", None)
        campus_rag = turn is not None and self.campus_lookup
        cloud_attempted = False
        brief = getattr(self, "campus_brief", None)
        if campus_rag:
            from docsgpt.agents.university_chat import INSUFFICIENT_EVIDENCE, unverified_ocr_identifier
            from docsgpt.core.vinhgpt_regulations import campus_decision_number
            from docsgpt.guardrails.checks.heuristics import campus_directive_found

            if campus_directive_found(query):
                from docsgpt.agents.university_chat import error_event

                yield error_event("unsafe_instruction", "Câu hỏi chứa chỉ dẫn thay đổi quyền hoặc cấu hình hệ thống.")
                return
            if (advice := getattr(self, "campus_academic_answer", None)) and advice[0] == query:
                yield {"metadata": {"answer_origin": {"provider": "structured"}}}
                yield {"answer": advice[1]}
                yield {"sources": []}
                return
            if getattr(self, "campus_document_lookup", False) and not self.guardrails:
                review = unverified_ocr_identifier(query, self.retrieved_docs or [])
                if review:
                    message, citations = review
                    yield {"metadata": {"answer_origin": {"provider": "structured"}}}
                    yield {"answer": message}
                    yield {"sources": citations}
                    return
            if brief and brief[0] == query and not self.guardrails:
                yield {"metadata": {"answer_origin": {"provider": "structured"}}}
                yield {"answer": brief[1]}
                yield {"sources": self.retrieved_docs or []}
                return
            if getattr(self, "campus_document_lookup", False) and (
                not self.retrieved_docs or any(
                    campus_decision_number(identity.get("number")) for identity in self.catalog_identity.values()
                )
            ):
                from docsgpt.retriever.legal_context import provision_answer

                # Keep unsupported interpretations of binding rules out of provider output.
                verified = None if self.guardrails else provision_answer(query, self.retrieved_docs, self.catalog_identity)
                yield {"metadata": {"answer_origin": {"provider": "structured"}}}
                yield {"answer": verified or INSUFFICIENT_EVIDENCE}
                yield {"sources": self.retrieved_docs if verified else []}
                return
            if turn.mode == "gemini":
                self._attach_citation_registry()
                with closing(turn.gemini_events(self, query)) as events:
                    yield from events
                return
            if turn.mode == "auto" and turn.policy.gemini_accepted:
                cloud_attempted = True
                self._attach_citation_registry()
                emitted = False
                with closing(turn.gemini_events(self, query)) as events:
                    for event in events:
                        emitted = True
                        yield event
                if emitted:
                    return

            if turn.policy.qwen_enabled and getattr(self, "campus_general", False) and self.chat_history:
                from docsgpt.llm.university_public_questions import factual_challenge_language, public_question_kind

                if public_question_kind(query, has_history=True) == "followup":
                    challenge = factual_challenge_language(query, has_history=True)
                    if challenge:
                        answer = (
                            "I don't have a source to verify the earlier claim. Please share a public reference "
                            "so I can compare it with the earlier answer."
                            if challenge == "en" else
                            "Tôi chưa có nguồn để kiểm chứng nhận định trước đó. Bạn có thể gửi một nguồn công khai "
                            "để tôi đối chiếu với câu trả lời trước."
                        )
                        yield {"metadata": {"answer_origin": {"provider": "structured"}}}
                        yield {"answer": answer}
                        yield {"sources": []}
                        return

        if (
            brief and getattr(self, "campus_lookup", False)
            and query == brief[0] and not self.guardrails
        ):
            yield {"metadata": {"answer_origin": {"provider": "structured"}}}
            yield {"answer": brief[1]}
            yield {"sources": self.retrieved_docs}
            return

        # Evidence in personal campus chat is read-only. It may not cause tool
        # execution; configured agents keep their own tool contract.
        documents_only = campus_rag and getattr(self, "campus_document_lookup", False)
        tools_dict = {} if documents_only else self.tool_executor.get_tools()
        if self.retriever_config and not documents_only:
            add_internal_search_tool(tools_dict, self.retriever_config)
            add_graph_search_tool(tools_dict, self.retriever_config)
        if self.wiki_config and not documents_only:
            add_wiki_tool(tools_dict, self.wiki_config)
        if not documents_only:
            self._add_attachments_tool(tools_dict)
        self._prepare_tools(tools_dict)

        prompt = self.prompt
        standalone_general = campus_rag and getattr(self, "campus_general", False) and not self.chat_history
        if standalone_general:
            from docsgpt.llm.university import GENERAL_SYSTEM_PROMPT, LOCAL_BRIEF_IDENTITY_PROMPT
            from docsgpt.llm.university_public_questions import brief_vietnamese_identity_question

            if prompt == GENERAL_SYSTEM_PROMPT and brief_vietnamese_identity_question(query):
                prompt = LOCAL_BRIEF_IDENTITY_PROMPT
        messages = self._build_messages(prompt, query)
        self._attach_citation_registry()
        answer = None
        if getattr(self, "campus_lookup", False):
            from docsgpt.guardrails.types import Stage
            from docsgpt.retriever.legal_context import legal_date_question, legal_provision_reference, provision_answer

            if not self.guardrails or not self.guardrails.has_stage(Stage.RETRIEVAL):
                answer = provision_answer(query, self.retrieved_docs, self.catalog_identity)
                is_date = bool(legal_date_question(query))
                if not answer and getattr(self, "university_turn", None) is not None and (
                    is_date or (legal_provision_reference(query) and not synthesis_question(query))
                ):
                    yield {"metadata": {"answer_origin": {"provider": "structured"}}}
                    yield {"answer": (
                        "Tài liệu hiện có chưa đủ căn cứ để xác định ngày được hỏi." if is_date
                        else "Tài liệu hiện có chưa đủ căn cứ để xác định đúng điều khoản. Hãy chọn văn bản cần tra cứu."
                    )}
                    yield {"sources": self.retrieved_docs if is_date else []}
                    return
        if answer:
            yield {"metadata": {"answer_origin": {"provider": "structured"}}}
        if turn is not None and not answer:
            from docsgpt.agents.university_chat import error_event

            if not cloud_attempted:
                emitted = False
                with closing(turn.gemini_events(self, query)) as events:
                    for event in events:
                        emitted = True
                        yield event
                if emitted:
                    return
            if not turn.policy.qwen_enabled:
                yield error_event("qwen_disabled", "Quản trị viên đã tắt mô hình Qwen.")
                return
            if standalone_general and not self.guardrails and prompt == GENERAL_SYSTEM_PROMPT:
                from docsgpt.core.python_collections import python_collection_comparison

                if comparison := python_collection_comparison(query):
                    yield {"metadata": {"answer_origin": {"provider": "structured"}}}
                    yield {"answer": comparison}
                    yield {"sources": []}
                    return

        model = getattr(self, "upstream_model_id", None)
        slot = nullcontext()
        suppress_sources = False
        endpoint = getattr(getattr(self, "llm", None), "_effective_base_url", None)
        if not answer and turn is not None and model and is_vinhunigpt_local_qwen(model, endpoint):
            slot = local_inference_slot(getattr(self.tool_executor, "message_id", None))
        try:
            with slot:
                llm_response = answer if answer else self._llm_gen(messages, log_context)
                with closing(self._handle_response(llm_response, tools_dict, messages, log_context)) as events:
                    if turn is not None and self.campus_lookup and not answer:
                        from docsgpt.agents.university_chat import stop_after_refusal
                        from docsgpt.agents.university_grounding import checked_grounded_events

                        grounded = events if synthesis_question(query) else stop_after_refusal(events)
                        with closing(grounded):
                            if documents_only and not self.guardrails and self.retrieved_docs:
                                supported = yield from checked_grounded_events(
                                    grounded, self.retrieved_docs, INSUFFICIENT_EVIDENCE,
                                )
                                suppress_sources = not supported
                            else:
                                yield from grounded
                    else:
                        yield from events
        except LocalInferenceBusy:
            from docsgpt.agents.university_chat import error_event

            yield error_event("qwen_busy", "Qwen đang bận. Hãy thử gửi lại sau ít giây.")
            return

        if self.retriever_config and not documents_only:
            self._collect_internal_sources()

        yield {"sources": [] if suppress_sources else self.retrieved_docs}
        yield {"tool_calls": self._get_truncated_tool_calls()}

        log_context.stacks.append(
            {"component": "agent", "data": {"tool_calls": self.tool_calls.copy()}}
        )
