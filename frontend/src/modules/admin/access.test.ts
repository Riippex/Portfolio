import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getAdminAccess, getAdminMcpAccess } from "./access";

const issuer = "https://portfolio-test.cloudflareaccess.com";
const audience = "a".repeat(64);
const mcpAudience = "c".repeat(64);
const subject = "7335d417-61da-459d-899c-0a01c76a2f94";
const deployed = {
  PORTFOLIO_STAGE: "prod",
  PORTFOLIO_ADMIN_ACCESS_ISSUER: issuer,
  PORTFOLIO_ADMIN_ACCESS_AUDIENCE: audience,
  PORTFOLIO_ADMIN_ACCESS_SUBJECT: subject,
};
const mcpDeployed = {
  ...deployed,
  PORTFOLIO_ADMIN_MCP_ENABLED: "true",
  PORTFOLIO_ADMIN_MCP_ACCESS_AUDIENCE: mcpAudience,
};
const assertionHeader = "cf-access-jwt-assertion";

describe("studio access", () => {
  let ownerToken: string;
  let mcpOwnerToken: string;
  let unknownSubject: string;
  let expired: string;
  let wrongAudience: string;
  let wrongIssuer: string;
  let serviceToken: string;
  let wrongSignature: string;
  let future: string;

  beforeAll(async () => {
    const { privateKey, publicKey } = await generateKeyPair("RS256", { extractable: true });
    const otherKeys = await generateKeyPair("RS256");
    const key = { ...await exportJWK(publicKey), kid: "studio-test", alg: "RS256", use: "sig" };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      expect(url).toBe(`${issuer}/cdn-cgi/access/certs`);
      return Response.json({ keys: [key] });
    }));

    const token = (payload = { type: "app", email: "owner@example.test" }) => new SignJWT(payload)
      .setProtectedHeader({ alg: "RS256", kid: key.kid })
      .setIssuer(issuer)
      .setAudience(audience)
      .setSubject(subject)
      .setIssuedAt()
      .setNotBefore("0s")
      .setExpirationTime("5m");

    ownerToken = await token().sign(privateKey);
    mcpOwnerToken = await token().setAudience(mcpAudience).sign(privateKey);
    unknownSubject = await token().setSubject("7335d417-61da-459d-899c-0a01c76a2f95").sign(privateKey);
    expired = await token().setExpirationTime(1).sign(privateKey);
    wrongAudience = await token().setAudience("b".repeat(64)).sign(privateKey);
    wrongIssuer = await token().setIssuer("https://different.cloudflareaccess.com").sign(privateKey);
    serviceToken = await token({ type: "app", email: "" }).sign(privateKey);
    wrongSignature = await token().sign(otherKeys.privateKey);
    future = await token().setNotBefore("2m").sign(privateKey);
  });

  afterAll(() => vi.unstubAllGlobals());

  it("admits only a signed application token for the configured owner", async () => {
    expect(await getAdminAccess(new Headers({ [assertionHeader]: ownerToken }), deployed)).toBe("owner");
    for (const token of [mcpOwnerToken, unknownSubject, expired, wrongAudience, wrongIssuer, serviceToken, wrongSignature, future]) {
      expect(await getAdminAccess(new Headers({ [assertionHeader]: token }), deployed)).toBe("denied");
    }
  });

  it("denies anonymous requests, identity headers and missing configuration", async () => {
    const headers = new Headers({ "cf-access-authenticated-user-email": "owner@example.test" });
    expect(await getAdminAccess(headers, deployed)).toBe("denied");
    headers.set(assertionHeader, ownerToken);
    expect(await getAdminAccess(headers, { ...deployed, PORTFOLIO_ADMIN_ACCESS_SUBJECT: "" })).toBe("denied");
    expect(await getAdminAccess(headers, { ...deployed, PORTFOLIO_ADMIN_ACCESS_ISSUER: "https://example.test" })).toBe("denied");
  });

  it("enables the explicit workstation preview only with the local stage and development runtime", async () => {
    const preview = { NODE_ENV: "development", PORTFOLIO_ADMIN_LOCAL_PREVIEW: "true" };
    const headers = new Headers();
    expect(await getAdminAccess(headers, { ...preview, PORTFOLIO_STAGE: "local" })).toBe("local-preview");
    for (const stage of ["dev", "prod", "", undefined]) {
      expect(await getAdminAccess(headers, { ...preview, PORTFOLIO_STAGE: stage })).toBe("denied");
    }
    expect(await getAdminAccess(headers, { ...preview, PORTFOLIO_STAGE: "local", NODE_ENV: "production" })).toBe("denied");
    expect(await getAdminAccess(headers, { PORTFOLIO_STAGE: "local", NODE_ENV: "development" })).toBe("denied");
  });

  it("keeps MCP disabled by default and enforces a distinct audience from web Studio", async () => {
    const mcpHeaders = new Headers({ [assertionHeader]: mcpOwnerToken });
    expect(await getAdminMcpAccess(mcpHeaders, deployed)).toEqual({ status: "disabled" });
    expect(await getAdminMcpAccess(mcpHeaders, { ...mcpDeployed, PORTFOLIO_ADMIN_MCP_ENABLED: "false" })).toEqual({ status: "disabled" });

    // Valid dedicated MCP audience token succeeds.
    expect(await getAdminMcpAccess(mcpHeaders, mcpDeployed)).toEqual({ status: "owner", subject });

    // Web Studio token cannot be replayed against MCP, and shared audience config is rejected.
    expect(await getAdminMcpAccess(new Headers({ [assertionHeader]: ownerToken }), mcpDeployed)).toEqual({ status: "denied" });
    expect(await getAdminMcpAccess(new Headers({ [assertionHeader]: ownerToken }), {
      ...mcpDeployed,
      PORTFOLIO_ADMIN_MCP_ACCESS_AUDIENCE: audience,
    })).toEqual({ status: "denied" });

    // Local preview switch never opens MCP without Access JWT verification.
    expect(await getAdminMcpAccess(new Headers(), {
      ...mcpDeployed,
      PORTFOLIO_STAGE: "local",
      NODE_ENV: "development",
      PORTFOLIO_ADMIN_LOCAL_PREVIEW: "true",
    })).toEqual({ status: "denied" });

    // Invalid, expired, wrong-subject, or service tokens are denied.
    for (const token of [unknownSubject, expired, wrongAudience, wrongIssuer, serviceToken, wrongSignature, future]) {
      expect(await getAdminMcpAccess(new Headers({ [assertionHeader]: token }), mcpDeployed)).toEqual({ status: "denied" });
    }
  });
});
