// What each screen receives. The server's outputSchemas in src/index.ts decide
// these shapes; change the two together.
export type Order = {
  order_number: string;
  order_date: string;
  customer: string;
  city: string;
  products: string;
  lines: number;
  total: number;
  large_order: boolean;
};

export type OrdersPage = {
  orders: Order[];
  nextCursor: string | null;
  matching: { orders: number; revenue: number };
  currency: string;
  // The filters this page was made with, so "Next page" can ask for the same.
  filters: { from?: string; to?: string; customer?: string; product?: string; pageSize: number };
};

export type SalesSummary = {
  groupBy: "month" | "product" | "customer";
  from: string | null;
  to: string | null;
  groups: Record<string, string | number | null>[];
  totals: { orders: number; revenue: number; average_order_value: number };
  currency: string;
};

export type OrderFormData = {
  customers: { label: string; value: string }[];
  products: { name: string; list_price: number }[];
  moreCustomers: boolean;
  moreProducts: boolean;
  today: string;
  currency: string;
  prefill: { customer?: string; items: { product: string; quantity: number }[] };
};

export type CreatedOrder = {
  order_number: string;
  order_date: string;
  customer: string;
  items: { product: string; quantity: number; unit_price: number; line_total: number }[];
  total: number;
};
