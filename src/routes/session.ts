import { createHash, randomBytes } from "node:crypto";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { SESSION_TTL_MS } from "../repo/auth";

const COOKIE = "session";

export const newToken = () => randomBytes(32).toString("base64url");
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export const readSessionToken = (c: Context) => getCookie(c, COOKIE);

export function setSessionCookie(c: Context, token: string, appUrl: string): void {
  setCookie(c, COOKIE, token, {
    path: "/",
    httpOnly: true,
    // http://localhost での開発時だけ外れる
    secure: appUrl.startsWith("https:"),
    sameSite: "Lax",
    maxAge: SESSION_TTL_MS / 1000,
  });
}

export function clearSessionCookie(c: Context): void {
  deleteCookie(c, COOKIE, { path: "/" });
}
