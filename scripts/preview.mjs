import { createServer } from "node:http";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { localVoice } from "./local-voice.mjs";
import worker from "../dist/server/index.js";

const port = Number(process.env.BAKERY_PREVIEW_PORT || 4173);
const origin = `http://127.0.0.1:${port}`;
const local = new URL("../.local/", import.meta.url);
const photos = new URL("photos/", local);
await mkdir(photos, { recursive: true });
const filename = new URL("catalog.sqlite", local);
const database = new DatabaseSync(filename);
database.exec((await readFile(new URL("../drizzle/0000_catalog.sql", import.meta.url), "utf8"))
  .replace("CREATE TABLE", "CREATE TABLE IF NOT EXISTS"));
database.exec("CREATE TABLE IF NOT EXISTS local_admin (id INTEGER PRIMARY KEY CHECK (id = 1), salt TEXT NOT NULL, hash TEXT NOT NULL)");
database.exec(`CREATE TABLE IF NOT EXISTS advisor_questions (
  id INTEGER PRIMARY KEY, created_at TEXT NOT NULL, question TEXT NOT NULL, topic TEXT NOT NULL
)`);
const addQuestion = database.prepare("INSERT INTO advisor_questions (created_at, question, topic) VALUES (?, ?, ?)");
const listQuestions = database.prepare("SELECT id, created_at, question, topic FROM advisor_questions WHERE id < ? ORDER BY id DESC LIMIT 51");
const questionTopics = database.prepare("SELECT topic, COUNT(*) AS count FROM advisor_questions GROUP BY topic ORDER BY count DESC, topic");
const readAdmin = database.prepare("SELECT salt, hash FROM local_admin WHERE id = 1");
const createAdmin = database.prepare("INSERT INTO local_admin (id, salt, hash) VALUES (1, ?, ?) ON CONFLICT(id) DO NOTHING");
const sessions = new Map();
const sessionLifetime = 8 * 60 * 60;
const env = {
  DB: { prepare(sql) {
    const statement = database.prepare(sql);
    const use = values => ({
      first: () => statement.get(...values),
      run: () => ({ meta: statement.run(...values) }),
    });
    return { ...use([]), bind: (...values) => use(values) };
  } },
  BUCKET: {
    put: (id, data) => writeFile(new URL(id, photos), data),
    async get(id) {
      try {
        return { body: await readFile(new URL(id, photos)) };
      } catch (error) {
        if (error.code === "ENOENT") return null;
        throw error;
      }
    },
  },
  BAKERY_ADMIN_EMAIL: "preview@local.invalid",
  LOCAL_PREVIEW: true,
  VOICE: localVoice,
  QUESTIONS: {
    add: (date, question, topic) => addQuestion.run(date, question, topic),
    list: before => listQuestions.all(before),
    topics: () => questionTopics.all(),
  },
};

function signinPage(error = "", status = 200) {
  const setup = !readAdmin.get();
  const action = setup ? "Создать пароль" : "Войти";
  return new Response(`<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="robots" content="noindex"><title>Вход в редактор</title><link rel="stylesheet" href="/styles.css"></head>
    <body><main class="wrap admin"><h1>Вход в редактор</h1>
    ${setup ? '<p>Задайте пароль для управления пекарней на этом компьютере.</p>' : ''}
    ${error ? `<p class="error" role="alert">${error}</p>` : ''}
    <form class="login-form" method="post" action="/local-signin">
      <label>Пароль<input type="password" name="password" minlength="12" maxlength="160" required autocomplete="${setup ? "new-password" : "current-password"}"></label>
      ${setup ? '<p>От 12 символов.</p>' : ''}
      <button class="button primary">${action}</button><a href="/">К каталогу</a>
    </form></main></body></html>`, {
    status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'" },
  });
}

async function localSignin(request) {
  if (request.method === "GET") return signinPage();
  if (request.method !== "POST" || request.headers.get("Origin") !== origin) return new Response(null, { status: 403 });
  if (!request.headers.get("Content-Type")?.startsWith("application/x-www-form-urlencoded")) return new Response(null, { status: 415 });
  const reader = request.body.getReader();
  let length = 0;
  const chunks = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > 4096) {
      await reader.cancel();
      return new Response(null, { status: 413 });
    }
    chunks.push(value);
  }
  const password = new URLSearchParams(Buffer.concat(chunks).toString("utf8")).get("password") ?? "";
  if (password.length < 12 || password.length > 160) return signinPage("Введите пароль длиной от 12 до 160 символов.", 400);
  const admin = readAdmin.get();
  const salt = admin?.salt ?? randomBytes(16).toString("hex");
  const digest = scryptSync(password, salt, 64);
  if (admin && !timingSafeEqual(digest, Buffer.from(admin.hash, "hex"))) return signinPage("Неверный пароль.", 401);
  if (!admin && createAdmin.run(salt, digest.toString("hex")).changes !== 1) return signinPage("Пароль уже создан. Войдите в редактор.", 409);
  const now = Date.now();
  for (const [id, expires] of sessions) if (expires <= now) sessions.delete(id);
  const id = randomBytes(32).toString("hex");
  sessions.set(id, now + sessionLifetime * 1000);
  return new Response(null, { status: 303, headers: {
    Location: "/admin", "Set-Cookie": `bakery_session=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${sessionLifetime}`,
  } });
}

createServer(async (incoming, outgoing) => {
  try {
    if (incoming.headers.host !== new URL(origin).host ||
        (incoming.headers["sec-fetch-site"] && incoming.headers["sec-fetch-site"] === "cross-site")) {
      return outgoing.writeHead(403).end();
    }
    const url = new URL(incoming.url, origin);
    if (url.origin !== origin) return outgoing.writeHead(403).end();
    const headers = new Headers(incoming.headers);
    headers.delete("oai-authenticated-user-id");
    headers.delete("oai-authenticated-user-email");
    const sessionId = /(?:^|;\s*)bakery_session=([a-f0-9]{64})(?:;|$)/.exec(headers.get("cookie") ?? "")?.[1];
    if (sessions.get(sessionId) > Date.now()) {
      headers.set("oai-authenticated-user-id", "local-admin");
      headers.set("oai-authenticated-user-email", env.BAKERY_ADMIN_EMAIL);
    }
    const method = incoming.method;
    const request = new Request(url, {
      headers, method,
      ...(method === "GET" || method === "HEAD" ? {} : { body: Readable.toWeb(incoming), duplex: "half" }),
    });
    if (url.pathname === "/local-signout" && method === "POST" && headers.get("Origin") === origin) {
      sessions.delete(sessionId);
      return outgoing.writeHead(303, { Location: "/admin", "Set-Cookie": "bakery_session=; Max-Age=0; HttpOnly; SameSite=Strict; Path=/" }).end();
    }
    const response = url.pathname === "/local-signin" ? await localSignin(request) : await worker.fetch(request, env);
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) await pipeline(Readable.fromWeb(response.body), outgoing);
    else outgoing.end();
  } catch (error) {
    console.error(error.message);
    if (!outgoing.headersSent) outgoing.writeHead(500);
    outgoing.end();
  }
}).listen(port, "127.0.0.1", () => console.log(`Предпросмотр: ${origin}`));
