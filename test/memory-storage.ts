import type { ObjectStorage } from "../src/db/storage";

/** S3の条件付きGET/PUTと同じ判定をするテスト用の実装。失敗も注入できる。 */
export class MemoryStorage implements ObjectStorage {
  body: Uint8Array | undefined;
  version = 0;
  puts = 0;
  conflicts = 0;
  notModified = 0;
  failNextGet = false;
  /** "before": 保存されずに失敗 / "after": 保存された後に応答が失われる */
  failNextPut: "before" | "after" | undefined;
  forcedConflicts = 0;

  private get etag(): string {
    return `"v${this.version}"`;
  }

  async get(ifNoneMatch?: string) {
    await tick();
    if (this.failNextGet) {
      this.failNextGet = false;
      throw new Error("get failed");
    }
    if (!this.body) return { status: "not-found" as const };
    if (ifNoneMatch === this.etag) {
      this.notModified++;
      return { status: "not-modified" as const };
    }
    return { status: "ok" as const, body: Uint8Array.from(this.body), etag: this.etag };
  }

  async put(body: Uint8Array, ifMatch?: string) {
    await tick();
    this.puts++;
    const failure = this.failNextPut;
    this.failNextPut = undefined;
    if (failure === "before") throw new Error("put failed");
    const matches = ifMatch === undefined ? !this.body : !!this.body && ifMatch === this.etag;
    if (!matches || this.forcedConflicts > 0) {
      this.forcedConflicts--;
      this.conflicts++;
      return { status: "conflict" as const };
    }
    this.body = Uint8Array.from(body);
    this.version++;
    // "after" はSDKの再送が 412 を受け取る状況
    if (failure === "after") return { status: "conflict" as const };
    return { status: "ok" as const, etag: this.etag };
  }
}

// 並行する操作が実際に交互に進むようにする
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
