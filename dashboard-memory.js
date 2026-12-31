/**
 * Dashboard memory actions: ask a question, forget a source memory, and save
 * text, a file, or an audio note.
 */

async function memoryBody(els, filePayload) {
  const body = { title: els.memoryTitle.value, text: els.memoryText.value };
  const attachment = await filePayload(els.memoryFile.files[0] ?? null);
  if (attachment) body.file = attachment;
  const note = await filePayload(els.memoryAudio.files[0] ?? null);
  if (note) body.audio = note;
  return body;
}

async function handleAsk(deps, event) {
  const { els, api, setBusy, sourceItems } = deps;
  event.preventDefault();
  els.askError.textContent = "";
  els.forgetStatus.textContent = "";
  delete els.forgetStatus.dataset.tone;
  els.answerBox.hidden = true;
  setBusy(els.askSubmit, true, "Asking");
  try {
    const result = await api("/api/ask", {
      method: "POST",
      body: { question: els.askQuestion.value },
    });
    els.answerText.textContent = result.answer;
    els.answerSources.replaceChildren(...sourceItems(result.matches));
    els.answerBox.hidden = false;
  } catch (error) {
    els.askError.textContent = error.message;
  } finally {
    setBusy(els.askSubmit, false, "");
  }
}

async function handleRemember(deps, event) {
  const { els, api, setBusy, filePayload } = deps;
  event.preventDefault();
  els.memoryStatus.textContent = "";
  delete els.memoryStatus.dataset.tone;
  setBusy(els.rememberSubmit, true, "Saving");
  try {
    const body = await memoryBody(els, filePayload);
    const result = await api("/api/remember", { method: "POST", body });
    els.rememberForm.reset();
    const memory = result.memory;
    const files = memory.fileCount > 0 ? ` Saved ${memory.fileCount} file(s) to Box.` : "";
    const extra = memory.indexed
      ? " Indexed in Pinecone. New memories may take a few seconds to find."
      : "";
    els.memoryStatus.textContent = `Remembered ${memory.id}: ${memory.title}.${files}${extra}`;
    els.memoryStatus.dataset.tone = "success";
  } catch (error) {
    els.memoryStatus.textContent = error.message;
    els.memoryStatus.dataset.tone = "error";
  } finally {
    setBusy(els.rememberSubmit, false, "");
  }
}

async function handleForget(deps, event) {
  const { els, api, setBusy } = deps;
  const button = event.target.closest("button[data-forget-id]");
  if (!button) return;
  const id = button.dataset.forgetId;
  const ok = window.confirm("Forget this memory? Search will stop returning it. The Box file stays.");
  if (!ok) return;
  setBusy(button, true, "Forgetting");
  try {
    const result = await api(`/api/memories/${encodeURIComponent(id)}/forget`, { method: "POST" });
    button.closest("li")?.remove();
    els.forgetStatus.textContent = result.message;
    els.forgetStatus.dataset.tone = "success";
  } catch (error) {
    els.forgetStatus.textContent = error.message;
    els.forgetStatus.dataset.tone = "error";
    setBusy(button, false, "");
  }
}

export function createMemoryHandlers(deps) {
  return {
    submitAsk: (event) => handleAsk(deps, event),
    submitRemember: (event) => handleRemember(deps, event),
    handleForgetClick: (event) => handleForget(deps, event),
  };
}
