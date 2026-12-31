import test from "node:test";
import assert from "node:assert/strict";
import { remember, ask, forget, MemoryError } from "../src/memory.js";
import { fakeBox, fakePinecone, fakeDeepgram, textBytes } from "./support.js";

test("remember uploads files and audio, indexes transcript text, and returns a summary", async () => {
  const box = fakeBox();
  const pinecone = fakePinecone();
  const deepgram = fakeDeepgram();
  const result = await remember(
    { box, pinecone, deepgram },
    {
      title: "Grandma's soup",
      text: "Simmer tomatoes",
      files: [{ name: "recipe.txt", bytes: textBytes("recipe"), contentType: "text/plain" }],
      audio: { name: "note.wav", bytes: textBytes("audio"), contentType: "audio/wav" },
      newId: () => "mem_1",
    },
  );
  assert.equal(result.id, "mem_1");
  assert.equal(result.title, "Grandma's soup");
  assert.equal(result.text, "Simmer tomatoes\n\nspoken words");
  assert.deepEqual(result.boxFileIds, ["file_1", "file_2"]);
  assert.equal(result.fileCount, 2);
  assert.equal(result.indexed, true);
  assert.equal(deepgram.calls[0].kind, "transcribe");
  assert.equal(deepgram.calls[0].contentType, "audio/wav");
  assert.deepEqual(pinecone.calls[0], { kind: "ensure" });
  assert.deepEqual(pinecone.calls[1], {
    kind: "upsert",
    documents: [
      {
        id: "mem_1",
        text: "Simmer tomatoes\n\nspoken words",
        title: "Grandma's soup",
        boxFileId: "file_1",
      },
    ],
  });
});

test("remember indexes nothing when only files are given", async () => {
  const box = fakeBox();
  const pinecone = fakePinecone();
  const result = await remember(
    { box, pinecone, deepgram: null },
    {
      title: "Recipe card",
      files: [{ name: "card.jpg", bytes: textBytes("img"), contentType: "image/jpeg" }],
      newId: () => "mem_2",
    },
  );
  assert.equal(result.indexed, false);
  assert.equal(result.fileCount, 1);
  assert.equal(pinecone.calls.length, 0);
});

test("remember rejects empty input, a missing title, and audio without Deepgram", async () => {
  const box = fakeBox();
  const pinecone = fakePinecone();
  await assert.rejects(
    remember({ box, pinecone, deepgram: null }, { title: " " }),
    /remember needs a title/,
  );
  await assert.rejects(
    remember({ box, pinecone, deepgram: null }, { title: "Empty" }),
    /needs text, a file, or audio/,
  );
  await assert.rejects(
    remember(
      { box, pinecone, deepgram: null },
      { title: "Note", audio: { name: "a.wav", bytes: textBytes("x"), contentType: "audio/wav" } },
    ),
    /needs the deepgram connector/,
  );
});

test("ask answers with the top match and optionally speaks the answer", async () => {
  const pinecone = fakePinecone({
    matches: [
      { id: "mem_1", score: 0.9, title: "Soup", text: "Simmer tomatoes." },
      { id: "mem_2", score: 0.4, title: null, text: "Other" },
    ],
  });
  const deepgram = fakeDeepgram();
  const result = await ask({ pinecone, deepgram }, { question: " soup? ", topK: 2, voice: true });
  assert.equal(result.question, "soup?");
  assert.equal(result.answer, "Soup: Simmer tomatoes.");
  assert.equal(result.matches.length, 2);
  assert.equal(new TextDecoder().decode(result.audio), "voice-audio");
  assert.deepEqual(pinecone.calls[0], { kind: "search", queryText: "soup?", topK: 2 });
  assert.deepEqual(deepgram.calls[0], { kind: "speak", text: "Soup: Simmer tomatoes." });
});

test("ask gives a short answer when nothing matches", async () => {
  const result = await ask(
    { pinecone: fakePinecone({ matches: [] }), deepgram: null },
    { question: "unknown thing" },
  );
  assert.equal(result.answer, "I could not find anything about that yet.");
  assert.equal(result.audio, null);
});

test("forget removes one memory from search and rejects empty ids", async () => {
  const pinecone = fakePinecone();
  const result = await forget({ pinecone }, " mem_9 ");
  assert.deepEqual(result, { id: "mem_9", deleted: 1 });
  assert.deepEqual(pinecone.calls[0], { kind: "delete", ids: ["mem_9"] });
  await assert.rejects(forget({ pinecone }, " "), /forget needs a memory id/);
});

test("ask validates the question, top-k, and Deepgram for voice replies", async () => {
  const pinecone = fakePinecone({ matches: [] });
  await assert.rejects(ask({ pinecone, deepgram: null }, { question: " " }), MemoryError);
  await assert.rejects(ask({ pinecone, deepgram: null }, { question: "x", topK: 0 }), /top-k/);
  await assert.rejects(ask({ pinecone, deepgram: null }, { question: "x", topK: 11 }), /top-k/);
  await assert.rejects(
    ask({ pinecone, deepgram: null }, { question: "x", voice: true }),
    /needs the deepgram connector/,
  );
});
