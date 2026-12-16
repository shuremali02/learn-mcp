// A form for a new order. Nothing is saved until the person presses Save, which
// calls create_order through the host. The checks here only help people fill it
// in: the server checks everything again and charges its own list prices.
import { useRef, useState } from "react";
import type { App } from "@modelcontextprotocol/ext-apps/react";
import { Message, callTool, canCallTools, count, money, mount } from "./shared";
import type { CreatedOrder, OrderFormData } from "./types";

type Line = { id: number; product: string; quantity: string };

function OrderForm({ data, app }: { data: OrderFormData; app: App }) {
  const { currency, prefill } = data;
  const nextId = useRef(100);
  const [customer, setCustomer] = useState(prefill.customer ?? "");
  const [date, setDate] = useState(data.today);
  const [lines, setLines] = useState<Line[]>(
    prefill.items.length
      ? prefill.items.map((i, id) => ({ id, product: i.product, quantity: String(i.quantity) }))
      : [{ id: 0, product: "", quantity: "1" }],
  );
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  const [unsure, setUnsure] = useState(false);
  const [saved, setSaved] = useState<CreatedOrder | null>(null);
  // State updates a moment late, so a fast double click could pass it. This can't.
  const busy = useRef(false);
  const form = useRef<HTMLFormElement>(null);

  const price = (name: string) => data.products.find((p) => p.name === name)?.list_price ?? 0;
  const total = lines.reduce((sum, l) => sum + price(l.product) * (Number(l.quantity) || 0), 0);
  const change = (id: number, part: Partial<Line>) => setLines(lines.map((l) => (l.id === id ? { ...l, ...part } : l)));

  // Runs on the button's click, not on a form submit: a host's sandbox may
  // block form submission, and then nothing would happen at all.
  async function save() {
    if (busy.current || !form.current?.reportValidity()) return;
    if (new Set(lines.map((l) => l.product)).size !== lines.length) {
      return setProblem("The same product is on two lines. Put the full quantity on one line.");
    }
    busy.current = true;
    setSaving(true);
    setProblem("");
    try {
      const reply = await callTool<CreatedOrder>(app, "create_order", {
        customer,
        orderDate: date,
        items: lines.map((l) => ({ product: l.product, quantity: Number(l.quantity) })),
      });
      if (reply.error !== undefined) return setProblem(reply.error);
      setSaved(reply.data);
      // Tells the model too, so it doesn't offer to record the same order.
      // The order is already saved, so a host that can't do this changes nothing.
      const o = reply.data;
      app
        .updateModelContext({
          content: [{ type: "text", text: `The user saved order ${o.order_number} with the form (total ${o.total} ${currency}). Do not create it again.` }],
        })
        .catch(() => {});
    } catch {
      // No answer came back: the order may or may not be saved.
      setUnsure(true);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  if (saved) {
    return (
      <div className="stack" role="status">
        <div>
          <h1>Order {saved.order_number} is saved</h1>
          <p className="sub">{saved.customer}, {saved.order_date}</p>
        </div>
        <div className="scroll">
          <table>
            <thead>
              <tr><th scope="col">Product</th><th scope="col" className="num">Quantity</th><th scope="col" className="num">Price</th><th scope="col" className="num">Line total</th></tr>
            </thead>
            <tbody>
              {saved.items.map((i) => (
                <tr key={i.product}>
                  <th scope="row">{i.product}</th>
                  <td className="num">{count(i.quantity)}</td>
                  <td className="num">{count(i.unit_price)}</td>
                  <td className="num">{count(i.line_total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <strong>Total {money(saved.total, currency)}</strong>
      </div>
    );
  }
  if (unsure) {
    return (
      <div className="stack">
        <Message error>No answer came back, so the order may or may not be saved. Ask in the chat for your latest orders before you try again.</Message>
        <div><button type="button" onClick={() => setUnsure(false)}>I checked, it is not saved</button></div>
      </div>
    );
  }
  if (!canCallTools(app)) return <Message>This app can't save from a form. Tell the chat the customer, products and quantities instead.</Message>;
  if (!data.customers.length || !data.products.length) return <Message>Your company has no customers or products yet, so there is nothing to order.</Message>;

  return (
    <form className="stack" ref={form} onSubmit={(e) => e.preventDefault()}>
      <h1>New order</h1>
      <div className="two">
        <div>
          <label htmlFor="customer">Customer</label>
          <select id="customer" required value={customer} onChange={(e) => setCustomer(e.target.value)}>
            <option value="">Choose a customer</option>
            {data.customers.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="date">Order date</label>
          <input id="date" type="date" required max={data.today} value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
      </div>
      <fieldset>
        <legend>Products</legend>
        {lines.map((l, i) => (
          <div className="line" key={l.id}>
            <select aria-label={`Product ${i + 1}`} required value={l.product} onChange={(e) => change(l.id, { product: e.target.value })}>
              <option value="">Choose a product</option>
              {data.products.map((p) => <option key={p.name} value={p.name}>{`${p.name} (${money(p.list_price, currency)})`}</option>)}
            </select>
            <input aria-label={`Quantity ${i + 1}`} type="number" required min={1} max={10000} step={1} value={l.quantity} onChange={(e) => change(l.id, { quantity: e.target.value })} />
            <button type="button" aria-label={`Remove product ${i + 1}`} disabled={lines.length === 1} onClick={() => setLines(lines.filter((x) => x.id !== l.id))}>Remove</button>
          </div>
        ))}
        <button type="button" disabled={lines.length >= 20} onClick={() => setLines([...lines, { id: nextId.current++, product: "", quantity: "1" }])}>Add a product</button>
      </fieldset>
      {(data.moreCustomers || data.moreProducts) && (
        <p className="message">These lists are not complete. For a customer or product that isn't here, ask in the chat.</p>
      )}
      {problem && <Message error>{problem}</Message>}
      <div className="row">
        <strong aria-live="polite">Total {money(total, currency)}</strong>
        <button className="primary" type="button" disabled={saving} onClick={save}>{saving ? "Saving…" : "Save order"}</button>
      </div>
    </form>
  );
}

mount<OrderFormData>("Stockroom order form", (data, app) => <OrderForm data={data} app={app} />);
