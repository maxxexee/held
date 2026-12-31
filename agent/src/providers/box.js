/**
 * Box provider over the Sprites connector gateway.
 *
 * Uses the Box API 2.0 content endpoints: list folder items, create folder,
 * upload file (multipart), download file content. The connector allows read
 * and write only, so no delete or sharing calls exist here. Capsules live in a
 * top-level folder named "held".
 */

const FOLDER_NAME = "held";
const ROOT_FOLDER_ID = "0";
const PAGE_LIMIT = 1000;
const ITEM_FIELDS = "id,name,type";
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
const MAX_DOWNLOAD_BYTES = 64 * 1024 * 1024;
const TRANSFER_TIMEOUT_MS = 120_000;

export class BoxError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = "BoxError";
  }
}

function toFileEntries(entries) {
  return entries
    .filter((entry) => entry?.type === "file" && typeof entry.id === "string" && entry.id !== "")
    .map((entry) => ({
      id: entry.id,
      name: typeof entry.name === "string" && entry.name !== "" ? entry.name : entry.id,
    }));
}

function pageEntries(page) {
  return Array.isArray(page?.entries) ? page.entries : [];
}

function pageTotal(page) {
  return Number.isInteger(page?.total_count) ? page.total_count : 0;
}

function itemsPath(folderId, offset) {
  const id = encodeURIComponent(folderId);
  return `/2.0/folders/${id}/items?fields=${ITEM_FIELDS}&limit=${PAGE_LIMIT}&offset=${offset}`;
}

async function fetchPage(gateway, connection, folderId, offset) {
  return gateway.requestJson(connection, itemsPath(folderId, offset));
}

async function findFolderId(gateway, connection) {
  for (let offset = 0; ; ) {
    const page = await fetchPage(gateway, connection, ROOT_FOLDER_ID, offset);
    const entries = pageEntries(page);
    const found = entries.find((entry) => entry?.type === "folder" && entry.name === FOLDER_NAME);
    if (found?.id) return found.id;
    offset += entries.length;
    if (entries.length === 0 || offset >= pageTotal(page)) return null;
  }
}

async function createFolder(gateway, connection) {
  const created = await gateway.requestJson(connection, "/2.0/folders", {
    method: "POST",
    json: { name: FOLDER_NAME, parent: { id: ROOT_FOLDER_ID } },
  });
  if (typeof created?.id !== "string" || created.id === "") {
    throw new BoxError(`box folder create returned no id for ${FOLDER_NAME}`);
  }
  return created.id;
}

function validateUpload(file) {
  const name = file?.name;
  if (typeof name !== "string" || name.trim() === "") {
    throw new BoxError("box upload needs a file name");
  }
  const bytes = file?.bytes;
  if (!(bytes instanceof Uint8Array)) {
    throw new BoxError(`box upload needs bytes for ${name}`);
  }
  if (bytes.length > MAX_UPLOAD_BYTES) {
    const message = `box upload too large for ${name}: ${bytes.length} bytes (max ${MAX_UPLOAD_BYTES})`;
    throw new BoxError(message);
  }
  return { name, bytes, contentType: file.contentType ?? "application/octet-stream" };
}

function uploadForm({ name, bytes, contentType, parentId }) {
  const form = new FormData();
  form.set("attributes", JSON.stringify({ name, parent: { id: parentId } }));
  form.set("file", new Blob([bytes], { type: contentType }), name);
  return form;
}

async function uploadFile(gateway, connection, parentId, file) {
  const upload = validateUpload(file);
  const result = await gateway.requestJson(connection, "/upload/files/content", {
    method: "POST",
    body: uploadForm({ ...upload, parentId }),
    timeoutMs: TRANSFER_TIMEOUT_MS,
  });
  const entry = result?.entries?.[0];
  if (typeof entry?.id !== "string" || entry.id === "") {
    throw new BoxError(`box upload returned no file id for ${upload.name}`);
  }
  return { id: entry.id, name: upload.name };
}

async function listFolder(gateway, connection, parentId) {
  const files = [];
  for (let offset = 0; ; ) {
    const page = await fetchPage(gateway, connection, parentId, offset);
    const entries = pageEntries(page);
    files.push(...toFileEntries(entries));
    offset += entries.length;
    if (entries.length === 0 || offset >= pageTotal(page)) return files;
  }
}

async function downloadFile(gateway, connection, fileId) {
  if (typeof fileId !== "string" || fileId === "") {
    throw new BoxError("box download needs a file id");
  }
  const path = `/2.0/files/${encodeURIComponent(fileId)}/content`;
  const bytes = await gateway.requestBytes(connection, path, {
    timeoutMs: TRANSFER_TIMEOUT_MS,
  });
  if (bytes.length > MAX_DOWNLOAD_BYTES) {
    const message = `box download too large for ${fileId}: ${bytes.length} bytes (max ${MAX_DOWNLOAD_BYTES})`;
    throw new BoxError(message);
  }
  return bytes;
}

/**
 * Creates a Box provider bound to one gateway connection.
 *
 * @param {object} gateway client from createGateway
 * @param {{ provider: string, id: string }} connection gateway connection
 * @returns {{ uploadFile: Function, listFolder: Function, downloadFile: Function }} provider
 */
export function createBoxProvider(gateway, connection) {
  let folderId = null;

  async function resolveFolderId() {
    if (folderId) return folderId;
    folderId = await findFolderId(gateway, connection);
    if (!folderId) folderId = await createFolder(gateway, connection);
    return folderId;
  }

  return {
    uploadFile: async (file) => uploadFile(gateway, connection, await resolveFolderId(), file),
    listFolder: async () => listFolder(gateway, connection, await resolveFolderId()),
    downloadFile: async (fileId) => downloadFile(gateway, connection, fileId),
  };
}
