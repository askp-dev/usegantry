import OpenAI from "openai";

const openai = new OpenAI({ timeout: 10_000, maxRetries: 2 });

/** True when the text violates the content policy (OpenAI moderations). */
export async function moderate(input: string): Promise<boolean> {
  const res = await openai.moderations.create({ model: "omni-moderation-2024-09-26", input });
  return res.results[0]?.flagged ?? false;
}
