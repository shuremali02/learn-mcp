// Turns text into embeddings: lists of 1,024 numbers, placed so that texts
// with similar meaning get similar numbers.
//
// A question and the passages it is compared with MUST be embedded by the same
// model: each model puts meanings in different places, so numbers from two
// models can't be compared, even when the lists are the same length. That is
// why an Embedder carries its model's name, and why every stored embedding
// does too.
//
// The Worker, the scripts (in Node) and the tests all use this file, so it
// imports nothing from any of them.

export const DIMENSIONS = 1024; // must match vector(1024) in migration 0010

export const REAL_MODEL = "@cf/baai/bge-m3";
export const TEST_MODEL = "test-lexicon-v1";

export type Embedder = {
  model: string;
  // The lowest similarity a search accepts. Below it, the search abstains.
  // Scores from two models mean different things, so each has its own.
  threshold: number;
  embed: (texts: string[]) => Promise<number[][]>;
};

// Fails loudly on anything that is not one full embedding per text. A short or
// broken vector must never reach the database or a search.
export function checkEmbeddings(vectors: unknown, expected: number): number[][] {
  if (!Array.isArray(vectors) || vectors.length !== expected) {
    throw new Error(`Expected ${expected} embeddings, got ${Array.isArray(vectors) ? vectors.length : typeof vectors}.`);
  }
  for (const v of vectors) {
    if (!Array.isArray(v) || v.length !== DIMENSIONS) {
      throw new Error(`Expected embeddings of ${DIMENSIONS} numbers, got ${Array.isArray(v) ? v.length : typeof v}. Is this the right model?`);
    }
    if (!v.every((n) => Number.isFinite(n))) throw new Error("An embedding holds something that is not a number.");
    if (v.every((n) => n === 0)) throw new Error("An embedding is all zeros, so it has no direction to compare.");
  }
  return vectors as number[][];
}

// How pgvector reads a vector from a query parameter: $1::vector.
export function toVectorText(embedding: number[]): string {
  return `[${embedding.join(",")}]`;
}

// ---------- The real model: bge-m3 on Workers AI ----------

const BATCH = 50; // texts per call

// `run` makes one call to Workers AI: the Worker passes its AI binding and the
// scripts pass the REST API, so both check the answer in the same way.
export function realEmbedder(run: (texts: string[]) => Promise<unknown>): Embedder {
  return {
    model: REAL_MODEL,
    // Measured with this model (see NOTES.md). On the question set the right
    // rule never scored below 0.65, and an off-topic question never above 0.46.
    // This is about halfway. Higher would refuse real questions ("what is the
    // biggest discount we ever give?" scores 0.59), so some near misses get
    // through, and the tools tell the model to check that a result really fits.
    threshold: 0.55,
    embed: async (texts) => {
      const all: number[][] = [];
      for (let i = 0; i < texts.length; i += BATCH) {
        const batch = texts.slice(i, i + BATCH);
        const reply = (await run(batch)) as { data?: unknown } | null;
        all.push(...checkEmbeddings(reply?.data, batch.length));
      }
      return all;
    },
  };
}

// ---------- The test model: no network, no account, always the same ----------

// It is NOT a model of meaning. It matches words, after dropping common ones,
// trimming endings and joining a few synonyms, which is enough to test our
// code (splitting, SQL, citing, abstaining) but says nothing about how well
// the real model understands a question.
const COMMON = new Set(
  "a an and any are as at be before but by can do does for from get give had has have how i if in into is it its may me my need of on or our say so than that the their them then there they this to us was we what when which who will with without you your".split(" "),
);
const SAME: Record<string, string> = {
  po: "order", buyer: "customer", client: "customer", shopkeeper: "customer", shop: "customer",
  refund: "return", back: "return", send: "return", owe: "credit", owes: "credit", unpaid: "credit", overdue: "late",
  boss: "manager", supervisor: "manager", approve: "manager", approval: "manager", percent: "%", off: "discount", cheaper: "discount",
  broken: "damaged", spoiled: "damaged", unsealed: "opened", wash: "washing", clean: "washing",
};

function words(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+|%/gu) ?? [])
    .filter((w) => !COMMON.has(w))
    .map((w) => SAME[w] ?? w)
    .map((w) => (w.length > 4 ? w.replace(/(?:ing|ed|es|s)$/, "") : w));
}

// FNV-1a: turns a word into the same number on every machine.
function hash(word: string): number {
  let h = 0x811c9dc5;
  for (const c of new TextEncoder().encode(word)) h = Math.imul(h ^ c, 0x01000193) >>> 0;
  return h;
}

export const testEmbedder: Embedder = {
  model: TEST_MODEL,
  threshold: 0.2,
  embed: async (texts) =>
    checkEmbeddings(
      texts.map((text) => {
        const v = new Array<number>(DIMENSIONS).fill(0);
        // Each different word lights up four places. With only one, two
        // unrelated words that happen to share it would look the same. Place 0
        // is kept for a text with no words left, which would be all zeros.
        for (const w of new Set(words(text))) {
          for (let i = 0; i < 4; i++) v[1 + (hash(`${i}:${w}`) % (DIMENSIONS - 1))] = 1;
        }
        if (!v.includes(1)) v[0] = 1;
        return v;
      }),
      texts.length,
    ),
};

// The test model only when EMBEDDER is exactly "test". Anything else, or
// nothing, is the real one, so a deploy can't use the test model by accident.
export function chooseEmbedder(setting: string | undefined, run: (texts: string[]) => Promise<unknown>): Embedder {
  return setting === "test" ? testEmbedder : realEmbedder(run);
}
