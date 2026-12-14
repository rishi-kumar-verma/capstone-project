import { describe, expect, it } from "@jest/globals";
import { ROOT_CONTEXT, trace } from "@opentelemetry/api";
import { currentTraceId } from "./log.js";

describe("currentTraceId", () => {
  it("is undefined outside a span", () => {
    expect(currentTraceId()).toBeUndefined();
  });

  it("reads the span in the given context", () => {
    const span = trace.wrapSpanContext({ traceId: "0af7651916cd43dd8448eb211c80319c", spanId: "b7ad6b7169203331", traceFlags: 1 });
    expect(currentTraceId(trace.setSpan(ROOT_CONTEXT, span))).toBe("0af7651916cd43dd8448eb211c80319c");
  });
});
