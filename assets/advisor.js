const dialog = document.querySelector("#advisor");
const openButton = document.querySelector("#advisor-open");
const log = dialog.querySelector("#advisor-log");
const status = dialog.querySelector("#advisor-status");
const suggestions = dialog.querySelector("#advisor-suggestions");
const voiceButton = dialog.querySelector("#advisor-voice");
const muteButton = dialog.querySelector("#advisor-mute");
const form = dialog.querySelector("#advisor-form");
const input = dialog.querySelector("#advisor-input");
const sendButton = dialog.querySelector("#advisor-send");
const number = new Intl.NumberFormat("ru-RU");
let current;

async function advisorRequest(action, options = {}) {
  const response = await fetch(`/api/advisor/${action}`, options);
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error ?? "Не удалось связаться с консультантом.");
  }
  return response;
}

function message(text, isUser = false) {
  const bubble = document.createElement("article");
  bubble.className = isUser ? "advisor-message user" : "advisor-message";
  bubble.setAttribute("aria-label", isUser ? "Вы" : "Помощник");
  const paragraph = document.createElement("p");
  paragraph.textContent = text;
  bubble.append(paragraph);
  log.append(bubble);
  log.scrollTop = log.scrollHeight;
  return bubble;
}

function showAnswer(answer) {
  const bubble = message(answer.text);
  if (answer.products.length) {
    const list = document.createElement("ul");
    list.className = "advisor-options";
    for (const product of answer.products) {
      const row = document.createElement("li");
      const name = document.createElement("strong");
      name.textContent = `${product.name}, ${number.format(product.weight)} г — ${number.format(product.price)} ₽`;
      const reason = document.createElement("small");
      reason.textContent = product.reason;
      row.append(name, reason);
      list.append(row);
    }
    bubble.append(list);
  }
  for (const [label, href] of [
    ["Позвонить в пекарню", answer.phone ? "tel:+79085915979" : null],
    ["Пример рецептуры", answer.source],
  ]) {
    if (!href) continue;
    const link = document.createElement("a");
    link.textContent = label;
    link.href = href;
    if (href.startsWith("https:")) {
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    }
    bubble.append(link);
  }
  log.scrollTop = log.scrollHeight;
}

function showState(session, label, listening = false) {
  if (current !== session) return;
  status.textContent = label;
  session.stream?.getAudioTracks().forEach(track => { track.enabled = listening; });
  sendButton.disabled = session.busy;
}

function stopMic(session) {
  session.micTicket++;
  session.stream?.getTracks().forEach(track => track.stop());
  session.mic?.disconnect();
  session.source?.disconnect();
  session.stream = session.source = session.mic = null;
  session.frames = [];
  session.preroll = [];
  session.silence = 0;
  voiceButton.setAttribute("aria-pressed", "false");
  voiceButton.textContent = "Включить разговор";
}

function prepareAudio(session) {
  session.audioContext ??= new AudioContext();
  return session.audioContext.resume();
}

async function speak(session, answer) {
  if (session.muted || !session.ready || !session.audioContext) return;
  const text = answer.products.reduce((out, product) =>
    `${out} ${product.name}, ${product.weight} граммов, ${product.price} рублей. ${product.reason}`, answer.text);
  const response = await advisorRequest("speak", {
    method: "POST", body: text.replaceAll("₽", "рублей").replaceAll(" чел.", " человек"), signal: session.abort.signal,
  });
  const audio = await session.audioContext.decodeAudioData(await response.arrayBuffer());
  if (current !== session || session.muted) return;
  const player = session.audioContext.createBufferSource();
  player.buffer = audio;
  player.connect(session.audioContext.destination);
  session.player = player;
  showState(session, "Отвечаю…");
  dialog.setAttribute("data-speaking", "");
  try {
    await new Promise(resolve => {
      player.addEventListener("ended", resolve, { once: true });
      player.start();
    });
  } finally {
    player.disconnect();
    if (current === session) dialog.removeAttribute("data-speaking");
    session.player = null;
  }
}

async function send(session, question, pcm) {
  if (current !== session || session.busy || (!question && !pcm)) return;
  session.busy = true;
  session.frames = [];
  session.preroll = [];
  session.silence = 0;
  showState(session, pcm ? "Распознаю вопрос…" : "Подбираю ответ…");
  let issue = "";
  try {
    if (pcm) {
      const result = await advisorRequest("recognize", { method: "POST", body: pcm, signal: session.abort.signal });
      question = (await result.json()).question;
    }
    if (current !== session) return;
    if (!question) {
      issue = "Вопрос не разобрала. Повторите или напишите его.";
      return;
    }
    message(question, true);
    suggestions.hidden = true;
    showState(session, "Подбираю ответ…");
    const response = await advisorRequest("ask", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question, context: session.context }), signal: session.abort.signal,
    });
    const answer = await response.json();
    if (current !== session) return;
    session.context = answer.context;
    showAnswer(answer);
    try { await speak(session, answer); }
    catch {
      if (current === session) issue = "Озвучить ответ не удалось. Его можно прочитать в диалоге.";
    }
  } catch (error) {
    if (current === session) issue = error.message;
  } finally {
    session.busy = false;
    if (current === session) showState(session, issue || (session.stream ? "Слушаю ваш вопрос" : "Можно задать следующий вопрос"), Boolean(session.stream));
  }
}

function receiveAudio(session, frame) {
  if (current !== session || !session.stream || session.busy) return;
  const energy = Math.sqrt(frame.reduce((sum, sample) => sum + sample * sample, 0) / frame.length) / 32768;
  const audible = energy >= (session.frames.length ? 0.012 : 0.022);
  if (!session.frames.length) {
    session.preroll.push(frame);
    if (session.preroll.length > 4) session.preroll.shift();
    if (audible) session.frames = session.preroll;
    return;
  }
  session.frames.push(frame);
  session.silence = audible ? 0 : session.silence + 1;
  if (session.silence < 13 && session.frames.length < 230) return;
  const pcm = new Int16Array(session.frames.length * frame.length);
  session.frames.forEach((chunk, index) => pcm.set(chunk, index * frame.length));
  void send(session, "", pcm.buffer);
}

async function toggleVoice(session) {
  if (session.stream) {
    stopMic(session);
    showState(session, "Микрофон выключен");
    return;
  }
  if (!session.ready) {
    showState(session, "Голосовой режим недоступен. Напишите вопрос.");
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode) {
    showState(session, "Микрофон недоступен в этом браузере. Напишите вопрос.");
    return;
  }
  const ticket = ++session.micTicket;
  voiceButton.disabled = true;
  let stream;
  try {
    await prepareAudio(session);
    session.worklet ??= session.audioContext.audioWorklet.addModule("/advisor-mic.js");
    await session.worklet;
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
    if (current !== session || ticket !== session.micTicket) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    session.muted = false;
    muteButton.setAttribute("aria-pressed", "false");
    session.stream = stream;
    session.source = session.audioContext.createMediaStreamSource(stream);
    session.mic = new AudioWorkletNode(session.audioContext, "bakery-mic", { numberOfOutputs: 0 });
    session.mic.port.onmessage = event => receiveAudio(session, event.data);
    session.source.connect(session.mic);
    voiceButton.setAttribute("aria-pressed", "true");
    voiceButton.textContent = "Выключить микрофон";
    showState(session, session.busy ? "Подождите ответа" : "Слушаю ваш вопрос", !session.busy);
  } catch {
    stream?.getTracks().forEach(track => track.stop());
    if (current === session) {
      stopMic(session);
      showState(session, "Микрофон недоступен. Можно написать вопрос.");
    }
  } finally {
    if (current === session) voiceButton.disabled = false;
  }
}

openButton.addEventListener("click", async () => {
  const session = { context: {}, muted: false, ready: false, busy: false, micTicket: 0, frames: [], preroll: [], silence: 0, abort: new AbortController() };
  current = session;
  log.replaceChildren();
  suggestions.hidden = false;
  input.value = "";
  voiceButton.disabled = true;
  muteButton.setAttribute("aria-pressed", "false");
  showState(session, "Можно написать вопрос");
  message("Здравствуйте! Подскажу, что сегодня запланировано, и помогу выбрать выпечку.");
  dialog.showModal();
  try {
    const { voice } = await (await advisorRequest("status")).json();
    if (current === session) {
      session.ready = voice;
      showState(session, voice ? "Можно писать или говорить" : "Можно написать вопрос");
    }
  } catch {
    if (current === session) showState(session, "Напишите вопрос для консультанта");
  } finally {
    if (current === session) voiceButton.disabled = false;
  }
});

dialog.addEventListener("close", () => {
  const session = current;
  current = null;
  if (!session) return;
  session.abort.abort();
  stopMic(session);
  session.player?.stop();
  session.audioContext?.close();
  dialog.removeAttribute("data-speaking");
  log.replaceChildren();
  input.value = "";
  openButton.focus();
});

voiceButton.addEventListener("click", () => { if (current) void toggleVoice(current); });
muteButton.addEventListener("click", () => {
  if (!current) return;
  current.muted = !current.muted;
  muteButton.setAttribute("aria-pressed", String(current.muted));
  if (current.muted) {
    stopMic(current);
    current.player?.stop();
    showState(current, "Режим без звука");
  } else showState(current, "Озвучивание включено");
});

function sendText(question) {
  const session = current;
  if (!session || session.busy || !question) return;
  if (session.ready && !session.muted && window.AudioContext) void prepareAudio(session).catch(() => {});
  input.value = "";
  void send(session, question);
}

form.addEventListener("submit", event => {
  event.preventDefault();
  sendText(input.value.trim());
});
suggestions.addEventListener("click", event => {
  const button = event.target.closest("button");
  if (button) sendText(button.textContent);
});
