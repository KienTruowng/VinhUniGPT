"""Run bounded campus dictation using a pre-provisioned, offline Whisper model."""

from __future__ import annotations

import json
import sys
from pathlib import Path

MAX_SECONDS = 30
MAX_AUDIO_BYTES = 4 * 1024 * 1024
TRANSCRIPTION_TIMEOUT = 25
FORMATS = {"audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "mp4", "audio/wav": "wav"}
MODEL_FILES = ("config.json", "model.bin", "tokenizer.json")
VOCABULARIES = ("vocabulary.txt", "vocabulary.json")
LANGUAGES = {"vi", "en"}


def provisioned_model(directory: str | None) -> Path | None:
    """Return the local model path when every required file is present."""
    if not directory:
        return None
    path = Path(directory)
    if not path.is_absolute() or not all((path / name).is_file() for name in MODEL_FILES):
        return None
    return path if any((path / name).is_file() for name in VOCABULARIES) else None


def transcribe(path: str, media_format: str, language: str, directory: str) -> str:
    """Decode the audio into at most 30 seconds of PCM and transcribe it on CPU."""
    import av
    import numpy as np
    from faster_whisper import WhisperModel

    sample_rate = 16000
    limit = sample_rate * MAX_SECONDS
    resampler = av.AudioResampler(format="s16", layout="mono", rate=sample_rate)
    audio = []
    total = 0

    def append(frames: list[av.AudioFrame]) -> None:
        nonlocal total
        for frame in frames:
            total += frame.samples
            if total > limit:
                raise ValueError("audio_duration")
            audio.append(frame.to_ndarray().ravel())

    with av.open(path, format=media_format) as container:
        if len(container.streams) != 1 or len(container.streams.audio) != 1:
            raise ValueError("audio_stream")
        for frame in container.decode(audio=0):
            append(resampler.resample(frame))
        append(resampler.resample(None))
    if total < sample_rate // 5:
        return ""
    samples = np.concatenate(audio).astype(np.float32) / 32768
    # The API admits one transcription at a time. Use a bounded four CPU threads
    # to reduce decoding time while keeping the existing per-request deadline.
    model = WhisperModel(directory, device="cpu", compute_type="int8", cpu_threads=4, local_files_only=True)
    segments, _ = model.transcribe(samples, language=language, beam_size=1, vad_filter=True)
    return " ".join(segment.text.strip() for segment in segments if segment.text.strip())


def main() -> None:
    """Return a narrow JSON response to the isolated transcription caller."""
    try:
        result = {"text": transcribe(*sys.argv[1:])}
    except Exception as error:
        import av

        if not isinstance(error, (ValueError, av.error.InvalidDataError, av.error.EOFError)):
            raise
        result = {"error": "invalid_audio"}
    print(json.dumps(result))


if __name__ == "__main__":
    main()
