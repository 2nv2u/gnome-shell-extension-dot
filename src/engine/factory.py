"""Impl registry for the daemon's engine families, same pattern as the app's LLM
family (assistant/llm.js); heavy imports sit in each impl's __init__."""

import importlib
import importlib.util
from typing import ClassVar


class Impl:
    """Base class for engine implementations with auto-registration."""

    name: str = ""
    _registry: ClassVar[dict] = {}
    # Human name for the fallback/options messages ("TTS", "STT").
    LABEL = ""
    # Backing library to probe for availability (None = always available).
    requires = None
    # pip package name, used in "not installed" hints.
    pip_name = None
    # True when this impl plays audio through sounddevice (deps.py probes
    # sounddevice only for configured impls that set it).
    needs_audio = False

    def __init_subclass__(cls, **kwargs):
        super().__init_subclass__(**kwargs)
        if cls.name and not hasattr(cls, "_registry"):
            cls._registry = {}
        if cls.name and hasattr(cls, "_registry"):
            cls._registry[cls.name] = cls

    @classmethod
    def get(cls, name: str):
        """Get implementation by name."""
        return cls._registry.get(name)

    @classmethod
    def list(cls):
        """List all registered implementations."""
        return list(cls._registry.keys())

    # -- per-registry factory helpers --

    @classmethod
    def create_or_mock(cls, config: dict | None = None):
        """An implementation for this config, mock when the engine's library is missing."""
        engine_name = (config or {}).get("engine")
        if engine_name:
            impl = cls.get(engine_name)
            if impl is not None and not impl.is_available():
                pip = impl.pip_name
                hint = f" (pip install {pip})" if pip else ""
                print(
                    f"Warning: {engine_name} {cls.LABEL} unavailable{hint}, "
                    f"falling back to mock {cls.LABEL}"
                )
                return Factory.create({"engine": "mock"}, cls)
        return Factory.create(config, cls)

    @classmethod
    def options(cls) -> list[tuple]:
        """``[(name, available, install_hint)]`` for every registered option.
        ``available`` is whether the backing library imports; the hint is a pip command.
        """
        result = []
        for name in sorted(cls._registry):
            impl = cls.get(name)
            available = impl.is_available()
            hint = (
                f"pip install {impl.pip_name}"
                if (not available and impl.pip_name)
                else None
            )
            result.append((name, available, hint))
        return result

    @classmethod
    def is_available(cls) -> bool:
        """True if this impl's backing library can be imported.
        A found spec is not enough, installed yet unloadable, so confirm with a real import.
        """
        if cls.requires is None:
            return True
        try:
            if importlib.util.find_spec(cls.requires) is None:
                return False
            importlib.import_module(cls.requires)
            return True
        except Exception:
            return False


class Factory:
    """Factory for creating engine instances from config."""

    @staticmethod
    def create(config: dict, impl_class: type):
        """Instantiate the registry row named by config['engine'] (or the
        default impl when config names none)."""
        if not config or "engine" not in config:
            return impl_class()

        engine_name = config["engine"]
        cls = impl_class.get(engine_name)

        if not cls:
            available = impl_class.list()
            raise ValueError(
                f"Engine '{engine_name}' not found. Available: {available}"
            )

        return cls(**{k: v for k, v in config.items() if k != "engine"})

    @staticmethod
    def import_impl(package: str, module: str):
        """Import an implementation module to trigger registration."""
        importlib.import_module(f".{module}", package)
