"""Thread/cancellation base for the daemon's engines, it never imports the app's code."""

import threading
from collections.abc import Callable  # noqa: TC003  # runtime annotations
from dataclasses import dataclass, field


@dataclass
class EngineThread:
    """A thread running an engine's worker loop."""

    target: Callable
    daemon: bool = True
    args: tuple = ()
    kwargs: dict = field(default_factory=dict)
    thread: threading.Thread | None = field(default=None, init=False)

    def start(self):
        self.thread = threading.Thread(
            target=self.target,
            args=self.args,
            kwargs=self.kwargs,
            daemon=self.daemon,
        )
        self.thread.start()


class Engine:
    """Base class for the daemon's engines, owns its threads and cancellation."""

    def __init__(self):
        self._cancel_event = threading.Event()
        self._threads: list[EngineThread] = []
        self._active = False

    @property
    def is_active(self) -> bool:
        return self._active

    def start(self):
        """Start the engine's background thread(s)."""
        if self._active:
            return
        self._cancel_event.clear()
        for t in self._threads:
            t.start()
        self._active = True

    def stop(self):
        """Stop the engine's background thread(s)."""
        self._cancel_event.set()
        self._active = False

    cancel = stop

    def destroy(self):
        """Cancel and destroy this engine, stop threads."""
        self.cancel()
