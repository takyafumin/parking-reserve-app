// DBの保存が成功した後に呼ぶ。write() の中からは呼ばない。
import type { Reservation } from "../repo/reservations";
import type { Mailer, Message } from "./mailer";

/** 1件でも失敗したら false。予約は有効なままなので例外にしない。 */
export async function deliver(mailer: Mailer, messages: Message[]): Promise<boolean> {
  const results = await Promise.allSettled(messages.map((message) => mailer.send(message)));
  for (const result of results) {
    if (result.status === "rejected") console.error("メール送信に失敗しました", result.reason);
  }
  return results.every((result) => result.status === "fulfilled");
}

function detail(reservation: Reservation): string {
  const { date, spaceId, room, name, startTime, endTime, carNumber } = reservation;
  return [
    `利用日: ${date}`,
    `区画: ${spaceId}番`,
    `入居者: ${room} ${name}`,
    startTime || endTime ? `時間: ${startTime ?? ""}〜${endTime ?? ""}` : undefined,
    carNumber ? `車のナンバー: ${carNumber}` : undefined,
  ]
    .filter(Boolean)
    .join("\n");
}

function build(to: string, title: string, reservation: Reservation, url: string): Message {
  return {
    to,
    subject: `【駐車場予約】${title} (${reservation.date} ${reservation.spaceId}番)`,
    text: `${title}\n\n${detail(reservation)}\n\n${url}\n`,
  };
}

export function requestedMessages(admins: string[], reservation: Reservation, url: string) {
  return admins.map((to) => build(to, "新しい申請があります", reservation, url));
}

export function decidedMessages(reservation: Reservation, url: string) {
  const title = reservation.status === "approved" ? "申請が承認されました" : "申請が却下されました";
  return [build(reservation.email, title, reservation, url)];
}

/** 取消は、操作していない側に知らせる。 */
export function cancelledMessages(
  actorId: number,
  admins: string[],
  reservation: Reservation,
  url: string,
) {
  const recipients = actorId === reservation.userId ? admins : [reservation.email];
  return recipients.map((to) => build(to, "予約が取り消されました", reservation, url));
}
