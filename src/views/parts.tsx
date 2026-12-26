import type { Reservation, Status } from "../repo/reservations";

export const STATUS_LABELS: Record<Status, string> = {
  pending: "申請中",
  approved: "承認済み",
  rejected: "却下",
  cancelled: "取消",
};

export function ReservationSummary({ reservation }: { reservation: Reservation }) {
  const { date, spaceId, status, startTime, endTime, carNumber } = reservation;
  return (
    <>
      <strong>
        {date} / {spaceId}番
      </strong>{" "}
      — {STATUS_LABELS[status]}
      {(startTime || endTime) && (
        <div>
          時間: {startTime}〜{endTime}
        </div>
      )}
      {carNumber && <div>車のナンバー: {carNumber}</div>}
    </>
  );
}

export function ActionButton(props: { action: string; label: string; secondary?: boolean }) {
  return (
    <form method="post" action={props.action}>
      <button type="submit" class={props.secondary ? "secondary" : ""}>
        {props.label}
      </button>
    </form>
  );
}
