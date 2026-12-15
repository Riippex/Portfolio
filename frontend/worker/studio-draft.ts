import { getAdminAccess } from "../src/modules/admin/access";
import { MAX_DRAFT_BYTES, parseDraft } from "../src/modules/admin/draft";

export const STUDIO_DRAFT_PATH = "/admin/draft";
const draftKey = "studio/current.json";
const etagPattern = /^"[a-f0-9]{32}"$/;
const privateHeaders = {
  "Cache-Control": "private, no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
};

type ObjectVersion = { httpEtag: string };
export type StudioDraftBucket = {
  get(key: string): Promise<({ body: ReadableStream<Uint8Array>; size: number } & ObjectVersion) | null>;
  put(key: string, value: string, options: {
    onlyIf: Headers;
    httpMetadata: { contentType: string; cacheControl: string };
  }): Promise<ObjectVersion | null>;
};

type StudioDraftEnv = Readonly<Record<string, unknown>> & { STUDIO_DRAFTS?: StudioDraftBucket };

function reply(status: number, headers?: Record<string, string>) {
  return new Response(null, { status, headers: { ...privateHeaders, ...headers } });
}

async function readDraft(request: Request): Promise<{ body: string } | { status: number }> {
  const reader = request.body?.getReader();
  if (!reader) return { status: 400 } as const;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let count = 0;
  let text = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      count += value.byteLength;
      if (count > MAX_DRAFT_BYTES) {
        await reader.cancel();
        return { status: 413 } as const;
      }
      text += decoder.decode(value, { stream: true });
    }
    const body = JSON.stringify(parseDraft(text + decoder.decode()));
    return new TextEncoder().encode(body).byteLength <= MAX_DRAFT_BYTES
      ? { body } as const : { status: 413 } as const;
  } catch {
    return { status: 400 } as const;
  } finally {
    reader.releaseLock();
  }
}

export async function handleStudioDraft(request: Request, env: StudioDraftEnv): Promise<Response> {
  if (env.PORTFOLIO_STAGE !== "prod") return reply(404);
  const accessSettings = Object.fromEntries(Object.entries(env).filter(([, value]) => typeof value === "string")) as Record<string, string>;
  if (await getAdminAccess(request.headers, accessSettings) !== "owner") return reply(404);
  if (request.method !== "GET" && request.method !== "PUT") return reply(405, { Allow: "GET, PUT" });
  const bucket = env.STUDIO_DRAFTS;
  if (!bucket) return reply(503);

  try {
    if (request.method === "GET") {
      const existing = await bucket.get(draftKey);
      if (!existing) return reply(204);
      if (existing.size > MAX_DRAFT_BYTES || !etagPattern.test(existing.httpEtag)) return reply(503);
      return new Response(existing.body, { headers: {
        ...privateHeaders, "Content-Type": "application/json; charset=utf-8", ETag: existing.httpEtag,
      } });
    }

    if (request.headers.get("origin") !== new URL(request.url).origin) return reply(403);
    if (request.headers.get("content-type")?.toLowerCase() !== "application/json") return reply(415);
    const ifMatch = request.headers.get("if-match");
    const ifNoneMatch = request.headers.get("if-none-match");
    if (!(ifMatch !== null && etagPattern.test(ifMatch) && ifNoneMatch === null)
      && !(ifMatch === null && ifNoneMatch === "*")) return reply(428);
    if (Number(request.headers.get("content-length")) > MAX_DRAFT_BYTES) return reply(413);
    const payload = await readDraft(request);
    if (!("body" in payload)) return reply(payload.status);

    const condition = new Headers(ifMatch === null ? { "If-None-Match": "*" } : { "If-Match": ifMatch });
    const saved = await bucket.put(draftKey, payload.body, {
      onlyIf: condition, httpMetadata: { contentType: "application/json", cacheControl: "private, no-store" },
    });
    if (!saved) return reply(412);
    return reply(204, { ETag: saved.httpEtag });
  } catch {
    return reply(503);
  }
}
