from hashlib import sha256
from contextlib import closing, contextmanager
import json
from types import SimpleNamespace
from unittest.mock import Mock

import httpx
import pytest

from docsgpt.core.settings import settings
from docsgpt.llm.university import (
    CloudPolicyError, UniversityAccountAI, UniversityLLMPolicy, UniversityUserAIUpdate,
    account_gemini_status, choose_mode, cloud_messages, passage_digest,
)


def cloud_account_policy(**changes):
    return UniversityLLMPolicy(**{
        "gemini_enabled": True, "access_mode": "self_service", "gemini_roles": ["student"], **changes,
    })


@pytest.mark.parametrize("retry_reply, verified", [
    ("Tài liệu ghi tủ xanh, ngăn số 8 [1].", True),
    ("Tủ xanh có 8 ngăn [1].", False),
])
def test_gemini_retries_unsupported_counts_without_exporting_rejected_text(monkeypatch, retry_reply, verified):
    from docsgpt.agents import university_chat
    from docsgpt.llm import university_gemini

    policy = cloud_account_policy(gemini_model="gemini-3.5-flash-lite")
    messages = [{"role": "system", "content": "Answer from the authorized source."},
                {"role": "user", "content": "Location? [1] Tủ xanh, ngăn số 8."}]
    original_reply = "Tủ xanh có 8 ngăn [1]."
    payloads = []

    def transport(model, authorize, *args, **kwargs):
        reply = original_reply if not payloads else retry_reply

        def answer(payload):
            assert payload == authorize()
            payloads.append(payload)
            yield reply

        return SimpleNamespace(model_id=model, answer=answer, client=Mock(), _last_finish_reason="stop")

    monkeypatch.setattr(university_gemini, "UniversityGemini", transport)
    monkeypatch.setattr(university_chat.UniversityTurn, "_messages", lambda *_: messages)
    monkeypatch.setattr(university_chat, "_gemini_in_cooldown", lambda _: False)
    passages = [{"source_id": "approved", "text": "Tủ xanh, ngăn số 8."}]
    agent = SimpleNamespace(decoded_token={}, request_id="qa", retrieved_docs=passages)
    events = list(university_chat.UniversityTurn("gemini", policy, "reader", True).gemini_events(agent, "Location?"))

    assert len(payloads) == 2
    assert payloads[1][1:] == messages[1:]
    assert original_reply not in json.dumps(payloads[1], ensure_ascii=False)
    assert [event["answer"] for event in events if "answer" in event] == [
        retry_reply if verified else university_chat.INSUFFICIENT_EVIDENCE,
    ]
    assert any("vinhgpt_cloud_history_proof" in event.get("metadata", {}) for event in events) is verified


@pytest.mark.parametrize(("changes", "account", "status"), [
    ({}, {"role": "student", "gemini_opt_in": True}, "ready"),
    ({}, {"role": "student"}, "optedOut"),
    ({"egress_mode": "locked"}, {"role": "student", "gemini_opt_in": True}, "adminLocked"),
    ({"access_mode": "locked"}, {"role": "student", "gemini_opt_in": True}, "adminLocked"),
    ({}, {"role": "staff", "gemini_opt_in": True, "access": "granted"}, "roleDisabled"),
    ({}, {"role": "student", "gemini_opt_in": True, "access": "revoked"}, "accessRevoked"),
    ({"access_mode": "admin_approval"}, {"role": "student", "access": "pending"}, "approvalPending"),
    ({"access_mode": "admin_approval"}, {"role": "student", "access": "denied"}, "accessDenied"),
    ({"access_mode": "admin_approval"}, {"role": "student"}, "approvalRequired"),
    ({"access_mode": "admin_approval", "egress_mode": "always_on"},
     {"role": "student", "gemini_opt_in": True, "access": "granted"}, "ready"),
])
def test_account_gate(changes, account, status):
    assert account_gemini_status(cloud_account_policy(**changes), UniversityAccountAI(**account)) == status


def test_client_cannot_update_its_grant_or_sneak_in_a_string_switch():
    from pydantic import ValidationError

    for changes in [{"access": "granted"}, {"gemini_opt_in": "true"}, {"gemini_opt_in": None}]:
        with pytest.raises(ValidationError):
            UniversityUserAIUpdate.model_validate(changes)
    account = UniversityAccountAI(role="student", default_mode="gemini")
    assert choose_mode(cloud_account_policy(), None, account=account, gemini_ready=False) == "auto"
    assert choose_mode(cloud_account_policy(), None, account=account) == "gemini"


def test_only_exact_question_and_passage_can_leave_the_server():
    question = "Tóm tắt quy định mẫu."
    passage = {"source_id": "published-id", "text": "Căn cứ mẫu.", "title": "PRIVATE METADATA"}
    policy = UniversityLLMPolicy(
        approved_question_hashes=[sha256(question.encode()).hexdigest()],
        approved_passage_hashes=[passage_digest(passage)],
    )
    messages = cloud_messages(policy, question, [passage])
    assert "Căn cứ mẫu." in messages[-1]["content"]
    assert "PRIVATE METADATA" not in str(messages)
    for unsafe_question, unsafe_docs in [
        (question + " PRIVATE", [passage]),
        (question, [dict(passage, source_id="another-id")]),
        (question, [dict(passage, text="PRIVATE")]),
        (question, [passage, {"text": "PRIVATE", "source_id": "unclassified"}]),
    ]:
        with pytest.raises(CloudPolicyError):
            cloud_messages(policy, unsafe_question, unsafe_docs)


def test_publication_and_client_selection_do_not_approve_egress():
    with pytest.raises(CloudPolicyError):
        cloud_messages(UniversityLLMPolicy(), "Hello", [{"text": "public", "public": True}])


def test_public_questions_require_administrative_scope_and_exact_source_approval():
    public = UniversityLLMPolicy(public_questions_enabled=True)
    for question in ("Giải thích quang hợp bằng ví dụ đơn giản.", "How does the water cycle work?"):
        with pytest.raises(CloudPolicyError):
            cloud_messages(public, question, [])
        assert cloud_messages(public, question, [], public_questions_allowed=True)[-1]["content"] == question
    question = "Theo tài liệu, thư viện mở cửa lúc nào?"
    passage = {"source_id": "public-test", "text": "Thư viện thử nghiệm mở cửa lúc 08:00."}
    with pytest.raises(CloudPolicyError):
        cloud_messages(public, question, [passage], public_questions_allowed=True)
    approved = public.model_copy(update={"approved_passage_hashes": [passage_digest(passage)]})
    assert "[1]" in cloud_messages(approved, question, [passage], public_questions_allowed=True)[-1]["content"]
    for question in ("How does the water cycle work? Contact me at qa@example.invalid.",
                     "Thư viện theo hồ sơ của Nguyễn An mở cửa lúc nào?", "Explain gravity at 0901234567."):
        with pytest.raises(CloudPolicyError):
            cloud_messages(approved, question, [], public_questions_allowed=True)


def test_public_followup_requires_cloud_proof_or_exact_history_approval():
    from docsgpt.llm.university import GEMINI_FALLBACK, cloud_history_proof

    prompt, answer = "Quang hợp là gì?", "Cây dùng ánh sáng để tạo chất hữu cơ."
    followup = "Bạn có thể giải thích thêm bằng một ví dụ không?"
    policy = UniversityLLMPolicy(public_questions_enabled=True)
    metadata = {"answer_origin": {"provider": "gemini", "model": GEMINI_FALLBACK}}
    history = [(prompt, answer)]
    kwargs = {"public_questions_allowed": True, "saved_turns": [{"metadata": metadata}]}
    with pytest.raises(CloudPolicyError):
        cloud_messages(policy, followup, [], history, **kwargs)
    metadata["vinhgpt_cloud_history_proof"] = cloud_history_proof(prompt, answer, GEMINI_FALLBACK, [])
    messages = cloud_messages(policy, followup, [], history, **kwargs)
    assert messages[-2] == {"role": "assistant", "content": answer}
    with pytest.raises(CloudPolicyError):
        cloud_messages(policy, followup, [], [(prompt, answer + " edited")], **kwargs)


def test_mode_validation_and_locked_selection():
    policy = UniversityLLMPolicy(default_mode="qwen", user_selection=False)
    assert choose_mode(policy, None) == "qwen"
    assert choose_mode(policy, "qwen") == "qwen"
    for mode in ("gemini", "auto", {}, "http://example.org"):
        with pytest.raises(CloudPolicyError):
            choose_mode(policy, mode)


@pytest.mark.parametrize("model", ["gemini-4-hydrogen", "gemini-3.5-flash-lite"])
def test_gemini_wire_payload_and_policy_recheck(monkeypatch, model):
    from docsgpt.llm import university_gemini

    requests = []
    question = "Câu hỏi thử nghiệm công khai."
    approved = cloud_messages(UniversityLLMPolicy(
        approved_question_hashes=[sha256(question.encode()).hexdigest()],
    ), question, [])

    def http_handler(request):
        requests.append(request)
        return httpx.Response(200, headers={"content-type": "text/event-stream"}, text=(
            'data: {"candidates":[{"content":{"role":"model","parts":[{"text":"Được."}]},'
            '"finishReason":"STOP"}]}\n\n'
        ))

    mocked_options = university_gemini.HTTP_OPTIONS | {
        "client_args": {"trust_env": False, "transport": httpx.MockTransport(http_handler)},
    }
    monkeypatch.setattr(university_gemini, "HTTP_OPTIONS", mocked_options)
    monkeypatch.setattr(settings, "GOOGLE_API_KEY", "test-only")
    check = Mock(return_value=approved)
    llm = university_gemini.UniversityGemini(model, check)
    with closing(llm.client):
        assert list(llm.answer(approved)) == ["Được."]
        assert check.call_count == 1
        request, = requests
        assert request.url.host == "generativelanguage.googleapis.com"
        assert request.url.path.endswith(f"/models/{model}:streamGenerateContent")
        assert question in json.dumps(json.loads(request.content), ensure_ascii=False)
        assert "tools" not in json.loads(request.content)
        config = json.loads(request.content)["generationConfig"]
        assert config["maxOutputTokens"] == 1024
        thinking = config.get("thinkingConfig", {})
        thinking_level = thinking.get("thinkingLevel", thinking.get("thinking_level"))
        assert thinking_level == ("LOW" if model == "gemini-4-hydrogen" else None)
        check.side_effect = CloudPolicyError("revoked")
        with pytest.raises(CloudPolicyError):
            list(llm.answer(approved))
        assert len(requests) == 1


@pytest.mark.parametrize(("mode", "fallback", "partial", "expected"), [
    ("gemini", True, False, ["error"]),
    ("auto", True, False, []),
    ("auto", False, False, ["error"]),
    ("auto", True, True, ["metadata", "answer", "error"]),
])
def test_router_falls_back_only_before_any_answer(monkeypatch, mode, fallback, partial, expected):
    from docsgpt.agents.university_chat import UniversityTurn
    from docsgpt.llm import university_gemini

    policy = UniversityLLMPolicy(gemini_accepted=True, auto_fallback_to_qwen=fallback)
    monkeypatch.setattr(UniversityTurn, "_messages", lambda *args: [])
    client = Mock()

    def parts(_):
        if partial:
            yield "Một phần."
        raise ValueError("generic failure")

    monkeypatch.setattr(university_gemini, "UniversityGemini", lambda *args, initial_wait_s: SimpleNamespace(
        model_id=policy.gemini_model, client=client, answer=parts, initial_wait_s=initial_wait_s,
    ))
    agent = SimpleNamespace(retrieved_docs=[], decoded_token={}, request_id="test")
    events = list(UniversityTurn(mode, policy, "reader", True).gemini_events(agent, "question"))
    assert [event.get("type") or next(iter(event)) for event in events] == expected
    client.close.assert_called_once()


@pytest.mark.parametrize("role", ["student", "staff", "admin"])
@pytest.mark.parametrize("mode", ["gemini", "auto"])
@pytest.mark.parametrize("disabled", ["globally", "for_role"])
def test_cloud_switch_blocks_provider_requests_for_every_role(monkeypatch, role, mode, disabled):
    from docsgpt.agents import university_chat
    from docsgpt.llm import university_gemini

    @contextmanager
    def database():
        yield None

    factory = Mock()
    policy = cloud_account_policy(
        gemini_accepted=True,
        gemini_enabled=disabled != "globally",
        gemini_roles=[name for name in ("student", "staff", "admin") if disabled == "globally" or name != role],
    )
    monkeypatch.setattr(university_chat, "db_readonly", database)
    monkeypatch.setattr(university_chat, "load_policy", lambda _: policy)
    monkeypatch.setattr(university_chat, "load_account_ai", lambda *_: UniversityAccountAI(
        role=role, gemini_opt_in=True, access="granted",
    ))
    monkeypatch.setattr(university_chat, "gemini_status", lambda *args, **kwargs: "ready")
    monkeypatch.setattr(university_gemini, "UniversityGemini", factory)
    agent = SimpleNamespace(retrieved_docs=[], decoded_token={})
    events = list(university_chat.UniversityTurn(mode, policy, "qa", True).gemini_events(agent, "Thủ đô Pháp là gì?"))
    if mode == "gemini":
        assert any(event.get("type") == "error" for event in events)
    else:
        assert not events
    factory.assert_not_called()


def test_cloud_policy_blocks_before_client_construction(monkeypatch):
    from docsgpt.agents import university_chat
    from docsgpt.llm import university_gemini

    @contextmanager
    def database():
        yield None

    factory = Mock()
    policy = cloud_account_policy(gemini_accepted=True)
    monkeypatch.setattr(university_chat, "db_readonly", database)
    monkeypatch.setattr(university_chat, "load_policy", lambda _: policy)
    monkeypatch.setattr(university_chat, "load_account_ai", lambda *_: UniversityAccountAI(role="student", gemini_opt_in=True))
    monkeypatch.setattr(university_chat, "gemini_status", lambda *args, **kwargs: "ready")
    monkeypatch.setattr(university_chat, "filter_authorized_sources", lambda *args: [])
    monkeypatch.setattr(university_gemini, "UniversityGemini", factory)
    agent = SimpleNamespace(retrieved_docs=[{"source_id": "restricted", "text": "internal"}])
    assert list(university_chat.UniversityTurn("auto", policy, "reader", True).gemini_events(agent, "secret")) == []
    factory.assert_not_called()


@pytest.mark.parametrize("scope", ["question", "restricted", "history"])
def test_campus_auto_keeps_ineligible_content_out_of_the_adapter(monkeypatch, scope):
    from docsgpt.agents import university_chat
    from docsgpt.llm import university_gemini

    question = "What is 2 + 3? Reply with only the number."
    source_id = "29002032-8536-43a3-87bc-b599593c81f0"
    passages = [{"source_id": source_id, "text": "Synthetic restricted source"}] if scope == "restricted" else []
    history = (("Synthetic prior question", "Synthetic prior answer"),) if scope == "history" else ()
    policy = cloud_account_policy(
        gemini_accepted=True,
        approved_question_hashes=[] if scope == "question" else [sha256(question.encode()).hexdigest()],
        approved_passage_hashes=[passage_digest(row) for row in passages],
    )

    @contextmanager
    def database():
        yield SimpleNamespace(execute=lambda _: SimpleNamespace(scalars=lambda: []))

    factory = Mock()
    monkeypatch.setattr(university_chat, "db_readonly", database)
    monkeypatch.setattr(university_chat, "load_policy", lambda _: policy)
    monkeypatch.setattr(university_chat, "load_account_ai", lambda *_: UniversityAccountAI(role="student", gemini_opt_in=True))
    monkeypatch.setattr(university_chat, "gemini_status", lambda *args, **kwargs: "ready")
    monkeypatch.setattr(university_chat, "filter_authorized_sources", lambda *args: {source_id} if passages else set())
    monkeypatch.setattr(university_gemini, "UniversityGemini", factory)
    agent = SimpleNamespace(retrieved_docs=passages)
    turn = university_chat.UniversityTurn("auto", policy, "reader", True, history=history)
    assert list(turn.gemini_events(agent, question)) == []
    factory.assert_not_called()


@pytest.mark.parametrize("outcome", [
    "fallback", "revoked", "timeout", "partial", "forbidden", "cooldown", "optout", "source_only",
    "partial_eof", "partial_safety", "empty_eof", "rate_limited",
])
def test_hydrogen_cloud_attempts(monkeypatch, outcome):
    from docsgpt.agents import university_chat
    from docsgpt.llm import university_gemini

    @contextmanager
    def database():
        yield None

    policy = cloud_account_policy(
        gemini_accepted=True, approved_question_hashes=[sha256(b"public fixture").hexdigest()],
    )
    requests = []
    answer_deadlines = []

    class ObservedGemini(university_gemini.UniversityGemini):
        def _stream_deadlines(self):
            deadlines = super()._stream_deadlines()
            answer_deadlines.append(deadlines.answer)
            return deadlines

    def handler(request):
        requests.append(request.url.path.split("/")[-1].split(":")[0])
        if requests[-1] == policy.gemini_model:
            if outcome == "source_only":
                return httpx.Response(200, headers={"content-type": "text/event-stream"}, text=(
                    'data: {"candidates":[{"content":{"role":"model","parts":[{"text":"  [1]  "}]},'
                    '"finishReason":"STOP"}]}\n\n'
                ))
            if outcome == "partial":
                return httpx.Response(200, headers={"content-type": "text/event-stream"}, text=(
                    'data: {"candidates":[{"content":{"role":"model","parts":[{"text":"Một phần."}]}}]}\n\n'
                    'data: {"error":{"code":503,"status":"UNAVAILABLE","message":"internal"}}\n\n'
                ))
            if outcome in {"partial_eof", "partial_safety", "empty_eof"}:
                body = '' if outcome == "empty_eof" else (
                    'data: {"candidates":[{"content":{"role":"model","parts":[{"text":"Một phần."}]}}]}\n\n'
                )
                if outcome == "partial_safety":
                    body += 'data: {"candidates":[{"finishReason":"SAFETY"}]}\n\n'
                return httpx.Response(200, headers={"content-type": "text/event-stream"}, text=body)
            if outcome == "timeout":
                raise httpx.ReadTimeout("transient")
            code = {"forbidden": 403, "rate_limited": 429}.get(outcome, 503)
            details = ([{"@type": "type.googleapis.com/google.rpc.RetryInfo", "retryDelay": "47.3s"}]
                       if outcome == "rate_limited" else [])
            return httpx.Response(code, json={"error": {"code": code, "message": "internal", "details": details}})
        return httpx.Response(200, headers={"content-type": "text/event-stream"}, text=(
            'data: {"candidates":[{"content":{"role":"model","parts":[{"text":"Được."}]},'
            '"finishReason":"STOP"}]}\n\n'
        ))

    monkeypatch.setattr(settings, "GOOGLE_API_KEY", "test-only")
    monkeypatch.setattr(university_gemini, "HTTP_OPTIONS", university_gemini.HTTP_OPTIONS | {
        "client_args": {"trust_env": False, "transport": httpx.MockTransport(handler)},
    })
    monkeypatch.setattr(university_gemini, "UniversityGemini", ObservedGemini)
    monkeypatch.setattr(university_chat, "db_readonly", database)
    monkeypatch.setattr(university_chat, "load_policy", lambda _: policy)
    monkeypatch.setattr(university_chat, "load_account_ai", lambda *_: UniversityAccountAI(
        role="student", gemini_opt_in=not (outcome == "optout" and bool(requests)),
    ))
    monkeypatch.setattr(university_chat, "gemini_status", lambda *args, **kwargs: (
        "egressLocked" if outcome == "revoked" and len(requests) == 2 else "ready"
    ))
    monkeypatch.setattr(university_chat, "filter_authorized_sources", lambda *args: [])
    cache = Mock()
    cache.exists.return_value = False
    if outcome == "cooldown":
        cache.exists.side_effect = lambda key: key == university_chat.HYDROGEN_COOLDOWN_KEY and len(requests) >= 2
        monkeypatch.setattr(university_chat, "get_redis_instance", lambda: cache)
    if outcome == "rate_limited":
        keys = set()
        cache.exists.side_effect = lambda key: key in keys
        cache.set.side_effect = lambda key, *args, **kwargs: keys.add(key)
        monkeypatch.setattr(university_chat, "get_redis_instance", lambda: cache)
    agent = SimpleNamespace(retrieved_docs=[], decoded_token={}, request_id="test")
    events = list(university_chat.UniversityTurn("gemini", policy, "reader", True).gemini_events(agent, "public fixture"))
    primary = "gemini-4-hydrogen"
    fallback = "gemini-3.5-flash-lite"
    if outcome in {"fallback", "timeout", "cooldown", "source_only", "empty_eof"}:
        assert requests == [primary, primary, fallback]
        assert 0 < sum(answer_deadlines) <= 40
        assert events[0]["metadata"]["answer_origin"] == {"provider": "gemini", "model": fallback}
        if outcome == "source_only":
            assert [event["answer"] for event in events if "answer" in event] == ["Được."]
        if outcome == "cooldown":
            cache.set.assert_called_once_with(university_chat.HYDROGEN_COOLDOWN_KEY, "1", ex=60)
            events = list(university_chat.UniversityTurn("gemini", policy, "reader", True).gemini_events(
                agent, "public fixture",
            ))
            assert requests == [primary, primary, fallback, fallback]
            assert events[0]["metadata"]["answer_origin"]["model"] == fallback
    elif outcome in {"revoked", "optout"}:
        assert requests == ([primary, primary] if outcome == "revoked" else [primary])
        assert events[-1]["code"] == "gemini_policy"
    else:
        assert requests == [primary]
        if outcome in {"partial", "partial_eof", "partial_safety"}:
            assert events[1] == {"answer": "Một phần."}
            assert not any("vinhgpt_cloud_history_proof" in event.get("metadata", {}) for event in events)
        assert events[-1]["code"] == "gemini_unavailable"
        if outcome == "rate_limited":
            cache.set.assert_called_once_with(f"vinhgpt:gemini:{primary}:429", "1", ex=48, nx=True)
            fresh = university_chat.UniversityTurn("gemini", policy, "reader", True)
            assert list(fresh.gemini_events(agent, "public fixture"))[-1]["code"] == "gemini_unavailable"
            assert requests == [primary]
            auto = university_chat.UniversityTurn("auto", policy, "reader", True)
            assert list(auto.gemini_events(agent, "public fixture")) == []
            assert agent.university_fallback == "provider_unavailable"
            assert requests == [primary]
            keys.clear()
            assert list(fresh.gemini_events(agent, "public fixture"))[-1]["code"] == "gemini_unavailable"
            assert requests == [primary, primary]


def test_default_auto_and_locked_gemini(monkeypatch):
    from docsgpt.agents.university_chat import UniversityTurn
    from docsgpt.llm.university import gemini_status

    monkeypatch.setattr(settings, "GOOGLE_API_KEY", "test-only")
    monkeypatch.setattr(settings, "VINHGPT_GEMINI_EGRESS_APPROVED", False)
    policy = UniversityLLMPolicy(gemini_enabled=True)
    assert policy.gemini_model == "gemini-4-hydrogen"
    assert gemini_status(policy) == "egressLocked"
    assert list(UniversityTurn("auto", policy, "reader", True).gemini_events(None, "fixture")) == []


def test_live_opt_out_stops_cloud_without_mixing_another_model(monkeypatch):
    from docsgpt.agents import university_chat
    from docsgpt.llm import university_gemini

    question = "2 + 3?"
    policy = cloud_account_policy(
        gemini_model="gemini-3.5-flash-lite", gemini_accepted=True,
        approved_question_hashes=[sha256(question.encode()).hexdigest()],
    )
    opt_in = True
    clock = 0
    transport = Mock()
    transport.model_id = policy.gemini_model

    @contextmanager
    def database():
        yield None

    def answer(_):
        nonlocal opt_in, clock
        yield "5"
        opt_in = False
        clock = 2
        yield "Text queued before revocation."

    transport.answer.side_effect = answer
    monkeypatch.setattr(university_chat, "monotonic", lambda: clock)
    monkeypatch.setattr(university_chat, "db_readonly", database)
    monkeypatch.setattr(university_chat, "load_policy", lambda _: policy)
    monkeypatch.setattr(university_chat, "load_account_ai", lambda *_: UniversityAccountAI(
        role="student", gemini_opt_in=opt_in,
    ))
    monkeypatch.setattr(university_chat, "gemini_status", lambda *args, **kwargs: "ready")
    monkeypatch.setattr(university_chat, "filter_authorized_sources", lambda *args: [])
    adapter = Mock(return_value=transport)
    monkeypatch.setattr(university_gemini, "UniversityGemini", adapter)

    turn = university_chat.UniversityTurn("auto", policy, "reader", True)
    agent = SimpleNamespace(retrieved_docs=[], decoded_token={}, request_id="test")
    frames = list(turn.gemini_events(agent, question))
    assert [event["answer"] for event in frames if "answer" in event] == ["5"]
    assert frames[-1]["code"] == "gemini_policy"
    adapter.assert_called_once()
    transport.client.close.assert_called_once()
