import { createRemoteJWKSet, jwtVerify } from "jose";
import { parseStage } from "@/modules/security/stage";

export type AdminAccess = "owner" | "local-preview" | "denied";

const ACCESS_ISSUER = /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/;
const ACCESS_AUDIENCE = /^[a-f0-9]{64}$/i;
const ACCESS_SUBJECT = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const COMPACT_TOKEN = /^[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+$/;

// Reuse only the issuer's rotating public keys in process memory.
let keySource: { issuer: string; keys: ReturnType<typeof createRemoteJWKSet> } | undefined;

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

  const issuer = env.PORTFOLIO_ADMIN_ACCESS_ISSUER;
  const audience = env.PORTFOLIO_ADMIN_ACCESS_AUDIENCE;
  const subject = env.PORTFOLIO_ADMIN_ACCESS_SUBJECT;
  if (!issuer || !ACCESS_ISSUER.test(issuer) || !audience || !ACCESS_AUDIENCE.test(audience)
    || !subject || !ACCESS_SUBJECT.test(subject)) return "denied";

  const token = headers.get("cf-access-jwt-assertion");
  if (!token || token.length > 4096 || !COMPACT_TOKEN.test(token)) return "denied";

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
    return payload.type === "app" && typeof payload.email === "string" && payload.email.length > 0
      ? "owner"
      : "denied";
  } catch {
    return "denied";
  }
}
