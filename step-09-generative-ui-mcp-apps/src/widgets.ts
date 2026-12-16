// The screens (MCP Apps). Each is one self-contained HTML file, built from
// widgets/ by `npm run build:widgets` and served as a ui:// resource. A tool
// names its screen in _meta.ui.resourceUri, and the host fills it with that
// tool's result.
//
// The files are the same for every company and hold no data. Data reaches a
// screen only in a tool's result, which is already limited to the caller's
// company.
import { RESOURCE_MIME_TYPE, registerAppResource } from "@modelcontextprotocol/ext-apps/server";
import type { McpServer } from "@modelcontextprotocol/server";
import orderForm from "../widgets/dist/order-form.html?raw";
import ordersTable from "../widgets/dist/orders-table.html?raw";
import salesChart from "../widgets/dist/sales-chart.html?raw";

export const SCREENS = {
  ordersTable: "ui://stockroom/orders-table.html",
  salesChart: "ui://stockroom/sales-chart.html",
  orderForm: "ui://stockroom/order-form.html",
} as const;

// No csp and no permissions on purpose: the screens load nothing from outside,
// so the sandbox stays fully closed.
const _meta = { ui: { prefersBorder: true } };

export function registerScreens(server: McpServer): void {
  const screens = [
    { name: "Orders table", uri: SCREENS.ordersTable, html: ordersTable, description: "Orders with Next and Previous page buttons. Shown by list_orders." },
    { name: "Sales chart", uri: SCREENS.salesChart, html: salesChart, description: "Revenue bars by month, product or customer. Shown by get_sales_summary." },
    { name: "Order form", uri: SCREENS.orderForm, html: orderForm, description: "A form to fill in and save a new order. Shown by open_order_form." },
  ];
  for (const { name, uri, html, description } of screens) {
    registerAppResource(server, name, uri, { description, _meta }, async () => ({
      contents: [{ uri, mimeType: RESOURCE_MIME_TYPE, text: html, _meta }],
    }));
  }
}
