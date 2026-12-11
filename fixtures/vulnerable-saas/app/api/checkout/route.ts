import Stripe from "stripe";
import { auth } from "@/lib/auth";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);

export async function POST(req: Request) {
  const session = await auth();
  if (!session) return new Response("Unauthorized", { status: 401 });
  const body = await req.json();
  // PAY-04: price and quantity come from the client, so a user can pay $0.01 for a $99 plan.
  const checkout = await stripe.checkout.sessions.create({
    mode: "payment",
    line_items: [{ price_data: { currency: body.currency, unit_amount: body.amount, product_data: { name: body.plan } }, quantity: body.quantity }],
    success_url: "https://app.example/ok",
  });
  return Response.json({ url: checkout.url });
}
