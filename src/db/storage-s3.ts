import { GetObjectCommand, PutObjectCommand, type S3Client } from "@aws-sdk/client-s3";
import type { ObjectStorage } from "./storage";

function httpStatus(error: unknown): number | undefined {
  return (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
}

export function createS3Storage(
  client: Pick<S3Client, "send">,
  bucket: string,
  key: string,
): ObjectStorage {
  return {
    async get(ifNoneMatch) {
      try {
        const output = await client.send(
          new GetObjectCommand({ Bucket: bucket, Key: key, IfNoneMatch: ifNoneMatch }),
        );
        if (!output.Body || !output.ETag) throw new Error("S3の応答に本文かETagがありません");
        const body = await output.Body.transformToByteArray();
        return { status: "ok", body, etag: output.ETag };
      } catch (error) {
        if (httpStatus(error) === 304) return { status: "not-modified" };
        // NoSuchBucket (設定ミス) は「DBが無い」と区別する
        if ((error as Error).name === "NoSuchKey") return { status: "not-found" };
        throw error;
      }
    },

    async put(body, ifMatch) {
      try {
        const output = await client.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: key,
            Body: body,
            ...(ifMatch ? { IfMatch: ifMatch } : { IfNoneMatch: "*" }),
          }),
        );
        if (!output.ETag) throw new Error("S3の応答にETagがありません");
        return { status: "ok", etag: output.ETag };
      } catch (error) {
        const status = httpStatus(error);
        // 404 は If-Match の対象が削除された場合
        if (status === 412 || status === 409 || (ifMatch && status === 404)) {
          return { status: "conflict" };
        }
        throw error;
      }
    },
  };
}
