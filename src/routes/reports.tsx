import { type Context, Hono } from "hono";
import { isValidMonth, todayJst } from "../date";
import { FEE_YEN, listApprovedByMonth, type Reservation } from "../repo/reservations";
import { Layout } from "../views/layout";
import { type AppEnv, allow, type Deps } from "./context";

export function summarize(reservations: Reservation[]) {
  const groups = new Map<number, Reservation[]>();
  for (const reservation of reservations) {
    const group = groups.get(reservation.userId) ?? [];
    group.push(reservation);
    groups.set(reservation.userId, group);
  }
  return {
    residents: [...groups.values()].map((items) => ({
      name: items[0]?.name ?? "",
      room: items[0]?.room ?? "",
      amount: items.length * FEE_YEN,
      items,
    })),
    count: reservations.length,
    total: reservations.length * FEE_YEN,
  };
}

/** 表計算ソフトで数式として実行されないようにしてから引用する。 */
function csvCell(value: string | number): string {
  const text = String(value);
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function toCsv(reservations: Reservation[]): string {
  const rows = [
    ["利用日", "部屋番号", "氏名", "区画", "金額"],
    ...reservations.map((r) => [r.date, r.room, r.name, r.spaceId, FEE_YEN]),
    ["合計", "", "", `${reservations.length}件`, reservations.length * FEE_YEN],
  ];
  // Excel が UTF-8 と判定できるように BOM を付ける
  return `\uFEFF${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

export function reportRoutes({ store, now }: Deps) {
  const routes = new Hono<AppEnv>();
  const monthOf = (c: Context) => {
    const requested = c.req.query("month") ?? "";
    return isValidMonth(requested) ? requested : todayJst(now()).slice(0, 7);
  };

  routes.get("/reports", allow("admin", "owner"), async (c) => {
    const month = monthOf(c);
    const report = summarize(await store.read((db) => listApprovedByMonth(db, month)));
    return c.html(
      <Layout title="月ごとの集計" user={c.get("user")}>
        <form method="get" action="/reports">
          <label>
            月
            <input type="month" name="month" value={month} required />
          </label>
          <button type="submit" class="secondary">
            表示
          </button>
        </form>
        <h2>
          {month}: {report.count}件 / 合計 {report.total.toLocaleString("ja-JP")}円
        </h2>
        <p>
          <a href={`/reports.csv?month=${month}`}>CSVで出力</a>
        </p>
        {report.residents.map((resident) => (
          <section class="card">
            <strong>
              {resident.room} {resident.name}
            </strong>
            : {resident.items.length}件 / {resident.amount.toLocaleString("ja-JP")}円
            <ul>
              {resident.items.map((item) => (
                <li>
                  {item.date} {item.spaceId}番 {FEE_YEN}円
                </li>
              ))}
            </ul>
          </section>
        ))}
      </Layout>,
    );
  });

  routes.get("/reports.csv", allow("admin", "owner"), async (c) => {
    const month = monthOf(c);
    const csv = toCsv(await store.read((db) => listApprovedByMonth(db, month)));
    return c.body(csv, 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="parking-${month}.csv"`,
    });
  });

  return routes;
}
