import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createFileStorage } from "../src/db/storage-file";
import { createS3Storage } from "../src/db/storage-s3";

const bytes = (text: string) => new TextEncoder().encode(text);

function fakeClient(reply: (input: Record<string, unknown>) => unknown) {
  const inputs: Record<string, unknown>[] = [];
  const client = {
    send: async (command: { input: Record<string, unknown> }) => {
      inputs.push(command.input);
      return reply(command.input);
    },
  };
  return { inputs, storage: createS3Storage(client as never, "bucket", "app.db") };
}

const s3Error =
  (status: number, name = "Error") =>
  () => {
    throw Object.assign(new Error(name), { name, $metadata: { httpStatusCode: status } });
  };

describe("S3 storage", () => {
  it("条件ヘッダを付ける", async () => {
    const { inputs, storage } = fakeClient(() => ({ ETag: '"e"' }));
    await storage.put(bytes("x"));
    await storage.put(bytes("x"), '"old"');
    expect(inputs[0]).toMatchObject({ IfNoneMatch: "*" });
    expect(inputs[0]).not.toHaveProperty("IfMatch");
    expect(inputs[1]).toMatchObject({ IfMatch: '"old"' });
    expect(inputs[1]).not.toHaveProperty("IfNoneMatch");
  });

  it("304と404を区別し、バケットが無いエラーは伝える", async () => {
    await expect(fakeClient(s3Error(304)).storage.get('"e"')).resolves.toEqual({
      status: "not-modified",
    });
    await expect(fakeClient(s3Error(404, "NoSuchKey")).storage.get()).resolves.toEqual({
      status: "not-found",
    });
    await expect(fakeClient(s3Error(404, "NoSuchBucket")).storage.get()).rejects.toThrow();
  });

  it("412と409は競合、その他はエラー", async () => {
    for (const status of [412, 409]) {
      await expect(fakeClient(s3Error(status)).storage.put(bytes("x"))).resolves.toEqual({
        status: "conflict",
      });
    }
    await expect(fakeClient(s3Error(403)).storage.put(bytes("x"))).rejects.toThrow();
  });
});

describe("file storage", () => {
  it("条件付きで読み書きする", async () => {
    const storage = createFileStorage(join(mkdtempSync(join(tmpdir(), "fs-")), "data", "app.db"));
    expect(await storage.get()).toEqual({ status: "not-found" });
    const first = await storage.put(bytes("a"));
    if (first.status !== "ok") throw new Error("保存できていない");
    expect(await storage.put(bytes("b"))).toEqual({ status: "conflict" });
    expect(await storage.get(first.etag)).toEqual({ status: "not-modified" });
    expect((await storage.put(bytes("b"), first.etag)).status).toBe("ok");
    expect(await storage.put(bytes("c"), first.etag)).toEqual({ status: "conflict" });
  });
});
