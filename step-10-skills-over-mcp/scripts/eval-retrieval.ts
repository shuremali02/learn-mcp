// npm run eval:retrieval            the real model (needs the token in .env)
// EMBEDDER=test npm run eval:retrieval   the test model, as CI runs it
//
// Asks every question in evals/retrieval.json as its company, prints what came
// back, and fails if any question fails.
import { measure, readQuestions, score } from "./retrieval.ts";
import { scriptEmbedder } from "./workers-ai.ts";

try {
  const embedder = scriptEmbedder();
  const results = await measure(embedder, await readQuestions());
  console.log(`Model ${embedder.model}, threshold ${embedder.threshold}\n`);
  for (const r of results) {
    const expected = r.expect === "abstain" ? "abstain" : `${r.expect.document}:${r.expect.line}`;
    const nearest = r.nearest.map((n) => `${n.document}:${n.line} ${n.similarity.toFixed(2)}`).join(", ");
    console.log(`${r.pass ? "pass" : "FAIL"}  ${r.company}: ${r.question}\n      expected ${expected} | nearest ${nearest}`);
  }
  const s = score(results);
  console.log(`\nFound in the top three: ${s.found} of ${s.answerable}. Abstained when it should: ${s.abstained} of ${s.offTopic}.`);
  if (s.found < s.answerable || s.abstained < s.offTopic) process.exitCode = 1;
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
