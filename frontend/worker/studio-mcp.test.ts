import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { StudioDraft } from "../src/modules/admin/draft";
import { handleStudioDraft, STUDIO_DRAFT_PATH } from "./studio-draft";
import type { StudioDraftBucket } from "./studio-draft-store";
import {
  adminMcpCounterKey,
  handleStudioMcp,
  MAX_MCP_REQUEST_BYTES,
  STUDIO_MCP_PATH,
  type StudioMcpEnv,
} from "./studio-mcp";

const origin = "https://portfolio.example";
const issuer = "https://portfolio-test.cloudflareaccess.com";
const webAudience = "a".repeat(64);
const mcpAudience = "c".repeat(64);
const ownerSubject = "7335d417-61da-459d-899c-0a01c76a2f94";
const secret = "synthetic-test-hmac-secret-0123456789";
const embeddedCover = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/";

function createSyntheticDraft(): StudioDraft {
  return {
    version: 3,
    projects: [
      {
        name: "Synthetic Atlas",
        summary: "Unpublished synthetic project.",
        cover: embeddedCover,
        coverAlt: "Atlas screenshot",
        publishedSlug: "atlas",
      },
    ],
    cv: {
      name: "Sofía Muñoz",
      headline: "Software Engineer",
      location: "Bogotá, Colombia",
      email: "owner-private@example.invalid",
      phone: "+57 300 111 2222",
      summary: "Designs verifiable distributed software.",
      experience: [
        {
          title: "Backend Engineer",
          organization: "Synthetic Systems",
          period: "2024 - Present",
          location: "Remote",
          bullets: ["Implemented stateless APIs."],
          technologies: ["TypeScript", "C#"],
        },
      ],
      selectedProjects: [],
      education: [
        {
          title: "Software Engineering",
          organization: "Synthetic University",
          period: "In progress",
          location: "Bogotá",
          bullets: [],
          technologies: [],
        },
      ],
      training: [],
      skills: [{ category: "Languages", names: ["TypeScript", "C#"] }],
      languages: [{ name: "Spanish", level: "native", note: "" }],
      includeProjects: true,
    },
    translations: [
      ["Software Engineer", "Ingeniera de software"],
      ["Designs verifiable distributed software.", "Diseña software distribuido verificable."],
    ],
  };
}

function createInMemoryR2Bucket(initial?: StudioDraft) {
  let versionCounter = 0;
  let stored: { value: string; etag: string } | null = initial
    ? { value: JSON.stringify(initial), etag: `"${(++versionCounter).toString(16).padStart(32, "0")}"` }
    : null;
  let beforeNextPut: (() => void) | null = null;

  const bucket: StudioDraftBucket & {
    getCurrentEtag(): string | null;
    getCurrentDraft(): StudioDraft | null;
    injectConcurrentWriteBeforeNextPut(next: StudioDraft): void;
  } = {
    getCurrentEtag: () => stored?.etag ?? null,
    getCurrentDraft: () => (stored ? JSON.parse(stored.value) as StudioDraft : null),
    injectConcurrentWriteBeforeNextPut(next: StudioDraft) {
      beforeNextPut = () => {
        stored = { value: JSON.stringify(next), etag: `"${(++versionCounter).toString(16).padStart(32, "0")}"` };
      };
    },
    async get() {
      if (!stored) return null;
      const bytes = new TextEncoder().encode(stored.value);
      return {
        body: new Response(bytes).body!,
        size: bytes.byteLength,
        httpEtag: stored.etag,
      };
    },
    async put(_key, value, options) {
      if (beforeNextPut) {
        const hook = beforeNextPut;
        beforeNextPut = null;
        hook();
      }
      const ifMatch = options.onlyIf.get("If-Match");
      const ifNoneMatch = options.onlyIf.get("If-None-Match");
      if (ifNoneMatch === "*") {
        if (stored !== null) return null;
      } else if (ifMatch !== null) {
        if (stored === null || stored.etag !== ifMatch) return null;
      } else {
        return null;
      }
      stored = { value, etag: `"${(++versionCounter).toString(16).padStart(32, "0")}"` };
      return { httpEtag: stored.etag };
    },
  };

  return bucket;
}

describe("Studio MCP endpoint (/admin/mcp)", () => {
  let mcpToken: string;
  let webToken: string;
  let wrongSubjectToken: string;
  let expiredToken: string;
  let limiterCalls: string[];
  let allowRateLimit: boolean;
  let bucket: ReturnType<typeof createInMemoryR2Bucket>;

  function makeEnv(overrides: Partial<StudioMcpEnv> = {}): StudioMcpEnv {
    return {
      PORTFOLIO_STAGE: "prod",
      PORTFOLIO_ADMIN_MCP_ENABLED: "true",
      PORTFOLIO_ADMIN_ACCESS_ISSUER: issuer,
      PORTFOLIO_ADMIN_ACCESS_AUDIENCE: webAudience,
      PORTFOLIO_ADMIN_MCP_ACCESS_AUDIENCE: mcpAudience,
      PORTFOLIO_ADMIN_ACCESS_SUBJECT: ownerSubject,
      ASSISTANT_PROXY_IDENTITY_SECRET: secret,
      RATE_LIMIT_ADMIN_MCP: {
        limit: async ({ key }) => {
          limiterCalls.push(key);
          return { success: allowRateLimit };
        },
      },
      STUDIO_DRAFTS: bucket,
      ...overrides,
    };
  }

  function mcpPost(body: unknown, headers: Record<string, string> = {}) {
    return new Request(origin + STUDIO_MCP_PATH, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "cf-access-jwt-assertion": mcpToken,
        ...headers,
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  }

  async function callTool(name: string, args: Record<string, unknown> = {}, env = makeEnv()) {
    const response = await handleStudioMcp(
      mcpPost({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      }),
      env,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(response.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    const envelope = await response.json() as {
      result?: { isError?: boolean; content: { type: string; text: string }[] };
      error?: { code: number; message: string };
    };
    return envelope;
  }

  beforeAll(async () => {
    const { privateKey, publicKey } = await generateKeyPair("RS256", { extractable: true });
    const jwk = { ...await exportJWK(publicKey), kid: "mcp-test-key", alg: "RS256", use: "sig" };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      expect(url).toBe(`${issuer}/cdn-cgi/access/certs`);
      return Response.json({ keys: [jwk] });
    }));

    const baseJwt = (aud: string, sub = ownerSubject) => new SignJWT({ type: "app", email: "owner@example.test" })
      .setProtectedHeader({ alg: "RS256", kid: jwk.kid })
      .setIssuer(issuer)
      .setAudience(aud)
      .setSubject(sub)
      .setIssuedAt()
      .setNotBefore("0s")
      .setExpirationTime("5m");

    mcpToken = await baseJwt(mcpAudience).sign(privateKey);
    webToken = await baseJwt(webAudience).sign(privateKey);
    wrongSubjectToken = await baseJwt(mcpAudience, "7335d417-61da-459d-899c-0a01c76a2f95").sign(privateKey);
    expiredToken = await baseJwt(mcpAudience).setExpirationTime(1).sign(privateKey);
  });

  afterAll(() => vi.unstubAllGlobals());

  beforeEach(() => {
    limiterCalls = [];
    allowRateLimit = true;
    bucket = createInMemoryR2Bucket(createSyntheticDraft());
  });

  it("stays disabled by default and blocks unauthorized, cross-audience, cross-origin, and non-POST requests", async () => {
    const disabled = await handleStudioMcp(mcpPost({ jsonrpc: "2.0", id: 1, method: "tools/list" }), makeEnv({
      PORTFOLIO_ADMIN_MCP_ENABLED: undefined,
    }));
    expect(disabled.status).toBe(404);
    expect(disabled.headers.get("Cache-Control")).toBe("private, no-store");
    expect(limiterCalls).toHaveLength(0);

    for (const badToken of ["", webToken, wrongSubjectToken, expiredToken, "not-a-jwt"]) {
      const headers: Record<string, string> = badToken ? { "cf-access-jwt-assertion": badToken } : {};
      const denied = await handleStudioMcp(
        new Request(origin + STUDIO_MCP_PATH, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
        }),
        makeEnv(),
      );
      expect(denied.status).toBe(401);
      expect(denied.headers.get("Cache-Control")).toBe("private, no-store");
    }

    // Shared web + MCP audience configuration fails closed.
    const sharedAud = await handleStudioMcp(mcpPost({ jsonrpc: "2.0", id: 1, method: "tools/list" }), makeEnv({
      PORTFOLIO_ADMIN_MCP_ACCESS_AUDIENCE: webAudience,
    }));
    expect(sharedAud.status).toBe(401);

    // Cross-origin browser request is denied.
    const crossOrigin = await handleStudioMcp(
      mcpPost({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { Origin: "https://evil.example" }),
      makeEnv(),
    );
    expect(crossOrigin.status).toBe(403);

    // Stateless server rejects GET and DELETE with 405 Allow: POST.
    for (const method of ["GET", "DELETE"]) {
      const wrongMethod = await handleStudioMcp(
        new Request(origin + STUDIO_MCP_PATH, {
          method,
          headers: { "cf-access-jwt-assertion": mcpToken, Accept: "text/event-stream" },
        }),
        makeEnv(),
      );
      expect(wrongMethod.status).toBe(405);
      expect(wrongMethod.headers.get("Allow")).toBe("POST");
    }
    expect(limiterCalls).toHaveLength(0);
  });

  it("enforces a dedicated per-owner pseudonymous rate limit and fails closed when unconfigured", async () => {
    const missingLimiter = await handleStudioMcp(
      mcpPost({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      makeEnv({ RATE_LIMIT_ADMIN_MCP: undefined }),
    );
    expect(missingLimiter.status).toBe(503);

    const missingSecret = await handleStudioMcp(
      mcpPost({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      makeEnv({ ASSISTANT_PROXY_IDENTITY_SECRET: "" }),
    );
    expect(missingSecret.status).toBe(503);

    allowRateLimit = false;
    const limited = await handleStudioMcp(mcpPost({ jsonrpc: "2.0", id: 1, method: "tools/list" }), makeEnv());
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBe("60");
    expect(limiterCalls).toHaveLength(1);
    const expectedKey = await adminMcpCounterKey(secret, "prod", ownerSubject);
    expect(limiterCalls[0]).toBe(expectedKey);
    expect(limiterCalls[0]).not.toContain(ownerSubject);

    // Oversized body is rejected before SDK parsing.
    const oversized = await handleStudioMcp(
      mcpPost(" ".repeat(MAX_MCP_REQUEST_BYTES + 1)),
      makeEnv({ RATE_LIMIT_ADMIN_MCP: { limit: async () => ({ success: true }) } }),
    );
    expect(oversized.status).toBe(413);
  });

  it("handles stateless MCP initialization, tool discovery, bounded reads, and full edit round-trips", async () => {
    const start = performance.now();
    const initResponse = await handleStudioMcp(
      mcpPost({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "synthetic-client", version: "1.0.0" },
        },
      }),
      makeEnv(),
    );
    expect(initResponse.status).toBe(200);
    expect(initResponse.headers.get("mcp-session-id")).toBeNull();
    const initJson = await initResponse.json() as { result: { serverInfo: { name: string }; capabilities: { tools: object } } };
    expect(initJson.result.serverInfo.name).toBe("rafael-portfolio-studio");
    expect(initJson.result.capabilities.tools).toBeDefined();

    const listResponse = await handleStudioMcp(
      mcpPost({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
      makeEnv(),
    );
    expect(listResponse.status).toBe(200);
    const listJson = await listResponse.json() as {
      result: {
        tools: {
          name: string;
          annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
          inputSchema?: { additionalProperties?: boolean; properties?: Record<string, unknown> };
        }[];
      };
    };
    expect(listJson.result.tools.map((t) => t.name).sort()).toEqual([
      "get_cv_section",
      "list_projects",
      "update_cv_fields",
      "update_cv_languages",
      "update_cv_skills",
      "upsert_cv_entry",
      "upsert_project",
    ]);
    for (const tool of listJson.result.tools) {
      expect(tool.inputSchema?.additionalProperties).toBe(false);
      if (tool.name === "list_projects" || tool.name === "get_cv_section") {
        expect(tool.annotations?.readOnlyHint).toBe(true);
        expect(tool.annotations?.destructiveHint).toBe(false);
      } else {
        expect(tool.annotations?.readOnlyHint).toBe(false);
        expect(tool.annotations?.destructiveHint).toBe(true);
      }
    }
    const cvFieldsTool = listJson.result.tools.find(tool => tool.name === "update_cv_fields");
    expect(cvFieldsTool?.inputSchema?.properties?.upsertTranslations).toMatchObject({
      type: "array",
      items: {
        type: "array",
        minItems: 2,
        maxItems: 2,
        items: { type: "string", minLength: 1, maxLength: 3000 },
      },
    });
    expect(JSON.stringify(cvFieldsTool?.inputSchema)).not.toContain('"prefixItems"');

    // 1. list_projects omits inline base64 cover bytes.
    const projectsEnvelope = await callTool("list_projects");
    expect(projectsEnvelope.result?.isError).toBeFalsy();
    const projectsText = projectsEnvelope.result!.content[0].text;
    expect(projectsText).not.toContain("data:image/jpeg");
    const projectsPayload = JSON.parse(projectsText) as { hasDraft: boolean; revision: string; projects: { coverKind: string; coverPath: string | null }[] };
    expect(projectsPayload.hasDraft).toBe(true);
    expect(projectsPayload.projects[0].coverKind).toBe("embedded");
    expect(projectsPayload.projects[0].coverPath).toBeNull();

    // 2. get_cv_section omits private email and phone.
    const profileEnvelope = await callTool("get_cv_section", { section: "profile" });
    const profileText = profileEnvelope.result!.content[0].text;
    expect(profileText).not.toContain("owner-private@example.invalid");
    expect(profileText).not.toContain("+57 300 111 2222");
    const profilePayload = JSON.parse(profileText) as { revision: string; data: { hasEmail: boolean; hasPhone: boolean } };
    expect(profilePayload.data.hasEmail).toBe(true);
    expect(profilePayload.data.hasPhone).toBe(true);

    // 3. update_cv_fields updates headline and reviewed Spanish translations.
    const cvUpdate = await callTool("update_cv_fields", {
      revision: profilePayload.revision,
      headline: "Principal Software Engineer",
      upsertTranslations: [["Principal Software Engineer", "Ingeniera principal de software"]],
    });
    expect(cvUpdate.result?.isError).toBeFalsy();
    const afterCvUpdate = JSON.parse(cvUpdate.result!.content[0].text) as { revision: string; translationCount: number };
    expect(afterCvUpdate.revision).not.toBe(profilePayload.revision);
    expect(afterCvUpdate.translationCount).toBe(3);

    // 4. upsert_cv_entry adds a new experience entry.
    const entryUpdate = await callTool("upsert_cv_entry", {
      revision: afterCvUpdate.revision,
      section: "experience",
      entry: {
        title: "AI Systems Engineer",
        organization: "Synthetic AI",
        period: "2026",
        location: "Remote",
        bullets: ["Designed MCP editing tools."],
        technologies: ["TypeScript", "Cloudflare Workers"],
      },
    });
    expect(entryUpdate.result?.isError).toBeFalsy();
    const afterEntry = JSON.parse(entryUpdate.result!.content[0].text) as { revision: string; action: string; index: number };
    expect(afterEntry.action).toBe("created");
    expect(afterEntry.index).toBe(1);

    // 5. upsert_project edits project summary without losing embedded JPEG cover bytes.
    const projectUpdate = await callTool("upsert_project", {
      revision: afterEntry.revision,
      index: 0,
      summary: "Updated via MCP while keeping cover intact.",
    });
    expect(projectUpdate.result?.isError).toBeFalsy();
    const afterProject = JSON.parse(projectUpdate.result!.content[0].text) as { revision: string; project: { coverKind: string } };
    expect(afterProject.project.coverKind).toBe("embedded");

    // 6. Browser GET /admin/draft reloads the exact full draft with intact covers, contact fields, and translations.
    const webGet = await handleStudioDraft(
      new Request(origin + STUDIO_DRAFT_PATH, { headers: { "cf-access-jwt-assertion": webToken } }),
      makeEnv(),
    );
    expect(webGet.status).toBe(200);
    expect(webGet.headers.get("ETag")).toBe(afterProject.revision);
    const reloaded = await webGet.json() as StudioDraft;
    expect(reloaded.cv.headline).toBe("Principal Software Engineer");
    expect(reloaded.cv.email).toBe("owner-private@example.invalid");
    expect(reloaded.cv.phone).toBe("+57 300 111 2222");
    expect(reloaded.cv.experience).toHaveLength(2);
    expect(reloaded.cv.education).toHaveLength(1);
    expect(reloaded.projects[0].cover).toBe(embeddedCover);
    expect(reloaded.projects[0].summary).toBe("Updated via MCP while keeping cover intact.");
    expect(reloaded.translations).toContainEqual(["Principal Software Engineer", "Ingeniera principal de software"]);
    expect(reloaded.translations).toContainEqual(["Software Engineer", "Ingeniera de software"]);

    // Representative batch stays fast (sanity check against serverless CPU overhead).
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it("rejects stale revisions, concurrent browser/MCP edits, and invalid typed inputs without corrupting storage", async () => {
    const initialRevision = bucket.getCurrentEtag()!;

    // Invalid typed edit (unsafe coverPath) returns tool error and does not advance revision.
    const badCover = await callTool("upsert_project", {
      revision: initialRevision,
      index: 0,
      coverPath: "https://attacker.example/image.webp",
    });
    expect(badCover.result?.isError).toBe(true);
    expect(badCover.result!.content[0].text).toContain("INVALID_INPUT");
    expect(bucket.getCurrentEtag()).toBe(initialRevision);

    // Invalid CEFR level is rejected by Zod schema before handler execution.
    const badLang = await callTool("update_cv_languages", {
      revision: initialRevision,
      languages: [{ name: "French", level: "EXPERT", note: "" }],
    });
    expect(badLang.result?.isError || badLang.error !== undefined).toBe(true);
    expect(bucket.getCurrentEtag()).toBe(initialRevision);

    // Browser saves a newer draft concurrently.
    const browserDraft = createSyntheticDraft();
    browserDraft.cv.summary = "Saved from Studio browser tab.";
    const webPut = await handleStudioDraft(
      new Request(origin + STUDIO_DRAFT_PATH, {
        method: "PUT",
        headers: {
          Origin: origin,
          "Content-Type": "application/json",
          "If-Match": initialRevision,
          "cf-access-jwt-assertion": webToken,
        },
        body: JSON.stringify(browserDraft),
      }),
      makeEnv(),
    );
    expect(webPut.status).toBe(204);
    const browserRevision = webPut.headers.get("ETag")!;

    // MCP edit using stale initialRevision fails with REVISION_CONFLICT.
    const staleMcp = await callTool("update_cv_fields", {
      revision: initialRevision,
      summary: "Stale MCP overwrite attempt.",
    });
    expect(staleMcp.result?.isError).toBe(true);
    expect(staleMcp.result!.content[0].text).toContain("REVISION_CONFLICT");
    expect(bucket.getCurrentDraft()!.cv.summary).toBe("Saved from Studio browser tab.");

    // Mid-flight race right before R2 put also fails closed with REVISION_CONFLICT.
    const racedDraft = createSyntheticDraft();
    racedDraft.cv.summary = "Concurrent write between read and put.";
    bucket.injectConcurrentWriteBeforeNextPut(racedDraft);
    const racedMcp = await callTool("update_cv_fields", {
      revision: browserRevision,
      summary: "Losing concurrent write.",
    });
    expect(racedMcp.result?.isError).toBe(true);
    expect(racedMcp.result!.content[0].text).toContain("REVISION_CONFLICT");
    expect(bucket.getCurrentDraft()!.cv.summary).toBe("Concurrent write between read and put.");

    // Conversely, after MCP updates successfully, a stale browser PUT returns 412.
    const latestRevision = bucket.getCurrentEtag()!;
    const okMcp = await callTool("update_cv_fields", {
      revision: latestRevision,
      location: "Medellín, Colombia",
    });
    expect(okMcp.result?.isError).toBeFalsy();

    const staleWebPut = await handleStudioDraft(
      new Request(origin + STUDIO_DRAFT_PATH, {
        method: "PUT",
        headers: {
          Origin: origin,
          "Content-Type": "application/json",
          "If-Match": latestRevision,
          "cf-access-jwt-assertion": webToken,
        },
        body: JSON.stringify(browserDraft),
      }),
      makeEnv(),
    );
    expect(staleWebPut.status).toBe(412);
    expect(bucket.getCurrentDraft()!.cv.location).toBe("Medellín, Colombia");
  });

  it("supports creating the very first draft with revision null and rejects duplicate null creates", async () => {
    bucket = createInMemoryR2Bucket();

    const emptyProjects = await callTool("list_projects");
    expect(JSON.parse(emptyProjects.result!.content[0].text)).toEqual({
      hasDraft: false,
      revision: null,
      projects: [],
    });

    const created = await callTool("update_cv_fields", {
      revision: null,
      name: "Sofía Muñoz",
      headline: "Software Engineer",
    });
    expect(created.result?.isError).toBeFalsy();
    const createdPayload = JSON.parse(created.result!.content[0].text) as { revision: string };
    expect(createdPayload.revision).toMatch(/^"[a-f0-9]{32}"$/);

    const duplicateCreate = await callTool("update_cv_fields", {
      revision: null,
      headline: "Should conflict",
    });
    expect(duplicateCreate.result?.isError).toBe(true);
    expect(duplicateCreate.result!.content[0].text).toContain("REVISION_CONFLICT");
  });

  it("rejects JSON-RPC batch requests before tool dispatch while preserving the request size limit", async () => {
    const getSpy = vi.spyOn(bucket, "get");
    const putSpy = vi.spyOn(bucket, "put");

    for (const batch of [
      [
        { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_projects", arguments: {} } },
        { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "get_cv_section", arguments: { section: "profile" } } },
      ],
      [{ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }],
    ]) {
      const response = await handleStudioMcp(mcpPost(batch), makeEnv());
      expect(response.status).toBe(400);
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");
      expect(response.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
      const body = await response.json() as { error: { code: number; message: string } };
      expect(body.error.code).toBe(-32600);
      expect(body.error.message).toContain("batch");
    }

    expect(getSpy).not.toHaveBeenCalled();
    expect(putSpy).not.toHaveBeenCalled();

    // Streamed oversized body without Content-Length is still rejected with 413 before parsing.
    const oversizedStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(" ".repeat(MAX_MCP_REQUEST_BYTES + 16)));
        controller.close();
      },
    });
    const streamedOversized = await handleStudioMcp(
      new Request(origin + STUDIO_MCP_PATH, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          "cf-access-jwt-assertion": mcpToken,
        },
        body: oversizedStream,
        duplex: "half",
      } as RequestInit),
      makeEnv(),
    );
    expect(streamedOversized.status).toBe(413);
    expect(getSpy).not.toHaveBeenCalled();
  });

  it("preserves omitted fields when upsert_cv_entry updates an existing entry and defaults when creating", async () => {
    const initialRevision = bucket.getCurrentEtag()!;

    const partialUpdate = await callTool("upsert_cv_entry", {
      revision: initialRevision,
      section: "experience",
      index: 0,
      entry: { title: "Senior Backend Engineer" },
    });
    expect(partialUpdate.result?.isError).toBeFalsy();
    const afterPartial = JSON.parse(partialUpdate.result!.content[0].text) as { revision: string; entry: Record<string, unknown> };
    expect(afterPartial.entry).toEqual({
      title: "Senior Backend Engineer",
      organization: "Synthetic Systems",
      period: "2024 - Present",
      location: "Remote",
      bullets: ["Implemented stateless APIs."],
      technologies: ["TypeScript", "C#"],
    });

    // Creating a new entry with only title succeeds and applies defaults.
    const created = await callTool("upsert_cv_entry", {
      revision: afterPartial.revision,
      section: "training",
      entry: { title: "Distributed Systems" },
    });
    expect(created.result?.isError).toBeFalsy();
    const afterCreate = JSON.parse(created.result!.content[0].text) as { entry: Record<string, unknown> };
    expect(afterCreate.entry).toEqual({
      title: "Distributed Systems",
      organization: "",
      period: "",
      location: "",
      bullets: [],
      technologies: [],
    });
  });

  it("rejects unknown top-level and nested properties and invalid project edits without mutating draft or revision", async () => {
    const initialRevision = bucket.getCurrentEtag()!;
    const initialDraft = JSON.stringify(bucket.getCurrentDraft());

    const invalidCalls: [string, Record<string, unknown>][] = [
      ["list_projects", { unexpected: true }],
      ["get_cv_section", { section: "profile", extra: "nope" }],
      ["update_cv_fields", { revision: initialRevision, email: "injected@example.invalid" }],
      ["update_cv_fields", { revision: initialRevision, headline: "Valid", unknownProp: 1 }],
      ["update_cv_fields", { revision: initialRevision, upsertTranslations: [["Source"]] }],
      ["update_cv_fields", { revision: initialRevision, upsertTranslations: [["Source", "Target", "Extra"]] }],
      ["update_cv_fields", { revision: initialRevision, upsertTranslations: [["Source", ""]] }],
      ["update_cv_fields", { revision: initialRevision, upsertTranslations: [["Source", 42]] }],
      ["upsert_cv_entry", { revision: initialRevision, section: "experience", index: 0, entry: { title: "Valid", extraNested: true } }],
      ["update_cv_skills", { revision: initialRevision, groups: [{ category: "Cloud", names: ["GCP"], extraNested: 1 }] }],
      ["update_cv_languages", { revision: initialRevision, languages: [{ name: "English", level: "C1", extraNested: "x" }] }],
      ["upsert_project", { revision: initialRevision, index: 0, cover: "data:image/jpeg;base64,/9j/4AAQ" }],
      // Studio project validation rules: non-empty trimmed name/summary and coverAlt when a cover exists.
      ["upsert_project", { revision: initialRevision, name: "   ", summary: "Valid description." }],
      ["upsert_project", { revision: initialRevision, name: "Valid name", summary: "   " }],
      ["upsert_project", { revision: initialRevision, name: "With cover", summary: "Valid description.", coverPath: "/projects/new.webp" }],
      ["upsert_project", { revision: initialRevision, name: "With cover", summary: "Valid description.", coverPath: "/projects/new.webp", coverAlt: "   " }],
      ["upsert_project", { revision: initialRevision, index: 0, name: "   " }],
      ["upsert_project", { revision: initialRevision, index: 0, summary: "   " }],
      ["upsert_project", { revision: initialRevision, index: 0, coverAlt: "   " }],
    ];

    for (const [toolName, args] of invalidCalls) {
      const envelope = await callTool(toolName, args);
      expect(envelope.result?.isError || envelope.error !== undefined, `Expected ${toolName} to reject ${JSON.stringify(args)}`).toBe(true);
    }

    expect(bucket.getCurrentEtag()).toBe(initialRevision);
    expect(JSON.stringify(bucket.getCurrentDraft())).toBe(initialDraft);
  });
});
