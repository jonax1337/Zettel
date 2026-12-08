import type { IncomingMessage } from "node:http";
import type { FailureLimiter } from "../attempts";
import type { AdminEventLog } from "./events";
import type { AdminPassword } from "./password";
import type { OriginPolicy } from "./csrf";
import type { SessionStore } from "./sessions";

/** Sizes the overview shows, in bytes; `documents` is null while it is being summed up. */
export type StorageSizes = { database: number; documents: number | null; backups: number; free: number };

/** What the web administration (plan 3.2) keeps beside the device API. */
export type AdminWeb = {
  password: AdminPassword;
  sessions: SessionStore;
  events: AdminEventLog;
  /** Failed password attempts per address, apart from the devices' so that neither can lock the other out (plan 3.5). */
  limiter: FailureLimiter;
  /** The address of the client as the administration sees it; null where a proxy did not name one (never guessed). */
  address: (req: IncomingMessage) => string | null;
  /** `serve --admin-from-anywhere`: no restriction to private addresses. */
  fromAnywhere: boolean;
  origin: OriginPolicy;
  transport: "tls" | "proxy";
  /** Milliseconds since the epoch of this start. */
  startedAt: number;
  /** Whether the server makes automatic backups at all (`--no-auto-backup`, companion mode). */
  autoBackup: boolean;
  storage: () => Promise<StorageSizes>;
};

export type AdminSession = { id: string; csrf: string; address: string };

/** Who asks the administration: the address, the session id the request carried and the session it stands for, when it is valid. */
export type AdminRequest = { address: string; carriedId: string | null; session: AdminSession | null };
