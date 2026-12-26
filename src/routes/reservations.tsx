import { Hono } from "hono";
import { z } from "zod";
import { isValidDate } from "../date";
import { cancelledMessages, deliver, requestedMessages } from "../mail/notify";
import { DomainError } from "../repo/errors";
import {
  bookingWindow,
  canCancel,
  changeStatus,
  createReservation,
  findReservation,
  listByUser,
} from "../repo/reservations";
import { listSpacesOn } from "../repo/spaces";
import { listAdminEmails } from "../repo/users";
import { Layout } from "../views/layout";
import { ActionButton, ReservationSummary } from "../views/parts";
import { type AppEnv, allow, type Deps, done, flashProps, parseId, writeAs } from "./context";

const optionalText = (schema: z.ZodString) =>
  z.union([z.literal("").transform(() => null), schema]).default(null);
const time = optionalText(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/));

const applicationSchema = z.object({
  date: z.string().refine(isValidDate),
  spaceId: z.coerce.number().int().positive(),
  startTime: time,
  endTime: time,
  carNumber: optionalText(z.string().trim().max(30)),
});

export function reservationRoutes(deps: Deps) {
  const { store, mailer, config, now } = deps;
  const routes = new Hono<AppEnv>();

  routes.get("/availability", allow("resident", "admin"), async (c) => {
    const user = c.get("user");
    const window = bookingWindow(now());
    const requested = c.req.query("date") ?? "";
    const date = isValidDate(requested) ? requested : window.from;
    const spaces = await store.read((db) => listSpacesOn(db, date));
    const canApply = user.role === "resident" && date >= window.from && date <= window.to;
    const free = spaces.filter((space) => !space.contracted && !space.taken);

    return c.html(
      <Layout title="空き確認" user={user} {...flashProps(c)}>
        <form method="get" action="/availability">
          <label>
            利用日
            <input
              type="date"
              name="date"
              value={date}
              min={window.from}
              max={window.to}
              required
            />
          </label>
          <button type="submit" class="secondary">
            この日を表示
          </button>
        </form>
        <h2>{date} の状況</h2>
        <ul class="spaces">
          {spaces.map((space) => (
            <li class={space.contracted || space.taken ? "off" : ""}>
              {space.id}番<br />
              {space.contracted ? "対象外" : space.taken ? "予約あり" : "空き"}
            </li>
          ))}
        </ul>
        {canApply && free.length === 0 && <p>この日に申請できる区画はありません。</p>}
        {canApply && free.length > 0 && (
          <form method="post" action="/reservations">
            <h2>{date} の利用を申請する</h2>
            <input type="hidden" name="date" value={date} />
            <label>
              区画
              <select name="spaceId" required>
                {free.map((space) => (
                  <option value={String(space.id)}>{space.id}番</option>
                ))}
              </select>
            </label>
            <label>
              開始時刻 (任意)
              <input type="time" name="startTime" />
            </label>
            <label>
              終了時刻 (任意)
              <input type="time" name="endTime" />
            </label>
            <label>
              車のナンバー (任意)
              <input type="text" name="carNumber" maxlength={30} />
            </label>
            <p>料金は1日500円です。</p>
            <button type="submit">申請する</button>
          </form>
        )}
      </Layout>,
    );
  });

  routes.post("/reservations", allow("resident"), async (c) => {
    const parsed = applicationSchema.safeParse(await c.req.parseBody());
    if (!parsed.success) throw new DomainError("入力内容を確認してください", 400);
    const at = now();
    const { reservation, admins } = await writeAs(c, deps, ["resident"], (db, user) => {
      const id = createReservation(db, user, parsed.data, at);
      const reservation = findReservation(db, id);
      if (!reservation) throw new Error("作成した予約が読めません");
      return { reservation, admins: listAdminEmails(db) };
    });
    const url = `${config.appUrl}/admin/reservations`;
    const mailed = await deliver(mailer, requestedMessages(admins, reservation, url));
    return done(c, "/reservations", "requested", mailed);
  });

  routes.get("/reservations", allow("resident"), async (c) => {
    const user = c.get("user");
    const reservations = await store.read((db) => listByUser(db, user.id));
    return c.html(
      <Layout title="自分の予約" user={user} {...flashProps(c)}>
        {reservations.length === 0 && <p>予約はありません。</p>}
        {reservations.map((reservation) => (
          <div class="card">
            <ReservationSummary reservation={reservation} />
            {canCancel(user, reservation, now()) && (
              <ActionButton
                action={`/reservations/${reservation.id}/cancel`}
                label="取り消す"
                secondary
              />
            )}
          </div>
        ))}
      </Layout>,
    );
  });

  routes.post("/reservations/:id/cancel", allow("resident", "admin"), async (c) => {
    const user = c.get("user");
    const id = parseId(c);
    const at = now();
    const { reservation, admins } = await writeAs(c, deps, ["resident", "admin"], (db, actor) => ({
      reservation: changeStatus(db, actor, id, "cancelled", at),
      admins: listAdminEmails(db),
    }));
    const messages = cancelledMessages(user.id, admins, reservation, config.appUrl);
    const mailed = await deliver(mailer, messages);
    const back =
      user.role === "admin"
        ? `/admin/reservations?month=${reservation.date.slice(0, 7)}`
        : "/reservations";
    return done(c, back, "cancelled", mailed);
  });

  return routes;
}
