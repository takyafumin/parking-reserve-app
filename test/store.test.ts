import type { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { migrate } from "../src/db/migrations";
import { createStore, MAX_ATTEMPTS, type Store, WriteConflictError } from "../src/db/store";
import { MemoryStorage } from "./memory-storage";

const addUser = (email: string) => (db: DatabaseSync) => {
  db.prepare("INSERT INTO users (email, name, room, role) VALUES (?, 'n', '1', 'resident')").run(
    email,
  );
};
const emails = (store: Store) =>
  store.read((db) =>
    db
      .prepare("SELECT email FROM users ORDER BY email")
      .all()
      .map((row) => row.email),
  );

describe("store", () => {
  it("書き込みを保存し、別のインスタンスから読める", async () => {
    const storage = new MemoryStorage();
    await createStore(storage).write(addUser("a@example.com"));
    expect(await emails(createStore(storage))).toEqual(["a@example.com"]);
  });

  it("変更がなければ304で作業コピーを再利用する", async () => {
    const storage = new MemoryStorage();
    const store = createStore(storage);
    await store.write(addUser("a@example.com"));
    await emails(store);
    await emails(store);
    expect(storage.notModified).toBe(2);
  });

  it("他のインスタンスの更新を読み直す", async () => {
    const storage = new MemoryStorage();
    const first = createStore(storage);
    const second = createStore(storage);
    await first.write(addUser("a@example.com"));
    await second.write(addUser("b@example.com"));
    expect(await emails(first)).toEqual(["a@example.com", "b@example.com"]);
  });

  it("同時書き込みで更新が失われない", async () => {
    const storage = new MemoryStorage();
    await createStore(storage).write(() => {});
    const expected = Array.from({ length: 5 }, (_, i) => `u${i}@example.com`);
    await Promise.all(expected.map((email) => createStore(storage).write(addUser(email))));
    expect(storage.conflicts).toBeGreaterThan(0);
    expect(await emails(createStore(storage))).toEqual(expected);
  });

  it("DBが無い状態からの同時書き込みでも更新が失われない", async () => {
    const storage = new MemoryStorage();
    await Promise.all(
      ["a@example.com", "b@example.com"].map((e) => createStore(storage).write(addUser(e))),
    );
    expect(await emails(createStore(storage))).toEqual(["a@example.com", "b@example.com"]);
  });

  it("同じインスタンス内の同時書き込みは順番に実行する", async () => {
    const storage = new MemoryStorage();
    const store = createStore(storage);
    await Promise.all(["a@example.com", "b@example.com"].map((e) => store.write(addUser(e))));
    expect(storage.conflicts).toBe(0);
    expect(await emails(store)).toHaveLength(2);
  });

  it(`競合が${MAX_ATTEMPTS}回続くと失敗し、未保存のコピーは残らない`, async () => {
    const storage = new MemoryStorage();
    const store = createStore(storage);
    await store.write(addUser("a@example.com"));
    storage.forcedConflicts = MAX_ATTEMPTS;
    storage.puts = 0;
    await expect(store.write(addUser("b@example.com"))).rejects.toThrow(WriteConflictError);
    expect(storage.puts).toBe(MAX_ATTEMPTS);
    expect(await emails(store)).toEqual(["a@example.com"]);
  });

  it("PUTが失敗したら、ローカルの変更を再利用しない", async () => {
    const storage = new MemoryStorage();
    const store = createStore(storage);
    await store.write(addUser("a@example.com"));
    storage.failNextPut = "before";
    await expect(store.write(addUser("b@example.com"))).rejects.toThrow("put failed");
    expect(await emails(store)).toEqual(["a@example.com"]);
    await store.write(addUser("c@example.com"));
    expect(await emails(createStore(storage))).toEqual(["a@example.com", "c@example.com"]);
  });

  it("保存済みなのに412が返った場合は、成功として扱い二重に実行しない", async () => {
    const storage = new MemoryStorage();
    const store = createStore(storage);
    storage.failNextPut = "after";
    await store.write(addUser("a@example.com"));
    expect(storage.puts).toBe(1);
    expect(await emails(createStore(storage))).toEqual(["a@example.com"]);
  });

  it("同じ内容の同時書き込みで、負けた側を成功扱いにしない", async () => {
    const storage = new MemoryStorage();
    await createStore(storage).write(() => {});
    const results = await Promise.allSettled(
      [1, 2].map(() => createStore(storage).write(addUser("a@example.com"))),
    );
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  });

  it("コールバックが失敗したら保存しない", async () => {
    const storage = new MemoryStorage();
    const store = createStore(storage);
    await expect(
      store.write((db) => {
        addUser("a@example.com")(db);
        throw new Error("中断");
      }),
    ).rejects.toThrow("中断");
    expect(storage.puts).toBe(0);
    expect(await emails(store)).toEqual([]);
  });

  it("非同期のコールバックは拒否する", async () => {
    const storage = new MemoryStorage();
    await expect(createStore(storage).write(async () => {})).rejects.toThrow("同期");
    expect(storage.puts).toBe(0);
  });

  it("GETが失敗しても次の操作は実行できる", async () => {
    const storage = new MemoryStorage();
    const store = createStore(storage);
    storage.failNextGet = true;
    await expect(emails(store)).rejects.toThrow("get failed");
    expect(await emails(store)).toEqual([]);
  });

  it("WALを使わず、user_versionでスキーマを管理する", async () => {
    const store = createStore(new MemoryStorage());
    const [mode, version] = await store.read((db) => {
      migrate(db);
      return [
        db.prepare("PRAGMA journal_mode").get()?.journal_mode,
        db.prepare("PRAGMA user_version").get()?.user_version,
      ];
    });
    expect(mode).toBe("delete");
    expect(version).toBe(1);
    await expect(store.read((db) => migrate(db, []))).rejects.toThrow("新しい");
  });
});
