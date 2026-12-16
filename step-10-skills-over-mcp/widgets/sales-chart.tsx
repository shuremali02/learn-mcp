// Revenue by month, product or customer, as bars. It is a real HTML table with
// a bar in each row, so a screen reader or a keyboard user gets every number,
// and no chart library has to travel inside the page.
import { Message, count, money, mount } from "./shared";
import type { SalesSummary } from "./types";

const monthName = (month: string) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString(undefined, { month: "short", year: "numeric", timeZone: "UTC" });

function SalesChart({ data }: { data: SalesSummary }) {
  const { groupBy, groups, totals, currency } = data;
  if (totals.orders === 0) return <Message>No sales in this period.</Message>;
  // The server's totals cover the whole period; the bars may be only the top few.
  const biggest = Math.max(...groups.map((g) => Number(g.revenue)), 1);
  const period = data.from || data.to ? `${data.from ?? "the start"} to ${data.to ?? "today"}` : "All dates";
  const top = groupBy === "month" ? "" : `, top ${groups.length}`;

  return (
    <div className="stack">
      <div>
        <h1>Revenue by {groupBy}</h1>
        <p className="sub">
          {period}{top}. Before tax, in {currency}.
        </p>
        <dl className="tiles">
          <div><dt>Revenue</dt><dd>{money(totals.revenue, currency)}</dd></div>
          <div><dt>Orders</dt><dd>{count(totals.orders)}</dd></div>
          <div><dt>Average order</dt><dd>{money(totals.average_order_value, currency)}</dd></div>
        </dl>
      </div>
      <table className="chart">
        <thead className="hidden">
          <tr><th scope="col">{groupBy}</th><th scope="col">Bar</th><th scope="col">Revenue</th></tr>
        </thead>
        <tbody>
          {groups.map((g, i) => {
            const name = String(g[groupBy] ?? "");
            const more = g.orders != null ? `${count(Number(g.orders))} ${Number(g.orders) === 1 ? "order" : "orders"}` : `${count(Number(g.units_sold ?? 0))} units sold`;
            return (
              // Two customers can share a name, so the position is the key.
              <tr key={i} title={more}>
                <th scope="row">{groupBy === "month" ? monthName(name) : name}</th>
                <td className="plot" aria-hidden="true">
                  <span className="bar" style={{ width: `${(Number(g.revenue) / biggest) * 100}%` }} />
                </td>
                <td className="num">{count(Number(g.revenue))}<span className="hidden">, {more}</span></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

mount<SalesSummary>("Stockroom sales chart", (data) => <SalesChart data={data} />);
