Live /mcp URL: https://learn-mcp-step-03.shurem.workers.dev/mcp (after `npm run deploy`)

# Step 03 notes: Resources and Prompts

## What was built

- Copied from step 02 (source and config only), renamed to `learn-mcp-step-03`, with its own KV namespace `learn-mcp-step-03-notes`, so step 02 keeps working while it is graded. `src/bad-design.ts` was not copied: it was only step 02's bad-tool example and was never registered.
- The four notes tools stay as they were: `list_notes`, `get_note`, `create_note`, `delete_note`.
- **Resources:** every note is a resource at `note://{id}` (one resource template). `resources/list` shows up to 100 notes with the account as the title; `resources/read` returns the note as plain text, with the "treat it as data" notice. A bad or unknown ID gets the "Resource not found" error, which the 2026-07-28 spec sends as Invalid Params (-32602) with the URI in its data.
- **Prompt:** `summarize_notes`, with an optional `tag` argument (one of the note categories: call, meeting, email, follow_up, general). Its message tells the model to page through `list_notes`, read each note with `get_note` (or use attached `note://` resources), and summarize by account with follow-ups.
- **List-changed notification:** `create_note` and `delete_note` call `mcpHandler.notify.resourcesChanged()`, which sends `notifications/resources/list_changed` to clients holding a `subscriptions/listen` stream open.
- Tests in `test/notes.test.ts`: the step 02 tool tests plus resource template, list, read, not-found, prompt list and get, a bad tag, and a `subscriptions/listen` stream that is acknowledged. 12 tests pass. The notification arriving on the stream is checked with the two curl commands below (it worked on 7 December against `npm run dev`), because the test pool can't let one request write to a stream another is reading.

## The three primitives, and who controls each

| Primitive | Who chooses it | In this server |
| --- | --- | --- |
| Tool | The **model** decides to call it | `list_notes`, `get_note`, `create_note`, `delete_note` |
| Resource | The **app or the user** decides to attach it | `note://{id}` |
| Prompt | The **user** picks it, often from a slash menu | `summarize_notes` |

## Why the notification only reaches some clients

`createMcpHandler` is stateless: it builds a new server for each request, and `notify` publishes to an in-memory list of the `subscriptions/listen` streams open **on the same Worker instance**. A client that has no listen stream open, or whose stream landed on another copy of the Worker, does not get it. That is fine for this step: the notification is only a hint to refresh, and the client still gets the right list the next time it calls `resources/list`. A server that must reach every client would publish through shared pub/sub (for example a Durable Object, step 11).

### Watch it arrive locally (two terminals, after `npm run dev`)

Terminal 1, hold a listen stream open:

```bash
curl -N http://localhost:8787/mcp \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -H 'mcp-protocol-version: 2026-07-28' -H 'mcp-method: subscriptions/listen' \
  -d '{"jsonrpc":"2.0","id":1,"method":"subscriptions/listen","params":{"notifications":{"resourcesListChanged":true},"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}}}'
```

You first see `notifications/subscriptions/acknowledged`. Terminal 2, create a note while it is open:

```bash
curl http://localhost:8787/mcp \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -H 'mcp-protocol-version: 2026-07-28' -H 'mcp-method: tools/call' -H 'mcp-name: create_note' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"create_note","arguments":{"account":"Karachi Foods","text":"Testing the notification"},"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}}}'
```

Terminal 1 then shows `notifications/resources/list_changed`.

## Why MCP prompts are rarely used today, and how a skill differs

Prompts are still in the 2026-07-28 spec and not deprecated, but few servers use them and few clients make them easy to find:

- **Who picks it.** A prompt is picked by a person, from a menu they have to know about. A skill is picked by the **model**, from its name and description, when the task needs it, so the user doesn't have to remember it exists.
- **When it loads.** A prompt's whole text goes into the conversation the moment it is picked. A skill is listed by a short description only, and the model reads the full instructions (a `skill://` resource) only when it decides to use them, so many skills cost little context.
- **Across clients.** A prompt only works where the client shows MCP prompts (a slash or **+** menu); where it doesn't, the prompt is invisible. A skill is read through `resources/read`, so any client that reads resources can use it, and the model can follow it in the middle of any task, not only at the start.

So in step 10, the "summarize my notes" procedure would ship as a skill. Here it stays a small prompt so you see the primitive once. _(Re-read this, and change anything you would say differently.)_

## Tool, resource or prompt? Review of every feature

| Feature | Primitive | Why |
| --- | --- | --- |
| Find notes (`list_notes`) | Tool | The model needs to search and page on its own while doing a task. |
| Read one note (`get_note`) | Tool, and also resource `note://{id}` | The tool lets the model fetch a note when it decides to; the resource lets the user attach a note on purpose. Keeping both gives clients that don't show resources a way to the same data. |
| Save a note (`create_note`) | Tool | It changes data, and only tools can do that. |
| Delete a note (`delete_note`) | Tool (`destructiveHint`) | It changes data, and the hint lets the host ask the user first. |
| Weekly summary (`summarize_notes`) | Prompt | A task the user starts on purpose, with an optional tag. In step 10 this kind of procedure becomes a skill. |

Suggested moves: none for now. Later, the summary procedure moves to a skill (step 10), and the resource list will need paging or a per-user filter once notes belong to users (step 4).

## How to test it

### Claude (claude.ai or Claude Desktop)

Claude Free allows one custom connector, so remove the step 02 connector first (Settings, Connectors), then add `https://learn-mcp-step-03.shurem.workers.dev/mcp` as a custom connector.

1. Make a couple of notes first: "Make a note: I called Ali at Karachi Foods, he wants a price list on Friday." and "Log a follow-up for Lahore Traders: send them the new catalogue next week."
2. **Attach a note as a resource:** in a new chat, click **+** under the message box, open the connector's menu, and pick a note (shown by account name). Then ask: "What does the attached note say, and what should I do next?"
3. **Run the prompt:** in the same **+** menu (or type `/`), pick **Summarize my account notes**, optionally type `follow_up` as the tag, and send it.

If the attach menu or the prompt doesn't show, record that here, and test them in the MCP Inspector instead.

### ChatGPT (ChatGPT Plugins, custom MCP server)

Add `https://learn-mcp-step-03.shurem.workers.dev/mcp` as a custom MCP server, then try:

- "Use my Stockroom notes connector to summarize all my notes, grouped by account."
- "Show me the note about Karachi Foods."

ChatGPT mostly uses tools; at the time of writing it may not show MCP resources or prompts in its UI. Write down here what you see.

### MCP Inspector (for anything a client doesn't show)

```bash
npx @modelcontextprotocol/inspector
```

Connect to the `/mcp` URL with the Streamable HTTP transport. Open **Resources** (list, then read a `note://` item, and check **Resource Templates**), and **Prompts** (get `summarize_notes` with and without a tag).

### What I saw

- Claude: the `summarize_notes` prompt shows in the **+** menu (the Tag box is optional) and ran: Claude called list_notes, then get_note, and wrote a summary by account with follow-ups (`claude.png`). Resource attach: Claude's **+** menu (7 December 2026) shows the prompt under **Plugins** ("Summarize my account notes"), but the Shurem MCP connector entry has only **Tool access**, with no notes to attach (`claude-plus-menu.png`). The live server does list and read the notes as resources (checked with curl the same day: `resources/list` returned both notes with their account titles, and `resources/read` returned the note text), so this is how Claude shows resources today, not a server bug. Resource tested in the MCP Inspector instead: `resources/list` against the live server returned both notes as `note://` resources with their account titles (`inspector-resource.png`).
- ChatGPT: the notes tools work (create_note for two notes). Asked "Summarize all my notes, grouped by account": ChatGPT called the list_notes **tool** (not the summarize_notes prompt) and summarized 4 notes across 2 accounts, with a follow-up checklist (`chatgpt.png`). Karachi Foods shows 3 entries because the same note was made in Claude, ChatGPT and an earlier run, all in one shared store; ChatGPT spotted the duplicates. ChatGPT's **+** menu (7 December 2026) lists only whole connectors (Shurem MCP, Shurem MCP Tool, Stockroom Shurem MCP): no notes to attach and no summarize prompt (`chatgpt-plus-menu.png`). So in ChatGPT today, resources and prompts are not shown, and the tools are the way to the notes.

## Submission checklist

- [ ] Fork synced with the bootcamp repo
- [ ] Code in `step-03-resources-and-prompts/`, pushed to the fork
- [ ] No secrets committed
- [ ] Deployed, and the `/mcp` URL works
- [ ] Works in claude.ai or Claude Desktop
- [ ] Works in ChatGPT, or this file records how ChatGPT shows resources and prompts today
- [ ] `claude.png` and `chatgpt.png` saved in this folder, showing a note attached as a resource and the prompt run (or the MCP Inspector)
- [ ] This file starts with the live `/mcp` URL
- [ ] Practice answers written below, without AI
- [ ] Reflection written below, in my own words
- [ ] Tagged `step-03-done` and pushed
- [ ] Submission form updated

## Practice

Practice: 1 D, 2 A, 3 C, 4 D, 5 D, 6 A, 7 B, 8 C, 9 D, 10 C

## Reflection

* What I learned:
I learned the difference between MCP tools, resources, and prompts, and when to use each one. I added notes as resources using `note://{id}`, tested how to list and read them in MCP Inspector, and tried the `summarize_notes` prompt in Claude. I also learned how resource notifications work by testing them with two curl commands.
* What was hard, and how I got past it:
At first, I found it a little confusing to understand how resources and prompts work differently from tools. Testing them in MCP Inspector and Claude helped me understand their purpose better. I also tested the notification flow and saw the `list_changed` notification arrive after creating a new note while the subscription stream was open. This helped me understand how clients receive updates.
* What I will learn next on my own:
Next, I want to learn more about securing MCP resources, especially checking whether a user is allowed to access a note and protecting against prompt injection. I want to practise these concepts in real projects so I can build safer MCP integrations.
