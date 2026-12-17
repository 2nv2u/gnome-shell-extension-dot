from . import STTImpl


class WhisperSTTImpl(STTImpl):
    """Real faster-whisper STT input, transcribes audio with CTranslate2."""

    name = "whisper"
    requires = "faster_whisper"
    pip_name = "faster-whisper"

    def __init__(self, model_name="base.en"):
        self.model_name = model_name
        from faster_whisper import WhisperModel

        self._model = WhisperModel(model_name, device="cpu", compute_type="int8")

    def transcribe(self, audio_array):
        """Transcribe audio array to text. Returns (text, segments)."""
        segments, _info = self._model.transcribe(audio_array, beam_size=1)
        seg_list = list(segments)
        text = " ".join(seg.text for seg in seg_list).strip()
        return text, seg_list
