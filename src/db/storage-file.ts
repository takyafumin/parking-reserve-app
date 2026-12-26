import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { ObjectStorage } from "./storage";

/** ローカル開発用。1プロセスで使う前提。 */
export function createFileStorage(path: string): ObjectStorage {
  const etagOf = (body: Uint8Array) => createHash("sha256").update(body).digest("hex");

  async function current(): Promise<{ body: Uint8Array; etag: string } | undefined> {
    try {
      const body = await readFile(path);
      return { body, etag: etagOf(body) };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  }

  return {
    async get(ifNoneMatch) {
      const found = await current();
      if (!found) return { status: "not-found" };
      if (found.etag === ifNoneMatch) return { status: "not-modified" };
      return { status: "ok", ...found };
    },

    async put(body, ifMatch) {
      const found = await current();
      if (found?.etag !== ifMatch) return { status: "conflict" };
      await mkdir(dirname(path), { recursive: true });
      const temporary = `${path}.${randomUUID()}.tmp`;
      await writeFile(temporary, body, { mode: 0o600 });
      await rename(temporary, path);
      return { status: "ok", etag: etagOf(body) };
    },
  };
}
