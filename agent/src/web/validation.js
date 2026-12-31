/**
 * Input validation for dashboard API writes. Every check throws HttpError with
 * a short message that is safe to show in the page.
 */

import { Buffer } from "node:buffer";
import { HttpError } from "./http.js";
import { MODE_SEND_LATER, MODE_SETTLE } from "../capsules.js";
import { contentTypeFor } from "../files.js";

const MAX_SUBJECT_LENGTH = 200;
const MAX_BODY_LENGTH = 20000;
const MAX_FILE_NAME_LENGTH = 120;
const MAX_FILE_BYTES = 3 * 1024 * 1024;
const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;
const SAFE_FILE_NAME = /[^A-Za-z0-9._ -]/g;

/**
 * Reads one required or optional text field from a request body.
 *
 * @param {object} body parsed JSON object
 * @param {string} key field name
 * @param {string} label name shown to the user
 * @param {{ max: number, required?: boolean }} options field limit
 * @returns {string} trimmed text
 * @throws {HttpError} when the field is missing, not text, or too long
 */
export function textField(body, key, label, { max, required = true }) {
  const value = body[key];
  if (value === undefined || value === null) {
    if (required) throw new HttpError(400, `${label} is required.`);
    return "";
  }
  if (typeof value !== "string") throw new HttpError(400, `${label} must be text.`);
  const trimmed = value.trim();
  if (required && trimmed === "") throw new HttpError(400, `${label} is required.`);
  if (trimmed.length > max) throw new HttpError(400, `${label} is too long (max ${max}).`);
  return trimmed;
}

/**
 * Parses one optional file payload with a name and base64 bytes.
 *
 * @param {unknown} raw JSON file object or undefined
 * @returns {{ name: string, bytes: Uint8Array, contentType: string } | null} clean upload
 * @throws {HttpError} when the shape, name, base64, or size is invalid
 */
export function parseFileInput(raw) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new HttpError(400, "File must have a name and base64 content.");
  }
  if (typeof raw.name !== "string" || raw.name.trim() === "") {
    throw new HttpError(400, "The file needs a name.");
  }
  const name = raw.name.trim().replace(SAFE_FILE_NAME, "_").slice(0, MAX_FILE_NAME_LENGTH);
  if (name === "" || name === "." || name === "..") {
    throw new HttpError(400, "The file name is not valid.");
  }
  if (typeof raw.base64 !== "string" || raw.base64 === "") {
    throw new HttpError(400, "The file has no content.");
  }
  const base64 = raw.base64.replace(/\s+/g, "");
  if (base64.length % 4 !== 0 || !BASE64_PATTERN.test(base64)) {
    throw new HttpError(400, "The file content is not valid base64.");
  }
  const bytes = Buffer.from(base64, "base64");
  if (bytes.length === 0) throw new HttpError(400, "The file is empty.");
  if (bytes.length > MAX_FILE_BYTES) {
    throw new HttpError(413, `The file is too large (max ${MAX_FILE_BYTES / (1024 * 1024)} MB).`);
  }
  return { name, bytes: new Uint8Array(bytes), contentType: contentTypeFor(name) };
}

/**
 * Validates a new capsule request and returns clean values for the domain.
 *
 * @param {object} body parsed JSON object
 * @param {{ nowMs: number }} options current UTC milliseconds
 * @returns {{ mode: string, subject: string, body: string, opensAt: string, file: object | null }}
 * @throws {HttpError} when any field is missing or invalid
 */
export function parseNewCapsule(body, { nowMs }) {
  if (body.mode !== MODE_SEND_LATER && body.mode !== MODE_SETTLE) {
    throw new HttpError(400, "Pick send later or settle.");
  }
  const subject = textField(body, "subject", "Subject", { max: MAX_SUBJECT_LENGTH });
  const letter = textField(body, "body", "Letter", { max: MAX_BODY_LENGTH });
  const opensRaw = body.opensAt;
  if (typeof opensRaw !== "string" || opensRaw.trim() === "") {
    throw new HttpError(400, "Pick a date and time.");
  }
  const opensMs = Date.parse(opensRaw);
  if (Number.isNaN(opensMs)) throw new HttpError(400, "Pick a valid date and time.");
  if (opensMs <= nowMs) throw new HttpError(400, "Pick a date in the future.");
  const file = parseFileInput(body.file);
  if (body.mode === MODE_SETTLE && !file) {
    throw new HttpError(400, "Settle needs one proof file.");
  }
  return {
    mode: body.mode,
    subject,
    body: letter,
    opensAt: new Date(opensMs).toISOString(),
    file,
  };
}
