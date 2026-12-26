import { describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { ADMIN, ORIGIN, setup } from "./helpers";

describe("ログイン", () => {
  it("最初の管理者は設定値のアドレスで登録される", async () => {
    const t = await setup();
    const cookie = await t.login(ADMIN);
    expect((await t.get("/admin/users", cookie)).status).toBe(200);
  });

  it("未登録のアドレスには同じ画面を返し、何も送らず保存しない", async () => {
    const t = await setup();
    await t.addUser("alice@example.com");
    const registered = await t.form("/login", { email: "alice@example.com" });
    const puts = t.storage.puts;
    const unknown = await t.form("/login", { email: "nobody@example.com" });
    expect(await unknown.text()).toBe(await registered.text());
    expect(t.sent).toHaveLength(1);
    expect(t.storage.puts).toBe(puts);
  });

  it("リンクを開くだけでは消費せず、ボタンで1回だけログインできる", async () => {
    const t = await setup();
    await t.form("/login", { email: ADMIN });
    const token = t.lastToken();
    const opened = await t.get(`/login/verify?token=${token}`);
    expect(opened.headers.get("set-cookie")).toBeNull();
    const first = await t.form("/login/verify", { token });
    expect(first.status).toBe(303);
    expect(first.headers.get("set-cookie")).toMatch(/HttpOnly.*SameSite=Lax/);
    expect((await t.form("/login/verify", { token })).status).toBe(400);
  });

  it("リンクは15分で失効する", async () => {
    const t = await setup();
    await t.form("/login", { email: ADMIN });
    t.clock.now = new Date(t.clock.now.getTime() + 15 * 60 * 1000);
    expect((await t.form("/login/verify", { token: t.lastToken() })).status).toBe(400);
  });

  it("同じ宛先への送信は15分に3回まで", async () => {
    const t = await setup();
    for (let i = 0; i < 5; i++) await t.form("/login", { email: ADMIN });
    expect(t.sent).toHaveLength(3);
    t.clock.now = new Date(t.clock.now.getTime() + 15 * 60 * 1000 + 1);
    await t.form("/login", { email: ADMIN });
    expect(t.sent).toHaveLength(4);
  });

  it("ログイン状態は30日で切れる", async () => {
    const t = await setup();
    const cookie = await t.login(ADMIN);
    t.clock.now = new Date(t.clock.now.getTime() + 30 * 24 * 60 * 60 * 1000);
    expect((await t.get("/admin/users", cookie)).headers.get("location")).toBe("/login");
  });

  it("利用停止にすると即時に無効になる", async () => {
    const t = await setup();
    const { admin, alice } = await t.seed();
    await t.form(
      "/admin/users/2",
      { email: "alice@example.com", name: "alice", room: "101", role: "resident" },
      admin,
    );
    expect((await t.get("/reservations", alice)).headers.get("location")).toBe("/login");
    await t.form("/login", { email: "alice@example.com" });
    expect(t.sent).toHaveLength(0);
  });

  it("管理者は自分自身を利用停止にできない", async () => {
    const t = await setup();
    const admin = await t.login(ADMIN);
    const response = await t.form(
      "/admin/users/1",
      { email: ADMIN, name: "管理者", room: "-", role: "admin" },
      admin,
    );
    expect(response.status).toBe(409);
  });

  it("ログアウトするとCookieを持っていても入れない", async () => {
    const t = await setup();
    const cookie = await t.login(ADMIN);
    await t.form("/logout", {}, cookie);
    expect((await t.get("/admin/users", cookie)).status).toBe(303);
  });

  it("別サイトからのフォーム送信を拒否する", async () => {
    const t = await setup();
    const { admin } = await t.seed();
    const { app } = t.instance();
    const post = (headers: Record<string, string>) =>
      app.request(`${ORIGIN}/admin/spaces/3`, {
        method: "POST",
        headers: { Cookie: admin, ...headers },
        body: new URLSearchParams({ contracted: "0" }),
      });
    const puts = t.storage.puts;
    expect((await post({ Origin: "https://evil.example" })).status).toBe(403);
    expect((await post({ "Sec-Fetch-Site": "cross-site" })).status).toBe(403);
    expect((await post({ "Sec-Fetch-Site": "same-site" })).status).toBe(403);
    expect((await post({})).status).toBe(403);
    expect(t.storage.puts).toBe(puts);
    expect((await post({ "Sec-Fetch-Site": "same-origin" })).status).toBe(303);
  });

  it("管理者がアドレスを変えた後は、設定値のアドレスで管理者を作らない", async () => {
    const t = await setup();
    const admin = await t.login(ADMIN);
    await t.form(
      "/admin/users/1",
      { email: "new@example.com", name: "管理者", room: "-", role: "admin", active: "1" },
      admin,
    );
    t.sent.length = 0;
    await t.form("/login", { email: ADMIN });
    expect(t.sent).toHaveLength(0);
    const users = await t.store.read((db) => db.prepare("SELECT email FROM users").all());
    expect(users).toHaveLength(1);
  });

  it("無効なトークンやセッションではDBを書き換えない", async () => {
    const t = await setup();
    await t.login(ADMIN);
    const puts = t.storage.puts;
    await t.form("/login/verify", { token: "junk" });
    await t.form("/logout", {}, "session=junk");
    expect(t.storage.puts).toBe(puts);
  });

  it("利用停止は、セッションやリンクが残っていても無効", async () => {
    const t = await setup();
    const { alice } = await t.seed();
    await t.form("/login", { email: "alice@example.com" });
    const token = t.lastToken();
    // updateUser を通さず、削除に頼らない判定を確かめる
    await t.store.write((db) => db.exec("UPDATE users SET active = 0 WHERE id = 2"));
    expect((await t.get("/reservations", alice)).headers.get("location")).toBe("/login");
    expect((await t.form("/login/verify", { token })).status).toBe(400);
  });

  it("httpsで公開するときはSecure属性を付ける", async () => {
    const t = await setup();
    await t.form("/login", { email: ADMIN });
    const app = createApp({
      store: t.store,
      mailer: { send: async () => {} },
      config: { appUrl: "https://app.example.com", adminEmail: ADMIN },
      now: () => t.clock.now,
    });
    const response = await t.form("/login/verify", { token: t.lastToken() }, "", app);
    expect(response.headers.get("set-cookie")).toContain("Secure");
  });
});
