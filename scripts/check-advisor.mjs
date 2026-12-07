import assert from "node:assert/strict";
import { readFileSync as read } from "node:fs";

const load = path => read(new URL(`../${path}`, import.meta.url), "utf8");
const seed = JSON.parse(load("assets/catalog.json"));
const source = `const ASSETS = ${JSON.stringify({ seed, recipes: JSON.parse(load("assets/advisor-recipes.json")) })};\n`
  + load("worker/views.js") + load("worker/advisor.js") + "\nexport { advise };";
const { advise } = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);
const ask = (question, context = {}, catalog = seed) =>
  advise(question, context, catalog, new Date("2026-12-06T04:00:00Z"));

assert.match(ask("Есть ли пирожки с капустой?").text, /запланирован[^.]+до обеда/i);
assert.match(ask("Сколько стоит синнабон?").text, /150 ₽/);
assert.match(ask("Сколько стоит осетинский пирог с сыром?").text, /950 ₽/);
assert.match(ask("Состав булочки с повидлом").text, /сдобное тесто/);
assert.match(ask("Каков состав сочня?").text, /Примерный состав/);
const confirmed = structuredClone(seed);
confirmed.items.find(item => /Сочень/.test(item.name)).ingredients = "Творог, мука, масло";
assert.match(ask("Состав сочня", {}, confirmed).text, /Творог, мука, масло/);
assert.match(ask("У меня аллергия на яйца, что можно?").text, /уточните/i);
const savory = ask("Предложи несладкое до 300 рублей");
assert.equal(savory.products.length, 3);
assert(savory.products.every(item => item.price <= 300 && item.reason));
assert(ask("Подбери сладкую выпечку до трехсот рублей").products.every(item => item.price <= 300));
const family = ask("Хочу пирог на семью");
assert.match(family.text, /сколько человек/i);
const servings = ask("На 4, с мясом", family.context);
assert(servings.products.length > 0 && servings.products.every(item => /мяс/.test(item.name)));
const special = { ...seed, dates: { "2026-12-06": {} } };
assert.match(ask("Есть ли пирожок с капустой?", {}, special).text, /не запланирован/i);
assert.equal(ask("Сладкое до 10").products.length, 0);
console.log("Availability, price, ingredients, allergies, budget, family follow-up and holiday schedule verified.");
