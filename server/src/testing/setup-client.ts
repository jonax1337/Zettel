import { request, type ClientRequest, type IncomingHttpHeaders } from "node:http";
import { expect } from "vitest";
import { LOOPBACK, type RunningServer } from "../server";

export const LINK_PREFIX = "Einrichtung im Browser: ";
export const SETUP_TEST_PASSWORD = "ein langes Passwort für Tests";

export type Answer = { status: number; headers: IncomingHttpHeaders; body: Record<string, any> };
export type Pending = { req: ClientRequest; answer: Promise<Answer> };

/** What the setup page does against a test server behind a proxy (plain HTTP on the loopback address): the exchange of the link's token, JSON calls and uploads. */
export function setupClient(server: () => RunningServer, logged: () => string[]) {
  let sessionKey = "";

  /** A request whose body the caller writes; the headers go out at once, so that an answer that needs no body can come. */
  function begin(method: string, path: string, headers: Record<string, string>): Pending {
    let req!: ClientRequest;
    const answer = new Promise<Answer>((resolve, reject) => {
      req = request({ host: LOOPBACK, port: server().port, path, method, headers }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          resolve({ status: res.statusCode!, headers: res.headers, body: String(res.headers["content-type"]).includes("json") ? JSON.parse(text) : {} });
        });
      });
      req.on("error", reject);
    });
    // A caller that breaks the request off on purpose does not wait for its answer.
    answer.catch(() => undefined);
    req.flushHeaders();
    return { req, answer };
  }

  const inSession = (headers: Record<string, string>) => ({ ...(sessionKey ? { "x-zettel-setup-session": sessionKey } : {}), ...headers });

  function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Answer> {
    const text = body === undefined ? undefined : JSON.stringify(body);
    const { req, answer } = begin(method, path, inSession({ ...(text === undefined ? {} : { "content-type": "application/json", "content-length": String(Buffer.byteLength(text)) }), ...headers }));
    req.end(text);
    return answer;
  }

  /** An upload to the backup route; the caller writes its body (or leaves it). */
  const beginUpload = (headers: Record<string, string>): Pending => begin("POST", "/api/setup/backup", inSession({ "content-type": "application/zip", ...headers }));

  /** A whole body in one go. */
  function upload(body: Buffer): Promise<Answer> {
    const { req, answer } = beginUpload({ "content-length": String(body.length) });
    req.end(body);
    return answer;
  }

  async function openSession(): Promise<void> {
    const token = /#token=([\w-]+)$/.exec(logged().filter((line) => line.startsWith(LINK_PREFIX)).at(-1)!)![1];
    const { req, answer } = begin("POST", "/api/setup/session", { "content-type": "application/json", "content-length": "2", "x-zettel-setup": token });
    req.end("{}");
    const reply = await answer;
    expect(reply.status).toBe(201);
    sessionKey = reply.body.sessionKey;
    expect((await setPassword()).status).toBe(204);
  }

  /** The first step of the page: the password of the administration, with which the rest of the setup opens. */
  async function setPassword(password = SETUP_TEST_PASSWORD): Promise<Answer> {
    return call("PUT", "/api/setup/password", { password });
  }

  return { call, begin, beginUpload, upload, openSession, setPassword, sessionKey: () => sessionKey };
}
