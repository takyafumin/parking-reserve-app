import { randomInt } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { migrate } from "./migrations";
import type { ObjectStorage } from "./storage";

export const MAX_ATTEMPTS = 5;

export class WriteConflictError extends Error {
  constructor() {
    super("書き込みが競合し続けたため保存できませんでした");
    this.name = "WriteConflictError";
  }
}

export interface Store {
  read<T>(callback: (db: DatabaseSync) => T): Promise<T>;
  /** callback は競合時に再実行されるので、同期かつ副作用なしにする。 */
  write<T>(callback: (db: DatabaseSync) => T): Promise<T>;
}

export function createStore(
  storage: ObjectStorage,
  workDir: string = mkdtempSync(join(tmpdir(), "parking-db-")),
): Store {
  const path = join(workDir, "app.db");
  // 作業コピーが一致している S3 の ETag。undefined ならコピーは使わない
  let etag: string | undefined;
  let queue: Promise<unknown> = Promise.resolve();

  /** 作業コピーは1つなので、同じインスタンス内の操作は順番に実行する。 */
  function serialize<T>(task: () => Promise<T>): Promise<T> {
    const result = queue.then(task);
    queue = result.catch(() => {});
    return result;
  }

  async function discard(): Promise<void> {
    etag = undefined;
    await rm(path, { force: true });
    await rm(`${path}-journal`, { force: true });
  }

  async function refresh(): Promise<void> {
    const result = await storage.get(etag);
    if (result.status === "not-modified") return;
    await discard();
    if (result.status === "ok") {
      await writeFile(path, result.body, { mode: 0o600 });
      etag = result.etag;
    }
  }

  function withDatabase<T>(use: (db: DatabaseSync) => T): T {
    const db = new DatabaseSync(path);
    try {
      migrate(db);
      return use(db);
    } finally {
      db.close();
    }
  }

  function transaction<T>(db: DatabaseSync, callback: (db: DatabaseSync) => T): T {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = callback(db);
      if (result instanceof Promise) throw new TypeError("write() のコールバックは同期にする");
      // 別のインスタンスが同じ操作をしてもバイト列が一致しないようにする。
      // write() は一致をもって「自分の書き込みが保存済み」と判定する
      db.exec(`PRAGMA application_id = ${randomInt(1, 2 ** 31)}`);
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  return {
    read(callback) {
      return serialize(async () => {
        await refresh();
        return withDatabase(callback);
      });
    },

    write(callback) {
      return serialize(async () => {
        for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
          await refresh();
          let saved = false;
          try {
            const result = withDatabase((db) => transaction(db, callback));
            const body = await readFile(path);
            const put = await storage.put(body, etag);
            if (put.status === "ok") {
              etag = put.etag;
              saved = true;
              return result;
            }
            // SDK内部の再送では、自分の書き込みが成功していても 412 になることがある
            const latest = await storage.get();
            if (latest.status === "ok" && body.equals(latest.body)) {
              etag = latest.etag;
              saved = true;
              return result;
            }
          } finally {
            if (!saved) await discard();
          }
        }
        throw new WriteConflictError();
      });
    },
  };
}
