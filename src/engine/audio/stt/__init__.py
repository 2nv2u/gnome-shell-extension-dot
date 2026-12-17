"""STT engine, transcription behind the daemon's `Audio` interface.
Capture is not wired yet; the worker normalizes audio and emits `Transcribed`.
"""

import queue
import threading
from typing import ClassVar

try:
    import numpy as np
except ImportError:  # optional, deps.py reports it; the worker skips audio
    np = None

from base import Engine, EngineThread
from factory import Factory, Impl


class STTImpl(Impl):
    """Abstract STT base, returns empty text for testing."""

    name = ""
    LABEL = "STT"
    _registry: ClassVar[dict] = {}

    def transcribe(self, audio_array):
        return "", []

    def get_status(self) -> str:
        return "disabled"


class TestSTTImpl(STTImpl):
    """Test STT input, returns empty text."""

    name = "mock"

    def __init__(self, **kwargs):
        pass

    def transcribe(self, audio_array):
        return "", ""

    def get_status(self) -> str:
        return "mock"


class STTEngine(Engine):
    """Speech-to-Text engine with pluggable input."""

    def __init__(self, config=None, on_text=None, on_state=None):
        Engine.__init__(self)
        self.audio_queue = queue.Queue()
        self._is_recording = False
        self._is_transcribing = False
        self._recording_lock = threading.Lock()
        self._recording_cond = threading.Condition(self._recording_lock)
        self._config = config or {}
        self._on_text = on_text
        self._on_state = on_state
        self.input = STTImpl.create_or_mock(self._config)

        self._threads.append(EngineThread(target=self._recognition_worker))

    def start_recording(self):
        with self._recording_cond:
            if self._is_recording:
                return
            self._is_recording = True
            self._recording_cond.notify_all()
        self._notify_state()

    def stop_recording(self):
        with self._recording_cond:
            if not self._is_recording:
                return
            self._is_recording = False
            self._recording_cond.notify_all()
        self._notify_state()

    def cancel(self):
        with self._recording_cond:
            self._is_recording = False
            self._recording_cond.notify_all()
        while not self.audio_queue.empty():
            try:
                self.audio_queue.get_nowait()
            except queue.Empty:
                break
        self.audio_queue.put(None)
        Engine.cancel(self)
        self._notify_state()

    def push_audio(self, samples):
        """Feed captured audio (frames) into the recognition worker."""
        self.audio_queue.put(samples)

    def _recognition_worker(self):
        while not self._cancel_event.is_set():
            try:
                audio_data = self.audio_queue.get()
            except queue.Empty:
                continue

            if audio_data is None:
                break

            if np is None:
                continue  # numpy missing (reported by deps.py), no audio analysis

            try:
                self._is_transcribing = True
                self._notify_state()
                audio_array = np.array(audio_data, dtype=np.float32)
                if audio_array.size == 0:
                    continue
                max_val = np.max(np.abs(audio_array))
                rms = np.sqrt(np.mean(audio_array**2))

                if rms < 0.01:
                    continue

                if max_val > 0:
                    audio_array /= max_val

                text, _segments = self.input.transcribe(audio_array)

                if text and self._on_text is not None:
                    self._on_text(text)
            except Exception as e:
                print(f"[STT] Error: {e}", flush=True)
                import traceback

                traceback.print_exc()
            finally:
                self._is_transcribing = False
                self._notify_state()

    @property
    def impl_name(self) -> str:
        """Name of the active implementation, mock when the factory fell back."""
        return getattr(self.input, "name", "") or ""

    @property
    def configured(self) -> str:
        """The engine name this pipeline was built from."""
        return self._config.get("engine", "") or ""

    def get_status(self) -> str:
        """Return display string for STT status."""
        return self.input.get_status()

    def is_recording(self):
        with self._recording_cond:
            return self._is_recording

    def is_transcribing(self):
        return self._is_transcribing

    def status(self) -> dict:
        """What the UI shows: active impl, its status, and the pipeline state."""
        return {
            "engine": self._config.get("engine", ""),
            "impl": self.impl_name,
            "state": self.get_status(),
            "recording": self.is_recording(),
            "transcribing": self.is_transcribing(),
        }

    def _notify_state(self):
        """Report a pipeline change (the daemon re-emits it as a signal)."""
        if self._on_state is None:
            return
        try:
            self._on_state()
        except Exception:
            pass

    def destroy(self):
        Engine.destroy(self)


# Register every impl (heavy libs load lazily in __init__), so options are
# discoverable even when the backing library is missing.
for _impl_mod in ("whisper", "sherpa"):
    try:
        Factory.import_impl(__name__, _impl_mod)
    except Exception:
        pass
