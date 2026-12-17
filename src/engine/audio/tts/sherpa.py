from . import TTSImpl


class SherpaTTSImpl(TTSImpl):
    """Placeholder: discoverable, falls back to mock until adopted."""

    name = "sherpa"
    requires = "sherpa_onnx"
    pip_name = "sherpa-onnx"

    def __init__(self, voice="af_sarah"):
        self.voice = voice

    def create(self, text, voice=None, speed=1.0):
        def play():
            print("[TTS:Sherpa] not implemented yet (sherpa-onnx pending)")

        return play

    def get_status(self) -> str:
        """Return display string for TTS status."""
        return f"voice={self.voice}"
