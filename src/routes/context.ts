import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import type { Config } from "../config";
import type { Store } from "../db/store";
import type { Mailer } from "../mail/mailer";
import { DomainError } from "../repo/errors";
import type { Role, User } from "../repo/users";

export interface Deps {
  store: Store;
  mailer: Mailer;
  config: Config;
  now: () => Date;
}

export type AppEnv = { Variables: { user: User } };

export function allow(...roles: Role[]) {
  return createMiddleware<AppEnv>(async (c, next) => {
    if (!roles.includes(c.get("user").role)) {
      return c.text("この画面を開く権限がありません", 403);
    }
    await next();
  });
}

export function parseId(c: Context): number {
  const id = Number(c.req.param("id"));
  if (!Number.isSafeInteger(id) || id <= 0) throw new DomainError("指定が正しくありません", 404);
  return id;
}

/** 操作後の画面へ戻す。表示する文言は固定のキーで指定する。 */
export function done(c: Context, path: string, flash: string, mailed = true) {
  const query = new URLSearchParams({ m: flash, ...(mailed ? {} : { mail: "failed" }) });
  return c.redirect(`${path}${path.includes("?") ? "&" : "?"}${query}`, 303);
}

export function flashProps(c: Context) {
  return { flash: c.req.query("m"), mailFailed: c.req.query("mail") === "failed" };
}
