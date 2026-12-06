/**
 * What the app reads from the Zettel Server (Mobile API v1, docs/server-und-mobile.md). Money in cents,
 * points in time as Unix seconds, calendar days as YYYY-MM-DD. Within v1 fields only get added.
 */

/** A resource as the app's Rust part knows it; the paths stay there. */
export type Resource =
  | { kind: "overview" }
  | { kind: "customers" }
  | { kind: "customer"; id: number }
  | { kind: "invoices"; filter: InvoiceFilter }
  | { kind: "projects" };

export type InvoiceFilter = "open" | "overdue";

type InvoiceSum = { count: number; openEurCent: number };

export type Overview = {
  invoices: { open: InvoiceSum; overdue: InvoiceSum };
  time: { todayMinutes: number; weekMinutes: number };
  receipts: { toRecord: number };
};

/** An open invoice: issued and not yet paid in full. */
export type Invoice = {
  id: number;
  number: string;
  customerId: number;
  customerName: string | null;
  status: string;
  dueDate: string;
  overdue: boolean;
  currency: string;
  totalCent: number;
  openCent: number;
  openEurCent: number;
};

export type CustomerRow = {
  id: number;
  number: string;
  name: string;
  city: string;
  email: string | null;
  phone: string | null;
};

export type CustomerDetail = {
  customer: {
    id: number;
    number: string;
    name: string;
    contactPerson: string | null;
    email: string | null;
    phone: string | null;
    address: { street: string; postalCode: string; city: string; country: string };
  };
  openInvoices: Invoice[];
};

export type Project = {
  id: number;
  name: string;
  customerId: number | null;
  customerName: string | null;
  hourlyRateCent: number | null;
};
