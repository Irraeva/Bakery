"""Install the local Russian speech engines in this checkout."""
from hashlib import md5
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from urllib.request import urlretrieve

root = Path(__file__).resolve().parents[1] / ".local" / "voice"
root.mkdir(parents=True, exist_ok=True)
python = root / "venv" / "Scripts" / "python.exe"
if not python.is_file():
    subprocess.run([sys.executable, "-m", "venv", str(root / "venv")], check=True)
subprocess.run([str(python), "-m", "pip", "install", "vosk==0.3.45", "piper-tts==1.4.2"], check=True)

vosk_model = "vosk-model-small-ru-0.22"
base = "https://huggingface.co/rhasspy/piper-voices/resolve/c9f71aea53a7ebfe5934f33aa28016141392c8cf/ru/ru_RU/irina/medium/"
files = {
    "ru_RU-irina-medium.onnx": "21fbe77fdc68bdc35d7adb6bf4f52199",
    "ru_RU-irina-medium.onnx.json": "e239bb7f22d5de4a44ec6b1cb6c06bb5",
    "MODEL_CARD": "397e67453b4ea5a95642673d0debb5ba",
}
with tempfile.TemporaryDirectory(dir=root) as temp:
    staging = Path(temp)
    if not (root / vosk_model / "am" / "final.mdl").is_file():
        archive = staging / "vosk.zip"
        urlretrieve(f"https://alphacephei.com/vosk/models/{vosk_model}.zip", archive)
        shutil.unpack_archive(archive, staging)
        shutil.move(staging / vosk_model, root / vosk_model)
    for name, checksum in files.items():
        destination = root / name
        if destination.is_file() and md5(destination.read_bytes()).hexdigest() == checksum:
            continue
        download = staging / name
        urlretrieve(base + name, download)
        if md5(download.read_bytes()).hexdigest() != checksum:
            raise RuntimeError(f"Checksum mismatch: {name}")
        download.replace(destination)
print("Локальная русская речь установлена.")
