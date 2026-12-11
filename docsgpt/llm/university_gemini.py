"""Gemini transport for approved university chat payloads."""

from collections.abc import Callable, Iterator
from contextlib import closing
from math import ceil
import re
from typing import Any

from google.genai import errors, types

from docsgpt.core.settings import settings
from docsgpt.core.transport_errors import RETRYABLE_TRANSPORT_ERRORS
from docsgpt.llm.base import StreamDeadlines
from docsgpt.llm.google_ai import GoogleLLM
from docsgpt.llm.university import GEMINI_PRIMARY, MAX_OUTPUT_TOKENS, CloudPolicyError


HTTP_OPTIONS = {"timeout": 30000, "retry_options": {"attempts": 1},
                "client_args": {"trust_env": False}, "async_client_args": {"trust_env": False}}
DEFAULT_RATE_LIMIT_SECONDS = 30
MAX_RATE_LIMIT_SECONDS = 300


class UniversityGeminiFailure(RuntimeError):
    """Keep provider bodies out of errors, traces and logs."""

    def __init__(self, code: int, *, retry_after: int = DEFAULT_RATE_LIMIT_SECONDS) -> None:
        self.code = code
        self.retry_after = retry_after
        super().__init__(f"Gemini HTTP {code}")


def _rate_limit_backoff(error: errors.APIError) -> int:
    """Read numeric Retry-After and Google RetryInfo without retaining the response body."""
    response = getattr(error, "response", None)
    header = getattr(response, "headers", {}).get("Retry-After", "")
    delays = [int(header)] if re.fullmatch(r"[0-9]{1,9}", header) else []
    body = error.details
    if isinstance(body, dict):
        body = body.get("error", body)
    details = body.get("details") if isinstance(body, dict) else None
    if isinstance(details, list):
        for item in details:
            if not isinstance(item, dict) or item.get("@type") != "type.googleapis.com/google.rpc.RetryInfo":
                continue
            delay = item.get("retryDelay")
            if isinstance(delay, str) and re.fullmatch(r"[0-9]{1,9}(?:\.[0-9]{1,9})?s", delay):
                delays.append(ceil(float(delay[:-1])))
    return min(MAX_RATE_LIMIT_SECONDS, max(1, max(delays, default=DEFAULT_RATE_LIMIT_SECONDS)))


class UniversityGemini(GoogleLLM):
    """Use the shared Google adapter with a single approved text payload and no implicit fallback."""

    def __init__(self, model: str, check: Callable[[], list[dict[str, str]]],
                 token: dict[str, Any] | None = None, request_id: str | None = None,
                 *, initial_wait_s: float = 20) -> None:
        super().__init__(api_key=settings.GOOGLE_API_KEY, decoded_token=token, model_id=model,
                         http_options=HTTP_OPTIONS)
        self._check = check
        self._canonical_model_id = model
        self._provider_plugin = "google"
        self._request_id = request_id
        self._initial_wait_s = initial_wait_s
        self.stateless = True

    def _stream_deadlines(self) -> StreamDeadlines:
        """Limit time to first answer per attempt, including reasoning-only chunks."""
        limits = super()._stream_deadlines()
        return StreamDeadlines(
            first_token=min(limits.first_token, self._initial_wait_s),
            stall=min(limits.stall, 30),
            answer=min(limits.answer or self._initial_wait_s, self._initial_wait_s),
        )

    @property
    def fallback_llm(self) -> None:
        """Leave fallback to the university router, which knows whether text already streamed."""
        return None

    def _before_stream_request(self, model, messages, tools, formatting, response_schema) -> None:
        """Recheck the current database policy and ACL on every dispatch, including retries."""
        if model != self.model_id or tools or formatting != "openai" or response_schema or messages != self._check():
            raise CloudPolicyError("Nội dung chưa được phép gửi đến Gemini.")

    def _raw_gen(self, *args: Any, **kwargs: Any) -> None:
        """Reject dispatch through the unrestricted synchronous method."""
        raise CloudPolicyError("Chỉ hỗ trợ luồng chat Gemini đã được phê duyệt.")

    def _raw_gen_stream(self, *args: Any, **kwargs: Any) -> Iterator[Any]:
        """Normalize provider failures for the campus retry budget without retaining error bodies."""
        try:
            yield from super()._raw_gen_stream(*args, **kwargs)
            if self._last_finish_reason == "blocked":
                raise UniversityGeminiFailure(422)
            if self._last_finish_reason not in {"stop", "length"}:
                raise UniversityGeminiFailure(502)
        except errors.APIError as error:
            if error.code == 429:
                raise UniversityGeminiFailure(error.code, retry_after=_rate_limit_backoff(error)) from None
            raise UniversityGeminiFailure(error.code) from None
        except RETRYABLE_TRANSPORT_ERRORS:
            # The campus router owns the retry budget across all cloud models.
            raise UniversityGeminiFailure(0) from None

    def _note_finish_reason(self, candidate: types.Candidate) -> None:
        """Require a normal Gemini terminal reason before acknowledging a complete answer."""
        finish = candidate.finish_reason
        name = str(getattr(finish, "name", finish) or "")
        if name not in {"", "FINISH_REASON_UNSPECIFIED"}:
            self._last_finish_reason = {"STOP": "stop", "MAX_TOKENS": "length"}.get(name, "blocked")

    def _upload_file_to_google(self, attachment: Any) -> None:
        """Reject uploads even if a caller accidentally supplies an attachment."""
        raise CloudPolicyError("Tệp chỉ được xử lý nội bộ.")

    def _apply_output_token_cap(self, config: types.GenerateContentConfig, kwargs: dict) -> None:
        """Apply the campus pilot output cap and keep reasoning out of the streamed response."""
        config.max_output_tokens = MAX_OUTPUT_TOKENS
        config.thinking_config = types.ThinkingConfig(include_thoughts=False)
        if self.model_id == GEMINI_PRIMARY:
            config.thinking_config.thinking_level = types.ThinkingLevel.LOW

    def answer(self, messages: list[dict[str, str]]) -> Iterator[str]:
        """Yield text only, using the normal stream deadlines and cancellation handling."""
        # An explicitly empty tool list bypasses the shared stream cache and sends no tools.
        with closing(self.gen_stream(model=self.model_id, messages=messages, tools=[])) as parts:
            for part in parts:
                if isinstance(part, str) and part:
                    yield part
