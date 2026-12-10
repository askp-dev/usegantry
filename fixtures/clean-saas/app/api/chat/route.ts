import * as Sentry from "@sentry/nextjs";
import { streamText, tool } from "ai";
import { openai } from "@ai-sdk/openai";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { moderate } from "@/lib/moderation";
import { ratelimit } from "@/lib/ratelimit";

const Body = z.object({ prompt: z.string().min(1).max(4000) });
const CHAT_MODEL = "gpt-4o-2024-11-20";
const PROMPT_VERSION = "support-v3";

export async function POST(req: Request) {
  const user = await requireUser();
  const { success } = await ratelimit.limit(user.id);
  if (!success) return new Response("Too many requests", { status: 429 });
  const { prompt } = Body.parse(await req.json());
  if (await moderate(prompt)) return new Response("Content not allowed", { status: 400 });
  const reserved = await prisma.user.updateMany({ where: { id: user.id, credits: { gte: 1 } }, data: { credits: { decrement: 1 } } });
  if (reserved.count === 0) return new Response("Quota exceeded", { status: 402 });
  const result = streamText({
    model: openai(CHAT_MODEL),
    prompt,
    maxTokens: 1024,
    maxSteps: 5,
    abortSignal: AbortSignal.timeout(30_000),
    tools: { search: tool({ description: "search docs", parameters: z.object({ q: z.string() }), execute: async () => "none" }) },
    onError: ({ error }) => Sentry.captureException(error),
    onFinish: async ({ usage }) => {
      await prisma.llmUsage.create({
        data: { userId: user.id, model: CHAT_MODEL, promptVersion: PROMPT_VERSION, inputTokens: usage.promptTokens, outputTokens: usage.completionTokens },
      });
    },
  });
  return result.toDataStreamResponse();
}
