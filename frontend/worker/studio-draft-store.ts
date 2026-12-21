import { MAX_DRAFT_BYTES, parseDraft, type StudioDraft } from "../src/modules/admin/draft";

export const STUDIO_DRAFT_KEY = "studio/current.json";
export const STUDIO_DRAFT_ETAG_PATTERN = /^"[a-f0-9]{32}"$/;

export const STUDIO_PRIVATE_HEADERS: Readonly<Record<string, string>> = {
  "Cache-Control": "private, no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
};

export type ObjectVersion = { httpEtag: string };

export type StudioDraftBucket = {
  get(key: string): Promise<({ body: ReadableStream<Uint8Array>; size: number } & ObjectVersion) | null>;
  put(key: string, value: string, options: {
    onlyIf: Headers;
    httpMetadata: { contentType: string; cacheControl: string };
  }): Promise<ObjectVersion | null>;
};

export type ReadDraftRecordResult =
  | { readonly status: "empty" }
  | { readonly status: "ok"; readonly draft: StudioDraft; readonly revision: string }
  | { readonly status: "invalid" };

export type WriteDraftRecordResult =
  | { readonly status: "saved"; readonly draft: StudioDraft; readonly revision: string }
  | { readonly status: "conflict" }
  | { readonly status: "invalid-revision" }
  | { readonly status: "too-large" }
  | { readonly status: "invalid-draft" }
  | { readonly status: "error" };

export function isValidDraftEtag(value: string | null | undefined): value is string {
  return typeof value === "string" && STUDIO_DRAFT_ETAG_PATTERN.test(value);
}

export async function readBoundedUtf8Stream(
  stream: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): Promise<{ text: string } | { status: 400 | 413 }> {
  const reader = stream?.getReader();
  if (!reader) return { status: 400 };
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let count = 0;
  let text = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      count += value.byteLength;
      if (count > maxBytes) {
        await reader.cancel();
        return { status: 413 };
      }
      text += decoder.decode(value, { stream: true });
    }
    return { text: text + decoder.decode() };
  } catch {
    return { status: 400 };
  } finally {
    reader.releaseLock();
  }
}

export function serializeValidatedDraft(rawText: string): { body: string; draft: StudioDraft } | { status: 400 | 413 } {
  let draft: StudioDraft;
  try {
    draft = parseDraft(rawText);
  } catch {
    return { status: 400 };
  }
  const body = JSON.stringify(draft);
  if (new TextEncoder().encode(body).byteLength > MAX_DRAFT_BYTES) {
    return { status: 413 };
  }
  return { body, draft };
}

export async function readDraftRecord(bucket: StudioDraftBucket): Promise<ReadDraftRecordResult> {
  const existing = await bucket.get(STUDIO_DRAFT_KEY);
  if (!existing) return { status: "empty" };
  if (existing.size > MAX_DRAFT_BYTES || !isValidDraftEtag(existing.httpEtag)) {
    return { status: "invalid" };
  }
  const decoded = await readBoundedUtf8Stream(existing.body, MAX_DRAFT_BYTES);
  if (!("text" in decoded)) return { status: "invalid" };
  try {
    return { status: "ok", draft: parseDraft(decoded.text), revision: existing.httpEtag };
  } catch {
    return { status: "invalid" };
  }
}

export async function writeDraftRecord(
  bucket: StudioDraftBucket,
  draft: StudioDraft,
  expectedRevision: string | null,
): Promise<WriteDraftRecordResult> {
  if (expectedRevision !== null && !isValidDraftEtag(expectedRevision)) {
    return { status: "invalid-revision" };
  }
  const serialized = serializeValidatedDraft(JSON.stringify(draft));
  if (!("body" in serialized)) {
    return serialized.status === 413 ? { status: "too-large" } : { status: "invalid-draft" };
  }
  const condition = new Headers(expectedRevision === null ? { "If-None-Match": "*" } : { "If-Match": expectedRevision });
  const saved = await bucket.put(STUDIO_DRAFT_KEY, serialized.body, {
    onlyIf: condition,
    httpMetadata: { contentType: "application/json", cacheControl: "private, no-store" },
  });
  if (!saved) return { status: "conflict" };
  if (!isValidDraftEtag(saved.httpEtag)) return { status: "error" };
  return { status: "saved", draft: serialized.draft, revision: saved.httpEtag };
}
