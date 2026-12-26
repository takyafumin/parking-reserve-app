import { describe, expect, it } from "vitest";
import { addMonths, isValidDate, isValidMonth, todayJst } from "../src/date";

describe("date", () => {
  it("日本時間で日付が変わる", () => {
    expect(todayJst(new Date("2026-01-31T14:59:59Z"))).toBe("2026-01-31");
    expect(todayJst(new Date("2026-01-31T15:00:00Z"))).toBe("2026-02-01");
  });

  it("存在しない日付を拒否する", () => {
    expect(isValidDate("2028-02-29")).toBe(true);
    expect(isValidDate("2027-02-29")).toBe(false);
    expect(isValidDate("2027-13-01")).toBe(false);
    expect(isValidDate("2027-1-1")).toBe(false);
    expect(isValidMonth("2027-12")).toBe(true);
    expect(isValidMonth("2027-13")).toBe(false);
  });

  it("2か月後は月末に丸める", () => {
    expect(addMonths("2026-12-31", 2)).toBe("2027-02-28");
    expect(addMonths("2026-11-15", 2)).toBe("2027-01-15");
  });
});
