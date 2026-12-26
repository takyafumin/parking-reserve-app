import type { DatabaseSync } from "node:sqlite";
import { addMonths, todayJst } from "../date";
import { DomainError } from "./errors";
import type { User } from "./users";

export type Status = "pending" | "approved" | "rejected" | "cancelled";
export const FEE_YEN = 500;

export interface Reservation {
  id: number;
  userId: number;
  spaceId: number;
  date: string;
  startTime: string | null;
  endTime: string | null;
  carNumber: string | null;
  status: Status;
  name: string;
  room: string;
  email: string;
}

export interface ReservationEvent {
  reservationId: number;
  fromStatus: Status | null;
  toStatus: Status;
  actorName: string;
  at: string;
}

const SELECT = `
  SELECT r.id, r.user_id AS userId, r.space_id AS spaceId, r.date, r.start_time AS startTime,
         r.end_time AS endTime, r.car_number AS carNumber, r.status, u.name, u.room, u.email
  FROM reservations r JOIN users u ON u.id = r.user_id`;

function select(db: DatabaseSync, tail: string, ...values: (string | number)[]): Reservation[] {
  return db.prepare(`${SELECT} ${tail}`).all(...values) as unknown as Reservation[];
}

export function findReservation(db: DatabaseSync, id: number): Reservation | undefined {
  return select(db, "WHERE r.id = ?", id)[0];
}

export function listByUser(db: DatabaseSync, userId: number): Reservation[] {
  return select(db, "WHERE r.user_id = ? ORDER BY r.date DESC, r.id DESC", userId);
}

export function listPending(db: DatabaseSync): Reservation[] {
  return select(db, "WHERE r.status = 'pending' ORDER BY r.date, r.space_id");
}

export function listByMonth(db: DatabaseSync, month: string): Reservation[] {
  return select(db, "WHERE substr(r.date, 1, 7) = ? ORDER BY r.date, r.space_id, r.id", month);
}

export function listApprovedByMonth(db: DatabaseSync, month: string): Reservation[] {
  return select(
    db,
    `WHERE substr(r.date, 1, 7) = ? AND r.status = 'approved'
     ORDER BY u.room, u.name, u.id, r.date, r.space_id`,
    month,
  );
}

export function listActiveForSpace(db: DatabaseSync, spaceId: number, from: string): Reservation[] {
  return select(
    db,
    `WHERE r.space_id = ? AND r.date >= ? AND r.status IN ('pending', 'approved')
     ORDER BY r.date`,
    spaceId,
    from,
  );
}

export function listEventsByMonth(db: DatabaseSync, month: string): ReservationEvent[] {
  return db
    .prepare(
      `SELECT e.reservation_id AS reservationId, e.from_status AS fromStatus,
              e.to_status AS toStatus, u.name AS actorName, e.at
       FROM reservation_events e
       JOIN reservations r ON r.id = e.reservation_id
       JOIN users u ON u.id = e.actor_id
       WHERE substr(r.date, 1, 7) = ? ORDER BY e.id`,
    )
    .all(month) as unknown as ReservationEvent[];
}

function addEvent(
  db: DatabaseSync,
  reservationId: number,
  from: Status | null,
  to: Status,
  actorId: number,
  now: Date,
): void {
  db.prepare(
    `INSERT INTO reservation_events (reservation_id, from_status, to_status, actor_id, at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(reservationId, from, to, actorId, now.toISOString());
}

export function bookingWindow(now: Date): { from: string; to: string } {
  const today = todayJst(now);
  return { from: today, to: addMonths(today, 2) };
}

export function createReservation(
  db: DatabaseSync,
  actor: User,
  input: {
    spaceId: number;
    date: string;
    startTime: string | null;
    endTime: string | null;
    carNumber: string | null;
  },
  now: Date,
): number {
  if (actor.role !== "resident") throw new DomainError("申請できるのは入居者だけです");
  const { from, to } = bookingWindow(now);
  if (input.date < from || input.date > to) {
    throw new DomainError(`申請できるのは ${from} から ${to} までです`, 400);
  }
  const space = db.prepare("SELECT contracted FROM spaces WHERE id = ?").get(input.spaceId);
  if (!space || space.contracted === 1) throw new DomainError("この区画は一時貸しの対象外です");
  const taken = db
    .prepare(
      `SELECT 1 FROM reservations
       WHERE space_id = ? AND date = ? AND status IN ('pending', 'approved')`,
    )
    .get(input.spaceId, input.date);
  if (taken) throw new DomainError("この区画はすでに予約されています");
  const result = db
    .prepare(
      `INSERT INTO reservations
         (user_id, space_id, date, start_time, end_time, car_number, status)
       VALUES (?, ?, ?, ?, ?, ?, 'pending')`,
    )
    .run(actor.id, input.spaceId, input.date, input.startTime, input.endTime, input.carNumber);
  const id = Number(result.lastInsertRowid);
  addEvent(db, id, null, "pending", actor.id, now);
  return id;
}

export function canCancel(
  actor: User,
  reservation: Pick<Reservation, "userId" | "status" | "date">,
  now: Date,
): boolean {
  if (reservation.status !== "pending" && reservation.status !== "approved") return false;
  if (actor.role === "admin") return true;
  if (actor.role !== "resident" || actor.id !== reservation.userId) return false;
  return reservation.status === "pending" || todayJst(now) < reservation.date;
}

export function changeStatus(
  db: DatabaseSync,
  actor: User,
  id: number,
  to: "approved" | "rejected" | "cancelled",
  now: Date,
): Reservation {
  const reservation = findReservation(db, id);
  // 他人の予約は、存在しない場合と同じ応答にする
  if (!reservation || (actor.role !== "admin" && reservation.userId !== actor.id)) {
    throw new DomainError("予約が見つかりません", 404);
  }
  const allowed =
    to === "cancelled"
      ? canCancel(actor, reservation, now)
      : actor.role === "admin" && reservation.status === "pending";
  if (!allowed) throw new DomainError("この予約はその操作ができません");
  db.prepare("UPDATE reservations SET status = ? WHERE id = ?").run(to, id);
  addEvent(db, id, reservation.status, to, actor.id, now);
  return { ...reservation, status: to };
}
