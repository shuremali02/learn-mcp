// npm run embed -- <companyId> <policies folder> [prod]
//
// Loads one company's sales policies from policies/<folder>/ and embeds them,
// one passage per rule, and embeds the descriptions of its products. It finds
// the company's own database by itself, shared or dedicated. Running it again
// replaces what it loaded before. Get your companyId from the who_am_i tool.
//
// Run it again for every company if the embeddings model ever changes: numbers
// from two models can't be compared.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { toVectorText } from "../src/embeddings.ts";
import { splitIntoPassages } from "../src/passages.ts";
import { storePolicyDocument, type PolicyDocument } from "../src/policies.ts";
import { databaseOf, main, parseArgs, withOwner } from "./databases.ts";
import { scriptEmbedder } from "./workers-ai.ts";

await main(async () => {
  const { target, rest } = parseArgs(process.argv.slice(2));
  const [orgId, folder] = rest;
  const root = join(import.meta.dirname, "../policies");
  const folders = (await readdir(root)).sort();
  if (!orgId || !folder || !folders.includes(folder)) {
    throw new Error(`Usage: npm run embed -- <companyId> <${folders.join(" | ")}> [prod]   (companyId comes from the who_am_i tool)`);
  }
  const embedder = scriptEmbedder();

  // Embed first, then open the database, so no transaction waits for the model.
  const files = (await readdir(join(root, folder))).filter((f) => f.endsWith(".md")).sort();
  const documents: PolicyDocument[] = [];
  for (const file of files) {
    const text = await readFile(join(root, folder, file), "utf8");
    const passages = splitIntoPassages(text);
    const documentId = file.slice(0, -3);
    const title = text.match(/^#\s+(.+)$/m)?.[1].trim() ?? documentId;
    documents.push({ documentId, title, updatedBy: "npm run embed", passages, embeddings: await embedder.embed(passages.map((p) => p.content)), model: embedder.model });
  }

  const { database, url } = await databaseOf(orgId, target);
  await withOwner(url, async (db) => {
    const { rows: products } = await db.query<{ product_id: number; description: string }>(
      "SELECT product_id, description FROM products WHERE org_id = $1 AND description IS NOT NULL ORDER BY product_id",
      [orgId],
    );
    const vectors = products.length ? await embedder.embed(products.map((p) => p.description)) : [];
    await db.query("BEGIN");
    try {
      for (const d of documents) await storePolicyDocument(db, orgId, d);
      // The description is compared too: if someone changed it meanwhile, its
      // old embedding must not be saved next to the new text.
      await db.query(
        `UPDATE products AS p SET description_embedding = n.embedding::vector, description_embedding_model = $2
         FROM unnest($3::int[], $4::text[], $5::text[]) AS n (product_id, description, embedding)
         WHERE p.org_id = $1 AND p.product_id = n.product_id AND p.description = n.description`,
        [orgId, embedder.model, products.map((p) => p.product_id), products.map((p) => p.description), vectors.map(toVectorText)],
      );
      await db.query("COMMIT");
    } catch (error) {
      await db.query("ROLLBACK").catch(() => {});
      throw error;
    }
    const rules = documents.reduce((n, d) => n + d.passages.length, 0);
    console.log(`Company ${orgId}, in the ${database.name} database (${target}), with ${embedder.model}:`);
    console.log(`  ${documents.length} documents, ${rules} rules, ${products.length} product descriptions embedded.`);
    if (!products.length) console.log("  It has no products yet. Run npm run neon:seed for it first, then this again.");
  });
});
