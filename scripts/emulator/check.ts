/** run.sh から呼び、実際の AWS SDK とアプリのコードをエミュレータに対して確認する。 */
import assert from "node:assert/strict";
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  PutBucketVersioningCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { CreateEmailIdentityCommand, SESv2Client } from "@aws-sdk/client-sesv2";
import { createS3Storage } from "../../src/db/storage-s3";
import { createStore, WriteConflictError } from "../../src/db/store";
import { createSesMailer } from "../../src/mail/mailer";
import { createUser, listUsers } from "../../src/repo/users";

// 本物の AWS に接続しないための確認
assert.match(process.env.AWS_ENDPOINT_URL ?? "", /^https:\/\/127\.0\.0\.1:\d+$/);

const s3 = new S3Client({});
const Bucket = `parking-check-${Date.now()}`;

/** 応答の HTTP ステータス。失敗した場合もステータスを返す。 */
async function status(request: Promise<{ $metadata: { httpStatusCode?: number } }>) {
  try {
    return (await request).$metadata.httpStatusCode;
  } catch (error) {
    return (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
  }
}

const put = (Key: string, Body: string, condition: { IfMatch?: string; IfNoneMatch?: string }) =>
  status(s3.send(new PutObjectCommand({ Bucket, Key, Body, ...condition })));

/** 同じ条件の PUT を同時に送り、成功が1件だけであることを確認する。 */
async function race(condition: { IfMatch?: string; IfNoneMatch?: string }) {
  const results = await Promise.all(
    Array.from({ length: 20 }, (_, i) => put("race", String(i), condition)),
  );
  assert.equal(results.filter((code) => code === 200).length, 1);
  assert.equal(results.filter((code) => code === 412).length, 19);
}

async function step(title: string, run: () => Promise<void>) {
  await run();
  console.log(`ok  ${title}`);
}

await s3.send(new CreateBucketCommand({ Bucket }));
await s3.send(
  new PutBucketVersioningCommand({ Bucket, VersioningConfiguration: { Status: "Enabled" } }),
);

await step("S3の条件付き読み書き", async () => {
  const { ETag: old } = await s3.send(new PutObjectCommand({ Bucket, Key: "raw", Body: "v1" }));
  assert.ok(old);
  assert.equal(await put("raw", "x", { IfNoneMatch: "*" }), 412);
  assert.equal(await put("raw", "v2", { IfMatch: old }), 200);
  assert.equal(await put("raw", "v3", { IfMatch: old }), 412);
  const get = (Key: string, IfNoneMatch?: string) =>
    status(s3.send(new GetObjectCommand({ Bucket, Key, IfNoneMatch })));
  const { ETag: current } = await s3.send(new GetObjectCommand({ Bucket, Key: "raw" }));
  assert.ok(current);
  assert.equal(await get("raw", current), 304);
  assert.equal(await get("missing"), 404);
  await s3.send(new DeleteObjectCommand({ Bucket, Key: "raw" }));
  assert.equal(await put("raw", "v4", { IfMatch: current }), 404);
});

await step("同じ条件の同時PUTは1件だけ成功する", async () => {
  await race({ IfNoneMatch: "*" });
  const { ETag } = await s3.send(new GetObjectCommand({ Bucket, Key: "race" }));
  assert.ok(ETag);
  await race({ IfMatch: ETag });
});

for (const writers of [5, 10]) {
  await step(`別インスタンス${writers}件の同時書き込みで更新が失われない`, async () => {
    const instance = () => createStore(createS3Storage(s3, Bucket, `app-${writers}.db`));
    await instance().write(() => {});
    const emails = Array.from({ length: writers }, (_, i) => `u${i}@example.com`);
    const results = await Promise.allSettled(
      emails.map((email) =>
        instance().write((db) =>
          createUser(db, { email, name: "n", room: "101", role: "resident" }),
        ),
      ),
    );
    const succeeded = emails.filter((_, i) => results[i]?.status === "fulfilled");
    const saved = await instance().read((db) => listUsers(db).map((user) => user.email));
    assert.deepEqual(saved.sort(), succeeded.sort());
    for (const result of results) {
      if (result.status === "rejected") assert.ok(result.reason instanceof WriteConflictError);
    }
    // 1巡で1件は保存されるので、再実行の上限 (5回) 以内の件数はすべて成功する
    if (writers <= 5) assert.equal(succeeded.length, writers);
    console.log(`    ${writers}件中${succeeded.length}件を保存`);
  });
}

await step("未検証のアドレスからのSES送信は拒否される", async () => {
  await new SESv2Client({}).send(
    new CreateEmailIdentityCommand({ EmailIdentity: "from@example.com" }),
  );
  await assert.rejects(
    createSesMailer("from@example.com").send({ to: "a@example.com", subject: "s", text: "t" }),
    { name: "MessageRejected" },
  );
});

await step("Lambdaの入口からログイン要求がS3とSESまで届く", async () => {
  Object.assign(process.env, {
    DB_BUCKET: Bucket,
    DB_KEY: "lambda.db",
    MAIL_FROM: "from@example.com",
    ADMIN_EMAIL: "admin@example.com",
    APP_URL: "https://app.example.com",
  });
  const { handler } = await import("../../src/lambda");

  const invoke = async (method: string, path: string, body = "") => {
    // API Gateway HTTP API (ペイロード 2.0) のイベントのうち、アプリが使う項目
    const event = {
      version: "2.0",
      rawPath: path,
      rawQueryString: "",
      body,
      isBase64Encoded: false,
      headers: {
        host: "app.example.com",
        origin: "https://app.example.com",
        "content-type": "application/x-www-form-urlencoded",
      },
      requestContext: {
        domainName: "app.example.com",
        http: { method, path, sourceIp: "127.0.0.1" },
      },
    };
    const response = await handler(event as unknown as Parameters<typeof handler>[0]);
    return response.statusCode;
  };

  // 送信の失敗は画面に出さずログに残るので、ログで SES まで届いたことを確認する
  const logged: unknown[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => logged.push(...args);
  try {
    assert.equal(await invoke("GET", "/login"), 200);
    assert.equal(await invoke("POST", "/login", "email=admin%40example.com"), 200);
  } finally {
    console.error = original;
  }
  assert.ok(logged.some((value) => (value as Error).name === "MessageRejected"));
  const saved = await createStore(createS3Storage(s3, Bucket, "lambda.db")).read(listUsers);
  assert.deepEqual(
    saved.map((user) => user.email),
    ["admin@example.com"],
  );
});

console.log("すべて通りました");
