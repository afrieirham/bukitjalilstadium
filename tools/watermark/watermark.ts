/**
 * Publish-time watermarking for new Contribution photos (ADR 0005).
 *
 * Runs in CI, after a Contribution is merged, against the photos that push
 * added or changed. Each photo is copied into the private originals bucket,
 * then downloaded from R2, composited with the tiled wordmark, and written back
 * to the same key with a marker in its object metadata — so the URL and the
 * Contribution JSON do not change, a pristine master survives, and a re-run is
 * a no-op. Legacy `seats/*` photos are never touched; the plan module filters
 * them out.
 *
 * Usage: node watermark.ts <file-list>   (one changed JSON path per line)
 *
 * Required environment: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID,
 * R2_SECRET_ACCESS_KEY, R2_BUCKET, R2_ORIGINALS_BUCKET.
 */

import { readFileSync } from "node:fs";

import {
  CopyObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import sharp from "sharp";

import {
  isS3NotFound,
  r2ClientConfig,
  requireR2Environment,
} from "../../scripts/r2.ts";
import {
  photoKeysFromContributions,
  planWatermarks,
  WATERMARKED_METADATA_KEY,
  WATERMARKED_METADATA_VALUE,
  watermarkSvg,
  type WatermarkContribution,
} from "../../scripts/watermark-plan.ts";

const JPEG_QUALITY = 90;
const IMMUTABLE = "public, max-age=31536000, immutable";

interface WatermarkEnv {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  originalsBucket: string;
}

const fileList = process.argv[2] ?? process.env.CHANGED_FILES ?? "";
const changedFiles = readFileList(fileList);

if (changedFiles.length === 0) {
  console.log("watermark: no Contribution files changed, nothing to do");
  process.exit(0);
}

const contributions = changedFiles
  .map(parseJson)
  .filter(
    (contribution): contribution is WatermarkContribution =>
      contribution !== null,
  );

const candidates = photoKeysFromContributions(contributions);
if (candidates.length === 0) {
  console.log("watermark: no new pending photos to watermark");
  process.exit(0);
}

const env = requireEnv();
const client = new S3Client(r2ClientConfig(env));

const alreadyDone: string[] = [];
for (const key of candidates) {
  if (await isWatermarked(key)) alreadyDone.push(key);
}

const todo = planWatermarks({ contributions, watermarked: alreadyDone });

if (alreadyDone.length > 0) {
  console.log(
    `watermark: ${alreadyDone.length} photo(s) already watermarked, skipped`,
  );
}

if (todo.length === 0) {
  console.log("watermark: nothing new to watermark");
  process.exit(0);
}

let failed = 0;
for (const key of todo) {
  try {
    await watermark(key);
    console.log(`watermark: ${key}`);
  } catch (error) {
    failed += 1;
    console.error(`watermark: failed on ${key}:`, error);
  }
}

console.log(`watermark: ${todo.length - failed}/${todo.length} done`);
if (failed > 0) process.exitCode = 1;

async function watermark(key: string): Promise<void> {
  // Archive the pristine copy first. If this fails, the photo is left untouched
  // rather than overwritten, so the original is never lost.
  await archive(key);

  const object = await client.send(
    new GetObjectCommand({ Bucket: env.bucket, Key: key }),
  );
  if (!object.Body) throw new Error(`watermark: empty object for ${key}`);

  const bytes = Buffer.from(await object.Body.transformToByteArray());

  const image = sharp(bytes);
  const { width, height } = await image.metadata();

  const overlay = Buffer.from(watermarkSvg(width, height));
  const png = key.endsWith(".png");

  const pipeline = image.composite([{ input: overlay, top: 0, left: 0 }]);
  const formatted = png
    ? pipeline.toFormat("png")
    : pipeline.toFormat("jpeg", { quality: JPEG_QUALITY });
  const output = await formatted.toBuffer();

  await client.send(
    new PutObjectCommand({
      Bucket: env.bucket,
      Key: key,
      Body: output,
      ContentType: png ? "image/png" : "image/jpeg",
      CacheControl: IMMUTABLE,
      Metadata: { [WATERMARKED_METADATA_KEY]: WATERMARKED_METADATA_VALUE },
    }),
  );
}

/**
 * Copies the unwatermarked object into the private originals bucket under the
 * same key, so a pristine master survives the in-place overwrite. R2 has no
 * object versioning, so this is how the original is kept. Skips the copy if the
 * master is already there, which keeps a re-run cheap.
 */
async function archive(key: string): Promise<void> {
  try {
    await client.send(
      new HeadObjectCommand({ Bucket: env.originalsBucket, Key: key }),
    );
    return;
  } catch (error) {
    if (!isS3NotFound(error)) throw error;
  }

  await client.send(
    new CopyObjectCommand({
      Bucket: env.originalsBucket,
      Key: key,
      CopySource: `${env.bucket}/${key}`,
    }),
  );
}

async function isWatermarked(key: string): Promise<boolean> {
  try {
    const head = await client.send(
      new HeadObjectCommand({ Bucket: env.bucket, Key: key }),
    );
    return (
      head.Metadata?.[WATERMARKED_METADATA_KEY] === WATERMARKED_METADATA_VALUE
    );
  } catch (error) {
    if (isS3NotFound(error)) return false;
    throw error;
  }
}

function readFileList(path: string): string[] {
  if (!path) return [];
  try {
    return readFileSync(path, "utf8")
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

function parseJson(path: string): WatermarkContribution | null {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as WatermarkContribution;
  } catch (error) {
    console.warn(`watermark: skipping ${path}: ${messageFor(error)}`);
    return null;
  }
}

function requireEnv(): WatermarkEnv {
  try {
    const common = requireR2Environment(process.env);
    const originalsBucket = process.env.R2_ORIGINALS_BUCKET;
    if (!originalsBucket) throw new Error("missing R2_ORIGINALS_BUCKET");
    return { ...common, originalsBucket };
  } catch (error) {
    console.error(`watermark: ${messageFor(error)}`);
    process.exit(1);
  }
}

function messageFor(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
