import { describe, expect, it } from "vitest";
import { SECONDS_PER_DAY } from "$lib/utils/date";
import { discountDateWarning, paidDateWarning, sendDateWarning } from "./date-warnings";

const DAY = SECONDS_PER_DAY;
const now = 1_800_000_000;

describe("sendDateWarning", () => {
  it("warns when sent before the invoice date", () => {
    expect(sendDateWarning(now - 2 * DAY, now - DAY, now)).toContain("vor dem Rechnungsdatum");
  });

  it("warns when sent more than a day in the future", () => {
    expect(sendDateWarning(now + 2 * DAY, now - DAY, now)).toContain("Zukunft");
  });

  it("accepts today and tomorrow (timezone slack)", () => {
    expect(sendDateWarning(now, now - DAY, now)).toBeNull();
    expect(sendDateWarning(now + DAY, now - DAY, now)).toBeNull();
  });
});

describe("paidDateWarning", () => {
  it("compares against the sent date when present", () => {
    const invoice = { sentAt: now - DAY, issueDate: now - 5 * DAY };
    expect(paidDateWarning(now - 2 * DAY, invoice, now)).toContain("vor dem Rechnungs- bzw. Versendedatum");
  });

  it("falls back to the issue date for invoices without sent date", () => {
    const invoice = { sentAt: null, issueDate: now - 5 * DAY };
    expect(paidDateWarning(now - 6 * DAY, invoice, now)).toContain("vor dem Rechnungs- bzw. Versendedatum");
    expect(paidDateWarning(now - 4 * DAY, invoice, now)).toBeNull();
  });

  it("warns for dates in the future", () => {
    const invoice = { sentAt: now - DAY, issueDate: now - 5 * DAY };
    expect(paidDateWarning(now + 3 * DAY, invoice, now)).toContain("Zukunft");
  });
});

describe("discountDateWarning", () => {
  const lastPaidAt = now - 5 * DAY;

  it("warns when the Skonto lies before the last payment's day", () => {
    expect(discountDateWarning(lastPaidAt - DAY, lastPaidAt, now)).toBe("Skontodatum liegt vor der letzten Zahlung.");
  });

  it("warns when the Skonto lies more than a day in the future", () => {
    expect(discountDateWarning(now + 2 * DAY, lastPaidAt, now)).toBe("Skontodatum liegt in der Zukunft.");
  });

  it("accepts the last payment's day, today and tomorrow", () => {
    expect(discountDateWarning(lastPaidAt, lastPaidAt, now)).toBeNull();
    expect(discountDateWarning(now, lastPaidAt, now)).toBeNull();
    expect(discountDateWarning(now + DAY, lastPaidAt, now)).toBeNull();
  });
});
