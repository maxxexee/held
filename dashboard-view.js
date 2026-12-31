/**
 * Dashboard view helpers: DOM builders, date labels, busy state, and file
 * reading. Loaded as an ES module by dashboard.js.
 */

const STATUS_LABELS = { held: "Held", released: "Released", cancelled: "Cancelled" };
const MODE_LABELS = { send_later: "Send later", settle: "Settle" };
const MAX_FILE_BYTES = 3 * 1024 * 1024;
const ELEMENT_IDS = [
  "login-view", "app-view", "logout-button", "login-form", "login-password", "login-error",
  "login-submit", "dash-now", "last-tick", "stat-held", "stat-released", "stat-cancelled",
  "stat-next", "stat-next-label", "capsule-list", "capsule-empty", "capsule-banner",
  "new-capsule-button", "capsule-dialog", "capsule-form", "capsule-error", "capsule-submit",
  "capsule-subject", "capsule-opens", "capsule-body", "capsule-file", "capsule-file-label",
  "capsule-file-hint", "ask-form", "ask-question", "ask-submit", "ask-error", "answer-box",
  "answer-text", "answer-sources", "forget-status", "remember-form", "memory-title",
  "memory-text", "memory-file", "memory-audio", "memory-status", "remember-submit",
  "failure-line",
];

export function collectElements(byId) {
  const found = {};
  for (const id of ELEMENT_IDS) {
    const key = id.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    found[key] = byId(id);
  }
  return found;
}

export function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

export function localInputValue(date) {
  const pad = (value) => String(value).padStart(2, "0");
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  return `${day}T${time}`;
}

export function formatDay(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function formatMoment(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function openingLabel(entry) {
  if (!entry) return "";
  return entry.opensAt ? formatMoment(entry.opensAt) : entry.opensOn ?? "";
}

export function pollWhileVisible(refresh, intervalMs = 5000) {
  return setInterval(() => {
    if (document.visibilityState === "visible") refresh();
  }, intervalMs);
}

export function setBusy(button, busy, busyLabel) {
  if (busy) {
    if (!button.dataset.label) button.dataset.label = button.textContent;
    button.textContent = busyLabel;
  } else if (button.dataset.label) {
    button.textContent = button.dataset.label;
    delete button.dataset.label;
  }
  button.disabled = busy;
}

function readFileBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result ?? "");
      resolve(text.slice(text.indexOf(",") + 1));
    };
    reader.onerror = () => reject(new Error("Could not read that file."));
    reader.readAsDataURL(file);
  });
}

export async function filePayload(file) {
  if (!file) return null;
  if (file.size > MAX_FILE_BYTES) {
    throw new Error("That file is over 3 MB. Pick a smaller one.");
  }
  return { name: file.name, base64: await readFileBase64(file) };
}

export function capsuleCard(capsule) {
  const item = element("li", `dash-capsule is-${capsule.status}`);
  const top = element("div", "dash-capsule-top");
  top.append(
    element("span", "dash-chip dash-chip-mode", MODE_LABELS[capsule.mode] ?? capsule.mode),
    element("span", `dash-chip dash-chip-${capsule.status}`, STATUS_LABELS[capsule.status] ?? capsule.status),
    element("span", "dash-capsule-id", capsule.id),
  );
  item.append(top, element("h3", "dash-capsule-title", capsule.subject));
  const opens = openingLabel(capsule);
  const parts = [opens ? `Opens on ${opens}` : "No date", `to ${capsule.to}`];
  if (capsule.needsProof) parts.push("needs its proof in Box");
  if (capsule.fileCount === 1) parts.push("1 file in Box");
  if (capsule.fileCount > 1) parts.push(`${capsule.fileCount} files in Box`);
  item.append(element("p", "dash-capsule-meta", parts.join(" \u00b7 ")));
  if (capsule.body) item.append(element("p", "dash-capsule-text", capsule.body));
  const actions = element("div", "dash-capsule-actions");
  if (capsule.status === "held") {
    for (const [action, label, className] of [
      ["open", "Try to open", "btn btn-ghost btn-small"],
      ["cancel", "Cancel", "dash-text-btn"],
    ]) {
      const button = element("button", className, label);
      button.type = "button";
      button.dataset.action = action;
      button.dataset.id = capsule.id;
      actions.append(button);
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

export function sourceItems(matches) {
  return (matches ?? []).map((match) => {
    const item = element("li", "dash-source");
    const score = typeof match.score === "number" ? ` (${match.score.toFixed(3)})` : "";
    item.append(element("span", "dash-source-text", `${match.title ?? match.id}${score}`));
    if (match.id) {
      const button = element("button", "dash-text-btn", "Forget");
      button.type = "button";
      button.dataset.forgetId = match.id;
      item.append(button);
    }
    return item;
  });
}
