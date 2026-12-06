import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

const PROTOCOL_VERSION = "2026-07-28";

// Sends one MCP tools/call request the way a 2026-07-28 client does: no session,
// and the protocol version and client capabilities travel with every request.
async function callTool(id: number, name: string, args: Record<string, unknown>) {
  const response = await exports.default.fetch("https://example.com/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": PROTOCOL_VERSION,
      "mcp-method": "tools/call",
      "mcp-name": name,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: {
        name,
        arguments: args,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return parseJsonRpc(text);
}

// The server may answer with plain JSON or as a one-event SSE stream; accept both.
function parseJsonRpc(text: string) {
  const dataLine = text.split("\n").find((line) => line.startsWith("data:"));
  return JSON.parse(dataLine ? dataLine.slice(5) : text);
}

describe("stateless server", () => {
  it("answers 20 concurrent greet calls, each with its own name", async () => {
    const names = Array.from({ length: 20 }, (_, i) => `User${i}`);
    const replies = await Promise.all(names.map((name, i) => callTool(i + 1, "greet", { name })));

    replies.forEach((reply, i) => {
      expect(reply.id).toBe(i + 1);
      expect(reply.result.structuredContent.greeting).toContain(names[i]);
      // No other user's name may appear in this reply.
      for (const other of names) {
        if (other !== names[i]) expect(reply.result.content[0].text).not.toMatch(new RegExp(`\\b${other}\\b`));
      }
    });
  });

  it("returns a clear, recoverable error for an unknown timezone", async () => {
    const reply = await callTool(99, "get_time", { timezone: "Mars/Olympus" });
    expect(reply.result.isError).toBe(true);
    expect(reply.result.content[0].text).toContain("Unknown timezone");
  });

  it("treats an empty timezone as UTC", async () => {
    const reply = await callTool(101, "get_time", { timezone: "" });
    expect(reply.result.isError).toBeFalsy();
    expect(reply.result.structuredContent.timezone).toBe("UTC");
  });

  it("tells the time in a valid timezone", async () => {
    const reply = await callTool(100, "get_time", { timezone: "Asia/Karachi" });
    expect(reply.result.structuredContent.timezone).toBe("Asia/Karachi");
  });
});
