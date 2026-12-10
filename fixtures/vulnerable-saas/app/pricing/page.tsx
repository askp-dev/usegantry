export const dynamic = "force-dynamic";

const openaiUrl = "https://api.openai.com/v1/models";

export default async function Pricing() {
  const res = await fetch(openaiUrl, { headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` }, cache: "no-store" });
  const { data } = await res.json();
  return (
    <main>
      <h1>Pricing</h1>
      <p>Powered by {data.length} models. Pro is €19/month.</p>
    </main>
  );
}
