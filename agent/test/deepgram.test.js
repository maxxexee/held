import test from "node:test";
import assert from "node:assert/strict";
import { createGateway } from "../src/gateway.js";
import { createDeepgramProvider, DeepgramError } from "../src/providers/deepgram.js";
import { jsonResponse, bytesResponse, textBytes } from "./support.js";

const CONNECTION = { provider: "deepgram", id: "conn_dg" };
const MODELS = { listenModel: "nova-3", voiceModel: "aura-2-thalia-en" };

function deepgramWith(handler) {
  const calls = [];
  const gateway = createGateway({
    baseUrl: "http://gw.test/v1/gateway",
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return handler(url, init);
    },
  });
  return { deepgram: createDeepgramProvider(gateway, CONNECTION, MODELS), calls };
}

test("transcribe posts raw audio to /v1/listen with the model query", async () => {
  const audio = textBytes("wav-bytes");
  const { deepgram, calls } = deepgramWith(() =>
    jsonResponse({
      results: { channels: [{ alternatives: [{ transcript: " hello there " }] }] },
    }),
  );
  const transcript = await deepgram.transcribe(audio, "audio/wav");
  assert.equal(transcript, "hello there");
  const [call] = calls;
  assert.equal(
    call.url,
    "http://gw.test/v1/gateway/deepgram/conn_dg/v1/listen?model=nova-3&smart_format=true",
  );
  assert.equal(call.init.method, "POST");
  assert.equal(call.init.headers["Content-Type"], "audio/wav");
  assert.equal(call.init.headers["X-Pinecone-Api-Version"], undefined);
  assert.equal(call.init.body, audio);
});

test("speak posts JSON text to /v1/speak and returns audio bytes", async () => {
  const { deepgram, calls } = deepgramWith(() => bytesResponse(new Uint8Array([7, 8])));
  const audio = await deepgram.speak("Hello from Held");
  assert.deepEqual([...audio], [7, 8]);
  const [call] = calls;
  assert.equal(
    call.url,
    "http://gw.test/v1/gateway/deepgram/conn_dg/v1/speak?model=aura-2-thalia-en",
  );
  assert.equal(call.init.headers["Content-Type"], "application/json");
  assert.deepEqual(JSON.parse(call.init.body), { text: "Hello from Held" });
});

test("deepgram rejects empty audio, empty text, missing transcript, and missing models", async () => {
  const { deepgram, calls } = deepgramWith(() => jsonResponse({ results: {} }));
  await assert.rejects(deepgram.transcribe(new Uint8Array(0)), DeepgramError);
  await assert.rejects(deepgram.speak(" "), DeepgramError);
  await assert.rejects(deepgram.transcribe(textBytes("a")), /returned no transcript/);
  assert.equal(calls.length, 1);
  assert.throws(
    () => createDeepgramProvider({}, CONNECTION, { listenModel: "", voiceModel: "v" }),
    /listen model is required/,
  );
  assert.throws(
    () => createDeepgramProvider({}, CONNECTION, { listenModel: "l", voiceModel: "" }),
    /voice model is required/,
  );
});
