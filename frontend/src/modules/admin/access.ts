import { createRemoteJWKSet, jwtVerify } from "jose";
import { parseStage } from "@/modules/security/stage";

export type AdminAccess = "owner" | "local-preview" | "denied";

export type AdminMcpAccess =
  | { readonly status: "owner"; readonly subject: string }
  | { readonly status: "disabled" }
  | { readonly status: "denied" };

const ACCESS_ISSUER = /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/;
const ACCESS_AUDIENCE = /^[a-f0-9]{64}$/i;
const ACCESS_SUBJECT = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const COMPACT_TOKEN = /^[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+$/;

// Reuse only the issuer's rotating public keys in process memory.
let keySource: { issuer: string; keys: ReturnType<typeof createRemoteJWKSet> } | undefined;

async function verifyOwnerAssertion(
  headers: Pick<Headers, "get">,
  config: { issuer: string | undefined; audience: string | undefined; subject: string | undefined },
): Promise<boolean> {
  const { issuer, audience, subject } = config;
  if (!issuer || !ACCESS_ISSUER.test(issuer) || !audience || !ACCESS_AUDIENCE.test(audience)
    || !subject || !ACCESS_SUBJECT.test(subject)) return false;

  const token = headers.get("cf-access-jwt-assertion");
  if (!token || token.length > 4096 || !COMPACT_TOKEN.test(token)) return false;

  try {
    if (keySource?.issuer !== issuer) {
      keySource = {
        issuer,
        keys: createRemoteJWKSet(new URL("/cdn-cgi/access/certs", issuer), { timeoutDuration: 3000 }),
      };
    }
    const { payload } = await jwtVerify(token, keySource.keys, {
      algorithms: ["RS256"],
      issuer,
      audience,
      subject,
      requiredClaims: ["exp", "iat", "nbf"],
      maxTokenAge: "1 hour",
    });
    return payload.type === "app" && typeof payload.email === "string" && payload.email.length > 0;
  } catch {
    return false;
  }
}

export async function getAdminAccess(
  headers: Pick<Headers, "get">,
  env: Readonly<Record<string, string | undefined>>,
): Promise<AdminAccess> {
  const stage = parseStage(env.PORTFOLIO_STAGE);
  if (stage === "local") {
    return env.NODE_ENV === "development" && env.PORTFOLIO_ADMIN_LOCAL_PREVIEW === "true"
      ? "local-preview"
      : "denied";
  }
  if (stage !== "dev" && stage !== "prod") return "denied";

  const verified = await verifyOwnerAssertion(headers, {
    issuer: env.PORTFOLIO_ADMIN_ACCESS_ISSUER,
    audience: env.PORTFOLIO_ADMIN_ACCESS_AUDIENCE,
    subject: env.PORTFOLIO_ADMIN_ACCESS_SUBJECT,
  });
  return verified ? "owner" : "denied";
}

export async function getAdminMcpAccess(
  headers: Pick<Headers, "get">,
  env: Readonly<Record<string, string | undefined>>,
): Promise<AdminMcpAccess> {
  if (env.PORTFOLIO_ADMIN_MCP_ENABLED !== "true") return { status: "disabled" };

  const stage = parseStage(env.PORTFOLIO_STAGE);
  if (stage !== "dev" && stage !== "prod") return { status: "denied" };

  const mcpAudience = env.PORTFOLIO_ADMIN_MCP_ACCESS_AUDIENCE;
  const webAudience = env.PORTFOLIO_ADMIN_ACCESS_AUDIENCE;
  // MCP must use its own dedicated Cloudflare Access application audience, never the web Studio audience.
  if (!mcpAudience || !ACCESS_AUDIENCE.test(mcpAudience)) return { status: "denied" };
  if (webAudience && webAudience.toLowerCase() === mcpAudience.toLowerCase()) return { status: "denied" };

  const subject = env.PORTFOLIO_ADMIN_ACCESS_SUBJECT;
  const verified = await verifyOwnerAssertion(headers, {
    issuer: env.PORTFOLIO_ADMIN_ACCESS_ISSUER,
    audience: mcpAudience,
    subject,
  });
  return verified && subject ? { status: "owner", subject } : { status: "denied" };
}
