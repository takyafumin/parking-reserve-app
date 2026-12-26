import type { DatabaseSync } from "node:sqlite";

export const SPACE_COUNT = 14;

/** 適用済みの要素は編集せず、末尾に追加する。番号は配列の位置 + 1。 */
export const migrations: readonly string[] = [
  `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    room TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('resident', 'admin', 'owner')),
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
  ) STRICT;

  CREATE TABLE spaces (
    id INTEGER PRIMARY KEY,
    contracted INTEGER NOT NULL CHECK (contracted IN (0, 1))
  ) STRICT;

  -- 管理者が空き区画に切り替えるまで予約できないように、すべて期間契約ありで始める
  WITH RECURSIVE numbers(n) AS (
    SELECT 1 UNION ALL SELECT n + 1 FROM numbers WHERE n < ${SPACE_COUNT}
  )
  INSERT INTO spaces (id, contracted) SELECT n, 1 FROM numbers;

  CREATE TABLE reservations (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users (id),
    space_id INTEGER NOT NULL REFERENCES spaces (id),
    date TEXT NOT NULL,
    start_time TEXT,
    end_time TEXT,
    car_number TEXT,
    status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled'))
  ) STRICT;

  CREATE UNIQUE INDEX reservations_active_slot
    ON reservations (space_id, date) WHERE status IN ('pending', 'approved');
  CREATE INDEX reservations_date ON reservations (date);
  CREATE INDEX reservations_user ON reservations (user_id, date);

  CREATE TABLE reservation_events (
    id INTEGER PRIMARY KEY,
    reservation_id INTEGER NOT NULL REFERENCES reservations (id),
    from_status TEXT,
    to_status TEXT NOT NULL,
    actor_id INTEGER NOT NULL REFERENCES users (id),
    at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX reservation_events_reservation ON reservation_events (reservation_id);

  CREATE TABLE login_tokens (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users (id),
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at INTEGER
  ) STRICT;
  CREATE INDEX login_tokens_user ON login_tokens (user_id, created_at);

  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users (id),
    expires_at INTEGER NOT NULL
  ) STRICT;
  `,
];

export function migrate(db: DatabaseSync, list: readonly string[] = migrations): void {
  const version = Number(db.prepare("PRAGMA user_version").get()?.user_version);
  if (version > list.length) {
    throw new Error(`DBのスキーマ (${version}) がアプリ (${list.length}) より新しいです`);
  }
  for (let index = version; index < list.length; index++) {
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(list[index] as string);
      // PRAGMA はプレースホルダを使えない。値はループの整数
      db.exec(`PRAGMA user_version = ${index + 1}`);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
}
