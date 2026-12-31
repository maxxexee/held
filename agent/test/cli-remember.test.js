import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { runCli } from "../src/cli.js";
import { fakeRuntime, fakePinecone } from "./support.js";

function collector() {
  const out = [];
  const err = [];
  return {
    out,
    err,
    io: {
      stdout: (line) => out.push(String(line)),
      stderr: (line) => err.push(String(line)),
      readStdin: async () => "",
    },
  };
}

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), "held-remember-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function tempFile(t, dir, name, content) {
  const filePath = join(dir, name);
  writeFileSync(filePath, content);
  return filePath;
}

test("remember stores text, files, and audio, then ask answers with an optional voice reply", async (t) => {
  const dir = tempDir(t);
  const runtime = fakeRuntime({
    pinecone: fakePinecone({
      matches: [
        { id: "mem_1", score: 0.912, title: "Grandma's soup", text: "Simmer tomatoes." },
        { id: "mem_2", score: 0.4, title: null, text: "Other recipe" },
      ],
    }),
  });
  const audioPath = tempFile(t, dir, "note.wav", "audio-bytes");
  const voicePath = join(dirname(audioPath), "reply.mp3");

  const rem = collector();
  const remCode = await runCli(
    ["remember", "--title", "Grandma's soup", "--body", "Simmer tomatoes", "--audio", audioPath],
    rem.io,
    { runtime },
  );
  assert.equal(remCode, 0);
  assert.match(rem.out[0], /^Remembered mem_[0-9a-f]+: Grandma's soup\.$/);
  assert.ok(rem.out.includes("Saved 1 file(s) to Box."));
  assert.ok(rem.out.some((line) => line.startsWith("Indexed in Pinecone.")));
  assert.equal(runtime.deepgram.calls[0].kind, "transcribe");
  const upsert = runtime.pinecone.calls.find((call) => call.kind === "upsert");
  assert.equal(upsert.documents[0].text, "Simmer tomatoes\n\nspoken words");

  const asked = collector();
  const askCode = await runCli(
    ["ask", "what is in the soup?", "--top-k", "2", "--voice", voicePath],
    asked.io,
    { runtime },
  );
  assert.equal(askCode, 0);
  assert.equal(asked.out[0], "Grandma's soup: Simmer tomatoes.");
  assert.equal(asked.out[1], "");
  assert.equal(asked.out[2], "1. Grandma's soup (score 0.912)");
  assert.equal(asked.out[3], "2. mem_2 (score 0.400)");
  assert.match(asked.out[4], /^Voice reply saved to /);
  assert.equal(readFileSync(voicePath, "utf8"), "voice-audio");
  const search = runtime.pinecone.calls.find((call) => call.kind === "search");
  assert.deepEqual(search, {
    kind: "search",
    queryText: "what is in the soup?",
    topK: 2,
  });
  assert.deepEqual(runtime.deepgram.calls[1], {
    kind: "speak",
    text: "Grandma's soup: Simmer tomatoes.",
  });
});

test("remember with --audio needs the Deepgram connector", async (t) => {
  const runtime = fakeRuntime({ deepgram: null });
  const audioPath = tempFile(t, tempDir(t), "note.wav", "audio-bytes");
  const c = collector();
  assert.equal(
    await runCli(["remember", "--title", "Note", "--audio", audioPath], c.io, { runtime }),
    1,
  );
  assert.match(c.err[0], /audio needs the deepgram connector/);
});

test("ask validates its top-k option and empty questions", async () => {
  const runtime = fakeRuntime();
  const badTopK = collector();
  assert.equal(await runCli(["ask", "soup", "--top-k", "50"], badTopK.io, { runtime }), 1);
  assert.match(badTopK.err[0], /--top-k must be a whole number from 1 to 10/);

  const empty = collector();
  assert.equal(await runCli(["ask"], empty.io, { runtime }), 1);
  assert.match(empty.err[0], /ask needs a question/);
});
