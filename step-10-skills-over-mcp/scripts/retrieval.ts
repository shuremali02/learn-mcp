// Measures retrieval: did the right passage come back, and did the search
// abstain when the policies don't answer (book lesson 19.16)?
//
// It compares the question with every passage of ONE company and keeps the
// nearest three, which is what Postgres does at this size (an exact search),
// so it needs no database. The tests check the SQL itself separately.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { DIMENSIONS, type Embedder } from "../src/embeddings.ts";
import { splitIntoPassages } from "../src/passages.ts";

const ROOT = join(import.meta.dirname, "..");
const TOP = 3;

export type Citation = { document: string; line: number };
export type Question = { company: string; question: string; expect: Citation | "abstain" };
export type PolicyPassage = Citation & { content: string };
export type Found = Citation & { similarity: number };
export type Result = Question & { nearest: Found[]; returned: Found[]; pass: boolean };

// A company's policy files: the file name is the document's ID.
export async function readPolicies(company: string): Promise<PolicyPassage[]> {
  if (!/^[a-z0-9-]+$/.test(company)) throw new Error(`Not a policies folder name: ${company}`);
  const dir = join(ROOT, "policies", company);
  const files = (await readdir(dir)).filter((f) => f.endsWith(".md")).sort();
  const documents = await Promise.all(
    files.map(async (file) =>
      splitIntoPassages(await readFile(join(dir, file), "utf8")).map((p) => ({ document: file.slice(0, -3), ...p })),
    ),
  );
  return documents.flat();
}

export async function readQuestions(): Promise<Question[]> {
  return JSON.parse(await readFile(join(ROOT, "evals/retrieval.json"), "utf8")) as Question[];
}

// 1 for the same direction, 0 for nothing in common: 1 minus pgvector's <=>.
export function similarity(a: number[], b: number[]): number {
  let dot = 0, aa = 0, bb = 0;
  for (let i = 0; i < DIMENSIONS; i++) {
    dot += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  return dot / Math.sqrt(aa * bb);
}

export async function measure(embedder: Embedder, questions: Question[], threshold = embedder.threshold): Promise<Result[]> {
  const companies = [...new Set(questions.map((q) => q.company))];
  const passages = new Map<string, (PolicyPassage & { embedding: number[] })[]>();
  for (const company of companies) {
    const rows = await readPolicies(company);
    const vectors = await embedder.embed(rows.map((r) => r.content));
    passages.set(company, rows.map((r, i) => ({ ...r, embedding: vectors[i] })));
  }
  const asked = await embedder.embed(questions.map((q) => q.question));
  return questions.map((q, i) => {
    // Only this company's passages are ever compared.
    const nearest = passages
      .get(q.company)!
      .map((p) => ({ document: p.document, line: p.line, similarity: similarity(asked[i], p.embedding) }))
      .sort((x, y) => y.similarity - x.similarity)
      .slice(0, TOP);
    const returned = nearest.filter((p) => p.similarity >= threshold);
    const expected = q.expect;
    const pass = expected === "abstain" ? returned.length === 0 : returned.some((p) => p.document === expected.document && p.line === expected.line);
    return { ...q, nearest, returned, pass };
  });
}

export function score(results: Result[]) {
  const answerable = results.filter((r) => r.expect !== "abstain");
  const offTopic = results.filter((r) => r.expect === "abstain");
  return {
    found: answerable.filter((r) => r.pass).length,
    answerable: answerable.length,
    abstained: offTopic.filter((r) => r.pass).length,
    offTopic: offTopic.length,
  };
}
