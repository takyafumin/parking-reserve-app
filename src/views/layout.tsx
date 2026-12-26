import { raw } from "hono/html";
import type { Child } from "hono/jsx";
import type { Role, User } from "../repo/users";

export const ROLE_LABELS: Record<Role, string> = {
  resident: "入居者",
  admin: "管理者",
  owner: "オーナー",
};

const NAV: Record<Role, [string, string][]> = {
  resident: [
    ["/availability", "空き確認・申請"],
    ["/reservations", "自分の予約"],
  ],
  admin: [
    ["/admin/reservations", "予約"],
    ["/availability", "空き"],
    ["/admin/spaces", "区画"],
    ["/admin/users", "利用者"],
    ["/reports", "集計"],
  ],
  owner: [["/reports", "集計"]],
};

export const FLASH: Record<string, string> = {
  requested: "申請しました",
  approved: "承認しました",
  rejected: "却下しました",
  cancelled: "取り消しました",
  saved: "保存しました",
};

export function Layout(props: {
  title: string;
  user?: User;
  flash?: string | undefined;
  mailFailed?: boolean;
  error?: string;
  children?: Child;
}) {
  const { title, user, flash, mailFailed, error, children } = props;
  const message = flash ? FLASH[flash] : undefined;
  return (
    <>
      {raw("<!DOCTYPE html>")}
      <html lang="ja">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>{`${title} | 駐車場予約`}</title>
          <link rel="stylesheet" href="/style.css" />
        </head>
        <body>
          <header>
            <strong>駐車場予約</strong>
            {user && (
              <>
                <nav>
                  {NAV[user.role].map(([href, label]) => (
                    <a href={href}>{label}</a>
                  ))}
                </nav>
                <form method="post" action="/logout">
                  <span>
                    {user.name} ({ROLE_LABELS[user.role]})
                  </span>
                  <button type="submit" class="secondary">
                    ログアウト
                  </button>
                </form>
              </>
            )}
          </header>
          <main>
            <h1>{title}</h1>
            {message && <p class="notice">{message}</p>}
            {mailFailed && (
              <p class="error">
                メールを送信できませんでした。操作は保存されています。必要に応じて直接連絡してください。
              </p>
            )}
            {error && <p class="error">{error}</p>}
            {children}
          </main>
        </body>
      </html>
    </>
  );
}
