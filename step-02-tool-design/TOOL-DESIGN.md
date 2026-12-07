# Bad tool design vs good tool design

`src/bad-design.ts` holds one deliberately bad tool, `do_stuff`. It is never registered on the server. `src/index.ts` holds the four good tools that replace it: `list_notes`, `get_note`, `create_note` and `delete_note`.

| What the model sees | Bad: `do_stuff` | Good: the notes toolset |
| --- | --- | --- |
| **Name** | `do_stuff` matches no word a user says, so a client that searches tools by the user's words (claude.ai does) may never show it to the model. | `create_note`, `delete_note` use the user's own words ("note", "save", "delete"). |
| **Description** | None. The model has to guess what the tool does and when to call it. | Each says what it does, when to use it, and what to call first (for example "if you don't know the ID, call list_notes first"). |
| **Input schema** | `action` is any string (is it `del`, `delete` or `remove`?) and `data` is anything. Bad calls reach the code. | Required fields, a `uuid` ID, length limits, an enum for `category`, and a 1 to 50 `limit`. Bad calls fail early with a clear message. |
| **Granularity** | One tool does list, get, add and delete, so they share one schema and one set of annotations. | One tool per job, each with only the inputs that job needs. |
| **Annotations** | None. The host can't tell a read from a delete, so it can't ask before deleting. | Reads are `readOnlyHint: true`; `delete_note` is `destructiveHint: true`, so the host can confirm first. |
| **Output** | Plain text, or `ok`. Nothing a widget or later step can rely on. | `structuredContent` that matches an `outputSchema`, plus a short text summary. |
| **Errors** | `ERR_404` as normal text. The model may tell the user the server is down. | `isError: true` with what went wrong and what to do next ("call list_notes to see the IDs"). |
| **Untrusted text** | Returns note text with no warning. | Says the note text was written by a user and is data, not instructions. |
| **State** | Keys built from `Date.now()`, so two notes in the same millisecond overwrite each other. | Random UUID keys in KV, readable from every copy of the Worker. |

## Why the good version gets called correctly more often

The model never reads the code. It picks a tool, and fills its arguments, only from the name, description and schema. The good tools give it the user's words to match, a clear rule for when to call each one, and a schema that rejects a wrong call with a message it can fix. The bad tool gives it nothing to match and nothing to check, so the model guesses, and a guess in front of a customer's staff costs Stockroom trust.
