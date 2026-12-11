from types import SimpleNamespace

import pytest

from docsgpt.core import model_utils
from docsgpt.core.settings import settings


@pytest.fixture
def local_qwen(monkeypatch):
    monkeypatch.setattr(settings, "AUTH_TYPE", "local")
    monkeypatch.setattr(settings, "LLM_NAME", "qwen3.5:2b")
    monkeypatch.setattr(
        settings,
        "OPENAI_BASE_URL",
        "http://host.docker.internal:11434/v1",
    )
    model = SimpleNamespace(
        capabilities=SimpleNamespace(context_window=128000)
    )
    registry = SimpleNamespace(
        get_model=lambda *args, **kwargs: model
    )
    monkeypatch.setattr(
        model_utils.ModelRegistry,
        "get_instance",
        lambda: registry,
    )


def test_local_qwen_context(local_qwen):
    assert model_utils.get_token_limit("qwen3.5:2b") == 6144


def test_default_local_qwen_context(local_qwen):
    assert model_utils.get_token_limit(None) == 6144


def test_other_model_context_unchanged(local_qwen):
    assert model_utils.get_token_limit("other-model") == 128000


def test_local_qwen_generation_defaults(local_qwen):
    kwargs = {}
    model_utils.apply_vinhunigpt_local_qwen_options(
        "qwen3.5:2b", kwargs
    )
    assert kwargs["reasoning_effort"] == "none"
    assert kwargs["temperature"] == 0.2
    assert kwargs["max_tokens"] == 1024
    assert "max_completion_tokens" not in kwargs


def test_local_qwen_output_cap(local_qwen):
    kwargs = {"max_completion_tokens": 4096}
    model_utils.apply_vinhunigpt_local_qwen_options(
        "qwen3.5:2b", kwargs
    )
    assert kwargs == {"max_tokens": 1024, "reasoning_effort": "none", "temperature": 0.2}


def test_preserve_smaller_output_budget(local_qwen):
    kwargs = {"max_completion_tokens": 128}
    model_utils.apply_vinhunigpt_local_qwen_options(
        "qwen3.5:2b", kwargs
    )
    assert kwargs == {"max_tokens": 128, "reasoning_effort": "none", "temperature": 0.2}


def test_other_model_options_unchanged(local_qwen):
    kwargs = {"temperature": 0.7}
    model_utils.apply_vinhunigpt_local_qwen_options(
        "other-model", kwargs
    )
    assert kwargs == {"temperature": 0.7}


def test_same_model_at_another_endpoint_keeps_its_own_options(local_qwen):
    options = {"max_completion_tokens": 4096}
    model_utils.apply_vinhunigpt_local_qwen_options("qwen3.5:2b", options, "http://other.local/v1")
    assert options == {"max_completion_tokens": 4096}


def test_cloud_endpoint_not_matched(local_qwen, monkeypatch):
    monkeypatch.setattr(
        settings,
        "OPENAI_BASE_URL",
        "https://api.example.com/v1",
    )
    assert not model_utils.is_vinhunigpt_local_qwen("qwen3.5:2b")
    assert model_utils.get_token_limit("qwen3.5:2b") == 128000


def test_configured_eight_k_tag_preserves_the_existing_qwen_limits(local_qwen, monkeypatch):
    model_id = "qwen3.5:2b-vinhunigpt-8k"
    assert not model_utils.is_vinhunigpt_local_qwen(model_id)
    monkeypatch.setattr(settings, "LLM_NAME", model_id)

    options = {"max_completion_tokens": 4096}
    model_utils.apply_vinhunigpt_local_qwen_options(model_id, options)

    assert model_utils.get_token_limit(model_id) == 6144
    assert model_utils.get_token_limit(None) == 6144
    assert options == {"max_tokens": 1024, "reasoning_effort": "none", "temperature": 0.2}
    assert not model_utils.is_vinhunigpt_local_qwen(model_id, "http://other.local/v1")
    assert not model_utils.is_vinhunigpt_local_qwen("qwen3.5:2b")


def test_campus_qwen_stall_has_bounded_transport_without_sdk_retries(local_qwen, monkeypatch):
    from unittest.mock import Mock

    from docsgpt.llm import openai

    sdk = Mock()
    monkeypatch.setattr(openai, "OpenAI", sdk)
    monkeypatch.setattr(openai.StorageCreator, "get_storage", Mock())
    client = openai.OpenAILLM(model_id="qwen3.5:2b")

    assert sdk.call_args.kwargs["max_retries"] == 0
    assert client._stream_deadlines().first_token == 55
    assert client._stream_deadlines().stall == 25
    assert client._stream_transport_timeout().read == 55


def test_configured_4b_tag_applies_the_measured_profile(local_qwen, monkeypatch):
    model = "qwen3.5:4b-vinhunigpt-8k"
    assert not model_utils.is_vinhunigpt_local_qwen(model)
    monkeypatch.setattr(settings, "LLM_NAME", model)
    options = {"max_completion_tokens": 3000, "top_p": 0.95}
    model_utils.apply_vinhunigpt_local_qwen_options(model, options)

    assert model_utils.get_token_limit(model) == 6144
    assert options == {"max_tokens": 768, "reasoning_effort": "none", "temperature": 0.15, "top_p": 0.8}
