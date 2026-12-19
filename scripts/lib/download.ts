import { createHash, randomBytes } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, renameSync, rmSync, chmodSync, statSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { once } from "node:events";
import { SetupError } from "./errors";

export async function sha256File(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(file);
    stream.on("data", chunk => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

function secondsFromEnv(value: string | undefined, fallback: number, minimum: number, maximum: number) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < minimum) return fallback;
  return Math.min(parsed, maximum);
}

/**
 * Download a pinned artifact over HTTPS, write it to a temporary sibling and
 * only move it into place after its size and SHA-256 digest match. Downloads
 * are never executed directly from a temporary or partially written file.
 *
 * The stream is read with an inactivity timeout and an overall timeout so a
 * stalled CDN connection cannot leave `npm run dev` hanging indefinitely while
 * a slow-but-progressing large download is still allowed to finish.
 */
export async function downloadVerified(url: string, destination: string, expected: {
  sha256: string;
  size?: number;
  executable?: boolean;
  label?: string;
}): Promise<{ downloaded: boolean; bytes: number }> {
  await mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
  if (existsSync(destination) && await sha256File(destination) === expected.sha256) {
    if (expected.executable && process.platform !== "win32") {
      try { chmodSync(destination, 0o755); } catch { /* best effort */ }
    }
    return { downloaded: false, bytes: statSync(destination).size };
  }

  const temporary = `${destination}.${process.pid}.${randomBytes(4).toString("hex")}.part`;
  const label = expected.label ?? path.basename(destination);
  const env = process.env;
  const totalTimeoutMs = secondsFromEnv(env.OSSD_DOWNLOAD_TIMEOUT_SECONDS, 30 * 60, 30, 2 * 60 * 60) * 1000;
  const stallTimeoutMs = secondsFromEnv(env.OSSD_DOWNLOAD_STALL_SECONDS, 90, 10, 15 * 60) * 1000;
  const controller = new AbortController();
  let stallTimer: NodeJS.Timeout | undefined;
  let totalTimer: NodeJS.Timeout | undefined;
  let file: ReturnType<typeof createWriteStream> | undefined;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let received = 0;
  let stalled = false;
  let totalTimedOut = false;

  const resetStallTimer = () => {
    if (stallTimer) clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      stalled = true;
      controller.abort();
    }, stallTimeoutMs);
    stallTimer.unref?.();
  };

  try {
    totalTimer = setTimeout(() => { totalTimedOut = true; controller.abort(); }, totalTimeoutMs);
    totalTimer.unref?.();
    resetStallTimer();

    let response: Response;
    try {
      response = await fetch(url, {
        redirect: "follow",
        signal: controller.signal,
        headers: { "user-agent": "OSSD-Hub-Dev-Setup/1.0" },
      });
    } catch (error) {
      const cause = error instanceof Error ? (error as Error & { cause?: { code?: string; message?: string } }).cause : undefined;
      throw new SetupError(stalled
        ? `Timed out waiting for the server to start sending ${label}.`
        : `Could not download ${label} from ${url}.`, {
        detail: [
          error instanceof Error ? error.message : String(error),
          cause?.code ? `(${cause.code})` : "",
          cause?.message ?? "",
        ].filter(Boolean).join(" "),
        hints: [
          "Check the network connection, VPN/proxy settings and the GitHub release URL, then rerun `npm run dev`.",
          "Use Docker (install Docker Desktop / Docker Engine), or install PostgreSQL 16+ with pgvector yourself and set DATABASE_URL plus OSSD_LOCAL_POSTGRES=1.",
        ],
      });
    }

    if (!response.ok || !response.body) {
      throw new SetupError(`Downloading ${label} failed with HTTP ${response.status}.`, {
        hints: [
          "Retry when the network is available. The pinned release may have moved or been blocked by a proxy.",
          "Install Docker and let `npm run dev` manage PostgreSQL + pgvector through Docker Compose instead.",
        ],
      });
    }
    const declaredLength = Number(response.headers.get("content-length") || 0);
    if (declaredLength && expected.size && declaredLength !== expected.size) {
      controller.abort();
      throw new SetupError(`The download for ${label} has an unexpected size (${declaredLength} bytes, expected ${expected.size}).`, {
        hints: ["No file was installed. Retry later or use Docker as an alternative."],
      });
    }

    file = createWriteStream(temporary, { mode: 0o600, flags: "wx" });
    file.on("error", () => { /* handled through write/drain errors */ });
    reader = response.body.getReader();
    const hash = createHash("sha256");
    while (true) {
      resetStallTimer();
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      received += value.byteLength;
      if (expected.size && received > expected.size) {
        controller.abort();
        throw new SetupError(`The download for ${label} exceeded its expected size.`, {
          hints: ["No file was installed. Retry later or use Docker as an alternative."],
        });
      }
      const chunk = Buffer.from(value);
      hash.update(chunk);
      if (!file.write(chunk)) await once(file, "drain");
    }
    if (stallTimer) clearTimeout(stallTimer);
    await new Promise<void>((resolve, reject) => {
      file!.end((error?: Error | null) => error ? reject(error) : resolve());
    });
    file = undefined;
    if (stalled) {
      throw new SetupError(`The download for ${label} stalled (no data for ${Math.round(stallTimeoutMs / 1000)}s).`, {
        hints: ["No file was installed. Retry with a more stable connection or use Docker."],
      });
    }
    if (received !== expected.size && expected.size) {
      throw new SetupError(`The download for ${label} was incomplete (${received} of ${expected.size} bytes).`, {
        hints: ["No file was installed. Retry the command."],
      });
    }
    const digest = hash.digest("hex");
    if (digest !== expected.sha256) {
      throw new SetupError(`The download for ${label} failed SHA-256 verification.`, {
        detail: `Expected ${expected.sha256}\nReceived ${digest}`,
        hints: ["No file was installed. The download may have been modified or corrupted; retry from a trusted network."],
      });
    }
    try {
      renameSync(temporary, destination);
    } catch {
      // A stale managed binary with an invalid digest may still be on disk.
      rmSync(destination, { force: true });
      renameSync(temporary, destination);
    }
    if (expected.executable && process.platform !== "win32") chmodSync(destination, 0o755);
    return { downloaded: true, bytes: received };
  } catch (error) {
    if (file) {
      const stream = file;
      file = undefined;
      await new Promise<void>(resolve => {
        if (stream.closed) { resolve(); return; }
        stream.once("close", () => resolve());
        stream.destroy();
      });
    }
    try { await reader?.cancel(); } catch { /* already closed */ }
    try { rmSync(temporary, { force: true }); } catch { /* Windows may briefly keep the handle; a .part file is harmless */ }
    if (error instanceof SetupError) throw error;
    throw new SetupError(stalled
      ? `The download for ${label} stalled (no data for ${Math.round(stallTimeoutMs / 1000)}s).`
      : totalTimedOut
        ? `The download for ${label} timed out after ${Math.round(totalTimeoutMs / 1000)}s.`
        : `Could not install ${label}.`, {
      detail: error instanceof Error ? error.message : String(error),
      hints: [
        "No partially downloaded file was installed.",
        "Check the network connection and available disk space, then retry `npm run dev`.",
        "Install Docker as an alternative.",
      ],
    });
  } finally {
    if (stallTimer) clearTimeout(stallTimer);
    if (totalTimer) clearTimeout(totalTimer);
  }
}
