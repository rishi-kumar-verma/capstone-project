import type { IncomingMessage } from "node:http";

/** A request body over the limit. Koa answers its status, and its message because it is exposed. */
export class BodyTooLargeError extends Error {
  readonly status = 413;
  readonly expose = true;
  constructor(readonly maxBytes: number) {
    super(`The request body is larger than ${maxBytes} bytes`);
    this.name = "BodyTooLargeError";
  }
}

/**
 * Reads a request's body into memory, up to maxBytes. A larger declared Content-Length is refused before
 * anything is read; a body without one is refused as soon as it passes the limit. The rest is read and
 * thrown away, so that the client can finish sending and then read the answer.
 */
export function readBody(req: IncomingMessage, maxBytes = Number.POSITIVE_INFINITY): Promise<Buffer> {
  if (Number(req.headers["content-length"] ?? 0) > maxBytes) return Promise.reject(new BodyTooLargeError(maxBytes));
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const onData = (chunk: Buffer) => {
      size += chunk.length;
      if (size <= maxBytes) {
        chunks.push(chunk);
        return;
      }
      req.off("data", onData);
      req.resume();
      reject(new BodyTooLargeError(maxBytes));
    };
    req.on("data", onData);
    req.once("end", () => resolve(Buffer.concat(chunks)));
    req.once("error", reject);
  });
}
