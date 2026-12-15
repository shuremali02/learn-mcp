Live /mcp URL: https://learn-mcp-step-08.shurem.workers.dev/mcp

# Step 08 notes: search by meaning

## Setup checklist

Ready before Step 07 was copied in:

- [x] `db/migrations/0010_search_by_meaning.sql`: pgvector, `policy_documents`, `policy_passages`, product descriptions, forced row-level security
- [x] `src/passages.ts` (one passage per rule) and `src/embeddings.ts` (bge-m3, plus a test embedder), with tests
- [x] `policies/`: sample policies for two companies (discount limit 15% and 5%)
- [x] `evals/retrieval.json`: 13 questions, and `scripts/eval-retrieval.ts`

By hand (me):

- [x] Step 07 is final, so it can be copied
- [x] Neon project `learn-mcp`: room for three branches (the Free plan allows 10), then `step-08` from `step-07`, and `step-08-dev` and `step-08-test` from `step-08`
- [x] Neon project `learn-mcp-enterprise`: the same three branches
- [x] The six owner connection strings in this folder's `.env` (direct, `sslmode=verify-full`)
- [x] A Workers AI API token: `WORKERS_AI_ACCOUNT_ID` and `WORKERS_AI_API_TOKEN` in `.env`

With Claude, after that:

- [x] Copy Step 07, rename to `learn-mcp-step-08`, new D1 and KV
- [x] Migrate the Neon branches, new Hyperdrive configs (`npm run neon:migrate`, `npm run neon:connector`)
- [x] `AI` binding, `npm run embed`, `npm run eval:retrieval`
- [x] `search_sales_policy`, `find_products`, `add_policy_document` (admins only), with cross-tenant tests written
- [x] The full test suite passes on the Neon test branches (108 of 108, 2026-12-13)
- [x] Choose the threshold with the real model
- [x] The 13 questions run in CI with the test embedder (`.github/workflows/step-08-retrieval.yml`, commit it with this step)
- [x] Three product-code questions: search by words or by meaning?
- [x] `EXPLAIN`, the HNSW index, and the cost per thousand passages
- [x] Deploy (2026-12-13)
- [x] Test in Claude and ChatGPT as two companies

To finish (me):

- [x] `claude.png` and `chatgpt.png`: a cited answer and an abstention in each
- [x] Defence video, up to five minutes, with its link here
- [x] Practice and Reflection below
- [ ] Commit, tag `step-08-done`, push, update the form

## Retrieval results

| Model | Threshold | Found in the top three | Abstained when it should |
| --- | --- | --- | --- |
| Test embedder (matches words, not meaning) | 0.2 | 11 of 11 | 2 of 2 |
| bge-m3 (the real model, 2026-12-16) | 0.55 | 11 of 11 | 2 of 2 |

**Why 0.55:** on the 13 questions, the right rule always scored 0.65 or more, and the two off-topic questions scored at most 0.46. 0.55 is about halfway. 0.6 was tried first, but it refused a real question: "What is the biggest discount we ever give?" scored 0.59.

**Limits we saw with the real model:**

- Some questions the policies don't cover still pass 0.55: "Do our products have a warranty?" 0.59, "What commission does a salesperson earn?" 0.62. The tool tells the model to read each rule and check that it really answers.
- "something for keeping vaccines cold" finds Mango Juice at 0.57, though nothing in the sample catalog fits.

**Rules we had to rewrite:** "Can I give a 15% discount to a new customer?" missed "A new customer gets no discount on the first three orders", which came fourth. The first fix, defining a regular customer in rule 1, was not enough: on the live server Claude once answered no and once answered yes, with approval. Now rule 4 names the amounts ("no discount, such as 5%, 10% or 15%") and comes first, rule 2 says it is for regular customers, and this question is in the question set. Lesson: a rule should make sense on its own, because the search may return it without its neighbours, and one right answer is not proof.

## Search by words or by meaning

Product codes were added to the sample descriptions, in a transaction that was rolled back, and asked as "What is the price of SKU-4114?":

| Code | By meaning: place of the right product | By words |
| --- | --- | --- |
| SKU-4114 (Basmati Rice) | 1, only 0.01 ahead of a wrong one | Found |
| SKU-4149 (Green Tea) | 13 of 14 | Found |
| SKU-4177 (Saffron) | 2 | Found |

Meaning is close to guessing for codes, and words found all three. We did **not** add hybrid search, because our products and policies have no codes and the 13 questions already pass. If a company adds codes, add it then, with code questions in the question set.

## Index and cost

- **At this size** (15 rules per company) `EXPLAIN` shows Postgres reads the rows and measures them all: 0.2 ms, exact, no vector index.
- **With 20 companies of 500 passages** and an HNSW index, it still used the company key and measured 500 rows: 1.7 ms. Forced to use HNSW, it took 5.5 ms. The index starts to matter with many thousands of passages in one company.
- **Other companies' passages:** the index holds everyone's, so migration 0011 turns on pgvector's iterative scan for the Worker's role. A test checks that a search doesn't come back short.
- **Storage per 1,000 passages:** about 13 MB (5 MB of rows, 8 MB of index). One embedding is 4,100 bytes.
- **Embedding 1,000 passages:** about 25,000 tokens at 25 tokens a rule (an estimate), so about 27 neurons of the 10,000 free each day, or $0.0003.

## Tested in Claude and ChatGPT

The same questions, to the same live server, as two companies (2026-12-13 and 14):

| Question | Indus Wholesale, in Claude | Ravi Mart, in ChatGPT |
| --- | --- | --- |
| What discount can I give a regular customer? | Up to 10% (Discounts, line 3) | Up to 3% (Discounts, lines 3 to 5) |
| Can I give a 15% discount to a new customer? | No discount on the first three orders (line 6) | No, the most is 5% |
| A customer opened the box. Can they return it? | No, unless it arrived damaged (Returns, line 4) | No (Returns, line 4) |
| What is our policy on employee holidays? | Not covered | Not covered |
| Do we sell something to wash plates with? | Dish Soap 500ml | (not asked) |

## A policy I changed

In Ravi Mart's returns policy, drinks and tea could be returned until the box was unsealed. I changed it so that no food or drink (meat, vegetables, groceries) can be returned. The 7 days stay for everything else. The claude.png and chatgpt.png screenshots are from before this change.

## Defence video

[Step 08 defence video](https://drive.google.com/file/d/1LLoS9CqpdxsIAR0TdBPfeZbA-wj01JrE/view?usp=sharing)

## Practice

Practice: 1 A, 2 D, 3 B, 4 C, 5 B, 6 A, 7 D, 8 C, 9 C, 10 D, 11 A, 12 C, 13 D, 14 A, 15 B

## Reflection

- What I learned: I learned how semantic search works using embeddings and pgvector. I also learned how to find a company policy and cite its document and line, and when the system should abstain instead of guessing.
- What was hard, and how I got past it: The challenging part was getting the correct policy results and keeping company data separate. I tested the same questions for both companies. Claude once gave a wrong answer about a 15% discount for a new customer, because the right rule was not in the top three results. We rewrote the rule, loaded it again, and the answer was correct. I also changed the Ravi Mart returns policy, because food and drink should not be returned.
- What I will learn next on my own: I want to learn more about hybrid search (by words and by meaning) and how to evaluate search results with a question set.
