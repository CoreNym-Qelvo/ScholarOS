import { ZodError } from "zod";
import { appName } from "@/lib/brand";

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function secureCookies(headers: Pick<Headers, "get">) {
  return !!process.env.VERCEL || process.env.APP_URL?.startsWith("https:") === true ||
    headers.get("x-forwarded-proto")?.split(",", 1)[0].trim() === "https";
}

export function validOrigin(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  if (site && site !== "same-origin" && site !== "none") return false;
  if (!origin) return true;
  if (process.env.APP_URL && new URL(process.env.APP_URL).origin === origin) return true;
  const url = new URL(request.url);
  const protocol = secureCookies(request.headers) ? "https:" : url.protocol;
  return origin === url.origin || origin === `${protocol}//${request.headers.get("host")}`;
}

export function json(value: unknown, status = 200) {
  return Response.json(value, { status, headers: { "cache-control": "no-store, private" } });
}

export function errorResponse(error: unknown) {
  if (error instanceof HttpError) return json({ error: error.message }, error.status);
  if (error instanceof ZodError) {
    const first = error.issues[0];
    const path = first.path.join(".");
    return json({ error: path ? `${path}: ${first.message}` : first.message }, 422);
  }
  console.error(`${appName} request failed`, error instanceof Error ? error.name : "Unknown failure");
  return json({ error: "Service unavailable. Check the server configuration and try again." }, 503);
}

export async function boundedBody(request: Request, max: number) {
  const tooLarge = () => new HttpError(413, "Request is too large.");
  if (Number(request.headers.get("content-length")) > max) throw tooLarge();
  const reader = request.body?.getReader();
  const buffers: Uint8Array[] = [];
  let bytes = 0;
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > max) {
        await reader.cancel();
        throw tooLarge();
      }
      buffers.push(value);
    }
  }
  return Buffer.concat(buffers);
}

export async function readBody(request: Request, max = 2_000_000) {
  const buffer = await boundedBody(request, max);
  if (!buffer.length) return {};
  try {
    const body: unknown = JSON.parse(buffer.toString("utf8"));
    if (body && typeof body === "object" && !Array.isArray(body)) return body as Record<string, unknown>;
  } catch { /* handled below */ }
  throw new HttpError(400, "Expected a JSON object.");
}
