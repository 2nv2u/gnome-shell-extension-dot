import os
from pathlib import Path
from typing import ClassVar

from . import TTSImpl


class KokoroTTSImpl(TTSImpl):
    """Real Kokoro TTS output, generates playback from ONNX model."""

    name = "kokoro"
    requires = "kokoro_onnx"
    pip_name = "kokoro-onnx"
    needs_audio = True  # plays through sounddevice (deps.py probes it)

    # Model files are large and never shipped; resolved relative to this file,
    # preferring the user data dir over the dev checkout tree.
    _XDG_DATA = Path(os.environ.get("XDG_DATA_HOME") or (Path.home() / ".local/share"))
    MODEL_DIRS: ClassVar[list] = [
        _XDG_DATA / "dot" / "models",
        Path(__file__).resolve().parents[2] / "models",
    ]
    MODEL_FILES: ClassVar[tuple] = ("kokoro-v1.0.onnx", "voices-v1.0.bin")

    @classmethod
    def models_dir(cls) -> Path | None:
        """First directory holding every model file, None when none does."""
        for directory in cls.MODEL_DIRS:
            if all((directory / name).exists() for name in cls.MODEL_FILES):
                return directory
        return None

    @classmethod
    def models_hint(cls) -> str:
        """What to do when the model files are missing."""
        return f"place {' + '.join(cls.MODEL_FILES)} in {cls.MODEL_DIRS[0]}"

    @classmethod
    def is_available(cls) -> bool:
        # Backing library AND model files, the daemon never downloads or
        # installs anything itself; it reports and falls back to mock.
        return super().is_available() and cls.models_dir() is not None

    def __init__(self, voice="af_sarah"):
        from kokoro_onnx import Kokoro

        models = self.models_dir()
        if models is None:
            raise RuntimeError(f"kokoro model files missing, {self.models_hint()}")

        self.voice = voice
        self._kokoro = Kokoro(
            str(models / "kokoro-v1.0.onnx"), str(models / "voices-v1.0.bin")
        )

    def create(self, text, voice=None, speed=1.0):
        voice = voice or self.voice
        samples, sample_rate = self._kokoro.create(text, voice=voice, speed=speed)

        try:
            import sounddevice as sd

            def play():
                sd.play(samples, sample_rate)
                sd.wait()

        except Exception:

            def play():
                print(f"[TTS:Kokoro] {text}")

        return play

    def get_status(self) -> str:
        """Return display string for TTS status."""
        return f"voice={self.voice}"
