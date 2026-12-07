import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const read = (file, encoding = "utf8") => readFile(new URL(file, root), encoding);
const output = new URL("dist/server/", root);
const [worker, views, advisor, css, advisorStyle, admin, rawSeed, cover, advisorClient, advisorMic, rawRecipes, portrait] = await Promise.all([
  read("worker/index.js"), read("worker/views.js"), read("worker/advisor.js"), read("assets/styles.css"),
  read("assets/advisor.css"),
  read("assets/admin.js"), read("assets/catalog.json"),
  read("assets/cover.jpg", "base64"),
  read("assets/advisor.js"), read("assets/advisor-mic.js"), read("assets/advisor-recipes.json"),
  read("assets/advisor.jpg", "base64").catch(error => {
    if (error.code !== "ENOENT") throw error;
    return "";
  }),
]);
const seed = JSON.parse(rawSeed);
const recipes = JSON.parse(rawRecipes);
const combinedStyles = css + "\n" + advisorStyle;
const styleVersion = createHash("sha256").update(combinedStyles).digest("hex").slice(0, 12);
await mkdir(output, { recursive: true });
await writeFile(new URL("index.js", output),
  `const ASSETS = ${JSON.stringify({ css: combinedStyles, styleVersion, admin, cover, seed, recipes, advisorClient, advisorMic, portrait })};\n${views}\n${advisor}\n${worker}`);
