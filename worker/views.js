const periods = ["К открытию", "До обеда", "К обеду", "К вечеру"];
const localDateFormat = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Irkutsk", year: "numeric", month: "2-digit", day: "2-digit" });
const displayDateFormat = new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Irkutsk", weekday: "long", day: "numeric", month: "long" });
const money = new Intl.NumberFormat("ru-RU");
const phoneHref = "tel:+79085915979";
const phone = `<a href="${phoneHref}">+7 (908) 591-59-79</a>`;
const addresses = [
  ["ул. Ленина, 28А", "106.534443,51.287689", "70030076139921986"],
  ["ул. Ленина, 13", "106.530266,51.286562", "70030076167782059"],
  ["ул. Почтовая, 2", "106.528802,51.280044", "70030076167666323"],
];

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function html(title, contents, { script = "", robots = "", status = 200 } = {}) {
  return response(`<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<meta name="description" content="Выпечка на сегодня, цены и адреса трёх точек «Настоящей пекарни» в Гусиноозёрске.">
<meta name="theme-color" content="#292018">${robots}
<link rel="stylesheet" href="/styles.css?v=${ASSETS.styleVersion}">${script}</head><body>${contents}</body></html>`, "text/html; charset=utf-8", status);
}

function brand() {
  return '<a class="brand" href="/" aria-label="Настоящая пекарня — главная"><span class="brand-mark" aria-hidden="true">Н</span><span>Настоящая<br>пекарня</span></a>';
}

function renderMenu(catalog, now, withAdvisor) {
  const date = localDateFormat.format(now);
  const schedule = catalog.dates[date] ?? catalog.regular;
  const activePeriods = periods.map((label, index) => ({
    label,
    index,
    items: catalog.items.filter(item => schedule[item.id] === index),
  })).filter(period => period.items.length > 0);
  const groups = activePeriods.map(({ label, index, items }) => {
    return `<section class="period" aria-labelledby="period-${index}"><h3 id="period-${index}">${label}</h3>
      <div class="menu-items">${items.map(item => `<article class="product${item.photo ? " with-photo" : ""}">
        ${item.photo ? `<img src="/photos/${item.photo}" alt="" loading="lazy" decoding="async" width="104" height="80">` : ""}
        <div class="product-label"><h4>${escapeHtml(item.name)}</h4><span>${money.format(item.weight)} г</span></div>
        <strong class="price">${money.format(item.price)} ₽</strong>
      </article>`).join("")}</div></section>`;
  }).join("");
  return `<section class="menu wrap" id="menu" aria-labelledby="menu-title">
    <header class="section-header"><div class="menu-heading"><div class="menu-meta"><p class="eyebrow"><time datetime="${date}">${displayDateFormat.format(now)}</time></p>
    ${withAdvisor ? '<button class="button primary advisor-launch" type="button" id="advisor-open" aria-haspopup="dialog">Помочь с выбором?</button>' : ""}</div>
    <h2 id="menu-title">Сегодня в продаже</h2></div>
    <p class="menu-note">Выпечка по плану на сегодня<br><a href="${phoneHref}">Уточнить наличие по телефону</a></p></header>
    ${groups ? `<nav class="menu-jumps" aria-label="Время выпечки">
      ${activePeriods.map(({ label, index }) => `<a href="#period-${index}">${label}</a>`).join("")}
    </nav><div class="periods">${groups}</div>` : '<p class="empty">На сегодня выпечка не запланирована.</p>'}
  </section>`;
}

function renderLocations() {
  return `<section class="locations" id="locations" aria-labelledby="locations-title"><div class="wrap">
    <header class="section-header"><div><p class="eyebrow">Гусиноозёрск</p><h2 id="locations-title">Наши пекарни</h2></div>
    <div class="contact"><span>Общий телефон</span>${phone}</div></header>
    <div class="location-grid">${addresses.map(([address, coordinates, buildingId]) => {
      const destination = encodeURIComponent(`|${coordinates};${buildingId}`);
      const link = `https://2gis.ru/gusinoozyorsk/directions/points/${destination}`;
      return `<article class="location"><h3>${address}</h3><p>Ежедневно, 8:00–20:00</p>
        <a class="route" href="${link}" target="_blank" rel="noopener noreferrer" aria-label="Построить маршрут: ${address}">Построить маршрут</a></article>`;
    }).join("")}</div>
  </div></section>`;
}

function storefront(catalog, now, withAdvisor) {
  return html("Настоящая пекарня — меню на сегодня, Гусиноозёрск", `
    <header class="site-header"><div class="wrap topbar">${brand()}
      <nav aria-label="Разделы сайта"><a href="#menu">Меню дня</a><a href="#locations">Адреса</a></nav>
      <div class="top-phone">${phone}</div>
    </div></header>
    <main>
      <section class="hero has-cover">
        <div class="wrap hero-inner"><div class="hero-copy"><p class="eyebrow">Пекарня в Гусиноозёрске</p>
          <h1>Настоящая<br> пекарня</h1>
          <p>Пироги, пирожки и другая выпечка по расписанию дня.</p>
          <a class="button primary" href="#menu">Посмотреть меню</a>
        </div></div>
        <img class="hero-photo" src="/cover.jpg" alt="" width="1200" height="800" fetchpriority="high">
      </section>
      ${renderMenu(catalog, now, withAdvisor)}
      ${renderLocations()}
    </main>
    <footer><div class="wrap footer-inner">${brand()}<a href="/admin">Вход для администратора</a></div></footer>
    ${withAdvisor ? advisorMarkup() : ""}
  `, { script: withAdvisor ? '<script src="/advisor.js" type="module"></script>' : "" });
}

function adminPage(request, env) {
  const authenticated = Boolean(request.headers.get("oai-authenticated-user-id"));
  const hasAccess = adminAuthorized(request, env);
  return html("Управление пекарней", `
    <header class="site-header"><div class="wrap topbar">${brand()}<a href="/">К каталогу</a></div></header>
    <main class="wrap admin"><h1>Управление пекарней</h1>
    ${hasAccess ? `${env.LOCAL_PREVIEW ? '<form method="post" action="/local-signout"><button class="text-button" type="submit">Выйти из редактора</button></form>' : ''}
      <div id="editor" aria-busy="true"><p>Загружаем каталог…</p></div>
      ${env.LOCAL_PREVIEW ? '<section id="advisor-history" class="admin-section"><h2>Вопросы покупателей</h2><button class="button outline" type="button" id="load-questions">Показать историю</button><div id="question-results" aria-live="polite"></div></section>' : ""}` :
      authenticated ? '<p>Эта учётная запись не имеет доступа к управлению каталогом.</p><a class="button outline" href="/signout-with-chatgpt?return_to=%2Fadmin" target="_top">Выйти из аккаунта</a>' :
      env.LOCAL_PREVIEW ? '<p>Войдите, чтобы редактировать товары и график выпечки.</p><a class="button primary" href="/local-signin">Войти в редактор</a>' :
      '<p>Войдите под учётной записью администратора, чтобы редактировать товары и график выпечки.</p><a class="button primary" href="/signin-with-chatgpt?return_to=%2Fadmin" target="_top">Войти через ChatGPT</a>'}
    </main>`, {
    robots: '<meta name="robots" content="noindex">',
    script: hasAccess ? '<script src="/admin.js" type="module"></script>' : "",
    status: authenticated && !hasAccess ? 403 : 200,
  });
}
