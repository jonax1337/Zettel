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
  | { kind: "projects" }
  | { kind: "day"; date: string }
  | { kind: "timer" };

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

/** A time entry on the server. A range entry carries `startedAt` and `endedAt`; a running one no duration. */
export type TimeEntry = {
  id: number;
  projectId: number;
  projectName: string;
  customerName: string | null;
  date: string;
  startedAt: number | null;
  endedAt: number | null;
  durationMinutes: number | null;
  description: string;
  status: "running" | "open" | "billed";
};

/** The timer running on the server, started at a desktop app. */
export type ServerTimer = {
  id: number;
  projectId: number;
  projectName: string;
  customerName: string | null;
  date: string;
  startedAt: number;
  description: string;
};

/** A time entry recorded on the phone, as it waits in the outbox. */
export type NewEntry = {
  projectId: number;
  projectName: string;
  date: string;
  minutes: number | null;
  startedAt: number | null;
  endedAt: number | null;
  description: string;
};

export type OpState = "waiting" | "sending" | "sent" | "rejected";

/** A photo or file as it waits in the outbox; the file itself stays in the app's Rust part. */
export type QueuedReceipt = {
  /** As the server takes it: jpg, png, webp, heic, tif, pdf or xml. */
  ext: string;
  size: number;
  /** Unix seconds; the server names the file after it. */
  capturedAt: number;
};

/** One operation of the outbox (`outbox.rs`). */
export type Op = ({ kind: "time.create"; entry: NewEntry } | { kind: "receipt.upload"; receipt: QueuedReceipt }) & {
  opId: string;
  createdAt: number;
  state: OpState;
  /** Why the server refused it. */
  error: string | null;
  sentAt: number | null;
  /** Went to the server without a clear answer; it is sent again unchanged until one comes. */
  attempted: boolean;
};

export type TimeOp = Extract<Op, { kind: "time.create" }>;
export type ReceiptOp = Extract<Op, { kind: "receipt.upload" }>;

export const isTimeOp = (op: Op): op is TimeOp => op.kind === "time.create";
export const isReceiptOp = (op: Op): op is ReceiptOp => op.kind === "receipt.upload";

/** A timer started on the phone; it lives there until it is stopped. */
export type PhoneTimer = { projectId: number; projectName: string; description: string; startedAt: number };
