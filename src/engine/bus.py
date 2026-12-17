"""The engine daemon's D-Bus service."""

import json

from gi.repository import Gio, GLib

from audio.stt import STTEngine
from audio.tts import TTSEngine
from deps import Deps

BUS_NAME = "com._2nv2u.gnome.DotEngine"
OBJECT_PATH = "/com/_2nv2u/gnome/DotEngine"

AUDIO_INTERFACE = f"{BUS_NAME}.Audio"
INFO_INTERFACE = f"{BUS_NAME}.Info"

SERVICE_XML = f"""
<node>
  <interface name="{AUDIO_INTERFACE}">
    <method name="Speak">
      <arg type="s" direction="in" name="text"/>
    </method>
    <method name="StopPlayback"/>
    <method name="StartRecording"/>
    <method name="StopRecording"/>
    <method name="Configure">
      <arg type="s" direction="in" name="config"/>
    </method>
    <method name="AudioStatus">
      <arg type="s" direction="out" name="status"/>
    </method>
    <signal name="AudioChanged">
      <arg type="s" name="status"/>
    </signal>
    <signal name="Transcribed">
      <arg type="s" name="text"/>
    </signal>
  </interface>
  <interface name="{INFO_INTERFACE}">
    <method name="Deps">
      <arg type="s" direction="out" name="deps"/>
    </method>
    <method name="Engines">
      <arg type="s" direction="out" name="engines"/>
    </method>
    <method name="Status">
      <arg type="s" direction="out" name="status"/>
    </method>
    <method name="Quit"/>
  </interface>
</node>
"""


class EngineService:
    """The daemon's whole surface: the two audio engines and their status."""

    def __init__(self, config: dict | None = None):
        self._config = dict(config or {})
        self._connection = None
        self._node = None
        self._reg_ids = []

        self.tts: TTSEngine | None = None
        self.stt: STTEngine | None = None
        self.loop = None  # set by main.py: what `Quit` stops

        self._build_audio()

    # -- lifecycle --

    def link(self, connection: Gio.DBusConnection) -> bool:
        """Export the two interfaces on the session bus."""
        self._connection = connection
        try:
            self._node = Gio.DBusNodeInfo.new_for_xml(SERVICE_XML)
            for interface in self._node.interfaces:
                self._reg_ids.append(
                    connection.register_object(
                        OBJECT_PATH,
                        interface,
                        self._on_method_call,
                        None,  # no properties
                        None,  # not settable
                    )
                )
        except Exception as e:
            print(f"[Engine] D-Bus registration failed: {e}", flush=True)
            return False
        print(f"[Engine] serving {BUS_NAME} at {OBJECT_PATH}", flush=True)
        return True

    def shutdown(self):
        """Stop the engines."""
        for engine in (self.tts, self.stt):
            if engine is not None:
                engine.destroy()

    # -- audio --

    def _build_audio(self):
        """Create the TTS/STT engines from the current config."""
        self.tts = TTSEngine(self._config.get("tts"), on_state=self._audio_changed)
        self.stt = STTEngine(
            self._config.get("stt"),
            on_text=self._transcribed,
            on_state=self._audio_changed,
        )
        self.tts.start()
        self.stt.start()

    def _configure_audio(self, config: dict):
        """Apply new tts/stt sections, rebuilds an engine only when its
        configured implementation actually changes."""
        changed = False
        for section, engine in (("tts", self.tts), ("stt", self.stt)):
            values = config.get(section)
            if not values or not isinstance(values, dict):
                continue
            merged = dict(self._config.get(section) or {})
            merged.update(values)
            if engine is not None and merged.get("engine") != engine.configured:
                changed = True
            self._config[section] = merged
        if changed:
            for engine in (self.tts, self.stt):
                if engine is not None:
                    engine.destroy()
            self._build_audio()
        self._audio_changed()

    def audio_status(self) -> dict:
        """Both audio pipelines as one dict."""
        return {
            "tts": self.tts.status() if self.tts else {},
            "stt": self.stt.status() if self.stt else {},
        }

    # -- signals --

    def _emit(self, interface: str, signal: str, variant=None):
        """Emit on the bus, always from the main context (worker threads call
        these callbacks)."""
        if self._connection is None:
            return

        def _send():
            try:
                self._connection.emit_signal(
                    None, OBJECT_PATH, interface, signal, variant
                )
            except Exception as e:
                print(f"[Engine] {signal} failed: {e}", flush=True)
            return False

        GLib.idle_add(_send)

    def _audio_changed(self):
        self._emit(
            AUDIO_INTERFACE,
            "AudioChanged",
            GLib.Variant("(s)", [json.dumps(self.audio_status())]),
        )

    def _transcribed(self, text: str):
        self._emit(AUDIO_INTERFACE, "Transcribed", GLib.Variant("(s)", [text]))

    # -- D-Bus dispatch --

    def _on_method_call(
        self,
        connection,
        sender,
        object_path,
        interface_name,
        method_name,
        parameters,
        invocation,
    ):
        """Dispatch one call; anything blocking goes to a worker thread."""
        try:
            handler = getattr(self, f"_call_{method_name.lower()}", None)
            if handler is None:
                invocation.return_error_literal(
                    Gio.IOErrorEnum,
                    Gio.IOErrorEnum.NOT_SUPPORTED,
                    f"Unknown method {method_name}",
                )
                return
            handler(invocation, parameters)
        except Exception as e:
            print(f"[Engine] {method_name} failed: {e}", flush=True)
            invocation.return_error_literal(
                Gio.IOErrorEnum, Gio.IOErrorEnum.FAILED, str(e)
            )

    # -- Audio interface --

    def _call_speak(self, invocation, parameters):
        (text,) = parameters.unpack()
        if self.tts is not None:
            if not self.tts.is_active:
                self.tts.start()
            self.tts.speak(text)
        invocation.return_value(None)

    def _call_stopplayback(self, invocation, _parameters):
        if self.tts is not None:
            self.tts.stop_playback()
        invocation.return_value(None)

    def _call_startrecording(self, invocation, _parameters):
        if self.stt is not None:
            if not self.stt.is_active:
                self.stt.start()
            self.stt.start_recording()
        invocation.return_value(None)

    def _call_stoprecording(self, invocation, _parameters):
        if self.stt is not None:
            self.stt.stop_recording()
        invocation.return_value(None)

    def _call_configure(self, invocation, parameters):
        """Push the app's `tts`/`stt` sections (its preferences are authoritative)."""
        (config_str,) = parameters.unpack()
        try:
            config = json.loads(config_str) if config_str else {}
        except Exception:
            config = {}
        self._configure_audio(config)
        invocation.return_value(None)

    def _call_audiostatus(self, invocation, _parameters):
        invocation.return_value(GLib.Variant("(s)", [json.dumps(self.audio_status())]))

    # -- Info interface --

    def _call_deps(self, invocation, _parameters):
        from dataclasses import asdict

        invocation.return_value(
            GLib.Variant(
                "(s)", [json.dumps([asdict(dep) for dep in Deps.check(self._config)])]
            )
        )

    def _call_engines(self, invocation, _parameters):
        """TTS/STT options for the extension's preferences page, the same
        shape the app renders for the LLM family."""
        from audio.stt import STTImpl
        from audio.tts import TTSImpl

        families = (("tts", TTSImpl), ("stt", STTImpl))
        invocation.return_value(
            GLib.Variant(
                "(s)",
                [
                    json.dumps(
                        [
                            {
                                "family": family,
                                "label": base.LABEL,
                                "name": name,
                                "available": available,
                                "hint": hint or "",
                            }
                            for family, base in families
                            for name, available, hint in base.options()
                        ]
                    )
                ],
            )
        )

    def _call_quit(self, invocation, _parameters):
        """The assistant app is going away, stop the daemon with it."""
        invocation.return_value(None)
        if self.loop is not None:
            self.loop.quit()

    def _call_status(self, invocation, _parameters):
        invocation.return_value(
            GLib.Variant(
                "(s)",
                [json.dumps({"audio": self.audio_status()})],
            )
        )
