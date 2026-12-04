import { sql } from "drizzle-orm";
import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { ReverseChargeRate } from "$lib/tax/reverse-charge";

export const settings = sqliteTable("settings", {
  id: integer("id").primaryKey(), // singleton, always 1
  companyName: text("company_name").notNull().default(""),
  ownerName: text("owner_name").notNull().default(""),
  street: text("street").notNull().default(""),
  postalCode: text("postal_code").notNull().default(""),
  city: text("city").notNull().default(""),
  country: text("country").notNull().default("DE"),
  taxNumber: text("tax_number").notNull().default(""),
  vatId: text("vat_id"),
  email: text("email").notNull().default(""),
  phone: text("phone"),
  website: text("website"),
  registerCourt: text("register_court"),
  registerNumber: text("register_number"),
  managingDirectors: text("managing_directors"),
  bankName: text("bank_name").notNull().default(""),
  bankIban: text("bank_iban").notNull().default(""),
  bankBic: text("bank_bic").notNull().default(""),
  isKleinunternehmer: integer("is_kleinunternehmer", { mode: "boolean" })
    .notNull()
    .default(true),
  kleinunternehmerNote: text("kleinunternehmer_note")
    .notNull()
    .default(
      "Gemäß § 19 UStG enthält die Rechnung keinen Umsatzsteuerausweis.",
    ),
  invoiceNumberFormat: text("invoice_number_format")
    .notNull()
    .default("RE-{YYYY}-{NNNN}"),
  invoiceNumberCounter: integer("invoice_number_counter").notNull().default(0),
  offerNumberFormat: text("offer_number_format")
    .notNull()
    .default("AN-{YYYY}-{NNNN}"),
  offerNumberCounter: integer("offer_number_counter").notNull().default(0),
  defaultOfferValidityDays: integer("default_offer_validity_days")
    .notNull()
    .default(30),
  defaultPaymentTermsDays: integer("default_payment_terms_days")
    .notNull()
    .default(14),
  vendorNumberFormat: text("vendor_number_format")
    .notNull()
    .default("L-{NNNN}"),
  vendorNumberCounter: integer("vendor_number_counter").notNull().default(0),
  expenseNumberFormat: text("expense_number_format")
    .notNull()
    .default("EX-{YYYY}-{NNNN}"),
  expenseNumberCounter: integer("expense_number_counter").notNull().default(0),
  reminderNumberFormat: text("reminder_number_format")
    .notNull()
    .default("MA-{YYYY}-{NNNN}"),
  reminderNumberCounter: integer("reminder_number_counter").notNull().default(0),
  reminderDaysL1: integer("reminder_days_l1").notNull().default(14),
  reminderDaysL2: integer("reminder_days_l2").notNull().default(14),
  reminderDaysL3: integer("reminder_days_l3").notNull().default(14),
  reminderFeeL1Cents: integer("reminder_fee_l1_cents").notNull().default(0),
  reminderFeeL2Cents: integer("reminder_fee_l2_cents").notNull().default(500),
  reminderFeeL3Cents: integer("reminder_fee_l3_cents").notNull().default(1000),
  reminderTextL1: text("reminder_text_l1").notNull().default(""),
  reminderTextL2: text("reminder_text_l2").notNull().default(""),
  reminderTextL3: text("reminder_text_l3").notNull().default(""),
  logoPath: text("logo_path"),
  zugferdProfile: text("zugferd_profile", {
    enum: ["basic", "en16931", "extended"],
  })
    .notNull()
    .default("en16931"),
  pdfTheme: text("pdf_theme", {
    enum: ["classic", "modern", "minimal"],
  })
    .notNull()
    .default("classic"),
  pdfRenderer: text("pdf_renderer", {
    enum: ["weasyprint", "typst"],
  })
    .notNull()
    .default("weasyprint"),
  legalForm: text("legal_form", { enum: ["freelancer", "trade"] })
    .notNull()
    .default("freelancer"),
  tradeTaxRate: real("trade_tax_rate").notNull().default(4.0),
  economicId: text("economic_id").notNull().default(""),
  businessActivity: text("business_activity").notNull().default(""),
  elsterLegalForm: text("elster_legal_form", { enum: ["110", "120", "140", "150"] }),
  churchTaxRate: real("church_tax_rate").notNull().default(0.0),
  taxFilingStatus: text("tax_filing_status", { enum: ["single", "married"] })
    .notNull()
    .default("single"),
  estPrepaymentQ1Cent: integer("est_prepayment_q1_cent").notNull().default(0),
  estPrepaymentQ2Cent: integer("est_prepayment_q2_cent").notNull().default(0),
  estPrepaymentQ3Cent: integer("est_prepayment_q3_cent").notNull().default(0),
  estPrepaymentQ4Cent: integer("est_prepayment_q4_cent").notNull().default(0),
  usePauschalTaxReserve: integer("use_pauschal_tax_reserve", { mode: "boolean" })
    .notNull()
    .default(false),
  pauschalTaxPercent: real("pauschal_tax_percent").notNull().default(30.0),
  otherIncomeAnnualCent: integer("other_income_annual_cent").notNull().default(0),
  defaultSkontoActive: integer("default_skonto_active", { mode: "boolean" })
    .notNull()
    .default(false),
  defaultSkontoPercent: real("default_skonto_percent").notNull().default(2.0),
  defaultSkontoDays: integer("default_skonto_days").notNull().default(7),
  autoBackupIntervalDays: integer("auto_backup_interval_days").notNull().default(0),
  lastAutoBackupAt: integer("last_auto_backup_at"),
  defaultPdfLanguage: text("default_pdf_language", { enum: ["de", "en"] }).notNull().default("de"),
  vatAccounting: text("vat_accounting", { enum: ["accrual", "cash"] }).notNull().default("accrual"),
  vatFilingPeriod: text("vat_filing_period", { enum: ["month", "quarter", "none"] }).notNull().default("quarter"),
  /** The Finanzamt extended every Voranmeldung deadline by a month (Dauerfristverlängerung, § 46 UStDV). */
  vatDeadlineExtension: integer("vat_deadline_extension", { mode: "boolean" }).notNull().default(false),
  /** Land of the Finanzamt (two-letter code), for the tax number in ELSTER format and the holidays that move deadlines. Empty until chosen. */
  taxOfficeState: text("tax_office_state").notNull().default(""),
  mailInvoiceSubject: text("mail_invoice_subject"),
  mailInvoiceBody: text("mail_invoice_body"),
  mailOfferSubject: text("mail_offer_subject"),
  mailOfferBody: text("mail_offer_body"),
  mailReminderSubject: text("mail_reminder_subject"),
  mailReminderBody: text("mail_reminder_body"),
  createdAt: integer("created_at")
    .notNull()
    .default(sql`(unixepoch())`),
  updatedAt: integer("updated_at")
    .notNull()
    .default(sql`(unixepoch())`),
});

export const customers = sqliteTable("customers", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  customerNumber: text("customer_number").notNull().unique(),
  name: text("name").notNull(),
  contactPerson: text("contact_person"),
  street: text("street").notNull().default(""),
  postalCode: text("postal_code").notNull().default(""),
  city: text("city").notNull().default(""),
  country: text("country").notNull().default("DE"),
  email: text("email"),
  phone: text("phone"),
  vatId: text("vat_id"),
  leitwegId: text("leitweg_id"),
  receivesXrechnung: integer("receives_xrechnung", { mode: "boolean" }).notNull().default(false),
  notes: text("notes"),
  followUpDate: integer("follow_up_date"),
  createdAt: integer("created_at")
    .notNull()
    .default(sql`(unixepoch())`),
  updatedAt: integer("updated_at")
    .notNull()
    .default(sql`(unixepoch())`),
});

export const invoices = sqliteTable("invoices", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  number: text("number").notNull().unique(),
  customerId: integer("customer_id").notNull(),
  customerSnapshot: text("customer_snapshot").notNull().default("{}"),
  issueDate: integer("issue_date").notNull(),
  deliveryDate: integer("delivery_date"),
  dueDate: integer("due_date").notNull(),
  status: text("status", {
    enum: ["draft", "sent", "partial", "paid", "cancelled"],
  })
    .notNull()
    .default("draft"),
  subtotal: integer("subtotal").notNull().default(0),
  vatAmount: integer("vat_amount").notNull().default(0),
  total: integer("total").notNull().default(0),
  isKleinunternehmer: integer("is_kleinunternehmer", { mode: "boolean" })
    .notNull()
    .default(false),
  isReverseCharge: integer("is_reverse_charge", { mode: "boolean" })
    .notNull()
    .default(false),
  reverseChargeType: text("reverse_charge_type", {
    enum: ["none", "intra_eu", "third_country"],
  })
    .notNull()
    .default("none"),
  supplyKind: text("supply_kind", { enum: ["goods", "services"] }).notNull().default("services"),
  notes: text("notes"),
  paymentTerms: text("payment_terms"),
  pdfPath: text("pdf_path"),
  isCreditNote: integer("is_credit_note", { mode: "boolean" })
    .notNull()
    .default(false),
  correctsInvoiceId: integer("corrects_invoice_id"),
  createdAt: integer("created_at")
    .notNull()
    .default(sql`(unixepoch())`),
  updatedAt: integer("updated_at")
    .notNull()
    .default(sql`(unixepoch())`),
  sentAt: integer("sent_at"),
  paidAt: integer("paid_at"),
  lastValidationStatus: text("last_validation_status", {
    enum: ["valid", "invalid", "unavailable"],
  }),
  lastValidatedAt: integer("last_validated_at"),
  lastValidationFindingsCount: integer("last_validation_findings_count"),
  currency: text("currency").notNull().default("EUR"),
  exchangeRate: text("exchange_rate"),
  eurTotalCent: integer("eur_total_cent"),
  notesInternal: text("notes_internal"),
  followUpDate: integer("follow_up_date"),
  servicePeriodStart: integer("service_period_start"),
  servicePeriodEnd: integer("service_period_end"),
  skontoPercent: real("skonto_percent"),
  skontoDays: integer("skonto_days"),
  amountPaidCent: integer("amount_paid_cent").notNull().default(0),
  pdfLanguage: text("pdf_language", { enum: ["de", "en"] }).notNull().default("de"),
  buyerReference: text("buyer_reference"),
});

export const invoicePayments = sqliteTable("invoice_payments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  invoiceId: integer("invoice_id").notNull(),
  paidAt: integer("paid_at").notNull(),
  amountCent: integer("amount_cent").notNull(),
  eurAmountCent: integer("eur_amount_cent"),
  source: text("source", { enum: ["manual", "camt053", "mt940", "auto"] }).notNull().default("manual"),
  notes: text("notes"),
  createdAt: integer("created_at").notNull().default(sql`(unixepoch())`),
  bankTransactionId: text("bank_transaction_id"),
});

export type InvoicePayment = typeof invoicePayments.$inferSelect;
export type InvoicePaymentInsert = typeof invoicePayments.$inferInsert;
export type InvoicePaymentSource = InvoicePayment["source"];

export type PdfLanguage = "de" | "en";

export const expenseCategories = sqliteTable("expense_categories", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  datevAccountSkr03: text("datev_account_skr03"),
  datevAccountSkr04: text("datev_account_skr04"),
  /** Kennzahl der Anlage EÜR; NULL = Kz 183 (übrige Betriebsausgaben). */
  euerKz: text("euer_kz"),
  builtin: integer("builtin", { mode: "boolean" }).notNull().default(false),
  archived: integer("archived", { mode: "boolean" }).notNull().default(false),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: integer("created_at").notNull().default(sql`(unixepoch())`),
});

export type ExpenseCategory = typeof expenseCategories.$inferSelect;
export type ExpenseCategoryInsert = typeof expenseCategories.$inferInsert;

export const invoiceItems = sqliteTable("invoice_items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  invoiceId: integer("invoice_id").notNull(),
  position: integer("position").notNull(),
  description: text("description").notNull().default(""),
  quantity: real("quantity").notNull().default(1),
  unit: text("unit").notNull().default("Stk"),
  unitPrice: integer("unit_price").notNull().default(0),
  vatRate: integer("vat_rate").notNull().default(0),
  lineTotal: integer("line_total").notNull().default(0),
  longDescription: text("long_description"),
  linePeriodStart: integer("line_period_start"),
  linePeriodEnd: integer("line_period_end"),
});

export const recurringInvoices = sqliteTable("recurring_invoices", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  customerId: integer("customer_id").notNull(),
  interval: text("interval", { enum: ["monthly", "quarterly", "yearly"] }).notNull(),
  startDate: integer("start_date").notNull(),
  nextDueDate: integer("next_due_date").notNull(),
  lastGeneratedAt: integer("last_generated_at"),
  paymentTermsDays: integer("payment_terms_days").notNull().default(14),
  isReverseCharge: integer("is_reverse_charge", { mode: "boolean" }).notNull().default(false),
  reverseChargeType: text("reverse_charge_type", { enum: ["none", "intra_eu", "third_country"] })
    .notNull()
    .default("none"),
  supplyKind: text("supply_kind", { enum: ["goods", "services"] }).notNull().default("services"),
  notes: text("notes"),
  paymentTerms: text("payment_terms"),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  createdAt: integer("created_at").notNull().default(sql`(unixepoch())`),
  updatedAt: integer("updated_at").notNull().default(sql`(unixepoch())`),
});

export const recurringInvoiceItems = sqliteTable("recurring_invoice_items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  recurringId: integer("recurring_id").notNull(),
  position: integer("position").notNull(),
  description: text("description").notNull().default(""),
  quantity: real("quantity").notNull().default(1),
  unit: text("unit").notNull().default("Stk"),
  unitPrice: integer("unit_price").notNull().default(0),
  vatRate: integer("vat_rate").notNull().default(0),
  longDescription: text("long_description"),
  linePeriodStart: integer("line_period_start"),
  linePeriodEnd: integer("line_period_end"),
});

export type Settings = typeof settings.$inferSelect;
export type SettingsInsert = typeof settings.$inferInsert;
export type Customer = typeof customers.$inferSelect;
export type CustomerInsert = typeof customers.$inferInsert;
export type Invoice = typeof invoices.$inferSelect;
export type InvoiceInsert = typeof invoices.$inferInsert;
export type InvoiceItem = typeof invoiceItems.$inferSelect;
export type InvoiceItemInsert = typeof invoiceItems.$inferInsert;
export type InvoiceStatus = Invoice["status"];
export type RecurringInvoice = typeof recurringInvoices.$inferSelect;
export type RecurringInvoiceItem = typeof recurringInvoiceItems.$inferSelect;
export type RecurringInterval = RecurringInvoice["interval"];

export const recurringExpenses = sqliteTable("recurring_expenses", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  vendorId: integer("vendor_id").notNull(),
  interval: text("interval", { enum: ["monthly", "quarterly", "yearly"] }).notNull(),
  startDate: integer("start_date").notNull(),
  nextDueDate: integer("next_due_date").notNull(),
  lastGeneratedAt: integer("last_generated_at"),
  paymentTermsDays: integer("payment_terms_days"),
  reverseChargeType: text("reverse_charge_type", { enum: ["none", "intra_eu", "third_country"] })
    .notNull()
    .default("none"),
  supplyKind: text("supply_kind", { enum: ["goods", "services"] }).notNull().default("services"),
  notes: text("notes"),
  pdfPath: text("pdf_path"),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  createdAt: integer("created_at").notNull().default(sql`(unixepoch())`),
  updatedAt: integer("updated_at").notNull().default(sql`(unixepoch())`),
});

export const recurringExpenseItems = sqliteTable("recurring_expense_items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  recurringId: integer("recurring_id").notNull(),
  position: integer("position").notNull(),
  description: text("description").notNull().default(""),
  category: text("category"),
  categoryId: integer("category_id"),
  datevAccount: text("datev_account"),
  quantity: real("quantity").notNull().default(1),
  unit: text("unit").notNull().default("Stk"),
  unitPrice: integer("unit_price").notNull().default(0),
  vatRate: integer("vat_rate").notNull().default(19),
  /** Rate the recipient owes on a reverse-charge position. */
  reverseChargeRate: integer("reverse_charge_rate").$type<ReverseChargeRate>().notNull().default(19),
});

export type RecurringExpense = typeof recurringExpenses.$inferSelect;
export type RecurringExpenseItem = typeof recurringExpenseItems.$inferSelect;

export const offers = sqliteTable("offers", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  number: text("number").notNull().unique(),
  customerId: integer("customer_id").notNull(),
  customerSnapshot: text("customer_snapshot").notNull().default("{}"),
  issueDate: integer("issue_date").notNull(),
  validUntil: integer("valid_until").notNull(),
  status: text("status", {
    enum: ["draft", "sent", "accepted", "rejected", "expired"],
  })
    .notNull()
    .default("draft"),
  subtotal: integer("subtotal").notNull().default(0),
  vatAmount: integer("vat_amount").notNull().default(0),
  total: integer("total").notNull().default(0),
  isKleinunternehmer: integer("is_kleinunternehmer", { mode: "boolean" })
    .notNull()
    .default(false),
  isReverseCharge: integer("is_reverse_charge", { mode: "boolean" })
    .notNull()
    .default(false),
  reverseChargeType: text("reverse_charge_type", { enum: ["none", "intra_eu", "third_country"] })
    .notNull()
    .default("none"),
  supplyKind: text("supply_kind", { enum: ["goods", "services"] }).notNull().default("services"),
  notes: text("notes"),
  introText: text("intro_text"),
  pdfPath: text("pdf_path"),
  convertedInvoiceId: integer("converted_invoice_id"),
  createdAt: integer("created_at").notNull().default(sql`(unixepoch())`),
  updatedAt: integer("updated_at").notNull().default(sql`(unixepoch())`),
  sentAt: integer("sent_at"),
  acceptedAt: integer("accepted_at"),
  rejectedAt: integer("rejected_at"),
  currency: text("currency").notNull().default("EUR"),
  exchangeRate: text("exchange_rate"),
  servicePeriodStart: integer("service_period_start"),
  servicePeriodEnd: integer("service_period_end"),
  skontoPercent: real("skonto_percent"),
  skontoDays: integer("skonto_days"),
  pdfLanguage: text("pdf_language", { enum: ["de", "en"] }).notNull().default("de"),
});

export const offerItems = sqliteTable("offer_items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  offerId: integer("offer_id").notNull(),
  position: integer("position").notNull(),
  description: text("description").notNull().default(""),
  quantity: real("quantity").notNull().default(1),
  unit: text("unit").notNull().default("Stk"),
  unitPrice: integer("unit_price").notNull().default(0),
  vatRate: integer("vat_rate").notNull().default(0),
  lineTotal: integer("line_total").notNull().default(0),
  longDescription: text("long_description"),
  linePeriodStart: integer("line_period_start"),
  linePeriodEnd: integer("line_period_end"),
});

export type Offer = typeof offers.$inferSelect;
export type OfferItem = typeof offerItems.$inferSelect;
export type OfferStatus = Offer["status"];

export const vendors = sqliteTable("vendors", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  vendorNumber: text("vendor_number").notNull().unique(),
  name: text("name").notNull(),
  contactPerson: text("contact_person"),
  street: text("street").notNull().default(""),
  postalCode: text("postal_code").notNull().default(""),
  city: text("city").notNull().default(""),
  country: text("country").notNull().default("DE"),
  email: text("email"),
  phone: text("phone"),
  vatId: text("vat_id"),
  bankName: text("bank_name"),
  bankIban: text("bank_iban"),
  bankBic: text("bank_bic"),
  defaultCategory: text("default_category"),
  notes: text("notes"),
  createdAt: integer("created_at").notNull().default(sql`(unixepoch())`),
  updatedAt: integer("updated_at").notNull().default(sql`(unixepoch())`),
});

export const expenses = sqliteTable("expenses", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  number: text("number"),
  internalNumber: text("internal_number").notNull().unique(),
  vendorId: integer("vendor_id").notNull(),
  vendorSnapshot: text("vendor_snapshot").notNull().default("{}"),
  issueDate: integer("issue_date").notNull(),
  dueDate: integer("due_date"),
  paidDate: integer("paid_date"),
  status: text("status", {
    enum: ["draft", "open", "partial", "paid", "cancelled"],
  })
    .notNull()
    .default("open"),
  subtotal: integer("subtotal").notNull().default(0),
  vatAmount: integer("vat_amount").notNull().default(0),
  total: integer("total").notNull().default(0),
  currency: text("currency").notNull().default("EUR"),
  isReverseCharge: integer("is_reverse_charge", { mode: "boolean" })
    .notNull()
    .default(false),
  reverseChargeType: text("reverse_charge_type", {
    enum: ["none", "intra_eu", "third_country"],
  })
    .notNull()
    .default("none"),
  zugferdExtracted: integer("zugferd_extracted", { mode: "boolean" })
    .notNull()
    .default(false),
  pdfPath: text("pdf_path"),
  notes: text("notes"),
  createdAt: integer("created_at").notNull().default(sql`(unixepoch())`),
  updatedAt: integer("updated_at").notNull().default(sql`(unixepoch())`),
  lastValidationStatus: text("last_validation_status", {
    enum: ["valid", "invalid", "unavailable"],
  }),
  lastValidatedAt: integer("last_validated_at"),
  lastValidationFindingsCount: integer("last_validation_findings_count"),
  /** With reverse charge from the EU: goods are an innergemeinschaftlicher Erwerb, services a § 13b purchase. */
  supplyKind: text("supply_kind", { enum: ["goods", "services"] }).notNull().default("services"),
});

export const expenseItems = sqliteTable("expense_items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  expenseId: integer("expense_id").notNull(),
  position: integer("position").notNull(),
  description: text("description").notNull().default(""),
  category: text("category"),
  categoryId: integer("category_id"),
  datevAccount: text("datev_account"),
  quantity: real("quantity").notNull().default(1),
  unit: text("unit").notNull().default("Stk"),
  unitPrice: integer("unit_price").notNull().default(0),
  vatRate: integer("vat_rate").notNull().default(19),
  lineTotal: integer("line_total").notNull().default(0),
  /** Rate the recipient owes on a reverse-charge position. */
  reverseChargeRate: integer("reverse_charge_rate").$type<ReverseChargeRate>().notNull().default(19),
});

export type Vendor = typeof vendors.$inferSelect;
export type VendorInsert = typeof vendors.$inferInsert;
export type Expense = typeof expenses.$inferSelect;
export type ExpenseInsert = typeof expenses.$inferInsert;
export type ExpenseItem = typeof expenseItems.$inferSelect;
export type ExpenseItemInsert = typeof expenseItems.$inferInsert;
export type ExpenseStatus = Expense["status"];

export const reminders = sqliteTable("reminders", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  number: text("number").notNull().unique(),
  invoiceId: integer("invoice_id").notNull(),
  invoiceSnapshot: text("invoice_snapshot").notNull().default("{}"),
  level: integer("level").notNull().default(1),
  issueDate: integer("issue_date").notNull(),
  dueDate: integer("due_date").notNull(),
  feeCents: integer("fee_cents").notNull().default(0),
  interestCents: integer("interest_cents").notNull().default(0),
  originalTotalCents: integer("original_total_cents").notNull().default(0),
  totalDueCents: integer("total_due_cents").notNull().default(0),
  status: text("status", { enum: ["draft", "sent"] }).notNull().default("draft"),
  bodyText: text("body_text").notNull().default(""),
  pdfPath: text("pdf_path"),
  notes: text("notes"),
  createdAt: integer("created_at").notNull().default(sql`(unixepoch())`),
  updatedAt: integer("updated_at").notNull().default(sql`(unixepoch())`),
  sentAt: integer("sent_at"),
});

export type Reminder = typeof reminders.$inferSelect;
export type ReminderInsert = typeof reminders.$inferInsert;
export type ReminderStatus = Reminder["status"];
export type ReminderLevel = 1 | 2 | 3;

export type ReminderInvoiceSnapshot = {
  invoiceNumber: string;
  invoiceIssueDate: number;
  invoiceDueDate: number;
  customerName: string;
  customerStreet: string;
  customerPostalCode: string;
  customerCity: string;
  customerCountry: string;
  customerContactPerson: string | null;
};

export type VendorSnapshot = {
  vendorNumber: string;
  name: string;
  contactPerson: string | null;
  street: string;
  postalCode: string;
  city: string;
  country: string;
  email: string | null;
  vatId: string | null;
};

/** Money moved without an invoice (Vorgänge): gross, positive amounts; the kind gives the direction. */
export const transactions = sqliteTable("transactions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  kind: text("kind", {
    enum: ["income", "expense", "private_withdrawal", "private_deposit", "tax_payment", "tax_refund"],
  }).notNull(),
  paidAt: integer("paid_at").notNull(),
  amountCent: integer("amount_cent").notNull(),
  vatRate: integer("vat_rate").notNull().default(0),
  vatCent: integer("vat_cent").notNull().default(0),
  categoryId: integer("category_id"),
  taxType: text("tax_type", { enum: ["vat", "income_tax", "trade_tax"] }),
  periodYear: integer("period_year"),
  periodQuarter: integer("period_quarter"),
  booksInPriorYear: integer("books_in_prior_year", { mode: "boolean" }).notNull().default(false),
  paymentMethod: text("payment_method", { enum: ["bank", "cash"] }).notNull().default("bank"),
  counterparty: text("counterparty"),
  description: text("description").notNull(),
  notes: text("notes"),
  bankTransactionId: text("bank_transaction_id").unique(),
  /** The Beleg, copied below Vorgaenge/<year of payment>/; absolute like expenses.pdf_path (migration 0046). */
  pdfPath: text("pdf_path"),
  createdAt: integer("created_at")
    .notNull()
    .default(sql`(unixepoch())`),
  updatedAt: integer("updated_at")
    .notNull()
    .default(sql`(unixepoch())`),
});

export type Transaction = typeof transactions.$inferSelect;
export type TransactionKind = Transaction["kind"];
export type TaxType = NonNullable<Transaction["taxType"]>;
export type PaymentMethod = Transaction["paymentMethod"];

/** Amounts without receipt or business payment (Pauschalen, company car), see migration 0036. */
export const flatRates = sqliteTable("flat_rates", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  type: text("type", {
    enum: [
      "home_office_day",
      "study_annual",
      "meals_partial",
      "meals_full",
      "private_car_trips",
      "commute",
      "company_car_private_use",
      "company_car_commute",
      "asset_private_use",
    ],
  }).notNull(),
  entryDate: integer("entry_date").notNull(),
  quantity: integer("quantity").notNull(),
  distanceKm: integer("distance_km"),
  listPriceCent: integer("list_price_cent"),
  listPricePercent: integer("list_price_percent"),
  amountCent: integer("amount_cent").notNull(),
  workDays: integer("work_days"),
  allowanceCent: integer("allowance_cent"),
  description: text("description"),
  notes: text("notes"),
  /** asset_private_use: the asset whose private use the entry records (migration 0051). */
  assetId: integer("asset_id"),
  /** asset_private_use: Bemessungsgrundlage of the VAT on the use, as saved; 0 without VAT. */
  vatBaseCent: integer("vat_base_cent"),
  /** asset_private_use: whether VAT is due on the use (Vorsteuerabzug at purchase). */
  vatOnUse: integer("vat_on_use", { mode: "boolean" }),
  createdAt: integer("created_at")
    .notNull()
    .default(sql`(unixepoch())`),
  updatedAt: integer("updated_at")
    .notNull()
    .default(sql`(unixepoch())`),
});

export type FlatRate = typeof flatRates.$inferSelect;
export type FlatRateType = FlatRate["type"];

/** Anlageverzeichnis (§ 4 Abs. 3 Satz 5 EStG); amounts in cents, dates at local midnight. */
export const assets = sqliteTable("assets", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  assetGroup: text("asset_group", {
    enum: ["land", "building", "office_land", "office_building", "intangible", "vehicle", "office", "other"],
  }).notNull(),
  method: text("method", {
    enum: ["none", "building", "linear", "degressive", "electric", "immediate", "gwg", "pool"],
  }).notNull(),
  acquiredOn: integer("acquired_on").notNull(),
  contributed: integer("contributed", { mode: "boolean" }).notNull().default(false),
  costCent: integer("cost_cent").notNull(),
  includedVatCent: integer("included_vat_cent").notNull().default(0),
  usefulLifeYears: integer("useful_life_years"),
  buildingRateBp: integer("building_rate_bp"),
  drive: text("drive", { enum: ["combustion", "hybrid", "electric"] }),
  /** JSON array of {year, amountCent}: § 7g special depreciation per year. */
  specialDepreciation: text("special_depreciation").notNull().default("[]"),
  expenseId: integer("expense_id"),
  disposedOn: integer("disposed_on"),
  disposalKind: text("disposal_kind", { enum: ["sale", "withdrawal", "scrapped"] }),
  disposalProceedsCent: integer("disposal_proceeds_cent"),
  disposalVatRate: integer("disposal_vat_rate"),
  notes: text("notes"),
  createdAt: integer("created_at")
    .notNull()
    .default(sql`(unixepoch())`),
  updatedAt: integer("updated_at")
    .notNull()
    .default(sql`(unixepoch())`),
});

/** Payments on an expense (migration 0039); amounts carry the sign of the expense total. */
export const expensePayments = sqliteTable("expense_payments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  expenseId: integer("expense_id").notNull(),
  paidAt: integer("paid_at").notNull(),
  amountCent: integer("amount_cent").notNull(),
  paymentMethod: text("payment_method", { enum: ["bank", "cash"] }).notNull().default("bank"),
  notes: text("notes"),
  bankTransactionId: text("bank_transaction_id"),
  createdAt: integer("created_at")
    .notNull()
    .default(sql`(unixepoch())`),
});

export type ExpensePayment = typeof expensePayments.$inferSelect;

/** A supplier's cash discount that closes the rest of a partly paid expense; no payment. */
export const expenseDiscounts = sqliteTable("expense_discounts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  expenseId: integer("expense_id").notNull().unique(),
  /** Local midnight of the day the discount is booked. */
  discountedAt: integer("discounted_at").notNull(),
  /** Gross, positive: the open amount when the discount was booked. */
  amountCent: integer("amount_cent").notNull(),
  createdAt: integer("created_at")
    .notNull()
    .default(sql`(unixepoch())`),
});

export type ExpenseDiscount = typeof expenseDiscounts.$inferSelect;

export const bankAccounts = sqliteTable("bank_accounts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  iban: text("iban").notNull().unique(),
  name: text("name").notNull(),
  createdAt: integer("created_at")
    .notNull()
    .default(sql`(unixepoch())`),
  updatedAt: integer("updated_at")
    .notNull()
    .default(sql`(unixepoch())`),
});

export type BankAccount = typeof bankAccounts.$inferSelect;

/** Imported bank bookings; `bookingKey` is what payments and Vorgänge store as `bank_transaction_id`. */
export const bankTransactions = sqliteTable("bank_transactions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  bookingKey: text("booking_key").notNull().unique(),
  accountId: integer("account_id"),
  /** Local midnight of the value date. */
  bookedOn: integer("booked_on").notNull(),
  /** Signed: positive is money received. */
  amountCent: integer("amount_cent").notNull(),
  currency: text("currency").notNull().default("EUR"),
  partyName: text("party_name").notNull().default(""),
  partyIban: text("party_iban"),
  purpose: text("purpose").notNull().default(""),
  bankReference: text("bank_reference").notNull().default(""),
  source: text("source", { enum: ["camt053", "mt940"] }).notNull(),
  ignored: integer("ignored", { mode: "boolean" }).notNull().default(false),
  note: text("note"),
  createdAt: integer("created_at")
    .notNull()
    .default(sql`(unixepoch())`),
  updatedAt: integer("updated_at")
    .notNull()
    .default(sql`(unixepoch())`),
});

export type BankTransaction = typeof bankTransactions.$inferSelect;

/** Balances of an imported bank statement; dates are local midnight, balances signed (a debit balance is negative). */
export const bankStatements = sqliteTable("bank_statements", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  accountId: integer("account_id").notNull(),
  source: text("source", { enum: ["camt053", "mt940"] }).notNull(),
  currency: text("currency").notNull().default("EUR"),
  /** The bank's statement id and sequence number, for display; not part of the unique key. */
  statementRef: text("statement_ref").notNull().default(""),
  openingDate: integer("opening_date").notNull(),
  openingCent: integer("opening_cent").notNull(),
  closingDate: integer("closing_date").notNull(),
  closingCent: integer("closing_cent").notNull(),
  /** Sum of the statement's own bookings as parsed from the file. */
  bookingsSumCent: integer("bookings_sum_cent").notNull(),
  importedAt: integer("imported_at")
    .notNull()
    .default(sql`(unixepoch())`),
});

export type BankStatement = typeof bankStatements.$inferSelect;

export type Asset = typeof assets.$inferSelect;
export type AssetGroup = Asset["assetGroup"];
export type AssetMethod = Asset["method"];
export type DisposalKind = NonNullable<Asset["disposalKind"]>;
export type VehicleDrive = NonNullable<Asset["drive"]>;

/** Kleinunternehmer status (§ 19 UStG) from `validFrom` (local midnight) until the next row; 0 = from the beginning. */
export const kleinunternehmerPeriods = sqliteTable("kleinunternehmer_periods", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  validFrom: integer("valid_from").notNull().unique(),
  isKleinunternehmer: integer("is_kleinunternehmer", { mode: "boolean" }).notNull(),
  createdAt: integer("created_at")
    .notNull()
    .default(sql`(unixepoch())`),
});

export type KleinunternehmerPeriod = typeof kleinunternehmerPeriods.$inferSelect;

export type CustomerSnapshot = {
  customerNumber: string;
  name: string;
  contactPerson: string | null;
  street: string;
  postalCode: string;
  city: string;
  country: string;
  email: string | null;
  vatId: string | null;
};

export const catalogItems = sqliteTable("catalog_items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  descriptionDe: text("description_de").notNull().default(""),
  descriptionEn: text("description_en"),
  unit: text("unit").notNull().default("Stk"),
  defaultUnitPrice: integer("default_unit_price").notNull().default(0),
  defaultVatRate: integer("default_vat_rate").notNull().default(19),
  defaultDatevAccount: text("default_datev_account"),
  tags: text("tags"),
  archived: integer("archived", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at").notNull().default(sql`(unixepoch())`),
  updatedAt: integer("updated_at").notNull().default(sql`(unixepoch())`),
});

export type CatalogItem = typeof catalogItems.$inferSelect;
export type CatalogItemInsert = typeof catalogItems.$inferInsert;

export const projects = sqliteTable("projects", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  customerId: integer("customer_id").notNull(),
  name: text("name").notNull(),
  hourlyRateCent: integer("hourly_rate_cent").notNull().default(0),
  archived: integer("archived", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at").notNull().default(sql`(unixepoch())`),
  updatedAt: integer("updated_at").notNull().default(sql`(unixepoch())`),
});

export const timeEntries = sqliteTable("time_entries", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  projectId: integer("project_id").notNull(),
  /** Local midnight of the work day. */
  entryDate: integer("entry_date").notNull(),
  startedAt: integer("started_at"),
  endedAt: integer("ended_at"),
  /** Null only while the timer runs. */
  durationMinutes: integer("duration_minutes"),
  description: text("description").notNull().default(""),
  invoiceId: integer("invoice_id"),
  createdAt: integer("created_at").notNull().default(sql`(unixepoch())`),
  updatedAt: integer("updated_at").notNull().default(sql`(unixepoch())`),
});

export type Project = typeof projects.$inferSelect;
export type TimeEntry = typeof timeEntries.$inferSelect;
