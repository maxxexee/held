document.documentElement.classList.add("js");

const COPY_RESET_MS = 2000;
const DENY_MS = 2400;
const YEAR_TICK_MS = 80;
const REVEAL_STAGGER_MS = 70;
const REVEAL_STAGGER_MAX = 5;

const CAPSULE_SEALED_MESSAGE = "Sealed today. It opens on January 1, 2032.";
const CAPSULE_DENIED_MESSAGE =
  "Not yet. This capsule opens on January 1, 2032. " +
  "Reply EDIT to change the date or CANCEL to delete it.";
const CAPSULE_OPEN_MESSAGE = "It wakes. The letter and photo bundle land in the inbox.";
const CAPSULE_HINT_SEALED = "Click the envelope to test the lock";
const CAPSULE_HINT_OPEN = "Click the envelope to seal it again";

const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

const copyButtons = document.querySelectorAll("[data-copy]");

for (const button of copyButtons) {
  const label = button.querySelector(".copy-text");
  let resetTimer;

  button.addEventListener("click", async () => {
    let copied = false;
    try {
      await navigator.clipboard.writeText(button.dataset.copy);
      copied = true;
    } catch {
      copied = false;
    }

    label.textContent = copied ? "Copied" : "Select and copy";
    button.dataset.state = copied ? "copied" : "failed";

    clearTimeout(resetTimer);
    resetTimer = setTimeout(() => {
      label.textContent = "Copy";
      delete button.dataset.state;
    }, COPY_RESET_MS);
  });
}

for (const link of document.querySelectorAll("[data-placeholder]")) {
  link.addEventListener("click", (event) => event.preventDefault());
}

function initReveal() {
  const targets = document.querySelectorAll("[data-reveal]");
  if (!targets.length) return;

  for (const el of targets) {
    const group = [...el.parentElement.querySelectorAll("[data-reveal]")];
    const index = Math.min(group.indexOf(el), REVEAL_STAGGER_MAX);
    el.style.setProperty("--reveal-delay", `${index * REVEAL_STAGGER_MS}ms`);
  }

  if (prefersReducedMotion.matches || !("IntersectionObserver" in window)) {
    for (const el of targets) el.classList.add("is-visible");
    return;
  }

  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add("is-visible");
      observer.unobserve(entry.target);
    }
  }, { rootMargin: "0px 0px -8% 0px", threshold: 0.08 });

  for (const el of targets) observer.observe(el);
}

function setCapsuleYear(el, value) {
  el.year.textContent = String(value);
}

function countCapsuleYears(el, target, state) {
  window.clearInterval(state.yearTimer);
  const start = Number(el.year.textContent);
  if (prefersReducedMotion.matches || start === target) {
    setCapsuleYear(el, target);
    return;
  }
  const step = start < target ? 1 : -1;
  state.yearTimer = window.setInterval(() => {
    const next = Number(el.year.textContent) + step;
    setCapsuleYear(el, next);
    if (next === target) window.clearInterval(state.yearTimer);
  }, YEAR_TICK_MS);
}

function denyCapsule(capsule, el, state) {
  if (state.isOpen) return;
  window.clearTimeout(state.denyTimer);
  capsule.classList.remove("is-denied");
  void capsule.offsetWidth;
  capsule.classList.add("is-denied");
  el.message.textContent = CAPSULE_DENIED_MESSAGE;
  state.denyTimer = window.setTimeout(() => capsule.classList.remove("is-denied"), DENY_MS);
}

function openCapsule(capsule, el, state) {
  if (state.isOpen) return;
  state.isOpen = true;
  window.clearTimeout(state.denyTimer);
  capsule.classList.remove("is-denied");
  capsule.classList.add("is-open");
  el.status.textContent = "Unlocked";
  el.label.textContent = "Today \u00b7 January 1";
  el.message.textContent = CAPSULE_OPEN_MESSAGE;
  el.tryButton.disabled = true;
  el.skipButton.textContent = "Seal it again";
  el.envelope.setAttribute("aria-label", "Capsule opened. Seal it again");
  el.hint.textContent = CAPSULE_HINT_OPEN;
  countCapsuleYears(el, 2032, state);
}

function sealCapsule(capsule, el, state) {
  state.isOpen = false;
  window.clearTimeout(state.denyTimer);
  window.clearInterval(state.yearTimer);
  capsule.classList.remove("is-open", "is-denied");
  el.status.textContent = "Locked";
  el.label.textContent = "Today \u00b7 December 26";
  setCapsuleYear(el, 2026);
  el.message.textContent = CAPSULE_SEALED_MESSAGE;
  el.tryButton.disabled = false;
  el.skipButton.textContent = "Skip to 2032";
  el.envelope.setAttribute("aria-label", "Try to open the capsule early");
  el.hint.textContent = CAPSULE_HINT_SEALED;
}

function initCapsule() {
  const capsule = document.querySelector("[data-capsule]");
  if (!capsule) return;

  const el = {
    envelope: capsule.querySelector("[data-capsule-env]"),
    tryButton: capsule.querySelector("[data-capsule-try]"),
    skipButton: capsule.querySelector("[data-capsule-skip]"),
    status: capsule.querySelector("[data-capsule-status]"),
    label: capsule.querySelector("[data-capsule-label]"),
    year: capsule.querySelector("[data-capsule-year]"),
    message: capsule.querySelector("[data-capsule-message]"),
    hint: capsule.querySelector("[data-capsule-hint]"),
  };
  const state = { isOpen: false, denyTimer: 0, yearTimer: 0 };

  const toggle = () => {
    if (state.isOpen) sealCapsule(capsule, el, state);
    else openCapsule(capsule, el, state);
  };

  el.tryButton.addEventListener("click", () => denyCapsule(capsule, el, state));
  el.skipButton.addEventListener("click", toggle);
  el.envelope.addEventListener("click", () => {
    if (state.isOpen) sealCapsule(capsule, el, state);
    else denyCapsule(capsule, el, state);
  });
}

initReveal();
initCapsule();
