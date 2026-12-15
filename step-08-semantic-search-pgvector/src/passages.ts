// Splits a policy document into passages: one per rule, each with the line it
// starts on, so an answer can cite "discounts, line 4".
//
//   - "1. ...", "2) ...", "- ..." and "* ..." each start a new passage.
//   - Any other text continues the passage above it, or starts a new one after
//     a blank line. So no text is dropped without a word.
//   - Headings ("# Discounts") are not rules, so they are not passages.
//
// Pure text in, passages out. The embed script and the add_policy_document
// tool share it, so both split a document the same way.

export type Passage = { line: number; content: string };

export const MAX_DOCUMENT_CHARS = 20_000;
export const MAX_PASSAGES = 100;
export const MAX_PASSAGE_CHARS = 1_000;

// Something the person can fix, so its message is safe to show them.
export class DocumentError extends Error {}

const RULE_START = /^(?:\d+[.)]|[-*])\s+/;
const HEADING = /^#{1,6}\s/;

export function splitIntoPassages(text: string): Passage[] {
  if (text.length > MAX_DOCUMENT_CHARS) {
    throw new DocumentError(`The document has ${text.length} characters; the most is ${MAX_DOCUMENT_CHARS}. Split it into smaller documents.`);
  }
  const passages: Passage[] = [];
  let current: Passage | undefined;
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (!line || HEADING.test(line)) {
      current = undefined;
    } else if (!current || RULE_START.test(line)) {
      // The number goes: the citation already says which line the rule is on.
      current = { line: index + 1, content: line.replace(RULE_START, "") };
      passages.push(current);
    } else {
      current.content += ` ${line}`;
    }
  });
  if (!passages.length) throw new DocumentError("The document has no rules. Write one rule per line, for example: 1. Discounts above 10% need a manager.");
  if (passages.length > MAX_PASSAGES) {
    throw new DocumentError(`The document has ${passages.length} rules; the most is ${MAX_PASSAGES}. Split it into smaller documents.`);
  }
  const long = passages.find((p) => p.content.length > MAX_PASSAGE_CHARS);
  if (long) throw new DocumentError(`The rule on line ${long.line} has ${long.content.length} characters; the most is ${MAX_PASSAGE_CHARS}. Split it into shorter rules.`);
  return passages;
}
