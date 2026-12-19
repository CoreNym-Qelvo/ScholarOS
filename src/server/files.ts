import { randomUUID } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { z } from "zod";
import { appName } from "@/lib/brand";
import { schemas, type Resource } from "@/lib/model";
import { adminClient } from "./auth";
import { bucket, dataRoot, localMode, sqliteMode, uploadLimit, type User } from "./config";
import { acknowledgeFiles, pendingFiles, sqlite } from "./db";
import { boundedBody, HttpError } from "./http";
import { createId, deleteRecord, missing, owned } from "./mutations";
import { getState, writeState } from "./store";

const formats = {
  ".txt": "text/plain", ".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg",
  ".md": "text/markdown", ".markdown": "text/markdown",
  ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

const unsafeName = /[\\/\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u;

export function fileType(name: string, bytes: Buffer) {
  if (unsafeName.test(name)) throw new HttpError(415, "Choose a filename without path separators or control characters.");
  const suffix = extname(name).toLowerCase();
  if (!bytes.length || bytes.length > uploadLimit) throw new HttpError(413, `Upload a non-empty file under ${uploadLimit / 1048576} MB.`);
  const starts = (signature: string) => bytes.subarray(0, signature.length).toString("latin1") === signature;
  switch (suffix) {
    case ".pdf": if (starts("%PDF-")) return formats[suffix]; break;
    case ".md":
    case ".markdown":
    case ".txt":
      try {
        if (!bytes.includes(0)) {
          new TextDecoder("utf-8", { fatal: true }).decode(bytes);
          return formats[suffix];
        }
      } catch { /* invalid text */ }
      break;
    case ".png": if (starts("\x89PNG\r\n\x1a\n")) return formats[suffix]; break;
    case ".jpg":
    case ".jpeg": if (starts("\xff\xd8\xff")) return formats[suffix]; break;
    case ".webp": if (starts("RIFF") && bytes.toString("latin1", 8, 12) === "WEBP") return formats[suffix]; break;
    case ".gif": if (starts("GIF89a") || starts("GIF87a")) return formats[suffix]; break;
    case ".docx":
    case ".pptx":
      if (starts("PK\x03\x04") && bytes.includes("[Content_Types].xml") &&
          bytes.includes(suffix === ".docx" ? "word/document.xml" : "ppt/presentation.xml")) return formats[suffix];
      break;
  }
  throw new HttpError(415, "Unsupported file. Choose PDF, DOCX, PPTX, UTF-8 TXT or Markdown, PNG, JPEG, GIF or WebP.");
}

function storagePath(path: string) {
  const [owner, name, ...extra] = path.split("/");
  const extension = extname(name || "");
  if (!z.uuid().safeParse(owner).success || extra.length || !Object.hasOwn(formats, extension) ||
      !z.uuid().safeParse(name.slice(0, -extension.length)).success) throw missing();
  return localMode ? join(dataRoot, "files", owner, name) : path;
}

function ownedPath(user: User, resource: Resource) {
  if (!resource.filePath.startsWith(`${user.id}/`)) throw missing();
  return storagePath(resource.filePath);
}

async function putBytes(user: User, resource: Resource, bytes: Buffer) {
  const path = ownedPath(user, resource);
  if (localMode) {
    await mkdir(join(dataRoot, "files", user.id), { recursive: true, mode: 0o700 });
    await writeFile(path, bytes, { flag: "wx", mode: 0o600 });
  } else {
    const { error } = await adminClient().storage.from(bucket).upload(path, bytes, { contentType: resource.mimeType });
    if (error) throw new HttpError(503, "Unable to upload to private storage.");
  }
}

async function removeBytes(paths: string[]) {
  if (localMode) {
    for (const path of paths) {
      const target = /^mailbox\/[a-f0-9-]{36}\.txt$/.test(path) ? join(dataRoot, path) : storagePath(path);
      await unlink(target).catch((e: NodeJS.ErrnoException) => { if (e.code !== "ENOENT") throw e; });
    }
  } else {
    const { error } = await adminClient().storage.from(bucket).remove(paths.map(storagePath));
    if (error) throw new HttpError(503, "Unable to delete the file. Please retry.");
  }
}

export async function upload(user: User, request: Request) {
  const id = createId(user.id, "resources", request.headers.get("idempotency-key"));
  const data = await getState(user);
  const retry = data.resources.find(r => r.id === id);
  if (retry) return retry;
  const bytes = await boundedBody(request, uploadLimit + 64 * 1024);
  const form = await new Response(new Uint8Array(bytes), {
    headers: { "Content-Type": request.headers.get("content-type") || "" },
  }).formData().catch(() => { throw new HttpError(400, "Invalid file upload."); });
  const file = form.get("file");
  if (!file || typeof file === "string") throw new HttpError(400, "Choose a file first.");
  const raw = Buffer.from(await file.arrayBuffer());
  const now = new Date().toISOString();
  const resource: Resource = {
    ...schemas.resources.parse({
      title: form.get("title") || file.name, courseId: form.get("courseId") || "",
      category: form.get("category") || "Other", mimeType: fileType(file.name, raw),
      tags: String(form.get("tags") || "").split(",").map(x => x.trim()).filter(Boolean),
      fileSize: raw.length, filePath: `${user.id}/${randomUUID()}${extname(file.name).toLowerCase()}`,
    }), id, createdAt: now, updatedAt: now,
  };
  if (resource.courseId) owned(data.courses, resource.courseId);
  await putBytes(user, resource, raw);
  try {
    const saved = await writeState(user, "resources.create", state => {
      const retry = state.resources.find(r => r.id === id);
      if (retry) return retry;
      if (resource.courseId) owned(state.courses, resource.courseId);
      state.resources.unshift(resource);
      return resource;
    });
    if (saved.filePath !== resource.filePath) await removeBytes([resource.filePath]);
    return saved;
  } catch (error) {
    await removeBytes([resource.filePath]);
    throw error;
  }
}

async function readBytes(user: User, resource: Resource) {
  const path = ownedPath(user, resource);
  if (localMode) return readFile(path).catch(() => { throw missing(); });
  const { data, error } = await adminClient().storage.from(bucket).download(path);
  if (error) throw new HttpError(503, "Unable to read private storage.");
  return Buffer.from(await data.arrayBuffer());
}

export async function readFileBytes(user: User, id: string) {
  return readBytes(user, owned((await getState(user)).resources, z.uuid().parse(id)));
}

export async function serveFile(user: User, id: string, download: boolean) {
  const resource = owned((await getState(user)).resources, z.uuid().parse(id));
  const data = await readBytes(user, resource);
  const suffix = extname(resource.filePath);
  const title = resource.title.toWellFormed().replace(new RegExp(unsafeName, "gu"), "_");
  const filename = title.toLowerCase().endsWith(suffix) ? title : title + suffix;
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, c => `%${c.charCodeAt(0).toString(16)}`);
  const disposition = download || resource.mimeType.includes("officedocument") ? "attachment" : "inline";
  return new Response(new Uint8Array(data), { headers: {
    "Cache-Control": "private, no-store",
    "Content-Type": !download && resource.mimeType === "text/markdown"
      ? "text/plain; charset=utf-8" : resource.mimeType,
    "Content-Disposition": `${disposition}; filename*=UTF-8''${encoded}`,
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "X-Content-Type-Options": "nosniff",
  } });
}

export async function removeFile(user: User, id: string) {
  const removed = await writeState(user, "resources.delete", state => {
    const resource = owned(state.resources, id);
    ownedPath(user, resource);
    if (sqliteMode) {
      sqlite().prepare("INSERT OR IGNORE INTO file_cleanup VALUES (?)").run(resource.filePath);
      sqlite().prepare("DELETE FROM document_chunks WHERE user_id = ? AND resource_id = ?").run(user.id, id);
    }
    return deleteRecord(state, "resources", id);
  });
  await flushDeletedFiles();
  return removed;
}

export async function flushDeletedFiles() {
  try {
    for (;;) {
      const paths = await pendingFiles();
      if (!paths.length) break;
      await removeBytes(paths);
      await acknowledgeFiles(paths);
      if (paths.length < 100) break;
    }
  } catch {
    // The deletion committed. A later cleanup will retry these now-inaccessible files.
    console.warn(`${appName} storage cleanup deferred.`);
  }
}
