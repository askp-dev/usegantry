import { expect, test } from "bun:test";
import { POST as reset } from "../app/api/auth/reset/route";

test("reset answers the same for unknown emails", async () => {
  const res = await reset(new Request("http://localhost/api/auth/reset", { method: "POST", body: JSON.stringify({ email: "nobody@example.com" }) }));
  expect(res.status).toBe(200);
});
