import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../.local/voice/", import.meta.url);
const python = fileURLToPath(new URL("venv/Scripts/python.exe", root));
const script = fileURLToPath(new URL("voice.py", import.meta.url));
let running = 0;

export const localVoice = {
  ready() {
    return [python, new URL("ru_RU-irina-medium.onnx", root),
      new URL("ru_RU-irina-medium.onnx.json", root),
      new URL("vosk-model-small-ru-0.22/am/final.mdl", root)].every(path => existsSync(path));
  },
  async run(operation, bytes) {
    if (!this.ready() || running >= 2) throw new Error("Local speech unavailable");
    running++;
    try {
      return await new Promise((resolve, reject) => {
        const child = spawn(python, [script, operation], {
          stdio: ["pipe", "pipe", "ignore"], windowsHide: true,
        });
        const chunks = [];
        const timeout = setTimeout(() => child.kill(), 35000);
        child.on("error", reject);
        child.stdout.on("data", chunk => chunks.push(chunk));
        child.stdin.on("error", () => {});
        child.on("close", code => {
          clearTimeout(timeout);
          if (code === 0) resolve(Buffer.concat(chunks));
          else reject(new Error("Local speech process failed"));
        });
        child.stdin.end(bytes);
      });
    } finally {
      running--;
    }
  },
};
