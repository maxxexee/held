/**
 * Deepgram provider over the Sprites connector gateway.
 *
 * Only the HTTP listen and speak endpoints are used; the connector does not
 * expose WebSockets. Audio in and out is passed as raw bytes.
 */

const DEFAULT_AUDIO_TYPE = "audio/wav";
const SPEAK_TIMEOUT_MS = 60_000;

export class DeepgramError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = "DeepgramError";
  }
}

/**
 * Creates a Deepgram provider bound to one gateway connection.
 *
 * @param {object} gateway client from createGateway
 * @param {{ provider: string, id: string }} connection gateway connection
 * @param {{ listenModel: string, voiceModel: string }} models Deepgram model names
 * @returns {{ transcribe: Function, speak: Function }} provider
 */
export function createDeepgramProvider(gateway, connection, { listenModel, voiceModel }) {
  if (typeof listenModel !== "string" || listenModel === "") {
    throw new DeepgramError("deepgram listen model is required");
  }
  if (typeof voiceModel !== "string" || voiceModel === "") {
    throw new DeepgramError("deepgram voice model is required");
  }
  async function transcribe(bytes, contentType = DEFAULT_AUDIO_TYPE) {
    if (!(bytes instanceof Uint8Array) || bytes.length === 0) {
      throw new DeepgramError("transcribe needs audio bytes");
    }
    const query = `model=${encodeURIComponent(listenModel)}&smart_format=true`;
    const result = await gateway.requestJson(connection, `/v1/listen?${query}`, {
      method: "POST",
      body: bytes,
      contentType,
    });
    const transcript = result?.results?.channels?.[0]?.alternatives?.[0]?.transcript;
    if (typeof transcript !== "string") {
      throw new DeepgramError("deepgram listen returned no transcript");
    }
    return transcript.trim();
  }

  async function speak(text) {
    if (typeof text !== "string" || text.trim() === "") {
      throw new DeepgramError("speak needs text");
    }
    const path = `/v1/speak?model=${encodeURIComponent(voiceModel)}`;
    return gateway.requestBytes(connection, path, {
      method: "POST",
      json: { text },
      timeoutMs: SPEAK_TIMEOUT_MS,
    });
  }

  return { transcribe, speak };
}
