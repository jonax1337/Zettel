/**
 * The Anlageverzeichnis in the DATEV batch. Accounts from the DATEV-Kontenrahmen SKR 03 and
 * SKR 04, gültig für 2026.
 *
 * Bookings: a contribution (Einlage) debits the asset account against Privateinlagen. Purchases
 * come in with the supplier invoice or the Vorgang of the asset category, Zettel does not book
 * them a second time. AfA, § 7g amounts, GWG and Sammelposten fifths are booked once a year, on
 * 31.12. or on the day of disposal. A disposal books the Restbuchwert as Anlagenabgang and the
 * proceeds (sale: on the bank account; withdrawal: on Privatentnahmen) on the revenue account,
 * each by Buchgewinn or Buchverlust.
 */
import type { ReportAsset } from "$lib/assets/aveur";
import { assetYear } from "$lib/assets/depreciation";
import { localDateOf, type AssetGroup } from "$lib/assets/rules";

export type AssetAccountMap = {
  /** Bestandskonto per AVEÜR group; GWG and the Sammelposten have their own. */
  asset: Record<AssetGroup, number>;
  gwg: number;
  pool: number;
  /** AfA account per group; land has none. */
  afa: Record<AssetGroup, number | null>;
  afaGwg: number;
  afaPool: number;
  specialVehicle: number;
  specialOther: number;
  /** Restbuchwert leaving: Sachanlagen and immaterielle Wirtschaftsgüter, by Buchverlust or Buchgewinn. */
  disposalLoss: number;
  disposalGain: number;
  disposalLossIntangible: number;
  disposalGainIntangible: number;
  /** Proceeds of a sale with 19 % or without VAT, by Buchverlust or Buchgewinn. */
  saleLoss19: number;
  saleGain19: number;
  saleLossNoVat: number;
  saleGainNoVat: number;
  /** Withdrawal of an asset with 19 % or without VAT. */
  withdrawal19: number;
  withdrawalNoVat: number;
};

export const SKR03_ASSETS: AssetAccountMap = {
  asset: {
    land: 85,
    building: 90,
    office_land: 59,
    office_building: 149,
    intangible: 27,
    vehicle: 320,
    office: 420,
    other: 490,
  },
  gwg: 480,
  pool: 485,
  afa: {
    land: null,
    building: 4831,
    office_land: null,
    office_building: 4833,
    intangible: 4822,
    vehicle: 4832,
    office: 4830,
    other: 4830,
  },
  afaGwg: 4855,
  afaPool: 4862,
  specialVehicle: 4852,
  specialOther: 4851,
  disposalLoss: 2310,
  disposalGain: 2315,
  disposalLossIntangible: 2311,
  disposalGainIntangible: 2316,
  saleLoss19: 8801,
  saleGain19: 8820,
  saleLossNoVat: 8800,
  saleGainNoVat: 8829,
  withdrawal19: 8910,
  withdrawalNoVat: 8905,
};

export const SKR04_ASSETS: AssetAccountMap = {
  asset: {
    land: 235,
    building: 240,
    office_land: 229,
    office_building: 329,
    intangible: 135,
    vehicle: 520,
    office: 650,
    other: 690,
  },
  gwg: 670,
  pool: 675,
  afa: {
    land: null,
    building: 6221,
    office_land: null,
    office_building: 6223,
    intangible: 6200,
    vehicle: 6222,
    office: 6220,
    other: 6220,
  },
  afaGwg: 6260,
  afaPool: 6264,
  specialVehicle: 6242,
  specialOther: 6241,
  disposalLoss: 6895,
  disposalGain: 4855,
  disposalLossIntangible: 6896,
  disposalGainIntangible: 4856,
  saleLoss19: 6885,
  saleGain19: 4845,
  saleLossNoVat: 6889,
  saleGainNoVat: 4849,
  withdrawal19: 4620,
  withdrawalNoVat: 4605,
};

/** The Bestandskonto the asset sits on. */
export function assetAccountOf(asset: Pick<ReportAsset, "group" | "method">, accounts: AssetAccountMap): number {
  if (asset.method === "gwg") return accounts.gwg;
  if (asset.method === "pool") return accounts.pool;
  return accounts.asset[asset.group];
}

function afaAccountOf(asset: ReportAsset, accounts: AssetAccountMap): number | null {
  if (asset.method === "gwg") return accounts.afaGwg;
  if (asset.method === "pool") return accounts.afaPool;
  return accounts.afa[asset.group];
}

/** One booking line: Soll an Haben, positive amount. */
export type AssetBooking = { amountCents: number; debit: number; credit: number; date: number; text: string };

export type AssetBookingAccounts = {
  assets: AssetAccountMap;
  bank: number;
  privateWithdrawal: number;
  privateDeposit: number;
};

const LAST_MONTH = 11;
const LAST_DAY = 31;

function yearEnd(year: number): number {
  return new Date(year, LAST_MONTH, LAST_DAY).getTime() / 1000;
}

function disposalBookings(asset: ReportAsset, residualCent: number, accounts: AssetBookingAccounts): AssetBooking[] {
  const a = accounts.assets;
  const date = asset.disposedOn!;
  const proceeds = asset.disposalProceedsCent ?? 0;
  const isGain = proceeds > residualCent;
  const intangible = asset.group === "intangible";
  const bookings: AssetBooking[] = [];
  if (residualCent > 0) {
    const debit = intangible
      ? isGain ? a.disposalGainIntangible : a.disposalLossIntangible
      : isGain ? a.disposalGain : a.disposalLoss;
    bookings.push({ amountCents: residualCent, debit, credit: assetAccountOf(asset, a), date, text: "Anlagenabgang Restbuchwert" });
  }
  if (asset.disposalKind === "scrapped" || asset.disposalProceedsCent === null) return bookings;
  const taxed = !asset.disposalIsKleinunternehmer && (asset.disposalVatRate ?? 0) > 0;
  const gross = proceeds + (taxed ? Math.round((proceeds * asset.disposalVatRate!) / 100) : 0);
  if (gross === 0) return bookings;
  if (asset.disposalKind === "withdrawal") {
    bookings.push({ amountCents: gross, debit: accounts.privateWithdrawal, credit: taxed ? a.withdrawal19 : a.withdrawalNoVat, date, text: "Entnahme Anlagegut" });
  } else {
    const credit = taxed ? (isGain ? a.saleGain19 : a.saleLoss19) : isGain ? a.saleGainNoVat : a.saleLossNoVat;
    bookings.push({ amountCents: gross, debit: accounts.bank, credit, date, text: "Verkauf Anlagegut" });
  }
  return bookings;
}

/** The asset's bookings dated in [from, to] (unix seconds, inclusive). */
export function bookingsForAsset(asset: ReportAsset, from: number, to: number, accounts: AssetBookingAccounts): AssetBooking[] {
  const a = accounts.assets;
  const account = assetAccountOf(asset, a);
  const label = (text: string) => `${text} ${asset.name}`;
  const inRange = (date: number) => date >= from && date <= to;
  const bookings: AssetBooking[] = [];
  if (asset.contributed && inRange(asset.acquiredOn)) {
    bookings.push({ amountCents: asset.costCent, debit: account, credit: accounts.privateDeposit, date: asset.acquiredOn, text: "Einlage" });
  }
  for (let year = localDateOf(from).year; year <= localDateOf(to).year; year++) {
    const y = assetYear(asset, year);
    if (!y) continue;
    const disposedThisYear = asset.disposedOn !== null && localDateOf(asset.disposedOn).year === year;
    const date = disposedThisYear && asset.method !== "pool" ? asset.disposedOn! : yearEnd(year);
    if (!inRange(date)) continue;
    const afaAccount = afaAccountOf(asset, a);
    if (y.afaCent > 0 && afaAccount !== null) bookings.push({ amountCents: y.afaCent, debit: afaAccount, credit: account, date, text: "AfA" });
    if (y.specialCent > 0) {
      const special = asset.group === "vehicle" ? a.specialVehicle : a.specialOther;
      bookings.push({ amountCents: y.specialCent, debit: special, credit: account, date, text: "Sonderabschreibung § 7g" });
    }
  }
  if (asset.disposedOn !== null && inRange(asset.disposedOn)) {
    const residual = assetYear(asset, localDateOf(asset.disposedOn).year)?.disposalCent ?? 0;
    bookings.push(...disposalBookings(asset, residual, accounts));
  }
  return bookings.map((b) => ({ ...b, text: label(b.text) }));
}

