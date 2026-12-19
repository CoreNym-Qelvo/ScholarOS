import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { HttpError } from "./http";

// A conservative, destination-based SSRF guard. Every admin-configured URL and
// every redirect target is rejected before an outbound request. The explicit
// development escape hatch exists only for loopback mock providers.
const blockedHostnames = [
  "localhost", "metadata", "metadata.google.internal", "instance-data",
];
const blockedSuffixes = [".localhost", ".local", ".localdomain", ".internal", ".lan", ".home.arpa"];

const blockedAddresses = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
  ["224.0.0.0", 4], ["240.0.0.0", 4], ["255.255.255.255", 32],
] as const) blockedAddresses.addSubnet(network, prefix, "ipv4");
for (const [network, prefix] of [
  ["::", 128], ["::1", 128], ["fc00::", 7], ["fd00::", 8], ["fe80::", 10], ["fec0::", 10],
  ["ff00::", 8], ["2001:db8::", 32],
] as const) blockedAddresses.addSubnet(network, prefix, "ipv6");
// Do not add ::ffff:0:0/96 here. Node's BlockList already maps IPv4-mapped IPv6
// addresses (::ffff:a.b.c.d) onto these IPv4 rules, and adding the IPv6-mapped
// prefix additionally causes every plain IPv4 check to be rejected.

const allowPrivate = () => process.env.OSSD_AI_ALLOW_PRIVATE_ENDPOINTS === "1";

function blockedHost(host: string) {
  const name = host.toLowerCase().replace(/\.$/, "");
  return blockedHostnames.includes(name) || blockedSuffixes.some(suffix => name.endsWith(suffix));
}

function assertLiteralAddressAllowed(address: string) {
  if (allowPrivate()) return;
  const version = isIP(address);
  if (!version) return;
  if (blockedAddresses.check(address, version === 4 ? "ipv4" : "ipv6")) {
    throw new HttpError(422, "This provider URL points to a private, loopback or metadata address.");
  }
}

/** Synchronous validation performed while a provider configuration is saved. */
export function validateProviderUrl(value: string): URL {
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw new HttpError(422, "Enter a valid provider base URL starting with https://."); }
  if (!["http:", "https:"].includes(url.protocol)) throw new HttpError(422, "The provider base URL must use http:// or https://.");
  if (url.username || url.password) throw new HttpError(422, "The provider base URL must not include credentials.");
  if (url.hash) throw new HttpError(422, "The provider base URL must not include a fragment.");
  if (url.href.length > 2048) throw new HttpError(422, "The provider base URL is too long.");
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  if (blockedHost(hostname)) throw new HttpError(422, "The provider base URL points to a local or internal host.");
  if (isIP(hostname)) assertLiteralAddressAllowed(hostname);
  return url;
}

export function validateEndpointPath(value: string | undefined, label: string, required = false): string {
  const path = (value ?? "").trim();
  if (!path) {
    if (required) throw new HttpError(422, `${label} is required.`);
    return "";
  }
  if (path.length > 512) throw new HttpError(422, `${label} is too long.`);
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\") || /[\u0000-\u001f\u007f]/.test(path) || /\s/.test(path)) {
    throw new HttpError(422, `${label} must be a relative path that starts with a single /.`);
  }
  const pathname = path.split("?", 1)[0];
  if (/(^|\/)\.\.?(\/|$)/.test(pathname)) throw new HttpError(422, `${label} must not contain dot path segments.`);
  return path;
}

/** Resolves DNS and rejects private destinations before any network call. */
export async function assertSafeNetworkTarget(url: URL) {
  if (allowPrivate()) return;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (blockedHost(host)) throw new HttpError(422, "This provider URL points to a local or internal host.");
  if (isIP(host)) {
    assertLiteralAddressAllowed(host);
    return;
  }
  let addresses: { address: string; family: number }[];
  try {
    addresses = await lookup(host, { all: true, verbatim: true });
  } catch {
    throw new HttpError(502, "The provider hostname could not be resolved. Check the Base URL.");
  }
  if (!addresses.length) throw new HttpError(502, "The provider hostname could not be resolved. Check the Base URL.");
  for (const { address } of addresses) {
    if (blockedAddresses.check(address, isIP(address) === 4 ? "ipv4" : "ipv6")) {
      throw new HttpError(422, "The provider resolves to a private, loopback or metadata address.");
    }
  }
}

export function requestUrl(baseUrl: string, endpoint: string): URL {
  const base = validateProviderUrl(baseUrl);
  validateEndpointPath(endpoint, "Endpoint path", true);
  const url = new URL(`${base.origin}${base.pathname.replace(/\/+$/, "")}${endpoint}`);
  if (url.origin !== base.origin) throw new HttpError(422, "The endpoint must stay on the configured provider host.");
  return url;
}

const blockedHeaders = new Set([
  "host", "connection", "content-length", "transfer-encoding", "upgrade", "proxy-authorization",
  "proxy-connection", "te", "trailer", "keep-alive", "cookie", "set-cookie", "forwarded",
]);
const headerName = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/;

export function validateHeaders(input: unknown): Record<string, string> {
  if (input == null) return {};
  if (typeof input !== "object" || Array.isArray(input)) throw new HttpError(422, "Additional headers must be an object.");
  const entries = Object.entries(input as Record<string, unknown>);
  if (entries.length > 20) throw new HttpError(422, "At most 20 additional headers may be configured.");
  const result: Record<string, string> = {};
  for (const [rawName, rawValue] of entries) {
    const name = rawName.trim().toLowerCase();
    if (!name || !headerName.test(name) || blockedHeaders.has(name) || name === "authorization" ||
      name.startsWith("x-forwarded-") || name.startsWith("proxy-") || name.startsWith("cf-")) {
      throw new HttpError(422, `The custom header "${rawName}" is not allowed.`);
    }
    if (typeof rawValue !== "string" || rawValue.length > 2000 || /[\r\n\u0000]/.test(rawValue)) {
      throw new HttpError(422, `The custom header "${rawName}" has an invalid value.`);
    }
    result[name] = rawValue.trim();
  }
  return result;
}

export function validateAuthHeaderName(input: unknown): string {
  const name = String(input ?? "x-api-key").trim();
  if (!name || !headerName.test(name) || blockedHeaders.has(name) || name === "authorization" ||
    name.startsWith("x-forwarded-") || name.startsWith("proxy-") || name.startsWith("cf-")) {
    throw new HttpError(422, "Choose a valid, safe API key header name.");
  }
  return name.toLowerCase();
}

/** Request headers used by both admin tests and production provider calls. */
export function providerHeaders(input: {
  apiKey?: string;
  authMethod?: string;
  authHeaderName?: string;
  headers?: Record<string, string>;
  contentType?: string;
  accept?: string;
}): Headers {
  const headers = new Headers();
  if (input.contentType) headers.set("content-type", input.contentType);
  if (input.accept) headers.set("accept", input.accept);
  for (const [name, value] of Object.entries(input.headers ?? {})) headers.set(name, value);
  if (input.apiKey) {
    if ((input.authMethod || "bearer") === "bearer") headers.set("authorization", `Bearer ${input.apiKey}`);
    else if (input.authMethod === "api_key_header") headers.set(input.authHeaderName || "x-api-key", input.apiKey);
  }
  return headers;
}

export async function readBodyLimited(response: Response, maxBytes: number): Promise<Buffer> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel();
    throw new HttpError(413, "The provider response exceeded the allowed size.");
  }
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new HttpError(413, "The provider response exceeded the allowed size.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}

export function safeError(error: unknown, apiKey?: string): { code: string; message: string; retryable: boolean } {
  let code = "provider_error", message = "The AI provider could not process this request.";
  let status = 0;
  if (error instanceof HttpError) {
    status = error.status;
    message = error.message;
    code = status === 401 || status === 403 ? `http_${status}` : status === 429 ? "rate_limited" : `http_${status}`;
  } else if (error instanceof DOMException && (error.name === "TimeoutError" || error.name === "AbortError")) {
    code = "timeout";
    message = "The provider request timed out.";
  } else if (error instanceof TypeError) {
    code = "network_error";
    message = "The provider could not be reached. Check the Base URL and network.";
  }
  if (apiKey) message = message.split(apiKey).join("[redacted]");
  message = message.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 500);
  return { code, message, retryable: status === 429 || status >= 500 || code === "timeout" || code === "network_error" };
}

export function statusErrorCode(status: number): string {
  if (status === 401 || status === 403) return `http_${status}`;
  if (status === 404) return "http_404";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "provider_unavailable";
  return `http_${status}`;
}
