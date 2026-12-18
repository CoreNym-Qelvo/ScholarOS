import { sql } from "drizzle-orm";
import { z } from "zod";
import { sqliteMode, type User } from "./config";
import { atomic, sqlite, withOwner } from "./db";
import { missing } from "./mutations";

type Chunk = { source: string; text: string; embedding: number[] };
const vector = z.array(z.number()).length(1536);

export async function storeChunks(user: User, resourceId: string, chunks: Chunk[]) {
  z.uuid().parse(resourceId);
  for (const chunk of chunks) vector.parse(chunk.embedding);
  if (sqliteMode) {
    atomic(db => {
      const owned = db.prepare(`SELECT 1 FROM workspaces, json_each(workspaces.data,'$.resources') r
        WHERE user_id = ? AND r.value ->> 'id' = ?`).get(user.id, resourceId);
      if (!owned) throw missing();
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
