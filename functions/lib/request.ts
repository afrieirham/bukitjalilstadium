export type JsonObjectReadResult =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; status: 400 | 413; error: string };

export interface ReadJsonObjectOptions {
  maxBytes: number;
  allowEmpty?: boolean;
}

/**
 * Reads a JSON object from a request without letting malformed input become a
 * 500 or a large body consume unbounded memory. Empty bodies are optional so
 * endpoints with defaults (like cleanup) can keep working with no body.
 */
export async function readJsonObject(
  request: Request,
  { maxBytes, allowEmpty = false }: ReadJsonObjectOptions,
): Promise<JsonObjectReadResult> {
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    const declaredBytes = Number(declared);
    if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
      return { ok: false, status: 413, error: "Request body is too large." };
    }
  }

  let text = "";
  try {
    if (request.body) {
      const reader = request.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;

      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;

        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          return {
            ok: false,
            status: 413,
            error: "Request body is too large.",
          };
        }

        chunks.push(value);
      }

      const bytes = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
      text = new TextDecoder().decode(bytes);
    }
  } catch {
    return {
      ok: false,
      status: 400,
      error: "Could not read the request body.",
    };
  }

  if (text.trim().length === 0) {
    if (allowEmpty) return { ok: true, value: {} };
    return {
      ok: false,
      status: 400,
      error: "Request body must be a JSON object.",
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return {
      ok: false,
      status: 400,
      error: "Request body must be valid JSON.",
    };
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return {
      ok: false,
      status: 400,
      error: "Request body must be a JSON object.",
    };
  }

  return { ok: true, value: parsed as Record<string, unknown> };
}
