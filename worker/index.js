const photoId = /^[a-f0-9]{64}\.(?:webp|jpg|png)$/;
const photoTypes = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };
const maxPhoto = 3 * 1024 * 1024;
const maxCatalog = 250 * 1024;
const csp = "default-src 'self'; img-src 'self' blob:; media-src 'self' blob:; style-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'";

function response(body, type, status = 200, options = {}) {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": type,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": csp,
      "Referrer-Policy": "strict-origin-when-cross-origin",
      ...options,
    },
  });
}

function json(value, status = 200) {
  return response(JSON.stringify(value), "application/json; charset=utf-8", status);
}

async function loadCatalog(db) {
  const row = await db.prepare("SELECT revision, contents FROM catalog WHERE id = 1").first();
  return row ? { revision: row.revision, catalog: JSON.parse(row.contents) } : { revision: 0, catalog: ASSETS.seed };
}

function adminAuthorized(request, env) {
  const email = request.headers.get("oai-authenticated-user-email")?.trim().toLowerCase();
  return Boolean(request.headers.get("oai-authenticated-user-id") && email &&
    email === env.BAKERY_ADMIN_EMAIL?.trim().toLowerCase());
}

class InputError extends Error {}

async function limitedBody(request, limit) {
  const reader = request.body?.getReader();
  if (!reader) throw new InputError("Данные для сохранения отсутствуют.");
  const chunks = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > limit) {
      await reader.cancel();
      throw new InputError("Размер данных превышает допустимый.");
    }
    chunks.push(value);
  }
  const result = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

function validDate(value) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`);
  return date && !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function sanitizeCatalog(catalog) {
  if (!Array.isArray(catalog?.items) || catalog.items.length > 200) throw new InputError("Проверьте список товаров.");
  const ids = new Set();
  const items = catalog.items.map(item => {
    const name = typeof item?.name === "string" ? item.name.trim() : "";
    if (!name || name.length > 120 || typeof item.id !== "string" || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(item.id) ||
      ids.has(item.id) || !Number.isInteger(item.weight) || item.weight < 1 || item.weight > 100000 ||
      !Number.isInteger(item.price) || item.price < 1 || item.price > 1000000 ||
      (item.photo !== null && (typeof item.photo !== "string" || !photoId.test(item.photo)))) {
      throw new InputError("Проверьте название, вес, цену и фото каждого товара.");
    }
    ids.add(item.id);
    const ingredients = item.ingredients ?? "";
    if (typeof ingredients !== "string" || ingredients.length > 800) throw new InputError("Состав должен быть короче 800 символов.");
    return { id: item.id, name, weight: item.weight, price: item.price, photo: item.photo, ingredients: ingredients.trim() };
  });
  const isRecord = value => Boolean(value && typeof value === "object" && !Array.isArray(value));
  const schedule = value => {
    if (!isRecord(value)) throw new InputError("Проверьте график выпечки.");
    return Object.fromEntries(Object.entries(value).map(([id, period]) => {
      if (!ids.has(id) || !Number.isInteger(period) || period < 0 || period >= periods.length) {
        throw new InputError("В графике есть неизвестный товар или группа.");
      }
      return [id, period];
    }));
  };
  if (!isRecord(catalog.dates) || Object.keys(catalog.dates).length > 366) throw new InputError("Проверьте графики на отдельные даты.");
  const dates = Object.fromEntries(Object.entries(catalog.dates).map(([date, value]) => {
    if (!validDate(date)) throw new InputError("Дата графика введена неверно.");
    return [date, schedule(value)];
  }));
  return { items, regular: schedule(catalog.regular), dates };
}

async function saveCatalog(request, env) {
  let data;
  try {
    data = JSON.parse(new TextDecoder().decode(await limitedBody(request, maxCatalog)));
  } catch (error) {
    if (error instanceof InputError) throw error;
    throw new InputError("Не удалось прочитать изменения.");
  }
  if (!Number.isSafeInteger(data?.revision) || data.revision < 0) throw new InputError("Обновите редактор и повторите сохранение.");
  const catalog = sanitizeCatalog(data.catalog);
  const serialized = JSON.stringify(catalog);
  const result = data.revision === 0
    ? await env.DB.prepare("INSERT INTO catalog (id, revision, contents) VALUES (1, 1, ?) ON CONFLICT(id) DO NOTHING").bind(serialized).run()
    : await env.DB.prepare("UPDATE catalog SET revision = revision + 1, contents = ? WHERE id = 1 AND revision = ?").bind(serialized, data.revision).run();
  if (result.meta.changes !== 1) return json({ error: "Каталог уже обновили. Перезагрузите страницу перед повторной правкой." }, 409);
  return json({ revision: data.revision + 1, catalog });
}

async function savePhoto(request, env) {
  const data = await limitedBody(request, maxPhoto);
  const matches = text => [...text].every((letter, index) => data[index] === letter.charCodeAt(0));
  let extension;
  if (data.length >= 12 && matches("RIFF") && data[8] === 87 && data[9] === 69 && data[10] === 66 && data[11] === 80) extension = "webp";
  else if (data.length >= 8 && data[0] === 137 && data[1] === 80 && data[2] === 78 && data[3] === 71 && data[4] === 13 && data[5] === 10 && data[6] === 26 && data[7] === 10) extension = "png";
  else if (data.length >= 4 && data[0] === 255 && data[1] === 216 && data[2] === 255) extension = "jpg";
  else throw new InputError("Выберите фото в формате JPEG, PNG или WebP.");
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  const hash = Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
  const id = `${hash}.${extension}`;
  await env.BUCKET.put(id, data, { httpMetadata: { contentType: photoTypes[extension] } });
  return json({ id });
}

async function handle(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (env.LOCAL_PREVIEW && path.startsWith("/api/advisor/")) return advisorApi(request, url, env);
  if (env.LOCAL_PREVIEW && path === "/api/admin/questions" && request.method === "GET") {
    if (!adminAuthorized(request, env)) return json({ error: "Войдите под учётной записью администратора." }, 403);
    const before = Number(url.searchParams.get("before") ?? Number.MAX_SAFE_INTEGER);
    if (!Number.isSafeInteger(before) || before < 1) throw new InputError("Неверная страница истории.");
    const entries = env.QUESTIONS.list(before);
    return json({ entries: entries.slice(0, 50), next: entries.length > 50 ? entries[49].id : null, topics: env.QUESTIONS.topics() });
  }
  if (path === "/api/admin/catalog" || path === "/api/admin/photo") {
    if (!adminAuthorized(request, env)) return json({ error: "Войдите под учётной записью администратора." }, 403);
    if (request.method === "GET" && path.endsWith("/catalog")) return json(await loadCatalog(env.DB));
    if (request.method !== "POST") return json({ error: "Действие недоступно." }, 405);
    if (request.headers.get("Origin") !== url.origin) return json({ error: "Откройте редактор на сайте пекарни." }, 403);
    return path.endsWith("/photo") ? savePhoto(request, env) : saveCatalog(request, env);
  }
  if (request.method !== "GET") return response("Метод недоступен", "text/plain; charset=utf-8", 405);
  if (path === "/") {
    const { catalog } = await loadCatalog(env.DB);
    return storefront(catalog, new Date(), env.LOCAL_PREVIEW);
  }
  if (path === "/admin" || path === "/admin/") return adminPage(request, env);
  if (path === "/styles.css") return response(ASSETS.css, "text/css; charset=utf-8", 200, { "Cache-Control": "public, max-age=300" });
  if (path === "/admin.js") return response(ASSETS.admin, "text/javascript; charset=utf-8");
  if (env.LOCAL_PREVIEW && path === "/advisor.js") return response(ASSETS.advisorClient, "text/javascript; charset=utf-8");
  if (env.LOCAL_PREVIEW && path === "/advisor-mic.js") return response(ASSETS.advisorMic, "text/javascript; charset=utf-8");
  if (env.LOCAL_PREVIEW && path === "/advisor.jpg" && ASSETS.portrait) {
    return response(Uint8Array.from(atob(ASSETS.portrait), letter => letter.charCodeAt(0)), "image/jpeg");
  }
  if (path === "/cover.jpg") {
    return response(Uint8Array.from(atob(ASSETS.cover), letter => letter.charCodeAt(0)), "image/jpeg", 200, { "Cache-Control": "public, max-age=86400" });
  }
  if (path.startsWith("/photos/")) {
    const id = path.slice("/photos/".length);
    if (photoId.test(id)) {
      const photo = await env.BUCKET.get(id);
      if (photo) return response(photo.body, photoTypes[id.split(".")[1]], 200, { "Cache-Control": "public, max-age=31536000, immutable" });
    }
  }
  return html("Страница не найдена", '<main class="wrap admin"><h1>Страница не найдена</h1><a href="/">Открыть меню пекарни</a></main>', { status: 404 });
}

export default {
  async fetch(request, env) {
    try {
      return await handle(request, env);
    } catch (error) {
      if (error instanceof InputError) return json({ error: error.message }, 400);
      console.error("Bakery request failed", error.message);
      return new URL(request.url).pathname.startsWith("/api/")
        ? json({ error: "Сохранить или загрузить данные не удалось. Попробуйте ещё раз." }, 500)
        : html("Сайт временно недоступен", `<main class="wrap admin"><h1>Сайт временно недоступен</h1><p>Позвонить в пекарню можно по номеру ${phone}.</p></main>`, { status: 503 });
    }
  },
};
