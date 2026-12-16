// Orders, a page at a time. "Next page" calls list_orders again through the
// host, with the same filters and the cursor of the page on screen.
import { useState } from "react";
import type { App } from "@modelcontextprotocol/ext-apps/react";
import { Message, callTool, canCallTools, count, money, mount } from "./shared";
import type { OrdersPage } from "./types";

function OrdersTable({ first, app }: { first: OrdersPage; app: App }) {
  // Pages already seen are kept, so going back needs no call.
  const [pages, setPages] = useState([first]);
  const [at, setAt] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const page = pages[at];
  const { matching, currency } = page;

  if (matching.orders === 0) return <Message>No orders match.</Message>;

  async function next() {
    if (pages[at + 1]) return setAt(at + 1);
    setLoading(true);
    setError("");
    try {
      const reply = await callTool<OrdersPage>(app, "list_orders", { ...page.filters, cursor: page.nextCursor });
      if (reply.error !== undefined) return setError(reply.error);
      setPages([...pages, reply.data]);
      setAt(at + 1);
    } catch {
      setError("The next page could not be loaded. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  const start = pages.slice(0, at).reduce((n, p) => n + p.orders.length, 0);
  return (
    <div className="stack">
      <div>
        <h1>Orders</h1>
        <p className="sub">
          {count(matching.orders)} {matching.orders === 1 ? "order" : "orders"}, {money(matching.revenue, currency)} in all
        </p>
        <div className="scroll" tabIndex={0} role="region" aria-label="Orders table">
          <table>
            <thead>
              <tr>
                <th scope="col">Order</th>
                <th scope="col">Date</th>
                <th scope="col">Customer</th>
                <th scope="col">Products</th>
                <th scope="col" className="num">Total ({currency})</th>
              </tr>
            </thead>
            <tbody>
              {page.orders.map((o) => (
                <tr key={o.order_number}>
                  <th scope="row" className="nowrap">{o.order_number}</th>
                  <td className="nowrap">{o.order_date}</td>
                  <td>
                    {o.customer} <span className="muted">{o.city}</span>
                  </td>
                  <td>{o.products}</td>
                  <td className="num">
                    {count(o.total)}
                    {o.large_order && <> <span className="tag">Large order</span></>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {error && <Message error>{error}</Message>}
      <div className="row">
        <span className="muted" role="status">
          {loading ? "Loading…" : `Showing ${start + 1} to ${start + page.orders.length} of ${count(matching.orders)}`}
        </span>
        {canCallTools(app) ? (
          <span className="row">
            <button type="button" disabled={at === 0 || loading} onClick={() => setAt(at - 1)}>Previous page</button>
            <button type="button" disabled={(!page.nextCursor && !pages[at + 1]) || loading} onClick={next}>Next page</button>
          </span>
        ) : (
          page.nextCursor && <span className="muted">Ask in the chat for the next page.</span>
        )}
      </div>
    </div>
  );
}

mount<OrdersPage>("Stockroom orders", (data, app) => <OrdersTable first={data} app={app} />);
