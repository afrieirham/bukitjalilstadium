export const SITE_NAME = "BukitJalilStadium.com";
export const SITE_URL = "https://bukitjalilstadium.com";

const STORAGE_URL = "https://storage.bukitjalilstadium.com";

export function photoUrl(objectKey: string): string {
  return `${STORAGE_URL}/${objectKey}`;
}

export function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}
