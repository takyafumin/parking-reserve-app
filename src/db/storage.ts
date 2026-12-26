/** DBファイル1つ分の条件付き読み書き。S3・ローカルファイル・テスト用を差し替える。 */
export interface ObjectStorage {
  /** ifNoneMatch の ETag と一致すれば not-modified を返す。 */
  get(ifNoneMatch?: string): Promise<GetResult>;
  /** ifMatch があれば一致する場合だけ、なければオブジェクトが無い場合だけ書き込む。 */
  put(body: Uint8Array, ifMatch?: string): Promise<PutResult>;
}

export type GetResult =
  | { status: "ok"; body: Uint8Array; etag: string }
  | { status: "not-modified" }
  | { status: "not-found" };

export type PutResult = { status: "ok"; etag: string } | { status: "conflict" };
