/**
 * Seed data for the public judge demo. Every session gets a fresh copy, so
 * one judge never sees another judge's capsule. No real owner data is used.
 */

import {
  MODE_SEND_LATER,
  MODE_SETTLE,
  STATUS_CANCELLED,
  STATUS_HELD,
  STATUS_RELEASED,
  sendLaterRule,
  settleRule,
} from "../capsules.js";

export const DEMO_INBOX = "demo inbox";
export const MAX_HISTORY = 12;

function seedCapsule(fields) {
  return {
    origin: "seed",
    boxFileIds: [],
    createdAt: "2026-12-26T12:00:00.000Z",
    releasedAt: null,
    ...fields,
  };
}

/**
 * Returns fresh sample capsules: released, cancelled, send-later, and settle.
 *
 * @returns {object[]} sample capsule records
 */
export function seedCapsules() {
  return [
    seedCapsule({
      id: "demo_dear_me", mode: MODE_SEND_LATER, to: "sample owner inbox", subject: "Dear me,",
      body: "We survived 2026. Not perfectly, but we survived. This sample letter already released on the date.",
      rule: sendLaterRule("2026-12-31T10:34:50Z"), status: STATUS_RELEASED,
      createdAt: "2026-12-31T10:25:15.000Z", releasedAt: "2026-12-31T10:35:02.000Z",
    }),
    seedCapsule({
      id: "demo_draft", mode: MODE_SEND_LATER, to: "sample owner inbox",
      subject: "Draft for future me", body: "A note cancelled before the date. It was never sent.",
      rule: sendLaterRule("2032-01-01T00:00:00Z"), status: STATUS_CANCELLED,
      createdAt: "2026-12-27T09:10:00.000Z",
    }),
    seedCapsule({
      id: "demo_open_2032", mode: MODE_SEND_LATER, to: "sample owner inbox",
      subject: "Open in 2032",
      body: "A letter for the long wait. Ask for it early and the date check says no.",
      rule: sendLaterRule("2032-01-01T00:00:00Z"), status: STATUS_HELD,
    }),
    seedCapsule({
      id: "demo_lake_bet", mode: MODE_SETTLE, to: "sample owner inbox", subject: "The lake bet",
      body: "When the date arrives, Held checks that the proof file is still in Box, then settles the bet.",
      boxFileIds: ["demo_proof_lake"],
      rule: settleRule("2032-01-01T00:00:00Z", "demo_proof_lake", "lake-photo.jpg"),
      status: STATUS_HELD, createdAt: "2026-12-26T13:30:00.000Z",
    }),
  ];
}

/**
 * Returns fresh sample release history, including one handled failure.
 *
 * @returns {object[]} history events, newest first
 */
export function seedHistory() {
  return [
    {
      id: "hist_released",
      at: "2026-12-31T10:35:02.000Z",
      kind: STATUS_RELEASED,
      subject: "Dear me,",
      detail: "Delivered by email.",
    },
    {
      id: "hist_failed",
      at: "2026-12-30T09:15:00.000Z",
      kind: "failed",
      subject: "Sample failure",
      detail:
        "A connected service did not answer. The capsule stayed held and the next check tried again.",
    },
    {
      id: "hist_cancelled",
      at: "2026-12-29T18:20:00.000Z",
      kind: STATUS_CANCELLED,
      subject: "Draft for future me",
      detail: "Cancelled before the date. It was not sent.",
    },
  ];
}

/**
 * Returns fresh sample memories for the local demo search.
 *
 * @returns {{ id: string, title: string, text: string }[]} memory records
 */
export function seedMemories() {
  return [
    {
      id: "mem_soup",
      title: "Grandma soup",
      text: "Simmer tomatoes, onion, and rosemary for an hour. Serve it with warm bread.",
    },
    {
      id: "mem_voice",
      title: "Voice note",
      text: "Call Sam on Sunday. Ask about the lake trip and bring the blue tent.",
    },
    {
      id: "mem_promise",
      title: "Promise",
      text: "Return the red ladder to the neighbor before spring.",
    },
  ];
}
