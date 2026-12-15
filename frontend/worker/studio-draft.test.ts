import { beforeEach, describe, expect, it, vi } from "vitest";
import { getAdminAccess } from "../src/modules/admin/access";
import { MAX_DRAFT_BYTES } from "../src/modules/admin/draft";
import { handleStudioDraft, STUDIO_DRAFT_PATH } from "./studio-draft";

vi.mock("../src/modules/admin/access", () => ({ getAdminAccess: vi.fn() }));

const origin = "https://portfolio.example";
const version = `"${"a".repeat(32)}"`;
const draft = JSON.stringify({
  version: 3, projects: [], translations: [["Engineer", "Ingeniera"]],
  cv: { name: "Example Owner", headline: "Engineer", location: "", email: "", phone: "", summary: "",
    experience: [], selectedProjects: [], education: [], training: [], skills: [], languages: [], includeProjects: false },
});

function put(headers: Record<string, string> = { "If-None-Match": "*" }, body = draft) {
  return new Request(origin + STUDIO_DRAFT_PATH, {
    method: "PUT", headers: { Origin: origin, "Content-Type": "application/json", ...headers }, body,
  });
}

describe("private Studio draft endpoint", () => {
  const store = { get: vi.fn(), put: vi.fn() };
  const env = { PORTFOLIO_STAGE: "prod", STUDIO_DRAFTS: store };

  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getAdminAccess).mockResolvedValue("owner");
  });

  it("requires the signed owner and production before reaching storage", async () => {
    vi.mocked(getAdminAccess).mockResolvedValueOnce("denied");
    expect((await handleStudioDraft(put(), env)).status).toBe(404);
    expect((await handleStudioDraft(put(), { ...env, PORTFOLIO_STAGE: "dev" })).status).toBe(404);
    expect(store.put).not.toHaveBeenCalled();
  });

  it("loads only the current draft and sets private response headers", async () => {
    const request = new Request(origin + STUDIO_DRAFT_PATH);
    store.get.mockResolvedValueOnce(null).mockResolvedValueOnce({
      body: new Response(draft).body, size: new TextEncoder().encode(draft).byteLength, httpEtag: version,
    });
    expect((await handleStudioDraft(request, env)).status).toBe(204);
    const response = await handleStudioDraft(request, env);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(response.headers.get("ETag")).toBe(version);
    expect(await response.json()).toEqual(JSON.parse(draft));
    expect(store.get).toHaveBeenCalledWith("studio/current.json");
  });

  it("creates conditionally and refuses to overwrite a concurrent change", async () => {
    store.put.mockResolvedValueOnce({ httpEtag: version }).mockResolvedValueOnce(null);
    const created = await handleStudioDraft(put(), env);
    expect(created.status).toBe(204);
    expect(created.headers.get("ETag")).toBe(version);
    expect(JSON.parse(store.put.mock.calls[0][1])).toEqual(JSON.parse(draft));
    expect(store.put.mock.calls[0][2].onlyIf.get("If-None-Match")).toBe("*");
    expect((await handleStudioDraft(put({ "If-Match": version }), env)).status).toBe(412);
    expect(store.put.mock.calls[1][2].onlyIf.get("If-Match")).toBe(version);
  });

  it("rejects cross-origin, unversioned, oversized and invalid saves before storage", async () => {
    expect((await handleStudioDraft(put({ Origin: "https://other.example" }), env)).status).toBe(403);
    expect((await handleStudioDraft(put({}), env)).status).toBe(428);
    expect((await handleStudioDraft(put({ "If-None-Match": "*" }, " ".repeat(MAX_DRAFT_BYTES + 1)), env)).status).toBe(413);
    expect((await handleStudioDraft(put({ "If-None-Match": "*" }, "{}"), env)).status).toBe(400);
    expect(store.put).not.toHaveBeenCalled();
  });
});
