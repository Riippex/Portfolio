import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { jsonSchemaValidator as McpJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation";
import { z } from "zod";
import { getAdminMcpAccess } from "../src/modules/admin/access";
import {
  applyCvFieldsPatch,
  applyUpdateCvLanguages,
  applyUpdateCvSkills,
  applyUpsertCvEntry,
  applyUpsertProject,
  createEmptyStudioDraft,
  CV_ENTRY_SECTIONS,
  CV_SECTIONS,
  DRAFT_LIMITS,
  DraftOperationError,
  listProjectSummaries,
  MAX_READ_LIMIT,
  projectToSummary,
  readCvSectionView,
} from "../src/modules/admin/draft-operations";
import type { StudioDraft } from "../src/modules/admin/draft";
import type { RateLimitBinding } from "../src/modules/security/admission";
import { hmacSha256Hex } from "../src/modules/security/identity";
import {
  isValidDraftEtag,
  readBoundedUtf8Stream,
  readDraftRecord,
  STUDIO_PRIVATE_HEADERS,
  writeDraftRecord,
  type StudioDraftBucket,
} from "./studio-draft-store";

export const STUDIO_MCP_PATH = "/admin/mcp";
export const MAX_MCP_REQUEST_BYTES = 256 * 1024;
export const MCP_RATE_LIMIT_PERIOD_SECONDS = 60;
export const MCP_RATE_LIMIT_KEY_DOMAIN = "portfolio-admin-mcp-limit-v1\n";

export type StudioMcpEnv = Readonly<Record<string, unknown>> & {
  readonly PORTFOLIO_STAGE?: unknown;
  readonly PORTFOLIO_ADMIN_MCP_ENABLED?: unknown;
  readonly PORTFOLIO_ADMIN_ACCESS_ISSUER?: unknown;
  readonly PORTFOLIO_ADMIN_ACCESS_AUDIENCE?: unknown;
  readonly PORTFOLIO_ADMIN_MCP_ACCESS_AUDIENCE?: unknown;
  readonly PORTFOLIO_ADMIN_ACCESS_SUBJECT?: unknown;
  readonly ASSISTANT_PROXY_IDENTITY_SECRET?: unknown;
  readonly RATE_LIMIT_ADMIN_MCP?: RateLimitBinding;
  readonly STUDIO_DRAFTS?: StudioDraftBucket;
};

const revisionSchema = z.string().min(1).max(64).nullable().describe(
  "Exact revision ETag returned by a prior read tool, or null only when creating the very first draft.",
);

// All fields are optional here so updating an existing CV entry preserves omitted fields;
// creating a new entry enforces a non-empty title and applies defaults in applyUpsertCvEntry.
const cvEntryInputSchema = z.strictObject({
  title: z.string().min(1).max(DRAFT_LIMITS.MAX_TITLE).optional(),
  organization: z.string().max(DRAFT_LIMITS.MAX_TITLE).optional(),
  period: z.string().max(40).optional(),
  location: z.string().max(DRAFT_LIMITS.MAX_TITLE).optional(),
  bullets: z.array(z.string().max(DRAFT_LIMITS.MAX_CV_BULLET)).max(DRAFT_LIMITS.MAX_CV_BULLETS).optional(),
  technologies: z.array(z.string().max(DRAFT_LIMITS.MAX_CV_TECHNOLOGY)).max(DRAFT_LIMITS.MAX_CV_TECHNOLOGIES).optional(),
});

const cvSkillGroupInputSchema = z.strictObject({
  category: z.string().max(1800).default(""),
  names: z.array(z.string().min(1).max(1800)).min(1).max(DRAFT_LIMITS.MAX_CV_LIST_ITEMS),
});

const proficiencyLevelSchema = z.enum(["A1", "A2", "B1", "B2", "C1", "C2", "native", ""]);

const cvLanguageInputSchema = z.strictObject({
  name: z.string().min(1).max(1800),
  level: proficiencyLevelSchema,
  note: z.string().max(1800).default(""),
});

// Advertise homogeneous arrays so MCP clients can represent translation pairs.
// The length constraint preserves the existing two-string wire format.
const translationPairSchema = z.array(z.string().min(1).max(DRAFT_LIMITS.MAX_CV_TRANSLATION_TEXT))
  .length(2)
  .transform(([source, target]): [string, string] => [source, target]);

function isJsonContentType(header: string | null): boolean {
  if (!header) return false;
  return header.split(";", 1)[0]?.trim().toLowerCase() === "application/json";
}

function jsonReply(status: number, body: unknown, extraHeaders?: Record<string, string>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...STUDIO_PRIVATE_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      ...extraHeaders,
    },
  });
}

function jsonRpcError(status: number, code: number, message: string, extraHeaders?: Record<string, string>) {
  return jsonReply(status, { jsonrpc: "2.0", error: { code, message }, id: null }, extraHeaders);
}

function emptyReply(status: number, extraHeaders?: Record<string, string>) {
  return new Response(null, {
    status,
    headers: { ...STUDIO_PRIVATE_HEADERS, ...extraHeaders },
  });
}

function withPrivateHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(STUDIO_PRIVATE_HEADERS)) {
    headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export async function adminMcpCounterKey(secret: string, stage: string, subject: string): Promise<string> {
  return `mcp:${await hmacSha256Hex(secret, `${MCP_RATE_LIMIT_KEY_DOMAIN}${stage}\nsubject\n${subject}`)}`;
}

function toolSuccess(payload: Record<string, unknown>) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload) }],
  };
}

function toolError(code: string, message: string) {
  return {
    isError: true as const,
    content: [{ type: "text" as const, text: JSON.stringify({ error: { code, message } }) }],
  };
}

async function mutateDraftWithRevision<TResult>(
  bucket: StudioDraftBucket,
  expectedRevision: string | null,
  transform: (current: StudioDraft) => { draft: StudioDraft; summary: TResult },
) {
  if (expectedRevision !== null && !isValidDraftEtag(expectedRevision)) {
    return toolError("INVALID_REVISION", "Revision must be an exact ETag returned by a prior read, or null when no draft exists.");
  }

  let readResult;
  try {
    readResult = await readDraftRecord(bucket);
  } catch {
    return toolError("STORAGE_UNAVAILABLE", "Private draft storage could not be read.");
  }

  if (readResult.status === "invalid") {
    return toolError("DRAFT_INVALID", "The stored private draft could not be validated.");
  }

  if (readResult.status === "empty") {
    if (expectedRevision !== null) {
      return toolError("REVISION_CONFLICT", "No private draft exists yet; re-read before retrying.");
    }
  } else if (expectedRevision !== readResult.revision) {
    return toolError("REVISION_CONFLICT", "The private draft has changed since your last read; re-read and retry with the current revision.");
  }

  const baseDraft = readResult.status === "ok" ? readResult.draft : createEmptyStudioDraft();

  let transformed: { draft: StudioDraft; summary: TResult };
  try {
    transformed = transform(baseDraft);
  } catch (error) {
    if (error instanceof DraftOperationError) {
      return toolError("INVALID_INPUT", error.message);
    }
    return toolError("INVALID_INPUT", "The requested draft update is invalid.");
  }

  let writeResult;
  try {
    writeResult = await writeDraftRecord(bucket, transformed.draft, expectedRevision);
  } catch {
    return toolError("STORAGE_UNAVAILABLE", "Private draft storage could not be written.");
  }

  switch (writeResult.status) {
    case "saved":
      return toolSuccess({ revision: writeResult.revision, ...transformed.summary });
    case "conflict":
      return toolError("REVISION_CONFLICT", "A concurrent update modified the private draft; re-read and retry with the latest revision.");
    case "invalid-revision":
      return toolError("INVALID_REVISION", "Revision precondition is invalid.");
    case "too-large":
      return toolError("DRAFT_TOO_LARGE", "The updated draft exceeds the maximum allowed storage size.");
    case "invalid-draft":
      return toolError("INVALID_INPUT", "The updated draft failed schema validation.");
    case "error":
      return toolError("STORAGE_UNAVAILABLE", "Private draft storage returned an invalid revision.");
  }
}

// Avoid instantiating Ajv/ajv-formats on every stateless Worker request (Workers forbids dynamic
// eval/new Function and has a strict per-request CPU budget). All MCP tool inputs are validated
// strictly with Zod; server-side JSON Schema elicitation is unused and fails closed here.
const workerSafeJsonSchemaValidator: McpJsonSchemaValidator = {
  getValidator() {
    return () => ({
      valid: false,
      data: undefined,
      errorMessage: "JSON Schema elicitation validation is disabled on this stateless Worker.",
    });
  },
};

export function createStudioMcpServer(bucket: StudioDraftBucket): McpServer {
  const server = new McpServer(
    { name: "rafael-portfolio-studio", version: "1.0.0" },
    { maxToolInputElements: 2000, jsonSchemaValidator: workerSafeJsonSchemaValidator },
  );

  server.registerTool(
    "list_projects",
    {
      title: "List Studio Draft Projects",
      description:
        "Lists projects in the owner's private Studio draft and returns the current revision ETag. Omits inline cover image bytes; returns coverKind and bundled coverPath when present.",
      inputSchema: z.strictObject({}),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      let readResult;
      try {
        readResult = await readDraftRecord(bucket);
      } catch {
        return toolError("STORAGE_UNAVAILABLE", "Private draft storage could not be read.");
      }
      if (readResult.status === "invalid") {
        return toolError("DRAFT_INVALID", "The stored private draft could not be validated.");
      }
      if (readResult.status === "empty") {
        return toolSuccess({ hasDraft: false, revision: null, projects: [] });
      }
      return toolSuccess({
        hasDraft: true,
        revision: readResult.revision,
        projects: listProjectSummaries(readResult.draft),
      });
    },
  );

  server.registerTool(
    "get_cv_section",
    {
      title: "Read CV Section",
      description:
        "Reads one selected section of the private Studio CV draft (profile, summary, experience, selectedProjects, education, training, skills, languages, or translations) along with the current revision ETag. Excludes private email and phone values.",
      inputSchema: z.strictObject({
        section: z.enum(CV_SECTIONS),
        offset: z.number().int().min(0).optional(),
        limit: z.number().int().min(1).max(MAX_READ_LIMIT).optional(),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ section, offset, limit }) => {
      let readResult;
      try {
        readResult = await readDraftRecord(bucket);
      } catch {
        return toolError("STORAGE_UNAVAILABLE", "Private draft storage could not be read.");
      }
      if (readResult.status === "invalid") {
        return toolError("DRAFT_INVALID", "The stored private draft could not be validated.");
      }
      const draft = readResult.status === "ok" ? readResult.draft : createEmptyStudioDraft();
      return toolSuccess({
        hasDraft: readResult.status === "ok",
        revision: readResult.status === "ok" ? readResult.revision : null,
        ...readCvSectionView(draft, section, { offset, limit }),
      });
    },
  );

  server.registerTool(
    "update_cv_fields",
    {
      title: "Update CV Fields and Translations",
      description:
        "Updates top-level non-contact CV fields (name, headline, location, summary, includeProjects) and/or reviewed English-to-Spanish translation pairs while keeping all other sections, projects, covers, and private contact fields intact. Requires the revision ETag from a prior read.",
      inputSchema: z.strictObject({
        revision: revisionSchema,
        name: z.string().max(DRAFT_LIMITS.MAX_TITLE).optional(),
        headline: z.string().max(DRAFT_LIMITS.MAX_TITLE).optional(),
        location: z.string().max(DRAFT_LIMITS.MAX_TITLE).optional(),
        summary: z.string().max(DRAFT_LIMITS.MAX_DESCRIPTION).optional(),
        includeProjects: z.boolean().optional(),
        upsertTranslations: z.array(translationPairSchema).max(DRAFT_LIMITS.MAX_CV_TRANSLATIONS).optional(),
        removeTranslationSources: z.array(z.string().min(1).max(DRAFT_LIMITS.MAX_CV_TRANSLATION_TEXT)).max(DRAFT_LIMITS.MAX_CV_TRANSLATIONS).optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async ({ revision, ...patch }) =>
      mutateDraftWithRevision(bucket, revision, (current) => {
        const next = applyCvFieldsPatch(current, patch);
        return {
          draft: next,
          summary: {
            profile: readCvSectionView(next, "profile").data,
            translationCount: next.translations?.length ?? 0,
          },
        };
      }),
  );

  server.registerTool(
    "upsert_cv_entry",
    {
      title: "Add or Update CV Entry",
      description:
        "Adds a new entry (when index is omitted; requires a non-empty title) or partially updates an existing entry at 0-based index in experience, selectedProjects, education, or training while preserving omitted entry fields. Preserves all other sections, projects, covers, contact fields, and translations. Requires the revision ETag from a prior read.",
      inputSchema: z.strictObject({
        revision: revisionSchema,
        section: z.enum(CV_ENTRY_SECTIONS),
        index: z.number().int().min(0).max(DRAFT_LIMITS.MAX_CV_ENTRIES - 1).optional(),
        entry: cvEntryInputSchema,
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async ({ revision, section, index, entry }) =>
      mutateDraftWithRevision(bucket, revision, (current) => {
        const result = applyUpsertCvEntry(current, { section, index, entry });
        return {
          draft: result.draft,
          summary: {
            action: result.action,
            section,
            index: result.index,
            entry: result.draft.cv[section][result.index],
          },
        };
      }),
  );

  server.registerTool(
    "update_cv_skills",
    {
      title: "Update CV Skills",
      description:
        "Replaces the structured CV technical skill groups while keeping all other CV sections, projects, covers, and translations intact. Requires the revision ETag from a prior read.",
      inputSchema: z.strictObject({
        revision: revisionSchema,
        groups: z.array(cvSkillGroupInputSchema).max(DRAFT_LIMITS.MAX_CV_LIST_ITEMS),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async ({ revision, groups }) =>
      mutateDraftWithRevision(bucket, revision, (current) => {
        const next = applyUpdateCvSkills(current, groups);
        return {
          draft: next,
          summary: {
            groupCount: next.cv.skills.length,
            totalSkills: next.cv.skills.reduce((sum, group) => sum + group.names.length, 0),
          },
        };
      }),
  );

  server.registerTool(
    "update_cv_languages",
    {
      title: "Update CV Spoken Languages",
      description:
        "Replaces the structured CV spoken language entries (CEFR levels A1-C2, native, or empty) while keeping all other CV sections, projects, covers, and translations intact. Requires the revision ETag from a prior read.",
      inputSchema: z.strictObject({
        revision: revisionSchema,
        languages: z.array(cvLanguageInputSchema).max(DRAFT_LIMITS.MAX_CV_LIST_ITEMS),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async ({ revision, languages }) =>
      mutateDraftWithRevision(bucket, revision, (current) => {
        const next = applyUpdateCvLanguages(current, languages);
        return {
          draft: next,
          summary: {
            count: next.cv.languages.length,
            languages: next.cv.languages,
          },
        };
      }),
  );

  server.registerTool(
    "upsert_project",
    {
      title: "Add or Update Studio Draft Project",
      description:
        "Adds a new project (when index is omitted) or updates an existing project at 0-based index in the private Studio draft. Requires non-empty trimmed name and summary, and non-empty coverAlt whenever a cover exists. Preserves existing embedded JPEG cover bytes when coverPath is omitted; only bundled /projects/<slug>.<ext> paths or empty string may be set via coverPath. Requires the revision ETag from a prior read.",
      inputSchema: z.strictObject({
        revision: revisionSchema,
        index: z.number().int().min(0).max(DRAFT_LIMITS.MAX_PROJECTS - 1).optional(),
        name: z.string().min(1).max(DRAFT_LIMITS.MAX_TITLE).optional(),
        summary: z.string().min(1).max(DRAFT_LIMITS.MAX_DESCRIPTION).optional(),
        coverAlt: z.string().max(240).optional(),
        publishedSlug: z.string().regex(/^[a-z0-9-]{1,100}$/).nullable().optional(),
        coverPath: z.string().max(240).nullable().optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async ({ revision, ...input }) =>
      mutateDraftWithRevision(bucket, revision, (current) => {
        const result = applyUpsertProject(current, input);
        return {
          draft: result.draft,
          summary: {
            action: result.action,
            project: projectToSummary(result.draft.projects[result.index], result.index),
          },
        };
      }),
  );

  return server;
}

export async function handleStudioMcp(request: Request, env: StudioMcpEnv): Promise<Response> {
  const stringEnv = Object.fromEntries(
    Object.entries(env).filter(([, value]) => typeof value === "string"),
  ) as Record<string, string>;

  const access = await getAdminMcpAccess(request.headers, stringEnv);
  if (access.status === "disabled") return emptyReply(404);
  if (access.status !== "owner") return jsonReply(401, { error: "Unauthorized." });

  const origin = request.headers.get("origin");
  if (origin !== null && origin !== new URL(request.url).origin) {
    return jsonReply(403, { error: "Cross-origin MCP requests are not permitted." });
  }

  if (request.method !== "POST") {
    return jsonRpcError(405, -32000, "Method not allowed.", { Allow: "POST" });
  }

  const limiter = env.RATE_LIMIT_ADMIN_MCP;
  const keySecret = env.ASSISTANT_PROXY_IDENTITY_SECRET;
  const stage = stringEnv.PORTFOLIO_STAGE;
  if (!limiter || typeof keySecret !== "string" || keySecret.trim() === "" || !stage) {
    return jsonReply(503, { error: "MCP rate limiting is not configured." });
  }

  try {
    const key = await adminMcpCounterKey(keySecret, stage, access.subject);
    if (!(await limiter.limit({ key })).success) {
      return jsonReply(
        429,
        { error: "Rate limit exceeded. Please wait before trying again." },
        { "Retry-After": String(MCP_RATE_LIMIT_PERIOD_SECONDS) },
      );
    }
  } catch {
    return jsonReply(503, { error: "MCP rate limiting is unavailable." });
  }

  const bucket = env.STUDIO_DRAFTS;
  if (!bucket) {
    return jsonReply(503, { error: "Studio draft storage is not configured." });
  }

  const acceptHeader = request.headers.get("accept");
  if (!acceptHeader?.includes("application/json") || !acceptHeader.includes("text/event-stream")) {
    return jsonRpcError(406, -32000, "Not Acceptable: Client must accept both application/json and text/event-stream");
  }

  if (!isJsonContentType(request.headers.get("content-type"))) {
    return jsonRpcError(415, -32000, "Unsupported Media Type: Content-Type must be application/json");
  }

  const declaredLength = request.headers.get("content-length");
  if (declaredLength !== null && Number(declaredLength) > MAX_MCP_REQUEST_BYTES) {
    return jsonRpcError(413, -32000, "Request body exceeds maximum size.");
  }

  // Read and parse the bounded body ahead of transport dispatch so JSON-RPC batch arrays
  // cannot multiply tool executions per rate-limited HTTP request.
  const decoded = await readBoundedUtf8Stream(request.body, MAX_MCP_REQUEST_BYTES);
  if (!("text" in decoded)) {
    return decoded.status === 413
      ? jsonRpcError(413, -32000, "Request body exceeds maximum size.")
      : jsonRpcError(400, -32700, "Parse error: Invalid JSON");
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(decoded.text);
  } catch {
    return jsonRpcError(400, -32700, "Parse error: Invalid JSON");
  }

  if (Array.isArray(parsedBody)) {
    return jsonRpcError(400, -32600, "Invalid Request: JSON-RPC batch requests are not supported.");
  }
  if (parsedBody === null || typeof parsedBody !== "object") {
    return jsonRpcError(400, -32600, "Invalid Request: Expected a single JSON-RPC message object.");
  }

  const server = createStudioMcpServer(bucket);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    keepAliveMs: 0,
    maxRequestBodySize: MAX_MCP_REQUEST_BYTES,
  });

  try {
    await server.connect(transport);
    const response = await transport.handleRequest(request, { parsedBody });
    return withPrivateHeaders(response);
  } catch {
    return jsonRpcError(500, -32603, "Internal error.");
  } finally {
    await server.close().catch(() => {});
  }
}
