#!/usr/bin/python3
"""Engine daemon, the assistant's audio stack."""

import json
import os
import signal
import sys
from pathlib import Path
from typing import ClassVar

from gi.repository import Gio, GLib

APP_ROOT = Path(__file__).parent
CONFIG_PATH = APP_ROOT / "config.json"


class Launch:
    """Startup steps: config.json, the command-line overrides, the bus."""

    # Engine override flags: flag -> config section it selects an engine for.
    ENGINE_FLAGS: ClassVar[dict] = {"--tts": "tts", "--stt": "stt"}

    @staticmethod
    def config() -> dict:
        """The bundled config.json ({} when absent), standalone fallback."""
        if CONFIG_PATH.exists():
            with open(CONFIG_PATH, encoding="utf-8") as handle:
                return json.load(handle)
        return {}

    @staticmethod
    def pop_verbose(argv: list[str]) -> tuple[list[str], int]:
        """Strip -v/--verbose flags from argv; return (remaining, count)."""
        count = 0
        rest = []
        for arg in argv:
            if arg == "--verbose":
                count += 1
            elif arg in ("-v", "-vv"):
                count += 1 if arg == "-v" else 2
            else:
                rest.append(arg)
        return rest, count

    @classmethod
    def pop_options(cls, argv: list[str], config: dict) -> list[str]:
        """Strip `--config <json>` and `--tts/--stt <engine>` and merge them.
        The app pushes its settings here; config.json stands in for standalone runs."""
        rest = []
        index = 0
        while index < len(argv):
            arg = argv[index]
            if arg == "--config" and index + 1 < len(argv):
                try:
                    pushed = json.loads(argv[index + 1])
                    if isinstance(pushed, dict):
                        config.update(pushed)
                except Exception as e:
                    print(f"[Engine] ignoring --config: {e}", flush=True)
                index += 2
                continue
            section = cls.ENGINE_FLAGS.get(arg)
            if section and index + 1 < len(argv):
                config.setdefault(section, {})["engine"] = argv[index + 1]
                index += 2
                continue
            rest.append(arg)
            index += 1
        return rest

    @staticmethod
    def claim_parent_death() -> None:
        """Ask the kernel to SIGTERM us when the spawning process dies.
        Otherwise a daemon outliving a crashed app squats on the bus name forever."""
        import ctypes

        pr_set_pdeathsig = 1
        try:
            ctypes.CDLL(None).prctl(pr_set_pdeathsig, signal.SIGTERM)
            if os.getppid() == 1:
                sys.exit(0)  # the parent already died before prctl landed
        except Exception:
            pass  # nowhere to anchor to; the bus watch still covers shutdown

    @staticmethod
    def connect_bus():
        """The session bus, or None when there is none (headless TTY)."""
        try:
            return Gio.bus_get_sync(Gio.BusType.SESSION, None)
        except Exception as e:
            print(f"[Engine] no session bus: {e}", flush=True)
            return None


def main() -> int:
    """Own the bus name and run until told to stop."""
    from bus import BUS_NAME, EngineService
    from deps import Deps

    config = Launch.config()
    argv = Launch.pop_options(sys.argv[1:], config)
    _, verbose = Launch.pop_verbose(argv)
    if verbose:
        print(f"[Engine] verbose logging ({verbose})", flush=True)

    Deps.report(config)
    Launch.claim_parent_death()

    connection = Launch.connect_bus()
    if connection is None:
        return 1

    service = EngineService(config)
    if not service.link(connection):
        return 1

    loop = GLib.MainLoop()
    failure = []
    owned = []

    # g_bus_own_name takes (bus_acquired, name_acquired, name_lost), the
    # connection being up, the name being ours, the name being gone.
    def on_bus_acquired(_bus, _name):
        pass

    def on_name_acquired(_bus, name):
        owned.append(name)
        print(f"[Engine] owner of {name}", flush=True)

    def on_name_lost(_bus, name):
        # Another daemon took the name (or the bus went away), no reason to
        # keep a second copy of the engines around.
        print(f"[Engine] lost {name}, exiting", flush=True)
        if not owned:
            failure.append(name)
        loop.quit()

    Gio.bus_own_name(
        Gio.BusType.SESSION,
        BUS_NAME,
        Gio.BusNameOwnerFlags.NONE,
        on_bus_acquired,
        on_name_acquired,
        on_name_lost,
    )

    service.loop = loop

    def stop(_signum, _frame):
        loop.quit()

    signal.signal(signal.SIGINT, stop)
    signal.signal(signal.SIGTERM, stop)

    try:
        loop.run()
    except KeyboardInterrupt:
        pass
    service.shutdown()
    return 1 if failure else 0


if __name__ == "__main__":
    sys.exit(main())
