"""University chat dispatch refuses unclassified external models before SDK creation."""

from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from docsgpt.core.model_registry import ModelRegistry
from docsgpt.core.settings import settings
from docsgpt.llm.llm_creator import LLMCreator, UniversityModelPolicyError
from docsgpt.llm.providers import PROVIDERS_BY_NAME

LOCAL = "http://host.docker.internal:11434/v1"
QWEN = "qwen-fixture:2b"


@pytest.fixture
def university_model_setup(monkeypatch):
    """Expose only an operator-configured, locally served model for the test."""
    monkeypatch.setattr(settings, "AUTH_TYPE", "local")
    monkeypatch.setattr(settings, "OPENAI_BASE_URL", LOCAL)
    monkeypatch.setattr(settings, "LLM_NAME", QWEN)
    registry = Mock()
    monkeypatch.setattr(ModelRegistry, "get_instance", lambda: registry)
    return registry


@pytest.mark.parametrize("provider,endpoint,source,model_id", [
    ("google", None, "builtin", "gemini-fixture"),
    ("openai_compatible", "https://cloud.invalid/v1", "builtin", QWEN),
    ("openai_compatible", LOCAL, "user", QWEN),
    ("openai_compatible", LOCAL, "builtin", "unconfigured-fixture"),
    ("openai_compatible", LOCAL, "builtin", "qwen-fixture:cloud"),
])
def test_university_dispatch_blocks_untrusted_clients(
    university_model_setup, monkeypatch, provider, endpoint, source, model_id,
):
    """Decline cloud destinations, custom registrations and unconfigured aliases."""
    university_model_setup.get_model.return_value = SimpleNamespace(
        provider=provider, api_key=None, base_url=endpoint, upstream_model_id=None, source=source,
    )
    client = Mock()
    monkeypatch.setattr(PROVIDERS_BY_NAME[provider], "llm_class", client)
    with pytest.raises(UniversityModelPolicyError, match="nội bộ"):
        LLMCreator.create_llm(provider, None, None, {"sub": "reader"}, model_id=model_id)
    client.assert_not_called()


def test_university_dispatch_uses_the_local_operator_catalog(university_model_setup, monkeypatch):
    """Retain the configured Ollama backend and reject pointer changes through fallback."""
    university_model_setup.get_model.return_value = SimpleNamespace(
        provider="openai_compatible", api_key=None, base_url=LOCAL, upstream_model_id=None, source="builtin",
    )
    client = Mock()
    monkeypatch.setattr(PROVIDERS_BY_NAME["openai_compatible"], "llm_class", client)
    assert LLMCreator.create_llm("openai", None, None, {}, model_id=QWEN) is client.return_value
    assert client.call_args.kwargs["base_url"] == LOCAL
