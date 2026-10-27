// Ramp the chat endpoint to launch-day peak against staging (LLM calls stubbed there).
import { check } from "k6";
import http from "k6/http";

export const options = {
  stages: [{ duration: "1m", target: 50 }],
  thresholds: { http_req_failed: ["rate<0.01"], http_req_duration: ["p(95)<2000"] },
};

export default function () {
  const res = http.post(`${__ENV.BASE_URL}/api/chat`, JSON.stringify({ messages: [{ role: "user", content: "hi" }] }), {
    headers: { "Content-Type": "application/json" },
    timeout: "30s",
  });
  check(res, { "status is 200 or 429": (r) => r.status === 200 || r.status === 429 });
}
