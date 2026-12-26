import { describe, expect, it } from "vitest";
import { findUserByEmail, type Role, updateUser } from "../src/repo/users";
import { setup } from "./helpers";

type Fixture = Awaited<ReturnType<typeof setup>>;

/** 認証を通った後、書き込みの前に、別のインスタンスで利用者が変更された状況を作る。 */
function changedBeforeWrite(t: Fixture, email: string, change: { role?: Role; active?: boolean }) {
  const { app, store } = t.instance();
  const write = store.write;
  store.write = async (operation) => {
    await t.store.write((db) => {
      const user = findUserByEmail(db, email);
      if (!user) throw new Error("利用者がいません");
      updateUser(db, 0, user.id, { ...user, active: true, ...change });
    });
    return write(operation);
  };
  return app;
}

const application = { date: "2027-01-20", spaceId: "1" };
const ADMIN = "admin@example.com";

describe("認証後の利用停止・役割変更", () => {
  it("利用停止された入居者の申請は保存しない", async () => {
    const t = await setup();
    const { alice } = await t.seed();
    const app = changedBeforeWrite(t, "alice@example.com", { active: false });
    expect((await t.form("/reservations", application, alice, app)).status).toBe(401);
    expect(await t.reservations()).toHaveLength(0);
  });

  it("役割が変わった入居者の申請と取消は保存しない", async () => {
    const t = await setup();
    const { alice } = await t.seed();
    await t.form("/reservations", application, alice);
    const app = changedBeforeWrite(t, "alice@example.com", { role: "owner" });
    const second = { ...application, spaceId: "2" };
    expect((await t.form("/reservations", second, alice, app)).status).toBe(403);
    expect((await t.form("/reservations/1/cancel", {}, alice, app)).status).toBe(403);
    expect(await t.reservations()).toMatchObject([{ status: "pending" }]);
  });

  it("管理者でなくなった利用者の操作は保存しない", async () => {
    const t = await setup();
    const { admin, alice } = await t.seed();
    await t.form("/reservations", application, alice);
    const app = changedBeforeWrite(t, ADMIN, { role: "resident" });
    const added = { email: "eve@example.com", name: "eve", room: "102", role: "admin" };
    for (const [path, body] of [
      ["/admin/reservations/1/approve", {}],
      ["/admin/reservations/1/reject", {}],
      ["/admin/spaces/3", { contracted: "0" }],
      ["/admin/users", added],
      ["/admin/users/2", { ...added, active: "1" }],
    ] as const) {
      expect((await t.form(path, body, admin, app)).status, path).toBe(403);
    }
    const data = await t.store.read((db) => ({
      eve: findUserByEmail(db, added.email),
      alice: findUserByEmail(db, "alice@example.com"),
      space: db.prepare("SELECT contracted FROM spaces WHERE id = 3").get(),
    }));
    expect(data.eve).toBeUndefined();
    expect(data.alice?.role).toBe("resident");
    expect(data.space?.contracted).toBe(1);
    expect(await t.reservations()).toMatchObject([{ status: "pending" }]);
  });
});
