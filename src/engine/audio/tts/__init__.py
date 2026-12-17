"""TTS engine, synthesis and playback behind the daemon's `Audio` interface.
The app pushes finished sentences via `Speak`; this side owns queues, synthesis and speakers.
"""

import queue
import time
from typing import ClassVar

from base import Engine, EngineThread
from factory import Factory, Impl


class TTSImpl(Impl):
    """Abstract TTS base, returns empty playback."""

    name = ""
    LABEL = "TTS"
    _registry: ClassVar[dict] = {}

    def create(self, text, voice=None, speed=1.0):
        def play():
            pass

        return play

    def get_status(self) -> str:
        return "disabled"


class TestTTSImpl(TTSImpl):
    """Test output, prints text instead of generating playback."""

    name = "mock"

    def __init__(self, **kwargs):
        pass

    def create(self, text, voice=None, speed=1.0):
        def play():
            print(f"[TTS:Test] {text!r}")

        return play

    def get_status(self) -> str:
        return "mock"


class TTSEngine(Engine):
    """Queues sentences, synthesizes them, plays them back in order."""

    def __init__(self, config=None, on_state=None):
        super().__init__()
        self.text_queue = queue.Queue()
        self.playback_queue = queue.Queue()
        self._is_generating = False
        self._is_playing = False
        self._config = config or {}
        self._on_state = on_state
        self.output = TTSImpl.create_or_mock(self._config)

        self._threads.append(EngineThread(target=self._generation_worker))
        self._threads.append(EngineThread(target=self._playback_worker))

    def start(self):
        """(Re)start the workers with clean queues, cancel() leaves a None
        sentinel that would kill a fresh worker and stick is_playing() True."""
        for q in (self.text_queue, self.playback_queue):
            try:
                while True:
                    q.get_nowait()
            except queue.Empty:
                pass
        super().start()

    def speak(self, text: str):
        """Push one clean sentence into the playback pipeline."""
        if text.strip():
            self.text_queue.put_nowait(text.strip())
            self._notify_state()

    def cancel(self):
        """Cancel playback and flush pending queues."""
        self._stop_speakers()
        self._drain()
        self.text_queue.put(None)  # wake up thread
        Engine.cancel(self)
        self._notify_state()

    def stop_playback(self):
        """Stop audio and drain the queue; the engine stays active, unlike cancel()."""
        self._stop_speakers()
        self._drain()
        self._notify_state()

    def _stop_speakers(self):
        """Stop whatever sounddevice is playing (best effort)."""
        if self._is_playing:
            try:
                import sounddevice as sd

                sd.stop()
            except Exception:
                pass

    def _drain(self):
        """Drop everything still queued."""
        for q in (self.text_queue, self.playback_queue):
            while not q.empty():
                try:
                    q.get_nowait()
                except queue.Empty:
                    break

    def _generation_worker(self):
        """Generate TTS playback in a background thread."""
        while not self._cancel_event.is_set():
            text = self.text_queue.get()
            if text is None:
                break
            self._is_generating = True
            self._notify_state()
            playback = self.output.create(text)
            self._is_generating = False
            self.playback_queue.put(playback)

    def _playback_worker(self):
        """Play playback from the queue, with 250ms pause between sentences."""
        while not self._cancel_event.is_set():
            try:
                playback = self.playback_queue.get()
            except queue.Empty:
                continue

            self._is_playing = True
            self._notify_state()
            try:
                playback()
            finally:
                # Never leave the flag set on error, the caller watches it to
                # show/hide its stop button.
                self._is_playing = False
                self._notify_state()

            time.sleep(0.25)

    @property
    def impl_name(self) -> str:
        """Name of the active implementation, mock when the factory fell back."""
        return getattr(self.output, "name", "") or ""

    @property
    def configured(self) -> str:
        """The engine name this pipeline was built from."""
        return self._config.get("engine", "") or ""

    def get_status(self) -> str:
        """Return display string for TTS status."""
        return self.output.get_status()

    def is_playing(self) -> bool:
        """Check if there are pending TTS items or playback currently playing."""
        return (
            self.text_queue.qsize() > 0
            or self.playback_queue.qsize() > 0
            or self._is_generating
            or self._is_playing
        )

    def status(self) -> dict:
        """What the UI shows: active impl, its status, and the pipeline state."""
        return {
            "engine": self._config.get("engine", ""),
            "impl": self.impl_name,
            "state": self.get_status(),
            "playing": self.is_playing(),
            "queued": self.text_queue.qsize() + self.playback_queue.qsize(),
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
        """Destroy the TTS engine, cancel playback and stop threads."""
        Engine.destroy(self)


# Register every impl (heavy libs load lazily in __init__), so options are
# discoverable even when the backing library is missing.
for _impl_mod in ("kokoro", "sherpa"):
    try:
        Factory.import_impl(__name__, _impl_mod)
    except Exception:
        pass
