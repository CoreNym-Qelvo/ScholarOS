import { sql } from "drizzle-orm";
import { z } from "zod";
import { sqliteMode, type User } from "./config";
import { atomic, sqlite, withOwner } from "./db";
import { missing } from "./mutations";

type Chunk = { source: string; text: string; embedding: number[] };
const vector = z.array(z.number()).length(1536);

export async function storeChunks(user: User, resourceId: string, chunks: Chunk[], job?: string) {
  z.uuid().parse(resourceId);
  for (const chunk of chunks) vector.parse(chunk.embedding);
  if (sqliteMode) {
    atomic(db => {
      const owned = db.prepare(`SELECT 1 FROM workspaces, json_each(workspaces.data,'$.resources') r
        WHERE user_id = ? AND r.value ->> 'id' = ?`).get(user.id, resourceId);
      if (!owned) throw missing();
      if (job && !db.prepare("SELECT 1 FROM learning_materials WHERE user_id=? AND resource_id=? AND job_id=?")
        .get(user.id, resourceId, job)) throw missing();
      db.prepare("DELETE FROM document_chunks WHERE user_id = ? AND resource_id = ?").run(user.id, resourceId);
      const put = db.prepare("INSERT INTO document_chunks VALUES (?,?,?,?,?,?)");
      chunks.forEach((chunk, i) => {
        put.run(user.id, resourceId, i, chunk.source, chunk.text, Buffer.from(Float32Array.from(chunk.embedding).buffer));
      });
    });
    return;
  }
  await withOwner(user, async tx => {
    const [owned] = await tx.execute(sql`select 1 from resources where user_id = ${user.id} and id = ${resourceId}`);
    if (!owned) throw missing();
    if (job && !(await tx.execute(sql`select 1 from learning_materials
      where user_id = ${user.id} and resource_id = ${resourceId} and job_id = ${job}`)).length) throw missing();
    await tx.execute(sql`delete from document_chunks where user_id = ${user.id} and resource_id = ${resourceId}`);
    for (let start = 0; start < chunks.length; start += 50) {
      const items = chunks.slice(start, start + 50).map((chunk, index) =>
        sql`(${user.id}, ${resourceId}, ${start + index}, ${chunk.source}, ${chunk.text}, ${JSON.stringify(chunk.embedding)}::extensions.vector)`
      );
      await tx.execute(sql`insert into document_chunks(user_id, resource_id, chunk_index, source, content, embedding)
        values ${sql.join(items, sql`, `)}`);
    }
  }, true);
}

/**
 * Versioned embedding storage. The existing document_chunks vector(1536) table
 * is intentionally left untouched so changing the embedding model/dimension
 * never destroys historical vectors. Current provider output is keyed by model
 * and dimension in document_embeddings.
 */
export async function storeDocumentEmbeddings(
  user: User, resourceId: string, model: string, dimensions: number,
  chunks: { source: string; text: string; embedding: number[] }[], job?: string,
) {
  z.uuid().parse(resourceId);
  z.string().trim().min(1).max(200).parse(model);
  z.number().int().min(1).max(8192).parse(dimensions);
  for (const chunk of chunks) z.array(z.number().finite()).length(dimensions).parse(chunk.embedding);
  const now = new Date().toISOString();
  if (sqliteMode) {
    atomic(db => {
      const owned = db.prepare(`SELECT 1 FROM workspaces, json_each(workspaces.data,'$.resources') r
        WHERE user_id = ? AND r.value ->> 'id' = ?`).get(user.id, resourceId);
      if (!owned) throw missing();
      if (job && !db.prepare("SELECT 1 FROM learning_materials WHERE user_id=? AND resource_id=? AND job_id=?")
        .get(user.id, resourceId, job)) throw missing();
      db.prepare("DELETE FROM document_embeddings WHERE user_id = ? AND resource_id = ? AND model = ? AND dimensions = ?")
        .run(user.id, resourceId, model, dimensions);
      const put = db.prepare(`INSERT INTO document_embeddings
        (user_id, resource_id, model, dimensions, chunk_index, source, content, embedding, created_at)
        VALUES (?,?,?,?,?,?,?,?,?)`);
      chunks.forEach((chunk, index) => {
        put.run(user.id, resourceId, model, dimensions, index, chunk.source, chunk.text, JSON.stringify(chunk.embedding), now);
      });
    });
    return;
  }
  await withOwner(user, async tx => {
    const [owned] = await tx.execute(sql`select 1 from resources where user_id = ${user.id} and id = ${resourceId}`);
    if (!owned) throw missing();
    if (job && !(await tx.execute(sql`select 1 from learning_materials
      where user_id = ${user.id} and resource_id = ${resourceId} and job_id = ${job}`)).length) throw missing();
    await tx.execute(sql`delete from document_embeddings
      where user_id = ${user.id} and resource_id = ${resourceId} and model = ${model} and dimensions = ${dimensions}`);
    for (let start = 0; start < chunks.length; start += 25) {
      const items = chunks.slice(start, start + 25).map((chunk, index) =>
        sql`(${user.id}, ${resourceId}, ${model}, ${dimensions}, ${start + index}, ${chunk.source}, ${chunk.text},
          ${JSON.stringify(chunk.embedding)}::jsonb, ${now}::timestamptz)`);
      if (items.length) await tx.execute(sql`insert into document_embeddings
        (user_id, resource_id, model, dimensions, chunk_index, source, content, embedding, created_at)
        values ${sql.join(items, sql`, `)}`);
    }
  }, true);
}

function cosine(query: number[], vector: number[]) {
  let dot = 0, a = 0, b = 0;
  for (let i = 0; i < query.length; i++) {
    dot += query[i] * (vector[i] ?? 0);
    a += query[i] ** 2;
    b += (vector[i] ?? 0) ** 2;
  }
  return a && b ? dot / Math.sqrt(a * b) : 0;
}

export async function searchDocumentEmbeddings(
  user: User, resourceId: string, embedding: number[], model: string, dimensions: number, limit: number,
): Promise<{ source: string; text: string }[]> {
  z.uuid().parse(resourceId);
  z.string().trim().min(1).parse(model);
  z.number().int().min(1).max(8192).parse(dimensions);
  z.array(z.number().finite()).length(dimensions).parse(embedding);
  z.number().int().min(1).max(100).parse(limit);
  let rows: { source: string; content: string; embedding: unknown }[];
  if (sqliteMode) {
    rows = sqlite().prepare(`SELECT source, content, embedding FROM document_embeddings
      WHERE user_id = ? AND resource_id = ? AND model = ? AND dimensions = ?`).all(user.id, resourceId, model, dimensions)
      .map(row => ({ source: String(row.source), content: String(row.content), embedding: row.embedding }));
  } else {
    rows = await withOwner(user, async tx => {
      const result = await tx.execute(sql`select source, content, embedding from document_embeddings
        where user_id = ${user.id} and resource_id = ${resourceId} and model = ${model} and dimensions = ${dimensions}`);
      return result.map(row => ({ source: String(row.source), content: String(row.content), embedding: row.embedding }));
    });
  }
  return rows.map(row => {
    let vector: number[] = [];
    try {
      const parsed = typeof row.embedding === "string" ? JSON.parse(row.embedding) : row.embedding;
      if (Array.isArray(parsed)) vector = parsed.map(Number);
    } catch { /* treat a malformed row as non-matching */ }
    return { source: row.source, text: row.content, rank: vector.length === dimensions ? cosine(embedding, vector) : -1 };
  }).filter(row => row.rank >= 0).sort((a, b) => b.rank - a.rank).slice(0, limit).map(({ source, text }) => ({ source, text }));
}

export async function searchChunks(
  user: User, resourceId: string, embedding: number[], limit: number,
): Promise<{ source: string; text: string }[]> {
  z.uuid().parse(resourceId);
  vector.parse(embedding);
  z.number().int().min(1).max(100).parse(limit);
  if (sqliteMode) {
    const rows = sqlite().prepare(`SELECT source,content,embedding FROM document_chunks
      WHERE user_id = ? AND resource_id = ?`).all(user.id, resourceId);
    return rows.map(row => {
      const values = new Float32Array(Uint8Array.from(row.embedding as Uint8Array).buffer);
      let dot = 0, norm = 0;
      for (let i = 0; i < values.length; i++) {
        dot += embedding[i] * values[i];
        norm += values[i] ** 2;
      }
      return { source: String(row.source), text: String(row.content), rank: norm ? dot / Math.sqrt(norm) : 0 };
    }).sort((a, b) => b.rank - a.rank).slice(0, limit).map(({ source, text }) => ({ source, text }));
  }
  return withOwner(user, async tx => {
    const rows = await tx.execute(sql`select source, content from document_chunks
      where user_id = ${user.id} and resource_id = ${resourceId}
      order by embedding operator(extensions.<=>) ${JSON.stringify(embedding)}::extensions.vector limit ${limit}`);
    return rows.map(row => ({ source: String(row.source), text: String(row.content) }));
  });
}
