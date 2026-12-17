"""Dependency probe for the engine daemon, it never installs anything.
main.py prints the report at startup; the Deps bus method answers on request."""

import importlib
import importlib.util
from dataclasses import dataclass


@dataclass
class Dep:
    name: str
    purpose: str
    required: bool
    available: bool
    hint: str  # what to do when missing (never an automatic install)


class Deps:
    """What the daemon has and what it is missing (it never installs anything)."""

    @staticmethod
    def _module_dep(module: str, purpose: str, required: bool) -> Dep:
        available = False
        try:
            if importlib.util.find_spec(module) is not None:
                importlib.import_module(module)
                available = True
        except Exception:
            available = False
        return Dep(module, purpose, required, available, f"pip install {module}")

    @classmethod
    def _engine_dep(cls, base, engine_name: str, purpose: str) -> Dep | None:
        """Dep for a configured engine's backing pip package, mock impls
        (requires=None) and unconfigured engines are not probed."""
        try:
            impl = base.get(engine_name)
        except Exception:
            return None
        if impl is None or impl.requires is None:
            return None
        dep = cls._module_dep(impl.requires, purpose, False)
        if impl.pip_name:
            dep.name = impl.pip_name  # pip name reads better than the import name
            dep.hint = f"pip install {impl.pip_name}"
        return dep

    @staticmethod
    def _kokoro_dep() -> Dep | None:
        """Model-file probe for the kokoro TTS engine (only when configured)."""
        try:
            from audio.tts.kokoro import KokoroTTSImpl

            return Dep(
                "kokoro models",
                "Kokoro TTS voice",
                False,
                KokoroTTSImpl.models_dir() is not None,
                KokoroTTSImpl.models_hint(),
            )
        except Exception:
            return None

    @staticmethod
    def _engine_impls():
        """(TTSImpl, STTImpl) registries, import-safe, never crashes the daemon."""
        try:
            from audio.stt import STTImpl
            from audio.tts import TTSImpl

            return TTSImpl, STTImpl
        except Exception:
            return None, None

    @classmethod
    def check(cls, config: dict | None = None) -> list[Dep]:
        """Probe only what the configured features actually need."""
        config = config or {}
        deps: list[Dep] = []

        tts_engine = (config.get("tts") or {}).get("engine")
        stt_engine = (config.get("stt") or {}).get("engine")

        # Engine registry lookups (import-safe: impls load heavy libs lazily).
        tts_impl, stt_impl = cls._engine_impls()

        if tts_engine and tts_engine != "mock":
            try:
                impl = tts_impl.get(tts_engine) if tts_impl is not None else None
            except Exception:
                impl = None
            if impl is not None and getattr(impl, "needs_audio", False):
                deps.append(cls._module_dep("sounddevice", "TTS audio playback", False))
            dep = cls._engine_dep(tts_impl, tts_engine, "TTS")
            if dep is not None:
                deps.append(dep)

        if stt_engine and stt_engine != "mock":
            # The recognition worker analyzes captured audio before transcribing.
            deps.append(cls._module_dep("numpy", "STT audio analysis", False))
            dep = cls._engine_dep(stt_impl, stt_engine, "STT")
            if dep is not None:
                deps.append(dep)

        if tts_engine == "kokoro":
            kokoro = cls._kokoro_dep()
            if kokoro is not None:
                deps.append(kokoro)

        return deps

    @classmethod
    def missing(cls, config: dict | None = None) -> list[Dep]:
        """Dependencies that are not present."""
        return [dep for dep in cls.check(config) if not dep.available]

    @classmethod
    def report(cls, config: dict | None = None) -> list[Dep]:
        """Log missing dependencies to the terminal; return them."""
        absent = cls.missing(config)
        for dep in absent:
            level = "ERROR" if dep.required else "WARNING"
            print(
                f"[{level}] missing dependency '{dep.name}' "
                f"(needed for {dep.purpose}), {dep.hint}",
                flush=True,
            )
        return absent
