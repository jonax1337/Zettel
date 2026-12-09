import { COMPANY_SETTINGS_ROUTE, TAX_SETTINGS_ROUTE } from "$lib/utils/company-completeness";

/** What Zettel sends to ELSTER itself, so the Einkommensteuer page can say what it does not. */
export const TAX_REPORT_FILING_NOTE =
  "Für eine verbindliche Steuererklärung wende dich an deine Steuerberatung. Die Einkommensteuererklärung überträgt Zettel nicht an ELSTER. Umsatzsteuer-Voranmeldung, Umsatzsteuererklärung, Zusammenfassende Meldung und EÜR kann Zettel über ERiC senden, wenn ERiC auf diesem Rechner verfügbar ist.";

/** Where the data a ZM cannot be sent without is kept: the VAT ID under Steuern, name and address under Unternehmen. */
export const ZM_SETTINGS_LINKS = {
  vatId: { href: TAX_SETTINGS_ROUTE, label: "Einstellungen › Steuern" },
  company: { href: COMPANY_SETTINGS_ROUTE, label: "Unternehmen" },
} as const;
