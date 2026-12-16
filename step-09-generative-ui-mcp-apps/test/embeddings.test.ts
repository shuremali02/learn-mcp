// Splitting and embedding, on their own: no database and no network.
import { describe, expect, it } from "vitest";
import { DIMENSIONS, REAL_MODEL, TEST_MODEL, checkEmbeddings, chooseEmbedder, realEmbedder, testEmbedder, toVectorText } from "../src/embeddings";
import { DocumentError, MAX_DOCUMENT_CHARS, MAX_PASSAGES, splitIntoPassages } from "../src/passages";

const good = () => new Array<number>(DIMENSIONS).fill(0.5);

describe("splitting a document", () => {
  it("makes one passage per rule, with the line it starts on", () => {
    expect(splitIntoPassages("# Returns\n\n1. First rule.\n2. Second rule\n   goes on.\r\n\n- A bullet.")).toEqual([
      { line: 3, content: "First rule." },
      { line: 4, content: "Second rule goes on." },
      { line: 7, content: "A bullet." },
    ]);
  });

  it("keeps text that is not numbered, and a number inside a rule", () => {
    expect(splitIntoPassages("Plain text.\n\n10% is the limit.")).toEqual([
      { line: 1, content: "Plain text." },
      { line: 3, content: "10% is the limit." },
    ]);
  });

  it("refuses a document that is empty or too large, saying why", () => {
    expect(() => splitIntoPassages("# Only a heading\n")).toThrow(DocumentError);
    expect(() => splitIntoPassages("x".repeat(MAX_DOCUMENT_CHARS + 1))).toThrow(/characters/);
    expect(() => splitIntoPassages("- a rule\n".repeat(MAX_PASSAGES + 1))).toThrow(/rules/);
    expect(() => splitIntoPassages(`1. ${"x".repeat(1_001)}`)).toThrow(/line 1/);
  });
});

describe("checking embeddings", () => {
  it("accepts only one full vector of real numbers per text", () => {
    expect(checkEmbeddings([good()], 1)).toHaveLength(1);
    expect(() => checkEmbeddings([good()], 2)).toThrow(/Expected 2/);
    expect(() => checkEmbeddings([good().slice(1)], 1)).toThrow(/1024 numbers, got 1023/);
    expect(() => checkEmbeddings([good().fill(NaN, 0, 1)], 1)).toThrow(/not a number/);
    expect(() => checkEmbeddings([good().fill(0)], 1)).toThrow(/zeros/);
    expect(() => checkEmbeddings(undefined, 1)).toThrow(/undefined/);
  });

  it("the real embedder sends texts in batches and keeps their order", async () => {
    const sizes: number[] = [];
    const embedder = realEmbedder(async (texts) => {
      sizes.push(texts.length);
      return { data: texts.map((t) => good().fill(Number(t) + 1, 0, 1)) };
    });
    const vectors = await embedder.embed(Array.from({ length: 120 }, (_, i) => String(i)));
    expect(sizes).toEqual([50, 50, 20]);
    expect(vectors.map((v) => v[0])).toEqual(Array.from({ length: 120 }, (_, i) => i + 1));
  });

  it("the real embedder fails on a wrong answer instead of returning it", async () => {
    await expect(realEmbedder(async () => ({ data: [[1, 2, 3]] })).embed(["a"])).rejects.toThrow(/1024/);
    await expect(realEmbedder(async () => null).embed(["a"])).rejects.toThrow();
  });
});

describe("the test embedder", () => {
  it("gives the same text the same vector, and different text a different one", async () => {
    const [a, b, c] = await testEmbedder.embed(["Returns are free", "Returns are free", "Credit is due"]);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
  });

  it("gives a text of only common words a usable vector", async () => {
    const [v] = await testEmbedder.embed(["what is it?"]);
    expect(v[0]).toBe(1);
  });

  it("is used only when EMBEDDER is exactly 'test'", () => {
    const run = async () => null;
    expect(chooseEmbedder("test", run).model).toBe(TEST_MODEL);
    for (const other of [undefined, "", "TEST", "real"]) expect(chooseEmbedder(other, run).model).toBe(REAL_MODEL);
  });
});

it("writes a vector the way pgvector reads it", () => {
  expect(toVectorText([0.5, -1, 0])).toBe("[0.5,-1,0]");
});
