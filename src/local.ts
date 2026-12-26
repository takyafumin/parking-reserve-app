import { serve } from "@hono/node-server";
import { createApp } from "./app";
import { toConfig } from "./config";
import { createFileStorage } from "./db/storage-file";
import { createStore } from "./db/store";
import { consoleMailer } from "./mail/mailer";

const port = Number(process.env.PORT ?? 3000);
const config = toConfig(
  process.env.APP_URL ?? `http://localhost:${port}`,
  process.env.ADMIN_EMAIL ?? "admin@example.com",
);
const app = createApp({
  store: createStore(createFileStorage(process.env.DB_FILE ?? "data/app.db")),
  mailer: consoleMailer,
  config,
  now: () => new Date(),
});

// 開発用なので、この端末からのアクセスだけを受ける
serve({ fetch: app.fetch, port, hostname: "127.0.0.1" }, () => {
  console.log(`${config.appUrl} で起動しました (管理者: ${config.adminEmail})`);
});
