import { getAdminAccess } from "@/modules/admin/access";
import { readCv } from "@/modules/admin/draft";
import { LOCAL_CV_MAX_BYTES, saveLocalCv } from "@/modules/admin/local-cv";

function status(code: number) {
  return new Response(null, { status: code, headers: { "Cache-Control": "private, no-store" } });
}

export async function PUT(request: Request) {
  if (await getAdminAccess(request.headers, process.env) !== "local-preview"
    || !process.env.PORTFOLIO_ADMIN_LOCAL_CV_PATH) return status(404);
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!host || !/^127\.0\.0\.1:[0-9]{1,5}$/.test(host) || origin !== `http://${host}`) return status(403);
  if (request.headers.get("content-type") !== "application/json") return status(415);
  const reader = request.body?.getReader();
  if (!reader) return status(400);
  let total = 0;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let input = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > LOCAL_CV_MAX_BYTES) {
        await reader.cancel();
        return status(413);
      }
      input += decoder.decode(value, { stream: true });
    }
    input += decoder.decode();
  } catch {
    return status(400);
  }
  let cv;
  try { cv = readCv(JSON.parse(input)); } catch { return status(400); }
  try { await saveLocalCv(cv); } catch { return status(503); }
  return status(204);
}
