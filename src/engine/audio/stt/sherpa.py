from . import STTImpl


class SherpaSTTImpl(STTImpl):
    """Placeholder: discoverable, falls back to mock until adopted."""

    name = "sherpa"
    requires = "sherpa_onnx"
    pip_name = "sherpa-onnx"

    def __init__(self, model_name="base.en"):
        self.model_name = model_name

    def transcribe(self, audio_array):
        return "", []

    def get_status(self) -> str:
        """Return display string for STT status."""
        return f"model={self.model_name}"
