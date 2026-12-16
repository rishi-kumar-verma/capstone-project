import thrift from "thrift";
import { common } from "@brokerflow/contracts";

export type ThriftFailureKind = "timeout" | "transport";

/** A call that never reached a reply: timed out, refused, or answered with a non-200 status. */
export class ThriftCallError extends Error {
  constructor(
    readonly kind: ThriftFailureKind,
    message: string,
  ) {
    super(message);
    this.name = "ThriftCallError";
  }
}

export interface CallOptions {
  timeoutMs?: number;
  requestId?: string;
  headers?: Record<string, string>;
}

/** Generated service module (e.g. TransactionService) whose `Client` we instantiate. */
export interface ServiceModule<TClient> {
  Client: new (...args: never[]) => TClient;
}

/**
 * Calls a Thrift service over HTTP. A fresh connection object per call carries per-request headers;
 * Node's global keep-alive agent still reuses sockets.
 */
export function callThrift<TClient, TResult>(
  service: ServiceModule<TClient>,
  url: string,
  call: (client: TClient) => Promise<TResult>,
  options: CallOptions = {},
): Promise<TResult> {
  const target = new URL(url);
  const headers: Record<string, string> = { ...options.headers };
  if (options.requestId) headers["X-Request-Id"] = options.requestId;

  const connection = thrift.createHttpConnection(target.hostname, Number(target.port || 80), {
    transport: thrift.TBufferedTransport,
    protocol: thrift.TBinaryProtocol,
    path: target.pathname,
    headers,
  });
  const client = thrift.createHttpClient(service as never, connection) as TClient;
  const timeoutMs = options.timeoutMs ?? 5000;

  return new Promise<TResult>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new ThriftCallError("timeout", `${target.host} did not answer within ${timeoutMs} ms`)),
      timeoutMs,
    );
    connection.on("error", (err: Error) => {
      clearTimeout(timer);
      reject(new ThriftCallError("transport", `${target.host}: ${err.message || err.name}`));
    });
    call(client).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/**
 * What a service answers when its call to another service fails (ADR-010), like the Go kit's DependencyError.
 * An exception the other service declared (NotFound, Conflict, ...) is passed on as it is. Anything else (a
 * timeout, a refused connection, the other service's internal error) becomes common.Unavailable.
 */
export function dependencyError(dependency: string, err: unknown): Error {
  const { TApplicationException, TException } = thrift.Thrift;
  if (err instanceof TException && !(err instanceof TApplicationException)) return err;
  return new common.Unavailable({ message: `${dependency} did not answer`, dependency });
}
