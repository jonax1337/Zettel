import type { ValidationReport } from "$lib/validator";

export type SidecarErrorInfo = { code: string; message: string; details: string };

export type SidecarSuccess = {
  success: true;
  pdfPath: string;
  validationWarnings: string[];
  validationErrors: string[];
  /** Report of the validator. null = the check could not be done. */
  kositReport?: ValidationReport | null;
};

export type XrechnungSuccess = {
  success: true;
  xmlPath: string;
};

export type SidecarError = {
  success: false;
  error: SidecarErrorInfo;
};

export type SidecarResponse = SidecarSuccess | SidecarError;
