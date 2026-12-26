import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { csrf } from "hono/csrf";
import { createMiddleware } from "hono/factory";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import { WriteConflictError } from "./db/store";
import { findSessionUser } from "./repo/auth";
import { DomainError } from "./repo/errors";
import { adminRoutes } from "./routes/admin";
import { authRoutes } from "./routes/auth";
import type { AppEnv, Deps } from "./routes/context";
import { reportRoutes } from "./routes/reports";
import { reservationRoutes } from "./routes/reservations";
import { hashToken, readSessionToken } from "./routes/session";
import { errorPage } from "./views/error";
import { STYLE } from "./views/style";

export function createApp(deps: Deps) {
  const app = new Hono<AppEnv>();

  app.use(
    secureHeaders({
      // no-referrer だとフォーム送信の Origin が null になり、CSRF判定に使えない
      referrerPolicy: "same-origin",
      contentSecurityPolicy: {
        defaultSrc: ["'none'"],
        styleSrc: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
      },
    }),
  );
  app.use(async (c, next) => {
    await next();
    c.header("Cache-Control", "no-store");
  });
  app.use(csrf());
  app.use(bodyLimit({ maxSize: 16 * 1024 }));

  app.get("/style.css", (c) => c.body(STYLE, 200, { "Content-Type": "text/css; charset=utf-8" }));
  // ここまでがログイン不要。以降のルートはすべて認証する
  app.route("/", authRoutes(deps));

  app.use(
    createMiddleware<AppEnv>(async (c, next) => {
      const token = readSessionToken(c);
      const user =
        token &&
        (await deps.store.read((db) =>
          findSessionUser(db, hashToken(token), deps.now().getTime()),
        ));
      if (!user) return c.redirect("/login", 303);
      c.set("user", user);
      await next();
    }),
  );

  app.get("/", (c) => {
    const home = { resident: "/availability", admin: "/admin/reservations", owner: "/reports" };
    return c.redirect(home[c.get("user").role], 303);
  });
  app.route("/", reservationRoutes(deps));
  app.route("/admin", adminRoutes(deps));
  app.route("/", reportRoutes(deps));

  app.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    const known = error instanceof DomainError;
    const busy = error instanceof WriteConflictError;
    if (!known) console.error(error);
    const message = known
      ? error.message
      : busy
        ? "混み合っています。少し待ってから、もう一度お試しください。"
        : "エラーが発生しました。時間をおいて、もう一度お試しください。";
    return c.html(errorPage(message), known ? error.status : busy ? 503 : 500);
  });

  return app;
}
