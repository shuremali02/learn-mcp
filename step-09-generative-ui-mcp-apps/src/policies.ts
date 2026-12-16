// Stores policy documents and searches them, and products, by meaning.
//
// Fixed SQL, like sales.ts. Every query is filtered on the company ($1), which
// comes from the verified token, and runs inside the company's transaction, so
// row-level security checks it as well. A company on its own database is
// reached the same way: these functions never know which one they are in.
//
// The embed script (in Node) uses storePolicyDocument too, so this file
// imports only types from the Worker's side.
import type { Db } from "./db";
import { toVectorText } from "./embeddings.ts";
import type { Passage } from "./passages.ts";

export const TOP = 3;

export type FoundPassage = { document: string; title: string; line: number; content: string; similarity: number };
export type FoundProduct = { product: string; category: string; description: string; list_price: number; similarity: number };

// `1 - distance` is the similarity we show: 1 is the same direction. The ORDER
// BY uses the distance itself, nearest first with a LIMIT, because that is the
// only shape a vector index can serve. Only rows made by the model that
// embedded the question are compared ($3).
export const SEARCH_POLICIES_SQL = `
  SELECT p.document_id AS document, d.title, p.line, p.content,
         (1 - (p.embedding <=> $2::vector))::float8 AS similarity
  FROM policy_passages AS p
  JOIN policy_documents AS d ON d.org_id = p.org_id AND d.document_id = p.document_id
  WHERE p.org_id = $1 AND p.embedding_model = $3
  ORDER BY p.embedding <=> $2::vector
  LIMIT $4`;

export const SEARCH_PRODUCTS_SQL = `
  SELECT p.name AS product, c.name AS category, p.description, p.list_price::float8 AS list_price,
         (1 - (p.description_embedding <=> $2::vector))::float8 AS similarity
  FROM products AS p
  JOIN categories AS c ON c.org_id = p.org_id AND c.category_id = p.category_id
  WHERE p.org_id = $1 AND p.description_embedding_model = $3
  ORDER BY p.description_embedding <=> $2::vector
  LIMIT $4`;

// Why a search had nothing to compare with: no rows at all, or rows that this
// model can't search. Asked only after a search came back empty.
export const COUNT_PASSAGES_SQL = "SELECT count(*)::int AS n FROM policy_passages WHERE org_id = $1";
export const COUNT_PRODUCTS_SQL = "SELECT count(*)::int AS n FROM products WHERE org_id = $1";

export type SearchResult<T> =
  | { status: "searched"; found: T[] } // an empty `found` means: abstain
  | { status: "empty" } // the company has nothing to search yet
  | { status: "not_embedded" }; // there are rows, but none made by this model

async function search<T extends { similarity: number }>(
  db: Db,
  sql: { search: string; count: string },
  orgId: string,
  question: number[],
  by: { model: string; threshold: number },
): Promise<SearchResult<T>> {
  const { rows } = await db.query<T>(sql.search, [orgId, toVectorText(question), by.model, TOP]);
  if (rows.length) {
    // There is always a nearest row, even for a question nothing answers, so
    // anything below the threshold is dropped rather than offered.
    const found = rows.filter((r) => r.similarity >= by.threshold).map((r) => ({ ...r, similarity: Math.round(r.similarity * 100) / 100 }));
    return { status: "searched", found };
  }
  const count = await db.query<{ n: number }>(sql.count, [orgId]);
  return { status: count.rows[0].n ? "not_embedded" : "empty" };
}

export const searchPolicies = (db: Db, orgId: string, question: number[], by: { model: string; threshold: number }) =>
  search<FoundPassage>(db, { search: SEARCH_POLICIES_SQL, count: COUNT_PASSAGES_SQL }, orgId, question, by);

export const searchProducts = (db: Db, orgId: string, question: number[], by: { model: string; threshold: number }) =>
  search<FoundProduct>(db, { search: SEARCH_PRODUCTS_SQL, count: COUNT_PRODUCTS_SQL }, orgId, question, by);

export type PolicyDocument = { documentId: string; title: string; updatedBy: string; passages: Passage[]; embeddings: number[][]; model: string };

// Saves a document and replaces the version before it. Call it inside one
// transaction: a search then sees the old version or the new one, never half
// of each, and a failure leaves the old one in place.
export async function storePolicyDocument(db: Db, orgId: string, doc: PolicyDocument): Promise<{ replaced: boolean }> {
  if (doc.passages.length !== doc.embeddings.length) throw new Error("Every passage needs exactly one embedding.");
  // Writing the document's row first locks it, so two people saving the same
  // document at once take turns instead of mixing their rules.
  await db.query(
    `INSERT INTO policy_documents (org_id, document_id, title, updated_by) VALUES ($1, $2, $3, $4)
     ON CONFLICT (org_id, document_id) DO UPDATE SET title = excluded.title, updated_by = excluded.updated_by, updated_at = now()`,
    [orgId, doc.documentId, doc.title, doc.updatedBy],
  );
  const old = await db.query("DELETE FROM policy_passages WHERE org_id = $1 AND document_id = $2", [orgId, doc.documentId]);
  await db.query(
    `INSERT INTO policy_passages (org_id, document_id, line, content, embedding, embedding_model)
     SELECT $1, $2, n.line, n.content, n.embedding::vector, $6
     FROM unnest($3::int[], $4::text[], $5::text[]) AS n (line, content, embedding)`,
    [orgId, doc.documentId, doc.passages.map((p) => p.line), doc.passages.map((p) => p.content), doc.embeddings.map(toVectorText), doc.model],
  );
  return { replaced: Boolean(old.rowCount) };
}
