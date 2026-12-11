"""Check the campus voice request boundary without running a speech model."""

from contextlib import nullcontext
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from flask import Flask

from docsgpt.api.user import vinhgpt_speech as speech
from docsgpt.stt.campus import provisioned_model


@pytest.mark.parametrize("vocabulary", ["vocabulary.txt", "vocabulary.json"])
def test_offline_model_accepts_both_ctranslate2_vocabulary_formats(tmp_path, vocabulary):
    for name in ("config.json", "model.bin", "tokenizer.json"):
        (tmp_path / name).touch()
    assert provisioned_model(str(tmp_path)) is None
    (tmp_path / vocabulary).touch()
    assert provisioned_model(str(tmp_path)) == tmp_path


@pytest.fixture
def voice(monkeypatch, tmp_path):
    """Arrange a configured installation and a real temporary upload directory."""
    app = Flask(__name__)
    api = speech.CampusTranscription()
    redis = MagicMock()
    redis.lock.return_value.acquire.return_value = True
    redis.pipeline.return_value.__enter__.return_value.execute.return_value = [1, True]
    monkeypatch.setattr(speech, "_university_user_id", lambda: "student")
    monkeypatch.setattr(speech, "db_readonly", lambda: nullcontext(None))
    monkeypatch.setattr(speech.VinhGPTACLRepository, "get_role", lambda *_: "student")
    monkeypatch.setattr(speech, "provisioned_model", lambda _: tmp_path)
    monkeypatch.setattr(speech, "find_spec", lambda _: True)
    monkeypatch.setattr(speech, "get_redis_instance", lambda: redis)
    return app, api, redis


def test_campus_transcription_requires_a_session(voice, monkeypatch):
    app, api, redis = voice
    monkeypatch.setattr(speech, "_university_user_id", lambda: None)
    with app.test_request_context("/?language=vi", method="POST", data=b"audio", content_type="audio/webm"):
        assert api.post()[1] == 401
    redis.lock.assert_not_called()


@pytest.mark.parametrize(("language", "media", "size", "status"), [
    ("vi", "audio/webm", 4 * 1024 * 1024 + 1, 413),
    ("es", "audio/webm", 4, 400),
    ("vi", "text/plain", 4, 400),
])
def test_rejects_invalid_requests_before_taking_model_lock(voice, language, media, size, status):
    app, api, redis = voice
    with app.test_request_context(f"/?language={language}", method="POST", data=b"a" * size, content_type=media):
        assert api.post()[1] == status
    redis.lock.assert_not_called()


def test_transcribes_using_local_subprocess_and_removes_recording(voice, monkeypatch):
    from pathlib import Path

    app, api, redis = voice
    paths = []

    def run(command, *, timeout, **kwargs):
        assert command[2] == "docsgpt.stt.campus"
        paths.append(Path(command[3]))
        assert paths[0].read_bytes() == b"audio"
        assert command[4:6] == ["webm", "vi"]
        assert timeout == speech.TRANSCRIPTION_TIMEOUT
        return SimpleNamespace(stdout=b'{"text":"quy che"}')

    monkeypatch.setattr(speech.subprocess, "run", run)
    with app.test_request_context("/?language=vi", method="POST", data=b"audio", content_type="audio/webm"):
        assert api.post() == ({"text": "quy che", "provider": "faster_whisper"}, 200)
    assert not paths[0].exists()
    redis.lock.return_value.release.assert_called_once()
