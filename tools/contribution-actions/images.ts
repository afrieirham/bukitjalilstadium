import sharp from "sharp";

import type { ImageRotator } from "../../scripts/contribution-actions-runner.ts";
import type { RotationPlan } from "../../scripts/contribution-actions.ts";

const JPEG_QUALITY = 90;

export const sharpRotator: ImageRotator = {
  async rotate(bytes: Uint8Array, plan: RotationPlan): Promise<Uint8Array> {
    const pipeline = sharp(Buffer.from(bytes)).rotate(plan.clockwiseDegrees);
    const formatted =
      plan.format === "png"
        ? pipeline.toFormat("png")
        : pipeline.toFormat("jpeg", { quality: JPEG_QUALITY });
    return new Uint8Array(await formatted.toBuffer());
  },
};
