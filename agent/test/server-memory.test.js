import test from "node:test";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { call, setup, signIn } from "./web-support.js";

test("saves a memory with a file and audio, then forgets one", async (t) => {
  const { base, runtime } = await setup(t);
  const cookie = await signIn(base);
  const file = await call(base, "/api/remember", {
    method: "POST",
    cookie,
    body: {
      title: "Recipe card",
      text: "",
      file: { name: "card.txt", base64: Buffer.from("recipe").toString("base64") },
    },
  });
  assert.equal(file.status, 201);
  assert.equal(file.json.memory.fileCount, 1);
  assert.equal(file.json.memory.indexed, false);
  const audio = await call(base, "/api/remember", {
    method: "POST",
    cookie,
    body: {
      title: "Voice note",
      text: "",
      audio: { name: "note.wav", base64: Buffer.from("audio").toString("base64") },
    },
  });
  assert.equal(audio.status, 201);
  assert.equal(audio.json.memory.indexed, true);
  assert.equal(runtime.deepgram.calls[0].kind, "transcribe");
  assert.ok(runtime.box.calls.uploads.some((upload) => upload.name === "note.wav"));

  const empty = await call(base, "/api/remember", {
    method: "POST",
    cookie,
    body: { title: "Nothing", text: "" },
  });
  assert.equal(empty.status, 400);
  assert.match(empty.json.error, /Add text, a file, or an audio note/);

  const id = audio.json.memory.id;
  const forgotten = await call(base, `/api/memories/${id}/forget`, { method: "POST", cookie });
  assert.equal(forgotten.status, 200);
  assert.match(forgotten.json.message, new RegExp(`Forgot ${id}`));
  assert.ok(
    runtime.pinecone.calls.some(
      (entry) => entry.kind === "delete" && entry.ids.includes(id),
    ),
  );
});
