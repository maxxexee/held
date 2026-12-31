import {
  capsuleCard,
  collectElements,
  filePayload,
  formatDay,
  localInputValue,
  openingLabel,
  pollWhileVisible,
  setBusy,
  sourceItems,
} from "./dashboard-view.js";
import { createMemoryHandlers } from "./dashboard-memory.js";

const els = collectElements((id) => document.getElementById(id));

async function api(path, { method = "GET", body } = {}) {
  const options = { method, headers: {}, credentials: "same-origin" };
  if (body !== undefined) {
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }
  let response;
  try {
    response = await fetch(path, options);
  } catch {
    throw new Error("The Sprite did not answer. Try again.");
  }
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (response.status === 401 && path !== "/api/login") showLogin();
  if (!response.ok) throw new Error(data?.error ?? `Request failed (${response.status}).`);
  return data;
}

function showLogin() {
  els.loginView.hidden = false;
  els.appView.hidden = true;
  els.logoutButton.hidden = true;
  els.loginPassword.focus();
}

function showApp() {
  els.loginView.hidden = true;
  els.appView.hidden = false;
  els.logoutButton.hidden = false;
}

function showBanner(message, tone = "info") {
  els.capsuleBanner.textContent = message;
  els.capsuleBanner.dataset.tone = tone;
  els.capsuleBanner.hidden = false;
}

function renderOverview(data) {
  const counts = data.counts ?? {};
  els.statHeld.textContent = counts.held ?? 0;
  els.statReleased.textContent = counts.released ?? 0;
  els.statCancelled.textContent = counts.cancelled ?? 0;
  els.statNext.textContent = openingLabel(data.nextOpening) || "None";
  els.statNextLabel.textContent = data.nextOpening?.subject ?? "Nothing is waiting on a date.";
  els.dashNow.textContent = data.now ? formatDay(data.now) : "";
  els.lastTick.textContent = data.lastTick
    ? `Last check: ${data.lastTick}`
    : "No automatic check has run yet.";
  const failures = data.failures ?? [];
  els.failureLine.hidden = failures.length === 0;
  els.failureLine.textContent = failures.length
    ? `Release failed: ${failures.map((item) => `${item.subject ?? item.id}: ${item.error}`).join("; ")}`
    : "";
  const capsules = data.capsules ?? [];
  els.capsuleList.replaceChildren(...capsules.map(capsuleCard));
  els.capsuleList.hidden = capsules.length === 0;
  els.capsuleEmpty.hidden = capsules.length > 0;
}

async function loadOverview() {
  renderOverview(await api("/api/overview"));
}

async function enterApp() {
  showApp();
  els.capsuleBanner.hidden = true;
  try {
    await loadOverview();
  } catch (error) {
    showBanner(error.message, "error");
  }
}

async function submitLogin(event) {
  event.preventDefault();
  els.loginError.textContent = "";
  const password = els.loginPassword.value;
  if (password === "") {
    els.loginError.textContent = "Enter the owner password.";
    return;
  }
  setBusy(els.loginSubmit, true, "Signing in");
  try {
    await api("/api/login", { method: "POST", body: { password } });
    els.loginForm.reset();
    await enterApp();
  } catch (error) {
    els.loginError.textContent = error.message;
  } finally {
    setBusy(els.loginSubmit, false, "");
  }
}

async function logout() {
  let failed = false;
  try {
    await api("/api/logout", { method: "POST" });
  } catch {
    failed = true;
  }
  els.capsuleBanner.hidden = true;
  showLogin();
  if (failed) els.loginError.textContent = "Signed out here. The session ends on its own.";
}

async function handleCapsuleClick(event) {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const { action, id } = button.dataset;
  if (action === "cancel" && !window.confirm("Cancel this capsule? It will not be sent.")) return;
  setBusy(button, true, action === "cancel" ? "Cancelling" : "Checking");
  try {
    const path = `/api/capsules/${encodeURIComponent(id)}/${action}`;
    const result = await api(path, { method: "POST" });
    const tone = result.kind === "released" ? "success" : result.kind === "denied" ? "denied" : "info";
    showBanner(result.message, tone);
    try {
      await loadOverview();
    } catch (error) {
      showBanner(error.message, "error");
    }
  } catch (error) {
    showBanner(error.message, "error");
    setBusy(button, false, "");
  }
}

function applyMode() {
  const settleMode = els.capsuleForm.elements.mode.value === "settle";
  els.capsuleFile.required = settleMode;
  els.capsuleFileLabel.textContent = settleMode ? "Proof file (required)" : "Attachment (optional)";
  els.capsuleFileHint.textContent = settleMode
    ? "One file, up to 3 MB. Held checks it is still in Box on the date."
    : "One file, up to 3 MB. It is stored in Box and sent with the letter.";
}

function openDialog() {
  els.capsuleError.textContent = "";
  const now = new Date();
  els.capsuleOpens.min = localInputValue(now);
  if (els.capsuleOpens.value === "") {
    const later = new Date(now);
    later.setFullYear(later.getFullYear() + 1);
    later.setHours(9, 0, 0, 0);
    els.capsuleOpens.value = localInputValue(later);
  }
  applyMode();
  els.capsuleDialog.showModal();
  els.capsuleSubject.focus();
}

async function finishCapsule(result) {
  els.capsuleDialog.close();
  els.capsuleForm.reset();
  applyMode();
  showBanner(`Locked ${result.capsule.id}. Opens on ${openingLabel(result.capsule)}.`, "success");
  try {
    await loadOverview();
  } catch (error) {
    showBanner(error.message, "error");
  }
}

function capsulePayload() {
  const opensDate = new Date(els.capsuleOpens.value);
  if (Number.isNaN(opensDate.getTime())) throw new Error("Pick a valid date and time.");
  return {
    mode: els.capsuleForm.elements.mode.value,
    subject: els.capsuleSubject.value,
    body: els.capsuleBody.value,
    opensAt: opensDate.toISOString(),
  };
}

async function buildPayload() {
  const payload = capsulePayload();
  const file = els.capsuleFile.files[0] ?? null;
  if (payload.mode === "settle" && !file) throw new Error("Settle needs one proof file.");
  const attachment = await filePayload(file);
  if (attachment) payload.file = attachment;
  return payload;
}

async function submitCapsule(event) {
  event.preventDefault();
  els.capsuleError.textContent = "";
  if (!els.capsuleForm.reportValidity()) return;
  let payload;
  try {
    payload = await buildPayload();
  } catch (error) {
    els.capsuleError.textContent = error.message;
    return;
  }
  setBusy(els.capsuleSubmit, true, "Sealing");
  let result;
  try {
    result = await api("/api/capsules", { method: "POST", body: payload });
  } catch (error) {
    els.capsuleError.textContent = error.message;
    return;
  } finally {
    setBusy(els.capsuleSubmit, false, "");
  }
  await finishCapsule(result);
}

const memory = createMemoryHandlers({ els, api, setBusy, filePayload, sourceItems });

function wireEvents() {
  els.loginForm.addEventListener("submit", submitLogin);
  els.logoutButton.addEventListener("click", logout);
  els.capsuleList.addEventListener("click", handleCapsuleClick);
  els.newCapsuleButton.addEventListener("click", openDialog);
  els.capsuleForm.addEventListener("submit", submitCapsule);
  els.capsuleForm.addEventListener("change", (event) => {
    if (event.target.name === "mode") applyMode();
  });
  for (const button of els.capsuleDialog.querySelectorAll("[data-dialog-close]")) {
    button.addEventListener("click", () => els.capsuleDialog.close());
  }
  els.capsuleDialog.addEventListener("click", (event) => {
    if (event.target === els.capsuleDialog) els.capsuleDialog.close();
  });
  els.askForm.addEventListener("submit", memory.submitAsk);
  els.rememberForm.addEventListener("submit", memory.submitRemember);
  els.answerSources.addEventListener("click", memory.handleForgetClick);
  pollWhileVisible(() => !els.appView.hidden && loadOverview().catch(() => {}));
}

async function init() {
  wireEvents();
  try {
    const session = await api("/api/session");
    if (session?.authenticated) await enterApp();
    else showLogin();
  } catch (error) {
    showLogin();
    els.loginError.textContent = error.message;
  }
}

init();
