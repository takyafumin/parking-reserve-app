import { S3Client } from "@aws-sdk/client-s3";
import { handle } from "@hono/aws-lambda";
import { createApp } from "./app";
import { requireEnv, toConfig } from "./config";
import { createS3Storage } from "./db/storage-s3";
import { createStore } from "./db/store";
import { createSesMailer } from "./mail/mailer";

const app = createApp({
  store: createStore(
    createS3Storage(new S3Client({}), requireEnv("DB_BUCKET"), requireEnv("DB_KEY")),
  ),
  mailer: createSesMailer(requireEnv("MAIL_FROM")),
  config: toConfig(requireEnv("APP_URL"), requireEnv("ADMIN_EMAIL")),
  now: () => new Date(),
});

export const handler = handle(app);
