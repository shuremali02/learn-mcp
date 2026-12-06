// Step 01: the smallest useful remote MCP server.
// Clients reach it at /mcp over Streamable HTTP, and it keeps no state between requests.
import { createMcpHandler } from "agents/mcp/server";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

// Builds a fresh MCP server for ONE request. The handler below calls this on
// every request, so nothing about one caller can leak into another's reply.
function createServer(): McpServer {
  const server = new McpServer({ name: "learn-mcp-step-01", version: "0.1.0" });

  server.registerTool(
    "greet",
    {
      title: "Greet someone",
      description:
        "Say a friendly hello to a person by name. Use this when the user asks you to greet or welcome someone.",
      inputSchema: z.object({
        name: z
          .string()
          .trim()
          .min(1)
          .max(100)
          .describe("The name of the person to greet, for example 'Ayesha'."),
      }),
      outputSchema: z.object({ greeting: z.string() }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ name }) => {
      const output = { greeting: `Hello, ${name}! Welcome to Stockroom's MCP server.` };
      return { content: [{ type: "text", text: output.greeting }], structuredContent: output };
    },
  );

  server.registerTool(
    "get_time",
    {
      title: "Get the current time",
      description:
        "Get the current date and time. Use this when the user asks what time or date it is, optionally in a specific place. Pass an IANA timezone such as 'Asia/Karachi'; without one the time is given in UTC.",
      inputSchema: z.object({
        timezone: z
          .string()
          .trim()
          .max(64)
          .optional()
          .describe("An IANA timezone name, for example 'Asia/Karachi' or 'America/New_York'. Leave empty for UTC."),
      }),
      outputSchema: z.object({ timezone: z.string(), localTime: z.string(), iso: z.string() }),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ timezone }) => {
      // Some clients, such as the MCP Inspector, send "" for an empty field, so treat that as UTC too.
      const zone = timezone || "UTC";
      const now = new Date();
      let localTime: string;
      try {
        localTime = new Intl.DateTimeFormat("en-GB", {
          timeZone: zone,
          dateStyle: "full",
          timeStyle: "long",
        }).format(now);
      } catch {
        // A recoverable error: tell the model what went wrong so it can retry with a valid name.
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Unknown timezone "${zone}". Use an IANA name such as "Asia/Karachi", "Europe/London" or "UTC".`,
            },
          ],
        };
      }
      const output = { timezone: zone, localTime, iso: now.toISOString() };
      return { content: [{ type: "text", text: `It is ${localTime} (${zone}).` }], structuredContent: output };
    },
  );

  return server;
}

// Created once, when the Worker starts. It holds no request data, only the
// factory it calls per request, so sharing it across requests is safe.
const mcpHandler = createMcpHandler(createServer, { route: "/mcp" });

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/mcp") {
      return mcpHandler(request, env, ctx);
    }
    return new Response("learn-mcp-step-01: the MCP endpoint is at /mcp\n", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
