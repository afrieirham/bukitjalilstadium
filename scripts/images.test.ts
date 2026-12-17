import { expect, test } from "vitest";

import {
  detectImageFormat,
  stripLocationMetadata,
} from "../functions/lib/images.ts";

function bytes(...parts: number[][]): Uint8Array {
  return Uint8Array.from(parts.flat());
}

function contains(haystack: Uint8Array, needle: number[]): boolean {
  outer: for (let i = 0; i <= haystack.length - needle.length; i += 1) {
    for (let j = 0; j < needle.length; j += 1) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return true;
  }
  return false;
}

const SOI = [0xff, 0xd8];
const EOI = [0xff, 0xd9];

function jpegApp0(): number[] {
  return [0xff, 0xe0, 0x00, 0x04, 0x00, 0x00];
}

function jpegApp1(): number[] {
  return [0xff, 0xe1, 0x00, 0x06, 0x45, 0x58, 0x49, 0x46];
}

function jpegScan(): number[] {
  return [0xff, 0xda, 0x00, 0x02, 0x01, 0x02, 0x03];
}

function pngSignature(): number[] {
  return [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
}

function pngChunk(type: string, data: number[]): number[] {
  const length = data.length;
  return [
    (length >>> 24) & 255,
    (length >>> 16) & 255,
    (length >>> 8) & 255,
    length & 255,
    ...[...type].map((character) => character.charCodeAt(0)),
    ...data,
    0,
    0,
    0,
    0,
  ];
}

test("recognises the formats we accept and nothing else", () => {
  expect(detectImageFormat(bytes(SOI, EOI))).toBe("jpeg");
  expect(detectImageFormat(bytes(pngSignature()))).toBe("png");
  expect(detectImageFormat(new TextEncoder().encode("<html>"))).toBeNull();
  expect(
    detectImageFormat(bytes([0xff, 0xd8])),
    "a lone start-of-image marker is a truncated file, not a JPEG",
  ).toBeNull();
  expect(detectImageFormat(bytes([0x89, 0x50]))).toBeNull();
});

test("drops the JPEG segment that carries location data", () => {
  const original = bytes(SOI, jpegApp0(), jpegApp1(), jpegScan(), EOI);
  const stripped = stripLocationMetadata(original, "jpeg");

  expect(contains(stripped, jpegApp1())).toBe(false);
  expect(contains(stripped, jpegApp0())).toBe(true);
  expect(contains(stripped, jpegScan())).toBe(true);
  expect([...stripped.subarray(0, 2)]).toEqual(SOI);
  expect([...stripped.subarray(-2)]).toEqual(EOI);
  expect(stripped.length).toBe(original.length - jpegApp1().length);
});

test("leaves an already-clean JPEG alone", () => {
  const original = bytes(SOI, jpegApp0(), jpegScan(), EOI);

  expect([...stripLocationMetadata(original, "jpeg")]).toEqual([...original]);
});

test("drops the PNG chunk that carries location data but keeps the rest", () => {
  const ihdr = pngChunk("IHDR", [1, 2, 3, 4]);
  const exif = pngChunk("eXIf", [9, 9, 9]);
  const text = pngChunk("tEXt", [65, 66]);
  const iend = pngChunk("IEND", []);
  const original = bytes(pngSignature(), ihdr, exif, text, iend);
  const stripped = stripLocationMetadata(original, "png");

  expect(contains(stripped, exif)).toBe(false);
  expect(contains(stripped, ihdr)).toBe(true);
  expect(contains(stripped, text)).toBe(true);
  expect(contains(stripped, iend)).toBe(true);
  expect(stripped.length).toBe(original.length - exif.length);
});

test("keeps the PNG signature intact", () => {
  const original = bytes(
    pngSignature(),
    pngChunk("IHDR", [1]),
    pngChunk("IEND", []),
  );
  const stripped = stripLocationMetadata(original, "png");

  expect([...stripped.subarray(0, 8)]).toEqual(pngSignature());
});

test("returns a malformed PNG with an oversized chunk length untouched", () => {
  const oversized = [0x80, 0x00, 0x00, 0x00];
  const original = bytes(pngSignature(), oversized, [0x49, 0x48, 0x44, 0x52]);
  const stripped = stripLocationMetadata(original, "png");

  expect([...stripped]).toEqual([...original]);
});
