Live /mcp URL: https://learn-mcp-step-02.shurem.workers.dev/mcp (after `npm run deploy`)

# Step 02 notes: Designing Good Tools

## What was built

- Notes toolset in `src/index.ts`: `list_notes`, `get_note`, `create_note`, `delete_note`.
- Notes stored in Workers KV (`src/notes.ts`), binding `NOTES`, namespace `learn-mcp-step-02-notes`. Not in memory, because any copy of the Worker may answer the next call.
- Tight Zod schemas: UUID IDs, length limits, a `category` enum, a 1 to 50 page `limit`.
- Structured content plus a short text summary on every tool. Reads are `readOnlyHint`, `delete_note` is `destructiveHint`.
- Recoverable errors that tell the model what to do next. Note text is labelled as user data, not instructions.
- A deliberately bad tool in `src/bad-design.ts` (never registered) and the comparison in `TOOL-DESIGN.md`.
- Tests in `test/notes.test.ts` (5 passing in the Workers runtime).

## Prompts to test tool selection (Claude and ChatGPT)

Word them like a user, never naming a tool. Expected tool in brackets.

1. "Make a note: I called Ali at Karachi Foods, he wants a price list on Friday." (create_note)
2. "What notes do I have about my customers?" (list_notes)
3. "Show me the full note about Karachi Foods." (list_notes, then get_note)
4. "Log a follow-up for Lahore Traders: send them the new catalogue next week." (create_note, category follow_up)
5. "Delete the note about Lahore Traders, I don't need it any more." (list_notes, then delete_note, with a confirmation)

If a tool is never picked, change the words in its name or the start of its description to match how the user said it.

## Submission checklist

- [ ] Fork synced with the bootcamp repo
- [ ] Code in `step-02-tool-design/`, pushed to the fork
- [ ] No secrets committed
- [ ] Deployed, and the `/mcp` URL works
- [ ] Works in claude.ai or Claude Desktop
- [ ] Works in ChatGPT
- [ ] `claude.png` and `chatgpt.png` saved in this folder, showing the right notes tool picked
- [ ] This file starts with the live `/mcp` URL
- [ ] Practice answers written below, without AI
- [ ] Reflection written below, in my own words
- [ ] Tagged `step-02-done` and pushed
- [ ] Submission form updated

## Practice

Practice: 1 B, 2 A, 3 C, 4 D, 5 A, 6 B, 7 D, 8 B, 9 D, 10 D
8/10 — 80%

## Reflection

* What I learned:
I learned how MCP tool names, descriptions, and input schemas help AI clients discover and select the appropriate tools. I also understood why notes are stored in Cloudflare KV instead of Worker memory, allowing multiple apps to access shared data.
* What was hard, and how I got past it:
I observed that the delete tool did not ask for confirmation in Claude and that duplicate records could appear because both apps shared the same store. I reviewed these scenarios in the README.md and understood the underlying behaviours. I also identified prompt injection and KV consistency as areas where I need more practice.
* What I will learn next on my own:
I want to explore prompt injection protection and Cloudflare KV consistency in more detail. I will revisit the relevant bootcamp lessons and practise applying these concepts in real-world MCP projects.
