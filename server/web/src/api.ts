import type {
  AdminState, BackupInfo, BackupsAnswer, DeviceInfo, DevicesAnswer, ErrorBody, EventRow, EventsAnswer, IssuedCode, Overview,
  InstallAccepted, RestoreReport, Role, SetupDescription, SetupInfo, SetupSession, UpdateChannel, UpdateRunSummary, UpdateStatus,
} from "./contract";

export const SETUP_TOKEN_HEADER = "x-zettel-setup";
export const SETUP_SESSION_HEADER = "x-zettel-setup-session";
/** Every unsafe request to /api/admin/ carries it (plan 3.4); a test pins both constants to server/src/admin-web/csrf.ts. */
export const CSRF_HEADER = "x-zettel-admin-csrf";
/** What the header holds at login, when there is no session token yet. */
export const LOGIN_CSRF_VALUE = "1";

export const NETWORK_ERROR_CODE = "NETWORK";
/** The server's own answer for a path it has no route for (`server/src/http.ts`); a proxy's 404 carries no such code. */
export const NOT_FOUND_CODE = "NOT_FOUND";
/** The 409 of a call that needs the administration password while the server has none. */
export const PASSWORD_MISSING_CODE = "ADMIN_PASSWORD_MISSING";
/** The 401 of a wrong password at the login (plan 3.2) and, assumed, wherever a call asks for the password again: not a lost session. */
export const LOGIN_FAILED_CODE = "LOGIN_FAILED";
/** The 409 of an install whose version the feed does not offer (any more): `acceptFeed` in the server's update channel. */
export const UPDATE_REJECTED_CODE = "UPDATE_REJECTED";
/** How long a look at the run waits for the server. */
export const UPDATE_RUN_TIMEOUT_MS = 8_000;
const NETWORK_MESSAGE = "Der Server antwortet nicht. Läuft er noch, und ist die Adresse im Browser richtig?";

/** A refusal of the server (or none at all: status 0). `message` is German text for the user. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly retryAfterSeconds: number | null = null,
    readonly removed = false,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

type Fetch = typeof fetch;
type HeaderMap = Record<string, string>;

function retryAfter(res: Response): number | null {
  const seconds = Number(res.headers.get("retry-after"));
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

async function refusal(res: Response): Promise<ApiError> {
  let body: Partial<ErrorBody> | null = null;
  try {
    body = await res.json();
  } catch {
    // Not JSON (a proxy's page, an empty body): the status says what there is.
  }
  const { code, message, removed } = body?.error ?? {};
  return new ApiError(res.status, code ?? "HTTP", message ?? `Der Server antwortete mit ${res.status}.`, retryAfter(res), removed === true);
}

/** The JSON request every call goes through: the extra headers, the JSON body, the refusal as `ApiError`. 204 answers undefined. */
export type Requester = <T>(method: string, path: string, body?: unknown, headers?: HeaderMap, signal?: AbortSignal) => Promise<T>;

export function createRequester(headers: () => HeaderMap = () => ({}), fetchFn: Fetch = (...args) => fetch(...args)): Requester {
  return async <T>(method: string, path: string, body?: unknown, extra: HeaderMap = {}, signal?: AbortSignal): Promise<T> => {
    let res: Response;
    try {
      res = await fetchFn(path, {
        method,
        headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers(), ...extra },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal,
      });
    } catch {
      throw new ApiError(0, NETWORK_ERROR_CODE, NETWORK_MESSAGE);
    }
    if (!res.ok) throw await refusal(res);
    return (res.status === 204 ? undefined : await res.json()) as T;
  };
}

/** Progress of an upload: bytes sent so far of the file's size. */
export type UploadProgress = (sent: number, total: number) => void;

/**
 * A ZIP as the raw body. `fetch` reports no upload progress, a backup can be several gigabytes: this goes through
 * XMLHttpRequest. A request that fails without an answer is the server closing the connection before it read the
 * body (a refused upload, too little room); the caller finds out why.
 */
export function uploadZip(path: string, file: Blob, headers: HeaderMap, onProgress: UploadProgress): Promise<{ name: string }> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", path);
    request.setRequestHeader("content-type", "application/zip");
    for (const [name, value] of Object.entries(headers)) request.setRequestHeader(name, value);
    request.upload.onprogress = (event) => onProgress(event.loaded, event.total);
    request.onerror = () => reject(new ApiError(0, NETWORK_ERROR_CODE, NETWORK_MESSAGE));
    request.onload = () => {
      let body: (Partial<ErrorBody> & { name?: string }) | null = null;
      try {
        body = JSON.parse(request.responseText);
      } catch {
        // See `refusal`.
      }
      if (request.status >= 200 && request.status < 300 && typeof body?.name === "string") return resolve({ name: body.name });
      const { code, message, removed } = body?.error ?? {};
      reject(new ApiError(request.status, code ?? "HTTP", message ?? `Der Server antwortete mit ${request.status}.`, null, removed === true));
    };
    request.send(file);
  });
}

const encode = encodeURIComponent;

/** The setup page's calls (plan 3.6), authorised by the session key the link's token was exchanged for. */
export function createSetupApi(session: () => string | null, fetchFn?: Fetch) {
  const sessionHeaders = (): HeaderMap => {
    const key = session();
    return key ? { [SETUP_SESSION_HEADER]: key } : {};
  };
  const request = createRequester(sessionHeaders, fetchFn);
  // The token buys a session: a key left over from an earlier visit has no place in that call.
  const anonymous = createRequester(() => ({}), fetchFn);
  return {
    exchangeToken: (token: string) => anonymous<SetupSession>("POST", "/api/setup/session", {}, { [SETUP_TOKEN_HEADER]: token }),
    info: () => request<SetupInfo>("GET", "/api/setup"),
    setPassword: (password: string) => request<void>("PUT", "/api/setup/password", { password }),
    change: (change: { name?: string; address?: string }) => request<SetupInfo>("PUT", "/api/setup", change),
    upload: (file: Blob, onProgress: UploadProgress) => uploadZip("/api/setup/backup", file, sessionHeaders(), onProgress),
    restore: (name: string, password: string | null) => request<RestoreReport>("POST", "/api/setup/restore", { name, password }),
    setUpdateCheck: (check: boolean) => request<SetupInfo>("PUT", "/api/setup/updates", { check }),
    issueCode: (role: Role) => request<IssuedCode>("POST", "/api/setup/codes", { role }),
    finish: () => request<SetupInfo>("POST", "/api/setup/done", {}),
  };
}

export type SetupApi = ReturnType<typeof createSetupApi>;

/**
 * The administration's calls (plan 3.2). The cookie goes along by itself; every call carries the CSRF token the last
 * `state` gave, the login the fixed value. A 401 that is no wrong password means the session is gone: `onSignedOut`
 * takes the page there.
 */
export function createAdminApi(csrf: () => string | null, onSignedOut: () => void, fetchFn?: Fetch) {
  const csrfHeaders = (): HeaderMap => (csrf() ? { [CSRF_HEADER]: csrf()! } : {});
  const request = createRequester(csrfHeaders, fetchFn);
  const signOutOnLostSession = (e: unknown) => {
    if (e instanceof ApiError && e.status === 401 && e.code !== LOGIN_FAILED_CODE) onSignedOut();
  };
  const guarded: Requester = async (method, path, body, headers, signal) => {
    try {
      return await request(method, path, body, headers, signal);
    } catch (e) {
      signOutOnLostSession(e);
      throw e;
    }
  };
  return {
    state: () => request<AdminState>("GET", "/api/admin/state"),
    login: (password: string) => request<void>("POST", "/api/admin/login", { password }, { [CSRF_HEADER]: LOGIN_CSRF_VALUE }),
    logout: () => guarded<void>("POST", "/api/admin/logout", {}),
    revokeSessions: () => guarded<void>("POST", "/api/admin/sessions/revoke", {}),
    changePassword: (current: string, next: string) => guarded<void>("PUT", "/api/admin/password", { current, next }),
    overview: () => guarded<Overview>("GET", "/api/admin/overview"),
    devices: async (): Promise<DeviceInfo[]> => (await guarded<DevicesAnswer>("GET", "/api/admin/devices")).devices,
    renameDevice: (id: string, name: string) => guarded<{ device: DeviceInfo }>("PATCH", `/api/admin/devices/${encode(id)}`, { name }),
    lockDevice: (id: string) => guarded<{ device: DeviceInfo }>("POST", `/api/admin/devices/${encode(id)}/lock`, {}),
    unlockDevice: (id: string) => guarded<{ device: DeviceInfo }>("POST", `/api/admin/devices/${encode(id)}/unlock`, {}),
    removeDevice: (id: string) => guarded<void>("DELETE", `/api/admin/devices/${encode(id)}`),
    issueCode: (role: Role) => guarded<IssuedCode>("POST", "/api/admin/codes", { role }),
    setup: () => guarded<SetupDescription>("GET", "/api/admin/setup"),
    changeSetup: (change: { name?: string; address?: string }) => guarded<SetupDescription>("PUT", "/api/admin/setup", change),
    backups: async (): Promise<BackupInfo[]> => (await guarded<BackupsAnswer>("GET", "/api/admin/backups")).backups,
    createBackup: async (): Promise<BackupInfo> => (await guarded<{ backup: BackupInfo }>("POST", "/api/admin/backups", {})).backup,
    /** A plain link: the browser downloads it with the session cookie, no script holds the file. */
    downloadHref: (name: string) => `/api/admin/backups/${encode(name)}/download`,
    uploadBackup: async (file: Blob, onProgress: UploadProgress) => {
      try {
        return await uploadZip("/api/admin/backups/upload", file, csrfHeaders(), onProgress);
      } catch (e) {
        signOutOnLostSession(e);
        throw e;
      }
    },
    restore: (restore: { name: string; password: string | null; adminPassword: string }) => guarded<RestoreReport>("POST", "/api/admin/restore", restore),
    updates: () => guarded<UpdateStatus>("GET", "/api/admin/updates"),
    changeUpdateSettings: (change: { check?: boolean; channel?: UpdateChannel }) => guarded<UpdateStatus>("PUT", "/api/admin/updates/settings", change),
    checkUpdates: () => guarded<UpdateStatus>("POST", "/api/admin/updates/check", {}),
    /** Looked at again and again while a run is going, over a server that is being replaced: an answer that does not come in time counts as none. */
    updateRun: () => guarded<UpdateRunSummary>("GET", "/api/admin/updates/run", undefined, undefined, AbortSignal.timeout(UPDATE_RUN_TIMEOUT_MS)),
    /** Asks the updater for the update; `adminPassword` is asked for again, as at the restore. */
    installUpdate: (request: { version: string; adminPassword: string; confirmFailed?: boolean }) => guarded<InstallAccepted>("POST", "/api/admin/updates/install", request),
    events: async (limit: number): Promise<EventRow[]> => (await guarded<EventsAnswer>("GET", `/api/admin/events?limit=${limit}`)).events,
  };
}

export type AdminApi = ReturnType<typeof createAdminApi>;
