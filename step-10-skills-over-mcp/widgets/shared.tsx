// What all three screens share: the connection to the host (Claude, ChatGPT or
// any MCP Apps host), its theme, and the waiting and error states.
//
// Only standard MCP Apps APIs. A screen never calls /mcp itself and never sees
// a token: the host makes each call as the signed-in user, and the server
// checks that user and company again.
import { useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { useApp, useHostStyles, type App } from "@modelcontextprotocol/ext-apps/react";
import "./styles.css";

type ToolResult = { isError?: boolean; structuredContent?: unknown; content?: unknown };

// The tool's own error message, written to be shown to people.
function errorText(result: ToolResult): string {
  const blocks = Array.isArray(result.content) ? (result.content as { type?: string; text?: string }[]) : [];
  return blocks.find((b) => b.type === "text")?.text ?? "Something went wrong. Please try again.";
}

type Outcome<T> = { data: T; error?: undefined } | { data?: undefined; error: string };

function read<T>(result: ToolResult): Outcome<T> {
  if (result.isError) return { error: errorText(result) };
  if (!result.structuredContent) return { error: "No data arrived for this screen. The answer is in the chat." };
  return { data: result.structuredContent as T };
}

// Calls one of the server's tools through the host. A thrown error means no
// answer came back, so the caller can't know whether the call went through.
export async function callTool<T>(app: App, name: string, args: Record<string, unknown>): Promise<Outcome<T>> {
  return read<T>((await app.callServerTool({ name, arguments: args })) as ToolResult);
}

// Some hosts show screens but don't let them call tools.
export const canCallTools = (app: App) => Boolean(app.getHostCapabilities()?.serverTools);

export function Message({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return (
    <p className={error ? "message error" : "message"} role={error ? "alert" : "status"}>
      {children}
    </p>
  );
}

// Connects to the host, waits for the tool's result, then draws the screen.
function Frame<T>({ name, render }: { name: string; render: (data: T, app: App) => ReactNode }) {
  const [outcome, setOutcome] = useState<(Outcome<T> & { version: number }) | null>(null);
  const { app, error } = useApp({
    appInfo: { name, version: "1.0.0" },
    capabilities: {},
    // Set before connecting, so a result that arrives at once isn't missed.
    onAppCreated: (created) => {
      created.ontoolresult = (result) => setOutcome((old) => ({ ...read<T>(result as ToolResult), version: (old?.version ?? 0) + 1 }));
      created.ontoolcancelled = () => setOutcome((old) => ({ error: "This request was cancelled.", version: (old?.version ?? 0) + 1 }));
    },
  });
  useHostStyles(app, app?.getHostContext());

  if (error) return <Message error>This screen could not connect to the chat. The answer is in the text of the reply.</Message>;
  if (!app || !outcome) return <Message>Loading…</Message>;
  if (outcome.error !== undefined) return <Message error>{outcome.error}</Message>;
  // A new result starts the screen afresh instead of mixing with old state.
  return <main key={outcome.version}>{render(outcome.data as T, app)}</main>;
}

export function mount<T>(name: string, render: (data: T, app: App) => ReactNode): void {
  createRoot(document.getElementById("root")!).render(<Frame<T> name={name} render={render} />);
}

export function money(amount: number, currency: string): string {
  return `${currency} ${new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(amount)}`;
}

export const count = (n: number) => new Intl.NumberFormat().format(n);
