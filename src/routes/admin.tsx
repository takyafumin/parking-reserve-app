import { Hono } from "hono";
import { z } from "zod";
import { isValidMonth, todayJst } from "../date";
import { decidedMessages, deliver } from "../mail/notify";
import { DomainError } from "../repo/errors";
import {
  canCancel,
  changeStatus,
  listActiveForSpace,
  listByMonth,
  listEventsByMonth,
  listPending,
  type Reservation,
  type ReservationEvent,
} from "../repo/reservations";
import { listSpaces, setContracted } from "../repo/spaces";
import { createUser, listUsers, type User, updateUser } from "../repo/users";
import { Layout, ROLE_LABELS } from "../views/layout";
import { ActionButton, ReservationSummary, STATUS_LABELS } from "../views/parts";
import { emailSchema } from "./auth";
import { type AppEnv, allow, type Deps, done, flashProps, parseId, writeAs } from "./context";

const userSchema = z.object({
  email: emailSchema,
  name: z.string().trim().min(1).max(50),
  room: z.string().trim().min(1).max(20),
  role: z.enum(["resident", "admin", "owner"]),
});

async function parseUser(body: Record<string, unknown>) {
  const parsed = userSchema.safeParse(body);
  if (!parsed.success) throw new DomainError("入力内容を確認してください", 400);
  return parsed.data;
}

const jstDateTime = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo",
  dateStyle: "short",
  timeStyle: "short",
});

function AdminCard(props: {
  reservation: Reservation;
  admin: User;
  now: Date;
  events?: ReservationEvent[];
}) {
  const { reservation, admin, now, events } = props;
  const base = `/admin/reservations/${reservation.id}`;
  return (
    <div class="card">
      <ReservationSummary reservation={reservation} />
      <div>
        入居者: {reservation.room} {reservation.name}
      </div>
      <div class="actions">
        {reservation.status === "pending" && (
          <>
            <ActionButton action={`${base}/approve`} label="承認" />
            <ActionButton action={`${base}/reject`} label="却下" secondary />
          </>
        )}
        {canCancel(admin, reservation, now) && (
          <ActionButton
            action={`/reservations/${reservation.id}/cancel`}
            label="取り消す"
            secondary
          />
        )}
      </div>
      {events && (
        <details>
          <summary>履歴</summary>
          <ul>
            {events.map((event) => (
              <li>
                {jstDateTime.format(new Date(event.at))} {STATUS_LABELS[event.toStatus]} (
                {event.actorName})
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function UserFields({ user }: { user?: User }) {
  return (
    <>
      <label>
        氏名
        <input name="name" value={user?.name ?? ""} required maxlength={50} />
      </label>
      <label>
        部屋番号 (入居者以外は「-」)
        <input name="room" value={user?.room ?? ""} required maxlength={20} />
      </label>
      <label>
        メールアドレス
        <input type="email" name="email" value={user?.email ?? ""} required />
      </label>
      <label>
        役割
        <select name="role">
          {Object.entries(ROLE_LABELS).map(([value, label]) => (
            <option value={value} selected={value === (user?.role ?? "resident")}>
              {label}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

export function adminRoutes(deps: Deps) {
  const { store, mailer, config, now } = deps;
  const routes = new Hono<AppEnv>();
  routes.use("*", allow("admin"));

  routes.get("/reservations", async (c) => {
    const user = c.get("user");
    const requested = c.req.query("month") ?? "";
    const month = isValidMonth(requested) ? requested : todayJst(now()).slice(0, 7);
    const data = await store.read((db) => ({
      pending: listPending(db),
      monthly: listByMonth(db, month),
      events: listEventsByMonth(db, month),
    }));
    return c.html(
      <Layout title="予約の管理" user={user} {...flashProps(c)}>
        <h2>申請中 ({data.pending.length}件)</h2>
        {data.pending.length === 0 && <p>申請中の予約はありません。</p>}
        {data.pending.map((reservation) => (
          <AdminCard reservation={reservation} admin={user} now={now()} />
        ))}
        <h2>月ごとの一覧</h2>
        <form method="get" action="/admin/reservations">
          <label>
            月
            <input type="month" name="month" value={month} required />
          </label>
          <button type="submit" class="secondary">
            表示
          </button>
        </form>
        {data.monthly.length === 0 && <p>{month} の予約はありません。</p>}
        {data.monthly.map((reservation) => (
          <AdminCard
            reservation={reservation}
            admin={user}
            now={now()}
            events={data.events.filter((event) => event.reservationId === reservation.id)}
          />
        ))}
      </Layout>,
    );
  });

  for (const [action, status] of [
    ["approve", "approved"],
    ["reject", "rejected"],
  ] as const) {
    routes.post(`/reservations/:id/${action}`, async (c) => {
      const id = parseId(c);
      const at = now();
      const reservation = await writeAs(c, deps, ["admin"], (db, user) =>
        changeStatus(db, user, id, status, at),
      );
      const messages = decidedMessages(reservation, `${config.appUrl}/reservations`);
      const mailed = await deliver(mailer, messages);
      return done(c, "/admin/reservations", status, mailed);
    });
  }

  routes.get("/spaces", async (c) => {
    const spaces = await store.read(listSpaces);
    return c.html(
      <Layout title="区画の管理" user={c.get("user")} {...flashProps(c)}>
        <p>一時貸しの対象は「空き」の区画だけです。</p>
        {spaces.map((space) => (
          <form method="post" action={`/admin/spaces/${space.id}`} class="card">
            <strong>{space.id}番</strong> — {space.contracted ? "期間契約あり" : "空き"}
            <input type="hidden" name="contracted" value={space.contracted ? "0" : "1"} />
            <div>
              <button type="submit" class="secondary">
                {space.contracted ? "空きにする" : "期間契約ありにする"}
              </button>
            </div>
          </form>
        ))}
      </Layout>,
    );
  });

  routes.post("/spaces/:id", async (c) => {
    const id = parseId(c);
    const body = await c.req.parseBody();
    if (body.contracted !== "0" && body.contracted !== "1") {
      throw new DomainError("入力内容を確認してください", 400);
    }
    const contracted = body.contracted === "1";
    const today = todayJst(now());
    // 確認画面で見せた予約のID。確認前は undefined
    const confirmed = typeof body.confirm === "string" ? body.confirm.split(",") : undefined;
    // 予約が残る区画は、一覧を見せて確認してから切り替える
    if (contracted && !confirmed) {
      const remaining = await store.read((db) => listActiveForSpace(db, id, today));
      if (remaining.length > 0) {
        return c.html(
          <Layout title={`${id}番を期間契約ありにする`} user={c.get("user")}>
            <p class="warning">
              この区画には予約が残っています。切り替えても予約は取り消されません。必要な場合は、予約の画面で取り消してください。
            </p>
            {remaining.map((reservation) => (
              <div class="card">
                <ReservationSummary reservation={reservation} />
                <div>
                  入居者: {reservation.room} {reservation.name}
                </div>
              </div>
            ))}
            <form method="post" action={`/admin/spaces/${id}`}>
              <input type="hidden" name="contracted" value="1" />
              <input
                type="hidden"
                name="confirm"
                value={remaining.map((reservation) => reservation.id).join(",")}
              />
              <button type="submit">期間契約ありにする</button>
            </form>
            <p>
              <a href="/admin/spaces">やめる</a>
            </p>
          </Layout>,
        );
      }
    }
    await writeAs(c, deps, ["admin"], (db) => {
      // 確認していない予約があれば切り替えない (判定や確認画面の表示の後に申請された場合)
      const unseen = (reservation: { id: number }) => !confirmed?.includes(String(reservation.id));
      if (contracted && listActiveForSpace(db, id, today).some(unseen)) {
        throw new DomainError("この区画に予約が入りました。もう一度操作して確認してください");
      }
      setContracted(db, id, contracted);
    });
    return done(c, "/admin/spaces", "saved");
  });

  routes.get("/users", async (c) => {
    const users = await store.read(listUsers);
    return c.html(
      <Layout title="利用者の管理" user={c.get("user")} {...flashProps(c)}>
        <details class="card">
          <summary>利用者を追加する</summary>
          <form method="post" action="/admin/users">
            <UserFields />
            <button type="submit">追加</button>
          </form>
        </details>
        {users.map((user) => (
          <details class="card">
            <summary>
              {user.room} {user.name} ({ROLE_LABELS[user.role]}){!user.active && " 利用停止"}
            </summary>
            <form method="post" action={`/admin/users/${user.id}`}>
              <UserFields user={user} />
              <label>
                <input type="checkbox" name="active" value="1" checked={user.active === 1} />{" "}
                利用できる
              </label>
              <button type="submit">保存</button>
            </form>
          </details>
        ))}
      </Layout>,
    );
  });

  routes.post("/users", async (c) => {
    const input = await parseUser(await c.req.parseBody());
    await writeAs(c, deps, ["admin"], (db) => createUser(db, input));
    return done(c, "/admin/users", "saved");
  });

  routes.post("/users/:id", async (c) => {
    const id = parseId(c);
    const body = await c.req.parseBody();
    const input = { ...(await parseUser(body)), active: body.active === "1" };
    await writeAs(c, deps, ["admin"], (db, user) => updateUser(db, user.id, id, input));
    return done(c, "/admin/users", "saved");
  });

  return routes;
}
