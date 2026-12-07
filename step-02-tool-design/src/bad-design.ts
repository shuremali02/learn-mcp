// A DELIBERATELY BAD tool, kept only for comparison with the good tools in
// index.ts (see TOOL-DESIGN.md). It is never registered on the live server.
// Don't copy this pattern.
import { env } from "cloudflare:workers";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

export function registerBadNotesTool(server: McpServer): void {
  server.registerTool(
    // Vague name: it matches no words a user would say ("note", "save", "delete").
    "do_stuff",
    {
      // No title, no description: the model must guess what this does.
      // Loose schema: any action string, any data, no limits, nothing required.
      inputSchema: z.object({ action: z.string().optional(), data: z.any() }),
      // No annotations: the host can't tell a harmless read from a delete.
    },
    async ({ action, data }) => {
      // `any` on purpose: a loose, unchecked input is one of the mistakes this file shows.
      const d = data as any;
      if (action === "del") await env.NOTES.delete(`note:${d}`);
      if (action === "add") await env.NOTES.put(`note:${Date.now()}`, String(d));
      const raw = action === "get" ? await env.NOTES.get(`note:${d}`) : "ok";
      // Opaque output: no structured content, and a bare code instead of a useful error.
      return { content: [{ type: "text", text: raw ?? "ERR_404" }] };
    },
  );
}
