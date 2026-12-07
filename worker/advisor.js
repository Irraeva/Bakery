function normalizeQuestion(value) {
  return value.toLowerCase().replaceAll("ё", "е").replace(/[^а-яa-z0-9]+/g, " ").trim();
}

const fillingWords = {
  "сыр": /(?:^| )сыр[а-я]*(?: |$)/,
  "картофель": /карто[фш]/, "мясо": /мяс/, "рыба": /рыб|горбуш/,
  "капуста": /капуст/, "яйцо": /яйц|яиц/, "творог": /творо[гж]/,
  "клубника": /клубнич|клубник/, "курица": /куриц|курин/,
  "ветчина": /ветчин/, "хумус": /хумус|вегетариан/,
};
const periodText = ["к открытию", "до обеда", "к обеду", "к вечеру"];

function findAdvisorItem(items, question) {
  const phrase = normalizeQuestion(question);
  const matchers = Object.values(fillingWords).filter(pattern => pattern.test(phrase));
  const kind = /пирож/.test(phrase) ? /пирож/ : /пирог/.test(phrase) ? /пирог/ :
    /сендвич|сэндвич|бутерброд/.test(phrase) ? /сэндвич|сендвич/ : null;
  const candidates = items.filter(item => {
    const name = normalizeQuestion(item.name);
    return (!kind || kind.test(name)) && matchers.every(pattern => pattern.test(name));
  });
  const scored = candidates.map(item => {
    const name = normalizeQuestion(item.name);
    const exact = phrase.includes(name);
    const distinctive = [/синнаб|синаб/, /сочн|сочен/, /кекс/, /трубоч/, /булоч/, /повидл/, /хот дог/]
      .filter(pattern => pattern.test(phrase) && pattern.test(name)).length;
    const extraFillings = Object.values(fillingWords).filter(pattern => !matchers.includes(pattern) && pattern.test(name)).length;
    const score = exact ? 1000 : (matchers.length || distinctive ? (matchers.length + distinctive) * 10 - extraFillings : 0);
    return { item, score };
  }).sort((a, b) => b.score - a.score);
  return scored[0]?.score && scored[0].score !== scored[1]?.score ? scored[0].item : null;
}

function referenceRecipe(item) {
  const original = ASSETS.seed.items.find(entry => entry.id === item.id);
  return original && normalizeQuestion(original.name) === normalizeQuestion(item.name) ? ASSETS.recipes[item.id] : null;
}

function advise(question, previous, catalog, now) {
  const text = normalizeQuestion(question);
  const schedule = catalog.dates[localDateFormat.format(now)] ?? catalog.regular;
  const today = catalog.items.filter(item => Number.isInteger(schedule[item.id]));
  const reply = (topic, answer, products = [], context = {}, extra = {}) => ({ topic, text: answer, products, context, ...extra });
  if (/аллерг|непереносим|без глютен|без лактоз|без орех|без (яиц|молока)|целиаки/.test(text)) {
    return reply("Аллергены", "При аллергии уточните точный состав и условия приготовления у пекарни.", [], {}, { phone: true });
  }
  const composition = /состав|ингредиент|из чего|начинка у|что внутри/.test(text);
  const price = /сколько стоит|сколько сто|цена|цену|почем|стоимост/.test(text);
  const availability = /налич|продаж|запланир|есть ли|сегодня есть|когда будет|когда испек/.test(text) || /^есть /.test(text);
  const flavor = /несладк|солен|сытн/.test(text) ? "savory" : /сладк|десерт/.test(text) ? "sweet" : "";
  const budgetWords = { сто: 100, ста: 100, двести: 200, двухсот: 200, триста: 300, трехсот: 300, четыреста: 400, четырехсот: 400, пятьсот: 500, пятисот: 500, тысячи: 1000 };
  const budgetInput = text.match(/(?:^| )(?:до|бюджет|не дороже|не больше|максимум) ([0-9]+|[а-я]+)(?: |$)/)?.[1];
  const budget = budgetInput ? Number(budgetInput) || budgetWords[budgetInput] : /бюджет/.test(text) ? Number(text.match(/\d+/)?.[0]) : null;
  const selectedFilling = Object.entries(fillingWords).find(([, pattern]) => pattern.test(text))?.[0];
  const product = findAdvisorItem(catalog.items, question) ??
    (previous?.item && /^(?:а )?(?:он |она |у него |у нее |состав$|цена$|есть ли$|сколько стоит$)/.test(text)
      ? catalog.items.find(item => item.id === previous.item) : null);
  if (product && (composition || price || availability)) {
    const context = { item: product.id };
    const priceText = `${product.name}, ${money.format(product.weight)} г — ${money.format(product.price)} ₽.`;
    const period = periodText[schedule[product.id]];
    const plan = period ? `На сегодня запланировано: ${product.name} — ${period}.` : `На сегодня не запланировано: ${product.name}.`;
    const reference = referenceRecipe(product);
    const ingredients = product.ingredients?.trim();
    const details = ingredients ? `Состав по данным пекарни: ${ingredients}` :
      reference ? `Примерный состав: ${reference[1]}. Точный состав уточните у пекарни.` : "Состав пока не указан. Уточните его у пекарни.";
    const result = [availability && plan, price && priceText, composition && details].filter(Boolean).join(" ");
    return reply(composition ? "Состав" : availability ? "План выпечки" : "Цена", result, [], context,
      { phone: availability || (composition && !ingredients), source: composition && !ingredients ? reference?.[2] : null });
  }
  if (composition || price || (availability && !flavor && !budget)) {
    return reply(composition ? "Состав" : price ? "Цена" : "План выпечки",
      "Напишите точное название или начинку. Например: «пирожок с капустой» или «сэндвич с курицей».");
  }

  const family = /семь|компани|нескольк.*человек|на [0-9]+ человек/.test(text) || previous?.family;
  if (family || flavor || budget || /подбер|подбор|посовет|порекоменд|что взять|что выбрать|хочу/.test(text)) {
    const counts = { двоих: 2, двое: 2, двух: 2, троих: 3, трое: 3, трех: 3, четверых: 4, четверо: 4, четырех: 4, пятерых: 5, пятеро: 5, пяти: 5, шестерых: 6, шесть: 6, шестеро: 6 };
    const number = text.match(/(?:^на |^| на )([0-9]{1,2}|двоих|двое|двух|троих|трое|трех|четверых|четверо|четырех|пятерых|пятеро|пяти|шестерых|шесть|шестеро)(?: |$)/)?.[1];
    const people = number ? Number(number) || counts[number] : previous?.people;
    const filling = selectedFilling || previous?.filling || (/(?:любая|любую|без разницы|неважно|все равно)/.test(text) ? "любая" : "");
    const taste = flavor || previous?.flavor || "";
    const limit = budget || previous?.budget || null;
    const context = { family: Boolean(family), people, filling, flavor: taste, budget: limit };
    if (family && (!people || (!filling && !taste))) {
      const prompt = !people && !filling && !taste ? "На сколько человек нужен пирог и какую начинку вы любите?" :
        !people ? "На сколько человек нужен пирог?" : "Какую начинку вы любите: сладкую, с мясом, с сыром или другую?";
      return reply("Пирог на семью", prompt, [], context);
    }
    if (!family && !taste && !limit && !filling) return reply("Подбор", "Предпочитаете сладкую или несладкую выпечку? На какой бюджет ориентироваться?");
    const fillingPattern = fillingWords[filling];
    const products = today.filter(item => (!taste || referenceRecipe(item)?.[0] === taste) && (!limit || item.price <= limit) &&
      (!family || (/пирог/.test(normalizeQuestion(item.name)) && item.weight >= 500)) &&
      (!fillingPattern || fillingPattern.test(normalizeQuestion(item.name))))
      .sort((a, b) => family ? Math.abs(a.weight - people * 170) - Math.abs(b.weight - people * 170) : a.price - b.price)
      .slice(0, 3).map(item => {
        const period = periodText[schedule[item.id]];
        const reason = family ? `На ${people} чел. получится примерно по ${Math.round(item.weight / people)} г. По плану ${period}.` :
          `${taste === "sweet" ? "Сладкий вариант" : taste === "savory" ? "Несладкий вариант" : "Подходит по запросу"}${limit ? ` до ${money.format(limit)} ₽` : ""}. По плану ${period}.`;
        return { name: item.name, weight: item.weight, price: item.price, reason };
      });
    const intro = products.length ? "Вот что подходит по плану на сегодня." : "В сегодняшнем плане нет точного совпадения. Могу подобрать вариант с другой начинкой или в другом бюджете.";
    return reply(family ? "Пирог на семью" : "Подбор", intro, products, context);
  }
  if (product) return reply("Товар", `О товаре «${product.name}» могу подсказать цену, состав и когда он запланирован. Что уточнить?`, [], { item: product.id });
  return reply("Другие вопросы", "Помогу выбрать выпечку, узнать цену, примерный состав или план на сегодня. Назовите товар или скажите, что вам хочется.");
}

function advisorContext(value) {
  return {
    item: typeof value?.item === "string" ? value.item.slice(0, 64) : null,
    family: value?.family === true,
    people: Number.isInteger(value?.people) && value.people >= 1 && value.people <= 99 ? value.people : null,
    filling: typeof value?.filling === "string" && (Object.hasOwn(fillingWords, value.filling) || value.filling === "любая") ? value.filling : "",
    flavor: ["sweet", "savory"].includes(value?.flavor) ? value.flavor : "",
    budget: Number.isInteger(value?.budget) && value.budget > 0 && value.budget <= 1000000 ? value.budget : null,
  };
}

function advisorMarkup() {
  return `<dialog class="advisor" id="advisor" aria-labelledby="advisor-title">
    <header class="advisor-header">
      ${ASSETS.portrait ? '<div class="advisor-portrait"><img src="/advisor.jpg" alt="" width="68" height="68" decoding="async" loading="lazy"></div>' : ''}
      <div><h2 id="advisor-title">Помощник пекарни</h2><p id="advisor-status" role="status">Можно писать или говорить</p></div>
      <form method="dialog"><button class="advisor-close" type="submit" aria-label="Закрыть консультанта">×</button></form>
    </header>
    <div class="advisor-log" role="log" aria-label="Диалог" id="advisor-log"></div>
    <div class="advisor-suggestions" id="advisor-suggestions">
      <button type="button">Сладкое до 300 ₽</button>
      <button type="button">Несладкое до 300 ₽</button>
      <button type="button">Пирог на семью</button>
    </div>
    <div class="advisor-controls">
      <div class="advisor-voice">
        <button class="button outline" type="button" id="advisor-voice" aria-pressed="false">Включить разговор</button>
        <button class="button outline" type="button" id="advisor-mute" aria-pressed="false">Без звука</button>
      </div>
      <form id="advisor-form"><label class="sr-only" for="advisor-input">Ваш вопрос</label>
        <input id="advisor-input" placeholder="Напишите вопрос" maxlength="600" required>
        <button class="button primary" id="advisor-send">Отправить</button>
      </form>
      <p class="advisor-privacy">Текст вопросов видит администратор. Аудио не сохраняется.</p>
    </div>
  </dialog>`;
}

async function advisorApi(request, url, env) {
  const action = url.pathname.split("/").pop();
  if (action === "status" && request.method === "GET") return json({ voice: env.VOICE.ready() });
  if (request.method !== "POST" || request.headers.get("Origin") !== url.origin) {
    return json({ error: "Откройте консультанта на сайте пекарни." }, 403);
  }
  if (action === "recognize") {
    const bytes = await limitedBody(request, 32_000 * 17);
    if (!bytes.length || bytes.length % 2 !== 0) throw new InputError("Не удалось записать вопрос. Попробуйте ещё раз.");
    return json({ question: new TextDecoder().decode(await env.VOICE.run("recognize", bytes)) });
  }
  if (action === "speak") {
    const bytes = await limitedBody(request, 8192);
    return response(await env.VOICE.run("speak", bytes), "audio/wav");
  }
  if (action !== "ask") return json({ error: "Страница не найдена." }, 404);
  let data;
  try {
    data = JSON.parse(new TextDecoder().decode(await limitedBody(request, 8192)));
  } catch {
    throw new InputError("Не удалось прочитать вопрос.");
  }
  const question = typeof data?.question === "string" ? data.question.trim() : "";
  if (!question || question.length > 600) throw new InputError("Введите вопрос до 600 символов.");
  const { catalog } = await loadCatalog(env.DB);
  const now = new Date();
  const answer = advise(question, advisorContext(data.context), catalog, now);
  env.QUESTIONS.add(now.toISOString(), question, answer.topic);
  return json(answer);
}
