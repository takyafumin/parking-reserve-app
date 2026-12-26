import { describe, expect, it } from "vitest";
import { ADMIN, setup } from "./helpers";

const apply = (date = "2027-01-20", spaceId = "1") => ({ date, spaceId });

describe("予約", () => {
  it("同じ区画・同じ日への同時申請は、1件だけ成功する", async () => {
    const t = await setup();
    const { alice, bob } = await t.seed();
    const [first, second] = [t.instance().app, t.instance().app];
    const responses = await Promise.all([
      t.form("/reservations", apply(), alice, first),
      t.form("/reservations", apply(), bob, second),
    ]);
    expect(responses.map((r) => r.status).sort()).toEqual([303, 409]);
    expect(t.storage.conflicts).toBeGreaterThan(0);
    expect(await t.reservations()).toHaveLength(1);
  });

  it("同じ入居者の同じ申請が同時に届いても、成功と通知は1件分", async () => {
    const t = await setup();
    const { alice } = await t.seed();
    const responses = await Promise.all(
      [t.instance().app, t.instance().app].map((app) =>
        t.form("/reservations", apply(), alice, app),
      ),
    );
    expect(responses.map((r) => r.status).sort()).toEqual([303, 409]);
    expect(t.sent).toHaveLength(1);
  });

  it("別の区画への同時申請は、両方残る", async () => {
    const t = await setup();
    const { alice, bob } = await t.seed();
    await Promise.all([
      t.form("/reservations", apply("2027-01-20", "1"), alice, t.instance().app),
      t.form("/reservations", apply("2027-01-20", "2"), bob, t.instance().app),
    ]);
    expect(await t.reservations()).toHaveLength(2);
  });

  it("当日から2か月先まで、空き区画だけ申請できる", async () => {
    const t = await setup();
    const { alice } = await t.seed();
    expect((await t.form("/reservations", apply("2027-01-09"), alice)).status).toBe(400);
    expect((await t.form("/reservations", apply("2027-03-11"), alice)).status).toBe(400);
    expect((await t.form("/reservations", apply("2027-01-20", "3"), alice)).status).toBe(409);
    expect((await t.form("/reservations", apply("2027-01-10"), alice)).status).toBe(303);
    expect((await t.form("/reservations", apply("2027-03-10"), alice)).status).toBe(303);
  });

  it("取消・却下した枠は、もう一度申請できる", async () => {
    const t = await setup();
    const { admin, alice, bob } = await t.seed();
    await t.form("/reservations", apply(), alice);
    await t.form("/admin/reservations/1/reject", {}, admin);
    await t.form("/reservations", apply(), bob);
    await t.form("/reservations/2/cancel", {}, bob);
    expect((await t.form("/reservations", apply(), alice)).status).toBe(303);
  });

  it("入居者は他人の予約を閲覧・変更できない", async () => {
    const t = await setup();
    const { alice, bob } = await t.seed();
    await t.form("/reservations", { ...apply(), carNumber: "品川 500 あ 12-34" }, alice);
    for (const path of ["/reservations", "/availability?date=2027-01-20"]) {
      const html = await (await t.get(path, bob)).text();
      expect(html).not.toContain("品川");
      expect(html).not.toContain("alice");
    }
    expect((await t.form("/reservations/1/cancel", {}, bob)).status).toBe(404);
    expect((await t.form("/admin/reservations/1/approve", {}, bob)).status).toBe(403);
    expect((await t.get("/admin/reservations", bob)).status).toBe(403);
    expect((await t.get("/reports", bob)).status).toBe(403);
    expect((await t.get("/reports.csv", bob)).status).toBe(403);
    expect((await t.reservations())[0]?.status).toBe("pending");
  });

  it("オーナーは何も変更できない", async () => {
    const t = await setup();
    const { alice, owner } = await t.seed();
    await t.form("/reservations", apply(), alice);
    const puts = t.storage.puts;
    const user = { email: "x@example.com", name: "x", room: "1", role: "admin" };
    for (const [path, body] of [
      ["/reservations", apply("2027-01-21")],
      ["/reservations/1/cancel", {}],
      ["/admin/reservations/1/approve", {}],
      ["/admin/reservations/1/reject", {}],
      ["/admin/spaces/1", { contracted: "1" }],
      ["/admin/users", user],
      ["/admin/users/4", user],
    ] as const) {
      expect((await t.form(path, body, owner)).status, path).toBe(403);
    }
    expect(t.storage.puts).toBe(puts);
  });

  it("入居者が承認済みを取り消せるのは前日まで (日本時間)。管理者はいつでも", async () => {
    const t = await setup();
    const { admin, alice } = await t.seed();
    await t.form("/reservations", apply("2027-01-11"), alice);
    await t.form("/admin/reservations/1/approve", {}, admin);
    t.clock.now = new Date("2027-01-10T15:00:00Z"); // 日本時間 1/11 0:00
    expect((await t.form("/reservations/1/cancel", {}, alice)).status).toBe(409);
    expect((await t.form("/reservations/1/cancel", {}, admin)).status).toBe(303);
  });

  it("承認・却下できるのは申請中だけ。履歴に操作者を残す", async () => {
    const t = await setup();
    const { admin, alice } = await t.seed();
    await t.form("/reservations", apply(), alice);
    await t.form("/admin/reservations/1/approve", {}, admin);
    expect((await t.form("/admin/reservations/1/reject", {}, admin)).status).toBe(409);
    const events = await t.store.read((db) =>
      db.prepare("SELECT from_status, to_status, actor_id, at FROM reservation_events").all(),
    );
    expect(events).toMatchObject([
      { from_status: null, to_status: "pending", actor_id: 2 },
      { from_status: "pending", to_status: "approved", actor_id: 1 },
    ]);
  });

  it("予約が残る区画を期間契約ありにするときは、確認を挟む", async () => {
    const t = await setup();
    const { admin, alice } = await t.seed();
    await t.form("/reservations", apply(), alice);
    const warning = await t.form("/admin/spaces/1", { contracted: "1" }, admin);
    expect(await warning.text()).toContain("2027-01-20");
    const contracted = () =>
      t.store.read((db) => db.prepare("SELECT contracted FROM spaces WHERE id = 1").get());
    expect((await contracted())?.contracted).toBe(0);
    await t.form("/admin/spaces/1", { contracted: "1", confirm: "1" }, admin);
    expect((await contracted())?.contracted).toBe(1);
  });

  it("確認の判定の後に申請が入った場合も、黙って期間契約ありにしない", async () => {
    const t = await setup();
    const { admin, alice } = await t.seed();
    const other = t.instance().app;
    // 切り替えの最初の読み取りの直後に、別インスタンスで申請が入る
    const get = t.storage.get.bind(t.storage);
    let reads = 0;
    t.storage.get = async (etag) => {
      // 1回目は認証、2回目は予約の確認
      if (++reads === 3) await t.form("/reservations", apply(), alice, other);
      return get(etag);
    };
    const response = await t.form("/admin/spaces/1", { contracted: "1" }, admin);
    expect(response.status).toBe(409);
    expect(await t.reservations()).toHaveLength(1);
  });

  it("確認画面の表示後に申請が増えた場合は、もう一度確認させる", async () => {
    const t = await setup();
    const { admin, alice, bob } = await t.seed();
    await t.form("/reservations", apply(), alice);
    const contracted = () =>
      t.store.read((db) => db.prepare("SELECT contracted FROM spaces WHERE id = 1").get());
    /** 確認画面を開き、そのフォームが送る confirm の値を返す。 */
    const openWarning = async () => {
      const html = await (await t.form("/admin/spaces/1", { contracted: "1" }, admin)).text();
      return html.match(/name="confirm" value="([^"]*)"/)?.[1] ?? "";
    };
    const submit = (confirm: string) =>
      t.form("/admin/spaces/1", { contracted: "1", confirm }, admin);

    const first = await openWarning();
    await t.form("/reservations", apply("2027-01-21"), bob);
    expect((await submit(first)).status).toBe(409);
    expect((await contracted())?.contracted).toBe(0);

    // 開き直すと両方の予約を確認でき、切り替えられる
    expect((await submit(await openWarning())).status).toBe(303);
    expect((await contracted())?.contracted).toBe(1);
  });

  it("通知の宛先", async () => {
    const t = await setup();
    const { admin, alice } = await t.seed();
    const recipients = () => t.sent.splice(0).map((m) => m.to);
    await t.form("/reservations", apply(), alice);
    expect(recipients()).toEqual([ADMIN]);
    await t.form("/admin/reservations/1/approve", {}, admin);
    expect(recipients()).toEqual(["alice@example.com"]);
    await t.form("/reservations/1/cancel", {}, alice);
    expect(recipients()).toEqual([ADMIN]);
    await t.form("/reservations", apply(), alice);
    recipients();
    await t.form("/reservations/2/cancel", {}, admin);
    expect(recipients()).toEqual(["alice@example.com"]);
  });

  it("送信に失敗しても予約は有効で、画面に表示する", async () => {
    const t = await setup();
    const { alice } = await t.seed();
    t.mail.fail = true;
    const response = await t.form("/reservations", apply(), alice);
    const location = response.headers.get("location") ?? "";
    expect(location).toContain("mail=failed");
    expect(await (await t.get(location, alice)).text()).toContain("メールを送信できませんでした");
    expect(await t.reservations()).toHaveLength(1);
  });

  it("保存に失敗したら通知しない", async () => {
    const t = await setup();
    const { alice } = await t.seed();
    t.storage.failNextPut = "before";
    expect((await t.form("/reservations", apply(), alice)).status).toBe(500);
    expect(t.sent).toHaveLength(0);
    expect(await t.reservations()).toHaveLength(0);
  });

  it("入力した内容はHTMLとして解釈されない", async () => {
    const t = await setup();
    const { alice } = await t.seed();
    await t.form("/reservations", { ...apply(), carNumber: "<script>x</script>" }, alice);
    const html = await (await t.get("/reservations", alice)).text();
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });
});
