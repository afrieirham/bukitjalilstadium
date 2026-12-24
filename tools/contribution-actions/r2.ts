import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

import type {
  PendingPhotoObject,
  PendingPhotoStorage,
} from "../../scripts/contribution-actions-runner.ts";
import {
  isS3NotFound,
  r2ClientConfig,
  requireR2Environment,
} from "../../scripts/r2.ts";

export class R2PendingStorage implements PendingPhotoStorage {
  private client: S3Client | null = null;
  private bucket = "";

  async get(key: string): Promise<PendingPhotoObject | null> {
    const client = this.ensureClient();
    try {
      const object = await client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      if (!object.Body) throw new Error(`empty R2 object for ${key}`);

      return {
        bytes: await object.Body.transformToByteArray(),
        contentType:
          typeof object.ContentType === "string" ? object.ContentType : null,
        metadata: object.Metadata ?? null,
      };
    } catch (error) {
      if (isS3NotFound(error)) return null;
      throw error;
    }
  }

  async put(
    key: string,
    bytes: Uint8Array,
    options: {
      contentType: string;
      cacheControl: string;
      metadata: Record<string, string>;
    },
  ): Promise<void> {
    const client = this.ensureClient();
    await client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: Buffer.from(bytes),
        ContentType: options.contentType,
        CacheControl: options.cacheControl,
        Metadata: options.metadata,
      }),
    );
  }

  async delete(key: string): Promise<void> {
    const client = this.ensureClient();
    try {
      await client.send(
        new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
      );
    } catch (error) {
      if (isS3NotFound(error)) return;
      throw error;
    }
  }

  private ensureClient(): S3Client {
    if (this.client) return this.client;

    const env = requireR2Environment(process.env);
    this.bucket = env.bucket;
    this.client = new S3Client(r2ClientConfig(env));
    return this.client;
  }
}
