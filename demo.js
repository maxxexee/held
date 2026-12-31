/**
 * Judge demo page: loads the isolated session state, renders seeded capsules,
 * memories, and history, and handles early-open, create, cancel, and ask.
 */

const STATUS_LABELS = { held: "Held", released: "Released", cancelled: "Cancelled" };
const MODE_LABELS = { send_later: "Send later", settle: "Settle" };
const POLL_MS = 4000;

const els = {
  lastTick: byId("demo-last-tick"), now: byId("demo-now"),
  statHeld: byId("demo-stat-held"), statReleased: byId("demo-stat-released"),
  statCancelled: byId("demo-stat-cancelled"), statNext: byId("demo-stat-next"),
  statNextLabel: byId("demo-stat-next-label"), result: byId("demo-result"),
  capsuleList: byId("demo-capsule-list"), history: byId("demo-history"),
  askForm: byId("demo-ask-form"), askQuestion: byId("demo-ask-question"),
  askSubmit: byId("demo-ask-submit"), askError: byId("demo-ask-error"),
  answerBox: byId("demo-answer-box"), answerText: byId("demo-answer-text"),
  answerSources: byId("demo-answer-sources"), memoryList: byId("demo-memory-list"),
  createForm: byId("demo-create-form"), subject: byId("demo-subject"),
  body: byId("demo-body"), email: byId("demo-email"),
  createSubmit: byId("demo-create-submit"), createError: byId("demo-create-error"),
  createStatus: byId("demo-create-status"),
};

let pendingId = null;

function byId(id) {
  return document.getElementById(id);
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

async function api(path, options = {}) {
  const init = { method: options.method ?? "GET", headers: {} };
  if (options.body !== undefined) {
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(options.body);
  }
  const response = await fetch(path, init);
  let data = {};
  try {
    data = await response.json();
  } catch {
    data = {};
  }
  if (!response.ok) throw new Error(data.error ?? "Something went wrong.");
  return data;
}

const MOMENT_FORMAT = {
  month: "short", day: "numeric", year: "numeric",
  hour: "numeric", minute: "2-digit", second: "2-digit",
};
const SHORT_MOMENT_FORMAT = { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" };

function formatMoment(iso, format = MOMENT_FORMAT) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("en-US", format);
}

function formatDay(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function setBusy(button, busy, busyLabel) {
  if (busy) {
    if (!button.dataset.label) button.dataset.label = button.textContent;
    button.textContent = busyLabel;
  } else if (button.dataset.label) {
    button.textContent = button.dataset.label;
    delete button.dataset.label;
  }
  button.disabled = busy;
}

function showResult(message, tone) {
  els.result.textContent = message;
  els.result.dataset.tone = tone ?? "";
  els.result.hidden = false;
}

function openingLabel(capsule) {
  return capsule.opensAt ? formatMoment(capsule.opensAt) : capsule.opensOn ?? "";
}

function capsuleCard(capsule) {
  const item = element("li", `dash-capsule is-${capsule.status}`);
  const top = element("div", "dash-capsule-top");
  top.append(
    element("span", "dash-chip dash-chip-mode", MODE_LABELS[capsule.mode] ?? capsule.mode),
    element("span", `dash-chip dash-chip-${capsule.status}`, STATUS_LABELS[capsule.status] ?? capsule.status),
    element("span", "dash-capsule-id", capsule.own ? "yours" : capsule.id),
  );
  item.append(top, element("h3", "dash-capsule-title", capsule.subject));
  const opens = openingLabel(capsule);
  const target = capsule.to === "sample owner inbox" ? "sample inbox" : capsule.to;
  const parts = [opens ? `Opens ${opens}` : "No date", `to ${target}`];
  if (capsule.needsProof) parts.push("needs its proof in Box");
  if (capsule.fileCount > 0) parts.push(`${capsule.fileCount} file in Box`);
  item.append(element("p", "dash-capsule-meta", parts.join(" \u00b7 ")));
  if (capsule.body) item.append(element("p", "dash-capsule-text", capsule.body));
  const actions = element("div", "dash-capsule-actions");
  if (capsule.status === "held") {
    const open = element("button", "btn btn-ghost btn-small", "Try to open early");
    open.type = "button";
    open.dataset.action = "open";
    open.dataset.id = capsule.id;
    actions.append(open);
    if (capsule.own) {
      const cancel = element("button", "dash-text-btn", "Cancel");
      cancel.type = "button";
      cancel.dataset.action = "cancel";
      cancel.dataset.id = capsule.id;
      actions.append(cancel);
    }
  } else if (capsule.status === "released") {
    const note = capsule.releasedAt ? `Released ${formatMoment(capsule.releasedAt)}` : "Released";
    actions.append(element("span", "dash-capsule-note", note));
  } else {
    actions.append(element("span", "dash-capsule-note", "Cancelled. It will not be sent."));
  }
  item.append(actions);
  return item;
}

function renderCapsules(state) {
  const current = new Map(state.capsules.map((capsule) => [capsule.id, capsule]));
  if (pendingId) {
    const tracked = current.get(pendingId);
    if (tracked && tracked.status === "released") {
      showResult("Opened. Check your inbox if you gave an email, or read the letter in its card.", "success");
      pendingId = null;
    }
  }
  const fragment = document.createDocumentFragment();
  for (const capsule of state.capsules) fragment.append(capsuleCard(capsule));
  els.capsuleList.replaceChildren(fragment);
}

function renderHistory(history) {
  const fragment = document.createDocumentFragment();
  for (const event of history) {
    const item = element("li", `demo-history-item is-${event.kind}`);
    const head = element("div", "demo-history-head");
    head.append(
      element("span", "demo-history-kind", event.kind === "failed" ? "failed" : event.kind),
      element("strong", "", event.subject),
      element("span", "demo-history-at", formatMoment(event.at, SHORT_MOMENT_FORMAT)),
    );
    item.append(head, element("span", "", event.detail));
    fragment.append(item);
  }
  els.history.replaceChildren(fragment);
}

function renderMemories(memories) {
  const fragment = document.createDocumentFragment();
  for (const memory of memories) {
    const item = element("li", "demo-memory");
    item.append(element("strong", "", memory.title), element("span", "", memory.text));
    fragment.append(item);
  }
  els.memoryList.replaceChildren(fragment);
}

function renderState(state) {
  els.lastTick.textContent = state.lastTick.replace(/^Tick \S+: /, "Last check: ");
  els.now.textContent = formatDay(state.now);
  els.statHeld.textContent = String(state.counts.held ?? 0);
  els.statReleased.textContent = String(state.counts.released ?? 0);
  els.statCancelled.textContent = String(state.counts.cancelled ?? 0);
  if (state.nextOpening) {
    els.statNext.textContent = formatMoment(state.nextOpening.opensAt);
    els.statNextLabel.textContent = state.nextOpening.subject;
  } else {
    els.statNext.textContent = "None";
    els.statNextLabel.textContent = "Nothing is waiting on a date.";
  }
  renderCapsules(state);
  renderHistory(state.history);
  renderMemories(state.memories);
}

async function loadState() {
  const state = await api("/api/demo/state");
  renderState(state);
  return state;
}

async function handleCapsuleClick(event) {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const { action, id } = button.dataset;
  const busyLabel = action === "open" ? "Checking" : "Cancelling";
  setBusy(button, true, busyLabel);
  try {
    const data = await api(`/api/demo/capsules/${encodeURIComponent(id)}/${action}`, {
      method: "POST",
    });
    const tone = data.result.kind === "denied" ? "denied" : data.result.kind === "released" ? "success" : "";
    showResult(data.result.message, tone);
    renderState(data.state);
  } catch (error) {
    showResult(error.message, "error");
  } finally {
    setBusy(button, false, busyLabel);
  }
}

async function handleCreate(event) {
  event.preventDefault();
  els.createError.textContent = "";
  els.createStatus.textContent = "";
  delete els.createStatus.dataset.tone;
  setBusy(els.createSubmit, true, "Sealing");
  try {
    const when = els.createForm.querySelector('input[name="when"]:checked')?.value ?? "now";
    const data = await api("/api/demo/capsules", {
      method: "POST",
      body: {
        subject: els.subject.value,
        body: els.body.value,
        email: els.email.value,
        when,
      },
    });
    const result = data.result;
    pendingId = result.kind === "held" ? result.capsule.id : null;
    els.createStatus.textContent = result.message;
    els.createStatus.dataset.tone = "success";
    els.createForm.reset();
    renderState(data.state);
  } catch (error) {
    els.createError.textContent = error.message;
  } finally {
    setBusy(els.createSubmit, false, "Sealing");
  }
}

async function handleAsk(event) {
  event.preventDefault();
  els.askError.textContent = "";
  els.answerBox.hidden = true;
  setBusy(els.askSubmit, true, "Asking");
  try {
    const data = await api("/api/demo/ask", {
      method: "POST",
      body: { question: els.askQuestion.value },
    });
    els.answerText.textContent = data.answer;
    const sources = document.createDocumentFragment();
    for (const match of data.matches ?? []) {
      const item = element("li", "dash-source");
      item.append(element("span", "dash-source-text", match.title ?? match.id));
      sources.append(item);
    }
    els.answerSources.replaceChildren(sources);
    els.answerBox.hidden = false;
  } catch (error) {
    els.askError.textContent = error.message;
  } finally {
    setBusy(els.askSubmit, false, "Asking");
  }
}

function bindEvents() {
  els.capsuleList.addEventListener("click", handleCapsuleClick);
  els.createForm.addEventListener("submit", handleCreate);
  els.askForm.addEventListener("submit", handleAsk);
  document.querySelectorAll("[data-demo-question]").forEach((button) => {
    button.addEventListener("click", () => {
      els.askQuestion.value = button.dataset.demoQuestion;
      els.askForm.requestSubmit();
    });
  });
  setInterval(() => {
    if (document.visibilityState === "visible") loadState().catch(() => {});
  }, POLL_MS);
}

bindEvents();
loadState().catch((error) => showResult(error.message, "error"));
