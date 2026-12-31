/**
 * Runtime wiring: one config object becomes live providers, a disk store,
 * and the real clock. Tests and the demo skip this file and inject fakes.
 */

import { realClock } from "./clock.js";
import { createGateway } from "./gateway.js";
import { createStore } from "./store.js";
import { createBoxProvider } from "./providers/box.js";
import { createResendProvider } from "./providers/resend.js";
import { createPineconeProvider } from "./providers/pinecone.js";
import { createDeepgramProvider } from "./providers/deepgram.js";

/**
 * Builds the live dependency set used by CLI commands.
 *
 * @param {object} config object returned by `loadConfig`
 * @returns {object} live store, clock, providers, and email addresses
 */
export function createRuntime(config) {
  const gateway = createGateway({ baseUrl: config.gatewayBase });
  const box = createBoxProvider(gateway, config.connections.box);
  const resend = createResendProvider(gateway, config.connections.resend, {
    from: config.email.from,
  });
  const pinecone = createPineconeProvider(gateway, config.connections.pinecone, {
    indexName: config.pineconeIndex,
  });
  const deepgram = config.connections.deepgram
    ? createDeepgramProvider(gateway, config.connections.deepgram, config.deepgramModels)
    : null;
  return {
    store: createStore(config.dataDir),
    clock: realClock(),
    box,
    resend,
    pinecone,
    deepgram,
    email: config.email,
  };
}
