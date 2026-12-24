/**
 * A pending upload key. Only keys created by `/api/photos` have this shape,
 * which is what keeps legacy `seats/*` photos out of tools that rewrite
 * pending objects.
 */
const PENDING_PHOTO_KEY = /^pending\/[0-9a-f-]{36}\.(jpg|png)$/;

export function isPendingPhotoKey(key: unknown): key is string {
  return typeof key === "string" && PENDING_PHOTO_KEY.test(key);
}
