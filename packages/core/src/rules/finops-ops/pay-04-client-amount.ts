import { defineRule, paramNames, refersTo, routeBody, taintedVars, USER_INPUT_RE, VALIDATION_RE } from "../helpers";

/** The price, amount or quantity of a charge must be decided on the server (a lookup keyed by a validated plan id,
 * a Stripe Price object). When it comes straight from the request, a user can pay $0.01 for a $99 plan, set a
 * negative quantity, or pick their own currency. This finds a payment amount/price/quantity set from client input. */
const AMOUNT_KEY = /\b(unit_amount|unit_amount_decimal|amount|amount_total|price|total|quantity)\s*:\s*([^,;\n})]+)/g;

export const pay04ClientAmount = defineRule(
  { id: "PAY-04", pillar: "FINOPS_OPS", severity: "HIGH", title: "Payment Amount or Quantity Set From Client Input" },
  (ctx, emit) => {
    for (const r of ctx.routes) {
      if (r.language === "go" || r.language === "rust") continue;
      const { ci, a, b, fn } = routeBody(ctx, r);
      const text = ci.slice(a, b, "noComments");
      if (!/stripe|checkout|payment|charge|invoice|unit_amount|price_data|line_items/i.test(text)) continue; // cheap pre-check
      const seed = r.method === "SERVER_ACTION" && fn ? paramNames(ci, fn) : [];
      const tainted = taintedVars(ci, a, b, seed);
      for (const m of text.matchAll(AMOUNT_KEY)) {
        const key = m[1];
        const value = m[2].trim();
        if (VALIDATION_RE.test(value)) continue; // validated/parsed on the way in
        if (!USER_INPUT_RE.test(value) && !refersTo(value, tainted)) continue;
        const at = a + (m.index ?? 0);
        const line = ci.lineOf(at);
        emit({
          file: r.file,
          line,
          nodeRef: `route:${r.method} ${r.urlPath}`,
          evidence: `payment \`${key}\` set from client input: \`${key}: ${value.slice(0, 48)}\`\n${ci.snippet(at, { after: 0 })}`,
          impact: `\`${r.method} ${r.urlPath}\` sets the charge's \`${key}\` from the request, so a user can change what they're billed — pay a cent for a paid plan, send a negative quantity for a refund, or switch to a cheaper currency.`,
          agentRemediationPrompt: `In ${r.file}:${line}, never take \`${key}\` from the client. Look the price up on the server from a validated plan/product id (e.g. a \`PRICES[plan]\` map or a Stripe \`price\` object), and set quantity/currency server-side; validate the plan id with a schema first.`,
        });
      }
    }
  },
);
