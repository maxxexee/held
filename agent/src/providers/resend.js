/**
 * Resend provider over the Sprites connector gateway (POST /emails).
 *
 * The connector sends email only. Attachments travel as base64 strings in the
 * request body; Resend caps total attachment size at 40 MiB.
 */

import { Buffer } from "node:buffer";

const MAX_ATTACHMENT_BYTES = 40 * 1024 * 1024;

export class ResendError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = "ResendError";
  }
}

function encodeAttachment(attachment) {
  return {
    filename: attachment.filename,
    content: Buffer.from(attachment.bytes).toString("base64"),
  };
}

function attachmentBytes(attachments) {
  return attachments.reduce((sum, attachment) => sum + attachment.bytes.length, 0);
}

/**
 * Creates a Resend provider bound to one gateway connection.
 *
 * @param {object} gateway client from createGateway
 * @param {{ provider: string, id: string }} connection gateway connection
 * @param {{ from: string }} options verified sender address
 * @returns {{ sendEmail: Function }} provider
 */
export function createResendProvider(gateway, connection, { from }) {
  if (typeof from !== "string" || from === "") {
    throw new ResendError("resend provider needs a from address");
  }

  async function sendEmail({ to, subject, text, attachments = [], idempotencyKey }) {
    if (attachmentBytes(attachments) > MAX_ATTACHMENT_BYTES) {
      throw new ResendError(`resend attachments exceed ${MAX_ATTACHMENT_BYTES} bytes`);
    }
    const payload = { from, to: [to], subject, text };
    if (attachments.length > 0) {
      payload.attachments = attachments.map(encodeAttachment);
    }
    const headers = idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined;
    const result = await gateway.requestJson(connection, "/emails", {
      method: "POST",
      json: payload,
      headers,
    });
    if (typeof result?.id !== "string" || result.id === "") {
      throw new ResendError("resend send returned no email id");
    }
    return { id: result.id };
  }

  return { sendEmail };
}
