"""Session-authenticated campus speech input with no cloud provider path."""

from __future__ import annotations

import json
import subprocess
import sys
from datetime import datetime, timezone
from importlib.util import find_spec
from pathlib import Path
from tempfile import TemporaryDirectory

from flask import request
from flask_restx import Resource
from redis.exceptions import RedisError

from docsgpt.api.user.vinhgpt import _university_user_id, vinhgpt_ns
from docsgpt.cache import get_redis_instance
from docsgpt.core.settings import settings
from docsgpt.storage.db.repositories.vinhgpt_acl import VinhGPTACLRepository
from docsgpt.storage.db.session import db_readonly
from docsgpt.stt.campus import FORMATS, LANGUAGES, MAX_AUDIO_BYTES, TRANSCRIPTION_TIMEOUT, provisioned_model


@vinhgpt_ns.route("/vinhgpt/speech/transcribe")
class CampusTranscription(Resource):
    """Transcribe a short audio recording on the campus server."""

    def post(self) -> tuple[dict[str, object], int]:
        """Validate the caller and upload before using the offline model."""
        if not (user_id := _university_user_id()):
            return {"code": "authentication_required"}, 401
        with db_readonly() as conn:
            if not VinhGPTACLRepository(conn).get_role(user_id):
                return {"code": "forbidden"}, 403
        model = provisioned_model(settings.VINHGPT_STT_MODEL_DIR)
        if not model or not find_spec("faster_whisper"):
            return {"code": "stt_unavailable"}, 503
        if request.content_length is None:
            return {"code": "length_required"}, 411
        if request.content_length > MAX_AUDIO_BYTES:
            return {"code": "audio_too_large"}, 413
        language = request.args.get("language")
        media_format = FORMATS.get(request.mimetype or "")
        if not media_format or language not in LANGUAGES:
            return {"code": "invalid_audio"}, 400
        redis = get_redis_instance()
        if redis is None:
            return {"code": "stt_unavailable"}, 503
        lock = redis.lock("vinhgpt:stt:processing", timeout=TRANSCRIPTION_TIMEOUT + 10)
        try:
            if not lock.acquire(blocking=False):
                return {"code": "stt_busy"}, 429
            try:
                minute = int(datetime.now(timezone.utc).timestamp()) // 60
                counter = f"vinhgpt:stt:requests:{user_id}:{minute}"
                with redis.pipeline(transaction=True) as quota:
                    quota.incr(counter)
                    quota.expire(counter, 90)
                    count, _ = quota.execute()
                if count > 6:
                    return {"code": "stt_busy"}, 429
                return self._transcribe(model, media_format, language)
            finally:
                lock.release()
        except RedisError:
            return {"code": "stt_unavailable"}, 503

    @staticmethod
    def _transcribe(model: Path, media_format: str, language: str) -> tuple[dict[str, object], int]:
        """Discard uploaded data when a local transcription finishes or times out."""
        audio = request.get_data(cache=False)
        if not audio:
            return {"code": "invalid_audio"}, 400
        with TemporaryDirectory(prefix="vinhgpt-stt-") as directory:
            path = Path(directory) / "audio"
            path.write_bytes(audio)
            try:
                result = subprocess.run(
                    [sys.executable, "-m", "docsgpt.stt.campus", str(path), media_format, language, str(model)],
                    capture_output=True, timeout=TRANSCRIPTION_TIMEOUT, check=True,
                )
                transcript = json.loads(result.stdout)
            except subprocess.TimeoutExpired:
                return {"code": "stt_timeout"}, 504
            except (OSError, ValueError, subprocess.CalledProcessError):
                return {"code": "stt_unavailable"}, 503
        if transcript.get("error"):
            return {"code": "invalid_audio"}, 400
        return {"text": transcript["text"], "provider": "faster_whisper"}, 200
