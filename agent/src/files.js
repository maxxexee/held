/**
 * Local file helpers for uploads. Files are read into memory because Box
 * uploads through the connector are capped at 50 MiB including multipart
 * overhead, and downloads are capped at 64 MiB.
 */

import { readFileSync, statSync } from "node:fs";
import { basename, extname } from "node:path";

export class FileError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = "FileError";
  }
}

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

const MIME_TYPES = new Map([
  [".txt", "text/plain"],
  [".md", "text/markdown"],
  [".json", "application/json"],
  [".csv", "text/csv"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".png", "image/png"],
  [".gif", "image/gif"],
  [".webp", "image/webp"],
  [".pdf", "application/pdf"],
  [".mp3", "audio/mpeg"],
  [".wav", "audio/wav"],
  [".m4a", "audio/mp4"],
  [".ogg", "audio/ogg"],
  [".webm", "audio/webm"],
]);

/**
 * Guesses a content type from the file extension.
 *
 * @param {string} fileName file name or path
 * @returns {string} MIME type, or application/octet-stream when unknown
 */
export function contentTypeFor(fileName) {
  return MIME_TYPES.get(extname(fileName).toLowerCase()) ?? "application/octet-stream";
}

/**
 * Reads one local file into the shape Box upload needs.
 *
 * @param {string} filePath path on the Sprite disk
 * @returns {{ name: string, bytes: Uint8Array, contentType: string }}
 * @throws {FileError} when the file is missing, unreadable, or too large
 */
export function readUploadFile(filePath) {
  if (typeof filePath !== "string" || filePath.trim() === "") {
    throw new FileError("file path is required");
  }
  let size;
  try {
    size = statSync(filePath).size;
  } catch (error) {
    throw new FileError(`cannot read file ${filePath}: ${error.message}`, { cause: error });
  }
  if (size > MAX_UPLOAD_BYTES) {
    throw new FileError(
      `file too large for Box upload: ${filePath} is ${size} bytes (max ${MAX_UPLOAD_BYTES})`,
    );
  }
  const name = basename(filePath);
  const bytes = new Uint8Array(readFileSync(filePath));
  return { name, bytes, contentType: contentTypeFor(name) };
}
