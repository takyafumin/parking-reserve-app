import type { DatabaseSync } from "node:sqlite";
import { DomainError } from "./errors";

export interface Space {
  id: number;
  contracted: number;
}

export interface DaySpace extends Space {
  taken: number;
}

export function listSpaces(db: DatabaseSync): Space[] {
  return db.prepare("SELECT id, contracted FROM spaces ORDER BY id").all() as unknown as Space[];
}

/** 予約者の情報は返さない (入居者に見せるため)。 */
export function listSpacesOn(db: DatabaseSync, date: string): DaySpace[] {
  return db
    .prepare(
      `SELECT s.id, s.contracted, EXISTS (
         SELECT 1 FROM reservations r
         WHERE r.space_id = s.id AND r.date = ? AND r.status IN ('pending', 'approved')
       ) AS taken
       FROM spaces s ORDER BY s.id`,
    )
    .all(date) as unknown as DaySpace[];
}

export function setContracted(db: DatabaseSync, id: number, contracted: boolean): void {
  const result = db
    .prepare("UPDATE spaces SET contracted = ? WHERE id = ?")
    .run(contracted ? 1 : 0, id);
  if (result.changes === 0) throw new DomainError("区画が見つかりません", 404);
}
