import type { Middleware } from "koa";
import type { z } from "zod";
import { toFieldErrors } from "@brokerflow/api-contracts";
import { common } from "@brokerflow/contracts";
import { ThriftCallError, type Logger } from "@brokerflow/observability";

export interface FieldErrorDto {
  field: string;
  message: string;
}

/** An error with a deliberate HTTP status and a message safe to show callers. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields?: FieldErrorDto[],
  ) {
    super(message);
  }
}

interface ErrorBody {
  code: string;
  message: string;
  fields?: FieldErrorDto[];
}

const CODES: Record<number, string> = { 400: "bad_request", 401: "unauthorized", 403: "forbidden", 404: "not_found" };

export function toErrorResponse(err: unknown): { status: number; body: ErrorBody } {
  if (err instanceof ApiError) {
    return { status: err.status, body: { code: err.code, message: err.message, fields: err.fields } };
  }
  if (err instanceof common.NotFound) return { status: 404, body: { code: "not_found", message: err.message } };
  if (err instanceof common.Conflict) return { status: 409, body: { code: "conflict", message: err.message } };
  if (err instanceof common.ValidationError) {
    // Services report "parties[1].name"; the API uses dotted paths everywhere ("parties.1.name").
    const fields = (err.fields ?? []).map((f) => ({ field: f.field.replace(/\[(\d+)\]/g, ".$1"), message: f.message }));
    return { status: 400, body: { code: "validation_failed", message: err.message, fields } };
  }
  if (err instanceof common.Unavailable) {
    return { status: 503, body: { code: "service_unavailable", message: `Can't reach ${err.dependency} right now. Try again.` } };
  }
  if (err instanceof ThriftCallError) {
    return { status: 503, body: { code: "service_unavailable", message: "A backing service is unavailable" } };
  }
  const httpErr = err as { status?: number; expose?: boolean; message?: string };
  if (httpErr?.expose && httpErr.status && httpErr.status < 500) {
    return {
      status: httpErr.status,
      body: { code: CODES[httpErr.status] ?? "bad_request", message: httpErr.message ?? "Bad request" },
    };
  }
  return { status: 500, body: { code: "internal_error", message: "Unexpected error" } };
}

/** Turns every error (and unmatched routes) into `{ error: {code, message, fields?}, requestId }`. */
export function errorMiddleware(logger?: Logger): Middleware {
  return async (ctx, next) => {
    try {
      await next();
      if (ctx.status === 404 && ctx.body === undefined) {
        throw new ApiError(404, "not_found", "Route not found");
      }
    } catch (err) {
      const { status, body } = toErrorResponse(err);
      if (status >= 500) {
        logger?.error({ request_id: ctx.state.requestId, err }, "request failed");
      }
      ctx.status = status;
      ctx.body = { error: body, requestId: ctx.state.requestId };
    }
  };
}

/** Parses input with a Zod schema, or throws 400 validation_failed with dotted field paths. */
export function parseOr400<S extends z.ZodType>(schema: S, input: unknown, message = "Request body is invalid"): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success) throw new ApiError(400, "validation_failed", message, toFieldErrors(result.error));
  return result.data;
}
