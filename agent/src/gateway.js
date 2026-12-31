/**
 * Sprites connector gateway client.
 *
 * Connector credentials stay at the Fly.io gateway. The agent knows only the
 * provider name and connection id. Calls must come from inside a Sprite: the
 * gateway identifies the caller by Sprite identity, so no Authorization header
 * is sent.
 *
 * URL shape: <base>/<provider>/<connection_id>/<path>
 */

export const DEFAULT_TIMEOUT_MS = 30_000;
const ERROR_DETAIL_MAX_CHARS = 300;

export class GatewayError extends Error {
  constructor(message, { provider, path, status, cause } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = "GatewayError";
    this.provider = provider;
    this.path = path;
    this.status = status;
  }
}

function cleanPath(path) {
  return String(path).replace(/^\/+/, "");
}

function truncate(text) {
  return text.length > ERROR_DETAIL_MAX_CHARS
    ? `${text.slice(0, ERROR_DETAIL_MAX_CHARS)}...`
    : text;
}

function buildUrl(root, connection, path) {
  if (!connection?.provider || !connection?.id) {
    throw new GatewayError("connection needs provider and id");
  }
  const provider = encodeURIComponent(connection.provider);
  const id = encodeURIComponent(connection.id);
  return `${root}/${provider}/${id}/${cleanPath(path)}`;
}

function failed(connection, path, message, extra = {}) {
  return new GatewayError(message, {
    provider: connection.provider,
    path,
    ...extra,
  });
}

function buildInit(deps, options) {
  const {
    method = "GET",
    headers,
    body,
    json,
    contentType,
    timeoutMs = deps.timeoutMs,
  } = options;
  const init = {
    method,
    headers: { ...headers },
    signal: AbortSignal.timeout(timeoutMs),
  };
  if (json !== undefined) {
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(json);
  } else if (body !== undefined) {
    init.body = body;
    if (contentType) init.headers["Content-Type"] = contentType;
  }
  return init;
}

async function send(deps, connection, path, options = {}) {
  const label = `${connection.provider}${path}`;
  let response;

  try {
    response = await deps.fetchImpl(
      buildUrl(deps.root, connection, path),
      buildInit(deps, options),
    );
  } catch (error) {
    throw failed(connection, path, `gateway request failed for ${label}`, { cause: error });
  }

  if (!response.ok) {
    // Error text is for diagnosis only; read failure does not change the error.
    const detail = await response.text().catch(() => "");
    const message = `${label} returned ${response.status}: ${truncate(detail)}`;
    throw failed(connection, path, message, { status: response.status });
  }
  return response;
}

async function requestJson(deps, connection, path, options = {}) {
  const response = await send(deps, connection, path, options);
  const text = await response.text();
  if (text === "") return null;
  try {
    return JSON.parse(text);
  } catch (error) {
    const message = `${connection.provider}${path} returned invalid json`;
    throw failed(connection, path, message, { status: response.status, cause: error });
  }
}

async function requestBytes(deps, connection, path, options = {}) {
  const response = await send(deps, connection, path, options);
  return new Uint8Array(await response.arrayBuffer());
}

/**
 * Creates a gateway client bound to one base URL.
 *
 * Request options accept one of `json` (serialized with a JSON content type)
 * or `body` (raw string, byte array, or FormData; FormData keeps the fetch
 * boundary header), plus `method`, `headers`, `contentType`, and `timeoutMs`.
 *
 * @param {{ baseUrl: string, fetchImpl?: typeof fetch, timeoutMs?: number }} options
 */
export function createGateway({
  baseUrl,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
}) {
  if (!baseUrl) {
    throw new GatewayError("gateway base url is required");
  }
  if (typeof fetchImpl !== "function") {
    throw new GatewayError("fetch implementation is required");
  }
  const deps = { root: baseUrl.replace(/\/+$/, ""), fetchImpl, timeoutMs };

  return {
    urlFor: (connection, path) => buildUrl(deps.root, connection, path),
    requestJson: (connection, path, options) => requestJson(deps, connection, path, options),
    requestBytes: (connection, path, options) => requestBytes(deps, connection, path, options),
  };
}
