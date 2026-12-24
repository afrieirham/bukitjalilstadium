/**
 * Shared R2 S3-API setup for the isolated CI tools. Kept free of AWS SDK
 * imports so reasoning modules and tests can use the helpers without the
 * tool's dependencies installed; each tool constructs its own `S3Client` with
 * `r2ClientConfig`.
 */

export interface R2Environment {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
}

export function requireR2Environment(
  source: Record<string, string | undefined>,
): R2Environment {
  const values = {
    R2_ACCOUNT_ID: source.R2_ACCOUNT_ID,
    R2_ACCESS_KEY_ID: source.R2_ACCESS_KEY_ID,
    R2_SECRET_ACCESS_KEY: source.R2_SECRET_ACCESS_KEY,
    R2_BUCKET: source.R2_BUCKET,
  };
  const missing = Object.entries(values)
    .filter(([, value]) => !value)
    .map(([name]) => name);

  if (missing.length > 0) {
    throw new Error(`missing R2 configuration: ${missing.join(", ")}`);
  }

  return {
    accountId: values.R2_ACCOUNT_ID!,
    accessKeyId: values.R2_ACCESS_KEY_ID!,
    secretAccessKey: values.R2_SECRET_ACCESS_KEY!,
    bucket: values.R2_BUCKET!,
  };
}

export function r2ClientConfig(env: {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
}) {
  return {
    region: "auto",
    endpoint: `https://${env.accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: env.accessKeyId,
      secretAccessKey: env.secretAccessKey,
    },
  };
}

export function isS3NotFound(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const candidate = error as {
    name?: string;
    $metadata?: { httpStatusCode?: number };
  };
  return (
    candidate.name === "NoSuchKey" ||
    candidate.name === "NotFound" ||
    candidate.$metadata?.httpStatusCode === 404
  );
}
