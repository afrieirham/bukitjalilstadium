/**
 * Minimal declarations for the isolated CI tool runtime dependencies.
 *
 * `sharp` and `@aws-sdk/client-s3` are installed only under `tools/<tool>` so
 * sharp's native binary never enters the Pages build, and the root TypeScript
 * project cannot resolve their shipped types from the root `node_modules`.
 * These declarations cover exactly the API surfaces the watermark and
 * contribution-actions tools use.
 */

declare module "sharp" {
  interface SharpMetadata {
    width?: number;
    height?: number;
  }

  interface SharpComposite {
    input: Buffer;
    top?: number;
    left?: number;
  }

  interface SharpFormatOptions {
    quality?: number;
  }

  interface Sharp {
    metadata(): Promise<SharpMetadata>;
    rotate(angle: number): Sharp;
    composite(images: SharpComposite[]): Sharp;
    toFormat(format: "jpeg" | "png", options?: SharpFormatOptions): Sharp;
    toBuffer(): Promise<Buffer>;
  }

  function sharp(input: Buffer): Sharp;
  export default sharp;
}

declare module "@aws-sdk/client-s3" {
  export interface S3ClientConfig {
    region: string;
    endpoint: string;
    credentials: {
      accessKeyId: string;
      secretAccessKey: string;
    };
  }

  export interface GetObjectInput {
    Bucket: string;
    Key: string;
  }

  export interface GetObjectOutput {
    Body?: {
      transformToByteArray(): Promise<Uint8Array>;
    };
    ContentType?: string;
    Metadata?: Record<string, string>;
  }

  export interface HeadObjectInput {
    Bucket: string;
    Key: string;
  }

  export interface HeadObjectOutput {
    Metadata?: Record<string, string>;
  }

  export interface CopyObjectInput {
    Bucket: string;
    Key: string;
    CopySource: string;
  }

  export interface PutObjectInput {
    Bucket: string;
    Key: string;
    Body: Buffer;
    ContentType: string;
    CacheControl: string;
    Metadata?: Record<string, string>;
  }

  export interface DeleteObjectInput {
    Bucket: string;
    Key: string;
  }

  export class GetObjectCommand {
    readonly __commandType: "GetObject";
    constructor(input: GetObjectInput);
  }

  export class HeadObjectCommand {
    readonly __commandType: "HeadObject";
    constructor(input: HeadObjectInput);
  }

  export class CopyObjectCommand {
    readonly __commandType: "CopyObject";
    constructor(input: CopyObjectInput);
  }

  export class PutObjectCommand {
    readonly __commandType: "PutObject";
    constructor(input: PutObjectInput);
  }

  export class DeleteObjectCommand {
    readonly __commandType: "DeleteObject";
    constructor(input: DeleteObjectInput);
  }

  export class S3Client {
    constructor(config: S3ClientConfig);
    send(command: GetObjectCommand): Promise<GetObjectOutput>;
    send(command: HeadObjectCommand): Promise<HeadObjectOutput>;
    send(
      command: CopyObjectCommand | PutObjectCommand | DeleteObjectCommand,
    ): Promise<unknown>;
  }
}
