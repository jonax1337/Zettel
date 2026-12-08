import type { IncomingMessage } from "node:http";
import { checkContentType } from "./admin-web/csrf";
import { error, HttpError } from "./reply";

/**
 * Largest JSON body the server reads; uploads get their own limit (3.5). An operation with a
 * description of 2000 characters takes up to 12 000 bytes as JSON (\u escapes take six).
 */
export const MAX_BODY_BYTES = 16 * 1024;

/**
 * The body, at most `limit` bytes. Past the limit it stops reading (pauses, so that the 413 still
 * goes out; `connection: close` then ends the connection) instead of destroying the request.
 */
function readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  const tooLarge = () => new HttpError(error(413, "PAYLOAD_TOO_LARGE", "Die Anfrage ist zu groß.", { connection: "close" }));
  if (Number(req.headers["content-length"] ?? 0) > limit) {
    req.pause();
    return Promise.reject(tooLarge());
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const onData = (chunk: Buffer) => {
      size += chunk.length;
      if (size <= limit) {
        chunks.push(chunk);
        return;
      }
      req.off("data", onData);
      req.pause();
      reject(tooLarge());
    };
    req.on("data", onData);
    req.once("end", () => resolve(Buffer.concat(chunks)));
    req.once("error", reject);
  });
}

/** Reads a JSON object of at most `limit` bytes. */
export async function readJson(req: IncomingMessage, limit = MAX_BODY_BYTES): Promise<Record<string, unknown>> {
  // The one check of the JSON content type, the same the administration's gate makes before a handler is reached.
  if (checkContentType(req.headers, "json") !== null) {
    throw new HttpError(error(415, "UNSUPPORTED_MEDIA_TYPE", "Erwartet wird JSON."));
  }
  const body = await readBody(req, limit);
  let value: unknown;
  try {
    value = JSON.parse(body.toString("utf8"));
  } catch {
    value = null;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpError(error(400, "BAD_REQUEST", "Erwartet wird ein JSON-Objekt."));
  }
  return value as Record<string, unknown>;
}
