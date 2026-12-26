import { describe, expect, it } from "vitest";
import { listApprovedByMonth } from "../src/repo/reservations";
import { summarize, toCsv } from "../src/routes/reports";
import { setup } from "./helpers";

describe("集計", () => {
  it("利用日の月の承認済み件数 × 500円になる", async () => {
    const t = await setup();
    const { admin, alice, bob, owner } = await t.seed();
    const applications = [
      [alice, "2027-01-20", "1"], // 1: 承認
      [alice, "2027-01-21", "1"], // 2: 承認
      [bob, "2027-01-20", "2"], // 3: 承認後に取消
      [bob, "2027-01-22", "1"], // 4: 申請中
      [bob, "2027-01-23", "1"], // 5: 却下
      [bob, "2027-02-01", "1"], // 6: 翌月の承認
    ] as const;
    for (const [cookie, date, spaceId] of applications) {
      await t.form("/reservations", { date, spaceId }, cookie);
    }
    for (const id of [1, 2, 3, 6]) await t.form(`/admin/reservations/${id}/approve`, {}, admin);
    await t.form("/admin/reservations/5/reject", {}, admin);
    await t.form("/reservations/3/cancel", {}, admin);

    const report = summarize(await t.store.read((db) => listApprovedByMonth(db, "2027-01")));
    expect(report).toMatchObject({ count: 2, total: 1000 });
    expect(report.residents).toMatchObject([{ name: "alice", amount: 1000 }]);

    const html = await (await t.get("/reports?month=2027-01", owner)).text();
    expect(html).toContain("2件 / 合計 1,000円");

    const csv = await t.get("/reports.csv?month=2027-01", owner);
    expect(csv.headers.get("content-type")).toContain("text/csv");
    const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(await csv.arrayBuffer());
    expect(text.startsWith('\uFEFF"利用日"')).toBe(true);
    expect(text).toContain('"合計","","","2件","1000"');
  });

  it("CSVの値は数式にならないようにして引用する", () => {
    const base = {
      id: 1,
      userId: 1,
      spaceId: 1,
      date: "2027-01-20",
      startTime: null,
      endTime: null,
      carNumber: null,
      status: "approved" as const,
      email: "a@example.com",
    };
    const csv = toCsv([{ ...base, room: '1"01', name: "=1+1" }]);
    expect(csv).toContain(`"1""01","'=1+1"`);
  });
});
