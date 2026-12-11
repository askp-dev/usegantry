import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { ratelimit } from "@/lib/ratelimit";
import { stripe } from "@/lib/stripe";

const PRICES: Record<string, string> = { pro: "price_pro_monthly", team: "price_team_monthly" };
const Body = z.object({ plan: z.enum(["pro", "team"]) });

export async function POST(req: Request) {
  const user = await requireUser();
  const { success } = await ratelimit.limit(`checkout:${user.id}`);
  if (!success) return new Response("Too many requests", { status: 429 });
  const raw = await req.text();
  if (raw.length > 1000) return new Response("Payload too large", { status: 413 });
  const { plan } = Body.parse(JSON.parse(raw));
  // Price is looked up on the server from a validated plan id; quantity and currency are fixed server-side.
  const checkout = await stripe.checkout.sessions.create({
    mode: "subscription",
    line_items: [{ price: PRICES[plan], quantity: 1 }],
    customer_email: user.email,
    success_url: "https://app.example/ok",
  });
  return Response.json({ url: checkout.url });
}
