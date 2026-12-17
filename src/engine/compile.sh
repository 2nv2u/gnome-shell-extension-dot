#!/bin/sh

# Exit immediately if a command exits with a non-zero status
set -e

# Ensure we're running from the engine directory
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"

echo "===================================================="
echo " Setting up the Dot engine daemon environment"
echo "===================================================="

# 1. Pick the interpreter for the venv, then create it
# The daemon's optional deps pull in prebuilt native wheels (kokoro-onnx ->
# onnxruntime, faster-whisper -> ctranslate2). Those projects publish wheels for
# CPython up to 3.14 only, so on a newer interpreter pip backtracks through every
# kokoro-onnx version and then dies with ResolutionImpossible. Prefer the newest
# installed interpreter inside that range; fall back to python3 (audio then
# degrades to mock TTS/STT). Raise AUDIO_PY_MAX_MINOR once onnxruntime ships cp315.
# Floor is 3.11: kokoro-onnx needs >=3.10 but 3.10 went EOL on 2026-10-01.
AUDIO_PY_MAX_MINOR=14
AUDIO_PY_MIN_MINOR=11

pick_python() {
    minor=${AUDIO_PY_MAX_MINOR}
    while [ "${minor}" -ge "${AUDIO_PY_MIN_MINOR}" ]; do
        cand="python3.${minor}"
        if command -v "${cand}" >/dev/null 2>&1; then
            if "${cand}" -c 'import venv' >/dev/null 2>&1; then
                echo "${cand}"
                return 0
            fi
            # Installed but unusable for venvs (the venv module is a separate
            # package on most distros), say so instead of silently skipping it.
            echo "   note: ${cand} has no 'venv' module (install ${cand}-venv), skipping" >&2
        fi
        minor=$((minor - 1))
    done
    echo "python3"
}

# Override the choice explicitly with:  PYTHON=python3.13 ./compile.sh
PY="${PYTHON:-$(pick_python)}"
PY_VERSION="$("${PY}" -c 'import sys; print(".".join(map(str, sys.version_info[:3])))' 2>/dev/null || echo 'unknown')"
PY_MINOR="$("${PY}" -c 'import sys; print(sys.version_info[1])' 2>/dev/null || echo 0)"

# Note: --system-site-packages is CRITICAL so the venv can inherit the native
# 'gi' (PyGObject) libraries, the daemon speaks D-Bus through Gio.
VENV_DIR="${SCRIPT_DIR}/.venv"
rm -rf "${VENV_DIR}"
echo "📦 Creating python virtual environment (with ${PY} ${PY_VERSION})..."
if ! "${PY}" -m venv "${VENV_DIR}" --system-site-packages; then
    echo "❌ Error: '${PY} -m venv' failed."
    echo "   The venv module is usually a separate package:"
    echo "     Fedora:  sudo dnf install ${PY}-venv"
    echo "     Ubuntu:  sudo apt install ${PY}-venv"
    exit 1
fi

# 2. Activate virtual environment
echo "🔌 Activating virtual environment..."
source "${VENV_DIR}/bin/activate"
echo "Using python: $(which python3)"
echo "Using pip: $(which pip)"

# 3. Install python dependencies
echo "📥 Installing pip dependencies..."
pip install --upgrade pip

# Core deps + version pins (single source of truth), must succeed. Only the
# audio pipeline's libs are here now: the MCP halves (external servers + the
# assistant's /mcp endpoint) are plain HTTP in the app, so this process needs
# nothing for them.
pip install -r requirements.txt

# Real audio engines (kokoro-onnx, faster-whisper) + their heavy native deps
# (onnxruntime, ctranslate2, espeakng-loader, phonemizer-fork, ...). Best-effort:
# on Fedora/Ubuntu (glibc) these install from wheels and enable real TTS/STT; on
# Alpine/musl the natives can't build and on a too-new CPython no wheel exists at
# all, in both cases skip and the daemon falls back to mock TTS/STT.
#
# Probe for onnxruntime on its own first: it is the one dep with no wheel on an
# unsupported interpreter, and without the probe pip backtracks through every
# kokoro-onnx version for minutes before failing with ResolutionImpossible.
AUDIO_OK=1
if [ "${PY_MINOR}" -gt "${AUDIO_PY_MAX_MINOR}" ]; then
    AUDIO_OK=0
elif ! pip install --dry-run --only-binary=:all: onnxruntime >/dev/null 2>&1; then
    AUDIO_OK=0
fi

if [ "${AUDIO_OK}" -eq 1 ]; then
    pip install -r requirements-audio.txt || true
else
    echo "⏭️  Skipping audio deps (kokoro-onnx, faster-whisper): no prebuilt"
    echo "   onnxruntime/ctranslate2 wheel for Python ${PY_VERSION} (or the probe failed, e.g. offline)."
    echo "   Install a Python 3.${AUDIO_PY_MIN_MINOR}–3.${AUDIO_PY_MAX_MINOR} interpreter (compile.sh picks the"
    echo "   newest one it finds) to enable real TTS/STT, until then the daemon uses mock audio."
fi

# 4. Download kokoro model files into ./models folder
mkdir -p models
NEED_DOWNLOAD=0
if [ ! -f "models/kokoro-v1.0.onnx" ]; then
    NEED_DOWNLOAD=1
elif [ "$(wc -c < models/kokoro-v1.0.onnx)" -lt 1000000 ]; then
    echo "⚠️  kokoro-v1.0.onnx appears corrupted (too small), re-downloading..."
    rm -f models/kokoro-v1.0.onnx
    NEED_DOWNLOAD=1
fi
if [ ! -f "models/voices-v1.0.bin" ]; then
    NEED_DOWNLOAD=1
elif [ "$(wc -c < models/voices-v1.0.bin)" -lt 100000 ]; then
    echo "⚠️  voices-v1.0.bin appears corrupted (too small), re-downloading..."
    rm -f models/voices-v1.0.bin
    NEED_DOWNLOAD=1
fi
if [ "$NEED_DOWNLOAD" -eq 1 ] && [ "${AUDIO_OK}" -eq 1 ]; then
    echo "⚠️  Warning: kokoro-v1.0.onnx or voices-v1.0.bin not found in ./models folder."
    echo "Downloading default Kokoro model files..."
    curl -sL -o models/kokoro-v1.0.onnx https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx
    curl -sL -o models/voices-v1.0.bin https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin
elif [ "$NEED_DOWNLOAD" -eq 1 ]; then
    echo "⏭️  Skipping Kokoro model download (audio deps not installed)."
fi

echo "===================================================="
echo " Setup complete!"
echo "===================================================="
echo "   The assistant app spawns this daemon itself. To point it at this venv:"
echo "     DOT_ENGINE_PYTHON=${VENV_DIR}/bin/python3"
echo "   (the app otherwise runs it on its own interpreter)."

# Run it by hand (it needs a session bus):
# python3 main.py -v
