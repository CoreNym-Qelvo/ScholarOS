import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { dataRoot, localMode } from "./config";
import { HttpError } from "./http";

// Provider credentials are stored only as AES-256-GCM ciphertext. The key is
// read from a server-side environment secret. Local development automatically
// maintains a private key file (mode 0600) outside the database and git; hosted
// deployments must provide AI_CONFIG_ENCRYPTION_KEY explicitly.
const cache = globalThis as typeof globalThis & { ossdAiKey?: { signature: string; key: Buffer } };

function keyFromEnvironment(value: string): Buffer {
  const trimmed = value.trim();
  if (/^[0-9a-f]{64}$/i.test(trimmed)) return Buffer.from(trimmed, "hex");
  if (/^[A-Za-z0-9+/=_-]+$/.test(trimmed)) {
    const decoded = Buffer.from(trimmed.replace(/-/g, "+").replace(/_/g, "/"), "base64");
    if (decoded.length === 32) return decoded;
  }
  // A passphrase is accepted via a one-way derivation. Generated keys are
  // preferred; this keeps existing deployment secret stores usable.
  return createHash("sha256").update(`ossd-ai-provider-config-v1:${trimmed}`).digest();
}

function encryptionKey(): Buffer {
  const configured = process.env.AI_CONFIG_ENCRYPTION_KEY?.trim();
  if (configured) {
    const signature = `env:${configured}`;
    if (cache.ossdAiKey?.signature === signature) return cache.ossdAiKey.key;
    const key = keyFromEnvironment(configured);
    cache.ossdAiKey = { signature, key };
    return key;
  }
  if (!localMode) {
    throw new HttpError(503, "AI_CONFIG_ENCRYPTION_KEY is not configured on this server.");
  }
  const file = join(dataRoot, "ai-config.key");
  const signature = `file:${file}`;
  if (cache.ossdAiKey?.signature === signature) return cache.ossdAiKey.key;
  let encoded: string;
  if (existsSync(file)) {
    encoded = readFileSync(file, "utf8").trim();
  } else {
    mkdirSync(dataRoot, { recursive: true, mode: 0o700 });
    encoded = randomBytes(32).toString("base64");
    try {
      writeFileSync(file, `${encoded}\n`, { mode: 0o600, flag: "wx" });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      encoded = readFileSync(file, "utf8").trim();
    }
  }
  const key = Buffer.from(encoded, "base64");
  if (key.length !== 32) throw new HttpError(503, "The local AI configuration key file is invalid.");
  cache.ossdAiKey = { signature, key };
  return key;
}

const context = (aad: string) => Buffer.from(`ossd-ai-provider:${aad}`, "utf8");

export function encryptSecret(plaintext: string, aad = ""): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  cipher.setAAD(context(aad));
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), ciphertext.toString("base64url")].join(".");
}

export function decryptSecret(encoded: string, aad = ""): string {
  const [version, iv, tag, ciphertext] = encoded.split(".");
  if (version !== "v1" || !iv || !tag || ciphertext === undefined) {
    throw new HttpError(503, "The stored provider API key cannot be decrypted. Enter it again in Admin.");
  }
  try {
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(iv, "base64url"));
    decipher.setAAD(context(aad));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64url")), decipher.final()]).toString("utf8");
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(503, "The stored provider API key cannot be decrypted. Enter it again in Admin.");
  }
}

export function apiKeyPreview(key: string): string {
  const visible = key.slice(-4);
  return `••••••••${visible}`;
}

export function apiKeyLast4(key: string): string {
  return key.slice(-4);
}
