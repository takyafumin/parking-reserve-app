import type { DatabaseSync } from "node:sqlite";
import { DomainError } from "./errors";

export type Role = "resident" | "admin" | "owner";

export interface User {
  id: number;
  email: string;
  name: string;
  room: string;
  role: Role;
  active: number;
}

export type UserInput = Pick<User, "email" | "name" | "room" | "role">;

const COLUMNS = "id, email, name, room, role, active";

export function findUser(db: DatabaseSync, id: number): User | undefined {
  return db.prepare(`SELECT ${COLUMNS} FROM users WHERE id = ?`).get(id) as User | undefined;
}

export function findUserByEmail(db: DatabaseSync, email: string): User | undefined {
  return db.prepare(`SELECT ${COLUMNS} FROM users WHERE email = ?`).get(email) as User | undefined;
}

export function listUsers(db: DatabaseSync): User[] {
  return db
    .prepare(`SELECT ${COLUMNS} FROM users ORDER BY active DESC, room, name`)
    .all() as unknown as User[];
}

export function listAdminEmails(db: DatabaseSync): string[] {
  return db
    .prepare("SELECT email FROM users WHERE role = 'admin' AND active = 1 ORDER BY id")
    .all()
    .map((row) => String(row.email));
}

export function createUser(db: DatabaseSync, input: UserInput): number {
  if (findUserByEmail(db, input.email)) {
    throw new DomainError("このメールアドレスは登録済みです");
  }
  const result = db
    .prepare("INSERT INTO users (email, name, room, role) VALUES (?, ?, ?, ?)")
    .run(input.email, input.name, input.room, input.role);
  return Number(result.lastInsertRowid);
}

export function updateUser(
  db: DatabaseSync,
  actorId: number,
  id: number,
  input: UserInput & { active: boolean },
): void {
  const user = findUser(db, id);
  if (!user) throw new DomainError("利用者が見つかりません", 404);
  if (id === actorId && (input.role !== "admin" || !input.active)) {
    throw new DomainError("自分自身の役割の変更と利用停止はできません");
  }
  const same = findUserByEmail(db, input.email);
  if (same && same.id !== id) throw new DomainError("このメールアドレスは登録済みです");
  db.prepare(
    "UPDATE users SET email = ?, name = ?, room = ?, role = ?, active = ? WHERE id = ?",
  ).run(input.email, input.name, input.room, input.role, input.active ? 1 : 0, id);
  // 利用停止やアドレス変更の後に、古いリンクやログイン状態を残さない
  if (!input.active || user.email !== input.email) {
    db.prepare("DELETE FROM login_tokens WHERE user_id = ?").run(id);
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
  }
}
