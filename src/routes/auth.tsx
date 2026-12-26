import { Hono } from "hono";
import { z } from "zod";
import { deliver } from "../mail/notify";
import {
  canSendLink,
  consumeLoginToken,
  deleteSession,
  findSessionUser,
  isLoginTokenValid,
  issueLoginToken,
} from "../repo/auth";
import { Layout } from "../views/layout";
import type { Deps } from "./context";
import {
  clearSessionCookie,
  hashToken,
  newToken,
  readSessionToken,
  setSessionCookie,
} from "./session";

export const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());

function LoginForm({ error }: { error?: string }) {
  return (
    <Layout title="ログイン" {...(error ? { error } : {})}>
      <p>登録されているメールアドレスに、ログイン用のリンクを送ります。</p>
      <form method="post" action="/login">
        <label>
          メールアドレス
          <input type="email" name="email" required autocomplete="email" />
        </label>
        <button type="submit">リンクを送る</button>
      </form>
    </Layout>
  );
}

function Expired() {
  return (
    <Layout title="ログインできません">
      <p class="error">リンクの有効期限が切れているか、すでに使われています。</p>
      <p>
        <a href="/login">もう一度リンクを送る</a>
      </p>
    </Layout>
  );
}

export function authRoutes({ store, mailer, config, now }: Deps) {
  const routes = new Hono();

  routes.get("/login", (c) => c.html(<LoginForm />));

  routes.post("/login", async (c) => {
    const parsed = emailSchema.safeParse((await c.req.parseBody()).email);
    if (!parsed.success) {
      return c.html(<LoginForm error="メールアドレスを確認してください" />, 400);
    }
    const email = parsed.data;
    const at = now().getTime();
    const { adminEmail } = config;
    if (await store.read((db) => canSendLink(db, email, adminEmail, at))) {
      const token = newToken();
      const tokenHash = hashToken(token);
      const issued = await store.write((db) =>
        issueLoginToken(db, { email, adminEmail, tokenHash, now: at }),
      );
      if (issued) {
        // 失敗しても画面は変えない (登録の有無が分かるため)。ログには残る
        await deliver(mailer, [
          {
            to: email,
            subject: "【駐車場予約】ログイン用リンク",
            text: `次のリンクを開いてログインしてください (15分間有効、1回限り)。\n\n${config.appUrl}/login/verify?token=${token}\n`,
          },
        ]);
      }
    }
    return c.html(
      <Layout title="メールを確認してください">
        <p>
          登録されているアドレスであれば、ログイン用のリンクを送りました。リンクは15分間有効です。
        </p>
      </Layout>,
    );
  });

  // メールの自動スキャンがリンクを開いても消費しないように、ここではDBを変更しない
  routes.get("/login/verify", (c) =>
    c.html(
      <Layout title="ログインの確認">
        <form method="post" action="/login/verify">
          <input type="hidden" name="token" value={c.req.query("token") ?? ""} />
          <button type="submit">ログインする</button>
        </form>
      </Layout>,
    ),
  );

  routes.post("/login/verify", async (c) => {
    const token = (await c.req.parseBody()).token;
    if (typeof token !== "string" || !token) return c.html(<Expired />, 400);
    const session = newToken();
    const input = { tokenHash: hashToken(token), sessionHash: hashToken(session) };
    const at = now().getTime();
    // 未ログインで呼べるので、有効なトークンでなければ書き込まない
    const ok =
      (await store.read((db) => isLoginTokenValid(db, input.tokenHash, at))) &&
      (await store.write((db) => consumeLoginToken(db, { ...input, now: at })));
    if (!ok) return c.html(<Expired />, 400);
    setSessionCookie(c, session, config.appUrl);
    return c.redirect("/", 303);
  });

  routes.post("/logout", async (c) => {
    const token = readSessionToken(c);
    if (token) {
      const hash = hashToken(token);
      const at = now().getTime();
      if (await store.read((db) => findSessionUser(db, hash, at))) {
        await store.write((db) => deleteSession(db, hash));
      }
    }
    clearSessionCookie(c);
    return c.redirect("/login", 303);
  });

  return routes;
}
