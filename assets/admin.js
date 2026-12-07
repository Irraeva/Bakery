const editor = document.querySelector("#editor");
const groups = ["К открытию", "До обеда", "К обеду", "К вечеру"];
let state;
let dirty = false;
let selectedDate = "";
let pendingPhotos = 0;
const escapeText = text => String(text).replace(/[&<>"']/g, value => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[value]);

async function api(path, options) {
  const response = await fetch(`/api/admin/${path}`, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? "Не удалось связаться с сайтом. Попробуйте ещё раз.");
  return data;
}

function report(message, error = false) {
  const status = editor.querySelector("#status");
  status.textContent = message;
  status.classList.toggle("error", error);
}

function updateSave() {
  editor.querySelector("#save").disabled = pendingPhotos > 0;
}

function markChanged() {
  dirty = true;
  report("Есть несохранённые изменения.");
}

function periodSelect(id, value, disabled = false) {
  return `<select data-period="${id}" ${disabled ? "disabled" : ""}>
    <option value="">Не запланировано</option>
    ${groups.map((label, index) => `<option value="${index}" ${value === index ? "selected" : ""}>${label}</option>`).join("")}</select>`;
}

function renderSchedule() {
  const { catalog } = state;
  const schedule = selectedDate ? catalog.dates[selectedDate] : catalog.regular;
  const chooser = selectedDate
    ? schedule
      ? '<button type="button" class="button outline" id="reset-date">Вернуть обычный график</button>'
      : '<button type="button" class="button outline" id="create-date">Изменить график на эту дату</button>'
    : "";
  editor.querySelector("#schedule").innerHTML = `
    <div class="schedule-tools"><label>Дата <input id="schedule-date" type="date" value="${selectedDate}"></label>
      <button type="button" class="button outline" id="default-date" ${selectedDate ? "" : "disabled"}>Обычный график</button>${chooser}</div>
    ${selectedDate && !schedule ? '<p>На эту дату действует обычный график.</p>' : ""}
    <div class="schedule-list">${catalog.items.map(item => `<label class="schedule-row"><span>${escapeText(item.name || "Новый товар")}</span>
      ${periodSelect(item.id, (schedule ?? catalog.regular)[item.id], !schedule)}</label>`).join("")}</div>`;
}

function photoPreview(item) {
  return item.photo ? `<img src="/photos/${item.photo}" alt="" width="56" height="48">` : '<span>Без фото</span>';
}

function renderProducts() {
  editor.querySelector("#products").innerHTML = state.catalog.items.map(item => `
    <div class="editor-product" data-id="${item.id}">
      <label class="edit-name">Название<input data-field="name" maxlength="120" value="${escapeText(item.name)}" required></label>
      <label>Вес, г<input data-field="weight" type="number" step="1" min="1" max="100000" value="${item.weight || ""}" required></label>
      <label>Цена, ₽<input data-field="price" type="number" step="1" min="1" max="1000000" value="${item.price || ""}" required></label>
      <div class="edit-photo"><span class="photo-preview">${photoPreview(item)}</span>
        <label class="button outline photo-label">Загрузить фото<input type="file" data-photo accept="image/jpeg,image/png,image/webp"></label>
        <button type="button" class="text-button" data-remove-photo ${item.photo ? "" : "hidden"}>Убрать фото</button></div>
      <label class="edit-ingredients">Точный состав<textarea data-field="ingredients" maxlength="800" rows="2" placeholder="Заполните по техкарте пекарни">${escapeText(item.ingredients ?? "")}</textarea></label>
    </div>`).join("");
}

function start() {
  editor.innerHTML = `<form id="catalog-form"><fieldset id="fields">
    <section class="admin-section"><h2>График выпечки</h2><div id="schedule"></div></section>
    <section class="admin-section"><div class="admin-heading"><h2>Товары и цены</h2>
      <button class="button outline" id="add-item" type="button">Добавить товар</button></div><div id="products"></div></section>
    </fieldset><div class="save-bar"><button class="button primary" id="save">Сохранить изменения</button>
    <p id="status" role="status" aria-live="polite"></p></div></form>`;
  editor.removeAttribute("aria-busy");
  renderSchedule();
  renderProducts();
}

editor.addEventListener("input", event => {
  const field = event.target.dataset.field;
  if (!field) return;
  const item = state.catalog.items.find(product => product.id === event.target.closest("[data-id]").dataset.id);
  item[field] = field === "name" || field === "ingredients" ? event.target.value : event.target.valueAsNumber || 0;
  if (field === "name") renderSchedule();
  markChanged();
});

editor.addEventListener("change", async event => {
  const target = event.target;
  if (target.id === "schedule-date") {
    selectedDate = target.value;
    renderSchedule();
    return;
  }
  if (target.dataset.period) {
    const schedule = selectedDate ? state.catalog.dates[selectedDate] : state.catalog.regular;
    if (target.value === "") delete schedule[target.dataset.period];
    else schedule[target.dataset.period] = Number(target.value);
    markChanged();
    return;
  }
  if (!target.matches("[data-photo]") || !target.files[0]) return;
  const photo = target.files[0];
  if (photo.size > 3 * 1024 * 1024) {
    target.value = "";
    report("Максимальный размер фото — 3 МБ.", true);
    return;
  }
  const row = target.closest("[data-id]");
  const item = state.catalog.items.find(product => product.id === row.dataset.id);
  target.disabled = true;
  pendingPhotos++;
  updateSave();
  report("Загружаем фото…");
  try {
    item.photo = (await api("photo", { method: "POST", body: photo })).id;
    row.querySelector(".photo-preview").innerHTML = photoPreview(item);
    row.querySelector("[data-remove-photo]").hidden = false;
    markChanged();
  } catch (error) {
    report(error.message, true);
  } finally {
    target.disabled = false;
    target.value = "";
    pendingPhotos--;
    updateSave();
  }
});

editor.addEventListener("click", event => {
  const button = event.target.closest("button");
  if (!button || !state) return;
  const { catalog } = state;
  if (button.id === "default-date") {
    selectedDate = "";
    renderSchedule();
  }
  if (button.id === "create-date") {
    catalog.dates[selectedDate] = { ...catalog.regular };
    renderSchedule();
    markChanged();
  }
  if (button.id === "reset-date") {
    delete catalog.dates[selectedDate];
    renderSchedule();
    markChanged();
  }
  if (button.id === "add-item") {
    if (pendingPhotos) return report("Дождитесь загрузки фото.");
    catalog.items.unshift({ id: crypto.randomUUID(), name: "", weight: 0, price: 0, photo: null });
    renderProducts();
    renderSchedule();
    editor.querySelector("[data-field='name']").focus();
    markChanged();
  }
  if (button.matches("[data-remove-photo]")) {
    const row = button.closest("[data-id]");
    if (row.querySelector("[data-photo]").disabled) return;
    const item = catalog.items.find(product => product.id === row.dataset.id);
    item.photo = null;
    row.querySelector(".photo-preview").innerHTML = photoPreview(item);
    button.hidden = true;
    markChanged();
  }
});

editor.addEventListener("submit", async event => {
  event.preventDefault();
  const fields = editor.querySelector("#fields");
  const save = editor.querySelector("#save");
  if (pendingPhotos || save.disabled) return;
  fields.disabled = true;
  save.disabled = true;
  report("Сохраняем изменения…");
  try {
    state = await api("catalog", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(state),
    });
    dirty = false;
    renderProducts();
    renderSchedule();
    report("Изменения сохранены и видны на сайте.");
  } catch (error) {
    report(error.message, true);
  } finally {
    fields.disabled = false;
    updateSave();
  }
});

window.addEventListener("beforeunload", event => {
  if (!dirty && !pendingPhotos) return;
  event.preventDefault();
  event.returnValue = "";
});

const historyButton = document.querySelector("#load-questions");
if (historyButton) {
  let next = null;
  historyButton.addEventListener("click", async () => {
    const results = document.querySelector("#question-results");
    historyButton.disabled = true;
    try {
      const { entries, next: following, topics } = await api(`questions${next ? `?before=${next}` : ""}`);
      if (!next) results.replaceChildren();
      if (!next && topics.length) {
        const summary = document.createElement("p");
        summary.textContent = topics.map(({ topic, count }) => `${topic}: ${count}`).join(" · ");
        results.append(summary);
      }
      if (!entries.length) results.textContent = "Покупатели ещё не задавали вопросов.";
      for (const entry of entries) {
        const article = document.createElement("article");
        const date = document.createElement("small");
        date.textContent = new Date(entry.created_at).toLocaleString("ru-RU", { timeZone: "Asia/Irkutsk", dateStyle: "short", timeStyle: "short" });
        const question = document.createElement("p");
        question.textContent = entry.question;
        article.append(date, question);
        results.append(article);
      }
      next = following;
      historyButton.textContent = next ? "Показать предыдущие вопросы" : "Обновить историю";
    } catch (error) {
      results.textContent = error.message;
      next = null;
    } finally {
      historyButton.disabled = false;
    }
  });
}

try {
  state = await api("catalog");
  start();
} catch (error) {
  editor.removeAttribute("aria-busy");
  editor.textContent = error.message;
}
