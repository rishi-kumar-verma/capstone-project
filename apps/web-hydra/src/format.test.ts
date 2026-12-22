import { describe, expect, it } from "vitest";
import { formatDollarsAndCents, formatFee, formatPercent, percentToBps } from "./format";

describe("commission formats", () => {
  it("writes basis points as a percentage without trailing zeros", () => {
    expect(formatPercent(7000)).toBe("70%");
    expect(formatPercent(325)).toBe("3.25%");
    expect(formatPercent(1)).toBe("0.01%");
  });

  it("reads what the user typed as whole basis points", () => {
    expect(percentToBps("3")).toBe(300);
    expect(percentToBps("3.25")).toBe(325);
    expect(percentToBps(" 0.01 ")).toBe(1);
    expect(percentToBps("3.255")).toBeUndefined();
    expect(percentToBps("3.25")).toBe(325);
    expect(percentToBps("abc")).toBeUndefined();
    expect(percentToBps("")).toBeUndefined();
    expect(percentToBps("-1")).toBeUndefined();
  });

  it("writes a fee with cents only when it has them", () => {
    expect(formatFee(395)).toBe("$395");
    expect(formatFee(0)).toBe("$0");
    expect(formatFee(395.5)).toBe("$395.50");
    expect(formatFee(1234.05)).toBe("$1,234.05");
  });

  it("writes money with cents", () => {
    expect(formatDollarsAndCents(15000)).toBe("$15,000.00");
  });
});
