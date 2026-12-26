import { createApp } from "../src/app";
import { createStore } from "../src/db/store";
import type { Message } from "../src/mail/mailer";
import { setContracted } from "../src/repo/spaces";
import { createUser, type Role } from "../src/repo/users";
import { MemoryStorage } from "./memory-storage";

export const ORIGIN = "http://localhost";
export const ADMIN = "admin@example.com";

export async function setup() {
  const storage = new MemoryStorage();
  const sent: Message[] = [];
  const clock = { now: new Date("2027-01-10T03:00:00Z") }; // 日本時間 1/10 12:00
  const mail = { fail: false };

  /** Lambdaの別インスタンスにあたる。保存先は共有する。 */
  const instance = () => {
    const store = createStore(storage);
    const app = createApp({
      store,
      mailer: {
        async send(message) {
          if (mail.fail) throw new Error("send failed");
          sent.push(message);
        },
      },
      config: { appUrl: ORIGIN, adminEmail: ADMIN },
      now: () => clock.now,
    });
    return { app, store };
  };
  const { app, store } = instance();

  const form = (path: string, body: Record<string, string> = {}, cookie = "", target = app) =>
    target.request(`${ORIGIN}${path}`, {
      method: "POST",
      headers: { Origin: ORIGIN, Cookie: cookie },
      body: new URLSearchParams(body),
    });
  const get = (path: string, cookie = "") =>
    app.request(`${ORIGIN}${path}`, { headers: { Cookie: cookie } });

  const lastToken = () => {
    const token = sent.at(-1)?.text.match(/token=([\w-]+)/)?.[1];
    if (!token) throw new Error("ログインメールがありません");
    return token;
  };

  async function login(email: string): Promise<string> {
    await form("/login", { email });
    const response = await form("/login/verify", { token: lastToken() });
    const cookie = response.headers.get("set-cookie")?.split(";")[0];
    if (!cookie) throw new Error("ログインできません");
    return cookie;
  }

  const addUser = (email: string, role: Role = "resident", name = email.split("@")[0] ?? "") =>
    store.write((db) => createUser(db, { email, name, room: "101", role }));

  /** 区画1・2を空きにして、利用者を一通りログインさせる。 */
  async function seed() {
    const admin = await login(ADMIN);
    await addUser("alice@example.com");
    await addUser("bob@example.com");
    await addUser("owner@example.com", "owner");
    await store.write((db) => {
      setContracted(db, 1, false);
      setContracted(db, 2, false);
    });
    const alice = await login("alice@example.com");
    const bob = await login("bob@example.com");
    const owner = await login("owner@example.com");
    sent.length = 0;
    return { admin, alice, bob, owner };
  }

  const reservations = () =>
    store.read((db) => db.prepare("SELECT * FROM reservations ORDER BY id").all());

  return {
    storage,
    sent,
    clock,
    mail,
    store,
    instance,
    form,
    get,
    login,
    lastToken,
    addUser,
    seed,
    reservations,
  };
}
