import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeEnv, type TestEnv } from "./helpers.js";

/** Demo mode shows sign-in codes on screen ONLY for allow-listed emails (no SMS/email provider yet). */
describe("demo mode sign-in codes", () => {
  let env: TestEnv;
  beforeAll(async () => {
    env = await makeEnv({ exposeDevOtp: false, demoLoginTargets: ["owner-demo@example.com"] });
  });
  afterAll(() => env.close());

  const request = (email: string) => env.app.inject({ method: "POST", url: "/v1/auth/otp/request", payload: { email } });

  it("shows the code for an allow-listed email (case-insensitive) and it signs in", async () => {
    const r = await request("Owner-Demo@Example.com");
    expect(r.statusCode).toBe(200);
    const code = r.json().devCode as string;
    expect(code).toMatch(/^\d{6}$/);
    const v = await env.app.inject({ method: "POST", url: "/v1/auth/otp/verify", payload: { email: "owner-demo@example.com", code } });
    expect(v.statusCode).toBe(200);
  });

  it("never shows the code for anyone else", async () => {
    const r = await request("stranger@example.com");
    expect(r.statusCode).toBe(200);
    expect(r.json().devCode).toBeUndefined();
  });
});
