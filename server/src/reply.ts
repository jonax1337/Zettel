/** What a handler answers: status, JSON body and extra headers. */
export type Reply = { status: number; body: unknown; headers?: Record<string, string> };

export const error = (status: number, code: string, message: string, headers?: Record<string, string>): Reply => ({
  status,
  body: { error: { code, message } },
  headers,
});

/** A reply decided while reading the request (body too large, not JSON, a bad parameter). */
export class HttpError extends Error {
  constructor(readonly reply: Reply) {
    super(`HTTP ${reply.status}`);
  }
}
