import { describe, expect, test } from "bun:test";
import { POST as checkout } from "../app/api/checkout/route";
import { POST as credits } from "../app/api/credits/route";
import { POST as webhook } from "../app/api/webhook/route";

describe("critical routes", () => {
  test("webhook rejects a bad signature", async () => {
    const res = await webhook(new Request("http://localhost/api/webhook", { method: "POST", body: "{}", headers: { "stripe-signature": "bad" } }));
    expect(res.status).toBe(400);
  });
  test("checkout rejects an unknown plan", async () => {
    const res = await checkout(new Request("http://localhost/api/checkout", { method: "POST", body: JSON.stringify({ plan: "nope" }) }));
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
  test("credits require a session", async () => {
    const res = await credits();
    expect(res.status).toBe(401);
  });
});
