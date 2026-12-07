"""Convert plain Russian text and 16 kHz, signed 16-bit mono audio locally."""
import io
import json
import os
from pathlib import Path
import sys
import wave

root = Path(__file__).resolve().parents[1] / ".local" / "voice"
# The native speech libraries do not consistently handle non-ASCII Windows paths.
os.chdir(root)
payload = sys.stdin.buffer.read()

if sys.argv[1] == "recognize":
    from vosk import KaldiRecognizer, Model, SetLogLevel
    SetLogLevel(-1)
    recognizer = KaldiRecognizer(Model("vosk-model-small-ru-0.22"), 16000)
    phrases = []
    for offset in range(0, len(payload), 8000):
        if recognizer.AcceptWaveform(payload[offset:offset + 8000]):
            phrases.append(json.loads(recognizer.Result())["text"])
    phrases.append(json.loads(recognizer.FinalResult())["text"])
    sys.stdout.buffer.write(" ".join(filter(None, phrases)).encode("utf-8"))
elif sys.argv[1] == "speak":
    from piper import PiperVoice, SynthesisConfig
    voice = PiperVoice.load("ru_RU-irina-medium.onnx", espeak_data_dir="venv/Lib/site-packages/piper/espeak-ng-data")
    output = io.BytesIO()
    with wave.open(output, "wb") as stream:
        voice.synthesize_wav(payload.decode("utf-8"), stream, syn_config=SynthesisConfig(length_scale=1.08))
    sys.stdout.buffer.write(output.getvalue())
