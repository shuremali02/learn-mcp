// The tenant-scoped names and the router's choice, on their own.
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { connectionStringFor } from "../../src/router";
import { TenantEnvelopeSchema, tenantEnvelope, tenantKey, tenantObjectName } from "../../src/tenant";

const a = { orgId: "orgA", userId: "user1", requestId: "req1" };
const b = { ...a, orgId: "orgB" };

describe("tenant-scoped names", () => {
  it("start with the company, so two companies never share one", () => {
    expect(tenantKey(a, "settings")).toBe("org:orgA:settings");
    expect(tenantKey(a, "settings")).not.toBe(tenantKey(b, "settings"));
    expect(tenantObjectName(a)).toBe("org:orgA:user:user1");
    expect(tenantObjectName(a)).not.toBe(tenantObjectName(b));
  });

  it("can't be forged through a part or an ID", () => {
    expect(tenantKey(a, "x:y")).not.toBe(tenantKey(a, "x", "y"));
    expect(() => tenantKey({ orgId: "orgA:settings" }, "x")).toThrow();
    expect(() => tenantKey({ orgId: "" }, "x")).toThrow();
    expect(() => tenantKey(a, "")).toThrow();
    expect(() => tenantObjectName({ orgId: "orgA", userId: "u:1" })).toThrow();
  });
});

describe("the tenant envelope", () => {
  it("carries the company, user and request, and never the role", () => {
    const context = { ...a, role: "admin", tier: "shared" };
    expect(tenantEnvelope(context)).toEqual(a);
  });

  it("is refused when a field is missing or a role was slipped in", () => {
    expect(TenantEnvelopeSchema.safeParse(a).success).toBe(true);
    expect(TenantEnvelopeSchema.safeParse({ userId: "user1", requestId: "req1" }).success).toBe(false);
    expect(TenantEnvelopeSchema.safeParse({ ...a, role: "admin" }).success).toBe(false);
  });
});

describe("the tenant router", () => {
  it("gives each tier its own database", () => {
    expect(connectionStringFor({ tier: "shared", database: "HYPERDRIVE" })).toBe(env.HYPERDRIVE.connectionString);
    expect(connectionStringFor({ tier: "enterprise", database: "HYPERDRIVE_ENTERPRISE" })).toBe(env.HYPERDRIVE_ENTERPRISE.connectionString);
    expect(env.HYPERDRIVE.connectionString).not.toBe(env.HYPERDRIVE_ENTERPRISE.connectionString);
  });

  it("fails closed: a company it can't place never falls back to the shared database", () => {
    for (const database of ["HYPERDRIVE", "HYPERDRIVE_UNKNOWN", "constructor"]) {
      expect(() => connectionStringFor({ tier: "enterprise", database }), database).toThrow(/No database is bound/);
    }
    expect(() => connectionStringFor({ tier: "shared", database: "HYPERDRIVE_ENTERPRISE" })).toThrow(/No database is bound/);
  });
});
