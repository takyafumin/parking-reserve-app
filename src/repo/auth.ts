import type { DatabaseSync } from "node:sqlite";
import { createUser, findUserByEmail, type User } from "./users";

export const TOKEN_TTL_MS = 15 * 60 * 1000;
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const MAX_LINKS_PER_WINDOW = 3;

function recentLinks(db: DatabaseSync, userId: number, now: number): number {
  const row = db
    .prepare("SELECT COUNT(*) AS n FROM login_tokens WHERE user_id = ? AND created_at > ?")
    .get(userId, now - TOKEN_TTL_MS);
  return Number(row?.n);
}

/** 読み取りだけで判定する。未登録のアドレスでDBを書き換えないために使う。 */
export function canSendLink(
  db: DatabaseSync,
  email: string,
  adminEmail: string,
  now: number,
): boolean {
  const user = findUserByEmail(db, email);
  if (!user) return email === adminEmail;
  return user.active === 1 && recentLinks(db, user.id, now) < MAX_LINKS_PER_WINDOW;
}

export function issueLoginToken(
  db: DatabaseSync,
  input: { email: string; adminEmail: string; tokenHash: string; now: number },
): boolean {
  const { email, adminEmail, tokenHash, now } = input;
  if (!canSendLink(db, email, adminEmail, now)) return false;
  const userId =
    findUserByEmail(db, email)?.id ??
    createUser(db, { email, name: "管理者", room: "-", role: "admin" });
  db.prepare("DELETE FROM login_tokens WHERE expires_at <= ?").run(now);
  db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(now);
  db.prepare(
    "INSERT INTO login_tokens (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
  ).run(tokenHash, userId, now, now + TOKEN_TTL_MS);
  return true;
}

/** トークンを使い切ってセッションを作る。無効なら false (何も変更しない)。 */
export function consumeLoginToken(
  db: DatabaseSync,
  input: { tokenHash: string; sessionHash: string; now: number },
): boolean {
  const { tokenHash, sessionHash, now } = input;
  const row = db
    .prepare(
      `SELECT t.user_id AS userId FROM login_tokens t JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = ? AND t.used_at IS NULL AND t.expires_at > ? AND u.active = 1`,
    )
    .get(tokenHash, now);
  if (!row) return false;
  db.prepare("UPDATE login_tokens SET used_at = ? WHERE token_hash = ?").run(now, tokenHash);
  db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)").run(
    sessionHash,
    Number(row.userId),
    now + SESSION_TTL_MS,
  );
  return true;
}

export function findSessionUser(
  db: DatabaseSync,
  sessionHash: string,
  now: number,
): User | undefined {
  return db
    .prepare(
      `SELECT u.id, u.email, u.name, u.room, u.role, u.active
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`,
    )
    .get(sessionHash, now) as User | undefined;
}

export function deleteSession(db: DatabaseSync, sessionHash: string): void {
  db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sessionHash);
}
