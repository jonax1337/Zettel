import { request, type ClientRequest, type IncomingHttpHeaders } from "node:http";
import { expect } from "vitest";
import { CSRF_HEADER, LOGIN_CSRF_VALUE } from "../admin-web/csrf";
import { SESSION_COOKIE } from "../admin-web/sessions";
import { LOOPBACK, type RunningServer } from "../server";

/** The public address the proxy of the tests stands for; the browser's Origin has to be this. */
export const PUBLIC_URL = "https://zettel.example.test";
/** An address of the own network, the default of the tests; every test that counts failures takes one of its own. */
export const HOME = "192.168.1.20";

/** A signed-in browser: what it sends along. */
export type Session = { id: string; csrf: string; address: string };

export type Answer = { status: number; headers: IncomingHttpHeaders; bytes: Buffer; text: string; body: Record<string, any> };

export type CallOptions = {
  body?: unknown;
  /** The body as it is, with `contentType`. */
  raw?: Buffer | string;
  contentType?: string | null;
  /** The address the proxy names in X-Forwarded-For (the session's own, else `HOME`); none for `null`. */
  from?: string | null;
  session?: Session | null;
  /** The cookie id to send without a session behind it. */
  cookie?: string;
  /** The CSRF header: the session's token by default, the fixed value for the login, none for `null`. */
  csrf?: string | null;
  /** The Origin header: the public address by default, none for `null`. */
  origin?: string | null;
  headers?: Record<string, string>;
};

/** What a browser does against a test server behind a proxy: cookie, CSRF header, Origin, and the client address the proxy puts in X-Forwarded-For. */
export function adminHttp(server: () => RunningServer) {
  function call(method: string, path: string, options: CallOptions = {}): Promise<Answer> {
    const { body, raw, session, cookie, origin = PUBLIC_URL, headers = {} } = options;
    // A session belongs to the address it was made for; the same browser keeps its address.
    const from = options.from === undefined ? (session?.address ?? HOME) : options.from;
    const payload = raw ?? (body === undefined ? undefined : JSON.stringify(body));
    const contentType = options.contentType === undefined ? (raw === undefined && payload !== undefined ? "application/json" : undefined) : options.contentType;
    const csrf = options.csrf === undefined ? (session ? session.csrf : path.endsWith("/login") ? LOGIN_CSRF_VALUE : null) : options.csrf;
    const sent: Record<string, string> = {
      ...(from === null ? {} : { "x-forwarded-for": from }),
      ...(origin === null ? {} : { origin }),
      ...(csrf === null ? {} : { [CSRF_HEADER]: csrf }),
      ...(session || cookie ? { cookie: `${SESSION_COOKIE}=${session?.id ?? cookie}` } : {}),
      ...(contentType ? { "content-type": contentType } : {}),
      ...(payload === undefined ? {} : { "content-length": String(Buffer.byteLength(payload)) }),
      ...headers,
    };
    return new Promise((resolve, reject) => {
      const req = request({ host: LOOPBACK, port: server().port, path, method, headers: sent }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const bytes = Buffer.concat(chunks);
          const text = bytes.toString("utf8");
          const isJson = String(res.headers["content-type"]).includes("json");
          resolve({ status: res.statusCode!, headers: res.headers, bytes, text, body: isJson && text !== "" ? JSON.parse(text) : {} });
        });
      });
      req.on("error", reject);
      req.end(payload);
    });
  }

  /** Starts an upload (headers only, the body is the caller's to send) and hands out the request and the pending answer, so that a refusal can be taken before any byte. */
  function begin(method: string, path: string, session: Session, headers: Record<string, string>): { req: ClientRequest; answer: Promise<Answer> } {
    let settle!: (answer: Answer) => void;
    const answer = new Promise<Answer>((resolve) => (settle = resolve));
    const req = request(
      {
        host: LOOPBACK,
        port: server().port,
        path,
        method,
        headers: { "x-forwarded-for": session.address, origin: PUBLIC_URL, [CSRF_HEADER]: session.csrf, cookie: `${SESSION_COOKIE}=${session.id}`, ...headers },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const bytes = Buffer.concat(chunks);
          const text = bytes.toString("utf8");
          settle({ status: res.statusCode!, headers: res.headers, bytes, text, body: String(res.headers["content-type"]).includes("json") && text !== "" ? JSON.parse(text) : {} });
        });
      },
    );
    req.on("error", () => {});
    req.flushHeaders();
    return { req, answer };
  }

  /** The session id a response set, or null when it set none or ended it. */
  const cookieOf = (answer: Answer): { id: string; header: string } | null => {
    const header = [answer.headers["set-cookie"] ?? []].flat().find((line) => line.startsWith(`${SESSION_COOKIE}=`));
    const id = header?.slice(SESSION_COOKIE.length + 1).split(";")[0];
    return header ? { id: id ?? "", header } : null;
  };

  /** Logs in and asks for the CSRF token, as the page does. */
  async function login(password: string, from = HOME): Promise<Session> {
    const answer = await call("POST", "/api/admin/login", { body: { password }, from });
    expect(answer.status, answer.text).toBe(204);
    const id = cookieOf(answer)!.id;
    const state = await call("GET", "/api/admin/state", { cookie: id, from });
    expect(state.body).toMatchObject({ passwordSet: true, signedIn: true });
    return { id, csrf: state.body.csrf, address: from };
  }

  return { call, begin, cookieOf, login };
}
