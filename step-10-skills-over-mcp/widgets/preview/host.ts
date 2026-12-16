// A tiny MCP Apps host with made-up data, to check each screen in each state
// before trying it in Claude and ChatGPT. Nothing here reaches a real server.
// The iframe is stricter than a real host's (scripts only, no network), so a
// screen that works here asks for nothing special.
import { AppBridge, PostMessageTransport } from "@modelcontextprotocol/ext-apps/app-bridge";
import orderForm from "../dist/order-form.html?raw";
import ordersTable from "../dist/orders-table.html?raw";
import salesChart from "../dist/sales-chart.html?raw";
import type { CreatedOrder, OrderFormData, OrdersPage, SalesSummary } from "../types";

type Result = { content: { type: "text"; text: string }[]; structuredContent?: Record<string, unknown>; isError?: boolean };
const ok = (data: object): Result => ({ content: [{ type: "text", text: "The text answer." }], structuredContent: data as Record<string, unknown> });
const fail = (text: string): Result => ({ isError: true, content: [{ type: "text", text }] });

const SIZE = 5;
// The second customer's name is page code: it must show as text and never run.
const names = ["Hamza General Store", '<img src=x onerror="alert(1)">', "A very long customer name that goes on and on Traders & Sons", "Bismillah Mart"];
const orders = Array.from({ length: 12 }, (_, i) => ({
  order_number: `SO-${1012 - i}`, order_date: `2026-11-${String(28 - i).padStart(2, "0")}`, customer: names[i % 4], city: "Lahore",
  products: "Basmati Rice 5kg x2, Pink Salt 800g x3", lines: 2, total: 4200.5 + i * 900, large_order: i % 5 === 0,
}));
const page = (from: number): OrdersPage => ({
  orders: orders.slice(from, from + SIZE), nextCursor: from + SIZE < orders.length ? String(from + SIZE) : null,
  matching: { orders: orders.length, revenue: 109806 }, currency: "PKR", filters: { pageSize: SIZE },
});
const chart = (groupBy: SalesSummary["groupBy"], groups: SalesSummary["groups"]): SalesSummary => ({
  groupBy, groups, from: null, to: null, currency: "PKR", totals: { orders: groups.length ? 214 : 0, revenue: 1284300, average_order_value: 6001.4 },
});
const months = ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"].map((month, i) => ({ month, orders: 30 + i * 3, revenue: [180200, 212000, 154300, 246100, 221700, 270000][i] }));
const form: OrderFormData = {
  customers: names.map((n) => ({ label: `${n} (Lahore)`, value: n })),
  products: [{ name: "Basmati Rice 5kg", list_price: 1850 }, { name: "Pink Salt 800g", list_price: 220.5 }],
  moreCustomers: false, moreProducts: false, today: "2026-12-16", currency: "PKR",
  prefill: { customer: "Hamza General Store", items: [{ product: "Basmati Rice 5kg", quantity: 2 }] },
};

let saves = 0;
async function createOrder(args: Record<string, unknown>, mode: string): Promise<Result> {
  await new Promise((done) => setTimeout(done, 600));
  if (mode === "refuse") return fail('No product called "Basmati Rice 5kg" was found. Use the exact product name. Nothing was saved.');
  if (mode === "lost") throw new Error("connection lost");
  saves++;
  const items = (args.items as { product: string; quantity: number }[]).map((i) => {
    const unit_price = form.products.find((p) => p.name === i.product)!.list_price;
    return { ...i, unit_price, line_total: unit_price * i.quantity };
  });
  const order: CreatedOrder = { order_number: `SO-TEST-${saves}`, order_date: String(args.orderDate), customer: String(args.customer), items, total: items.reduce((n, i) => n + i.line_total, 0) };
  return ok(order);
}

const states: Record<string, { html: string; result: Result; mode?: string; noTools?: boolean }> = {
  "orders": { html: ordersTable, result: ok(page(0)) },
  "orders: empty": { html: ordersTable, result: ok({ ...page(99), matching: { orders: 0, revenue: 0 } }) },
  "orders: error": { html: ordersTable, result: fail("The sales database could not be reached just now.") },
  "orders: next page fails": { html: ordersTable, result: ok(page(0)), mode: "lost" },
  "orders: no tool calls": { html: ordersTable, result: ok(page(0)), noTools: true },
  "chart: months": { html: salesChart, result: ok(chart("month", months)) },
  "chart: customers": { html: salesChart, result: ok(chart("customer", names.map((customer, i) => ({ customer, city: "Lahore", orders: 20 - i, revenue: 400000 / (i + 1) })))) },
  "chart: empty": { html: salesChart, result: ok(chart("month", [])) },
  "form": { html: orderForm, result: ok(form) },
  "form: refused": { html: orderForm, result: ok(form), mode: "refuse" },
  "form: no answer": { html: orderForm, result: ok(form), mode: "lost" },
  "form: nothing to order": { html: orderForm, result: ok({ ...form, customers: [], products: [] }) },
};

const log = document.getElementById("log")!;
const note = (text: string) => (log.textContent += `${text}\n`);
let theme: "light" | "dark" = "light";
let current = "orders";

async function show(name: string): Promise<void> {
  current = name;
  const state = states[name];
  log.textContent = `${name}, ${theme}\n`;
  document.body.className = theme;
  // A new iframe each time, so nothing of the last screen is left.
  const old = document.getElementById("screen") as HTMLIFrameElement;
  const frame = old.cloneNode() as HTMLIFrameElement;
  frame.style.height = "120px";
  frame.style.colorScheme = theme;
  frame.removeAttribute("srcdoc");
  old.replaceWith(frame);

  const bridge = new AppBridge(null, { name: "Preview", version: "1.0.0" }, state.noTools ? {} : { serverTools: {}, updateModelContext: { text: {} } }, { hostContext: { theme } });
  bridge.onsizechange = ({ height }) => void (height && (frame.style.height = `${height + 2}px`));
  bridge.onupdatemodelcontext = async (params) => (note(`told the model: ${JSON.stringify(params.content)}`), {});
  bridge.oncalltool = async ({ name: tool, arguments: args = {} }) => {
    note(`called ${tool} ${JSON.stringify(args)}`);
    if (tool === "create_order") return createOrder(args, state.mode ?? "");
    if (state.mode === "lost") throw new Error("connection lost");
    return ok(page(Number(args.cursor)));
  };
  bridge.oninitialized = () => void bridge.sendToolInput({ arguments: {} }).then(() => bridge.sendToolResult(state.result));
  await bridge.connect(new PostMessageTransport(frame.contentWindow!, frame.contentWindow!));
  const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:">`;
  frame.srcdoc = state.html.replace("<head>", () => `<head>${csp}`);
}

const nav = document.getElementById("nav")!;
const button = (text: string, onClick: () => void) => {
  const b = document.createElement("button");
  b.textContent = text;
  b.onclick = onClick;
  nav.append(b);
};
for (const name of Object.keys(states)) button(name, () => void show(name));
button("light / dark", () => {
  theme = theme === "light" ? "dark" : "light";
  void show(current);
});
void show(current);
