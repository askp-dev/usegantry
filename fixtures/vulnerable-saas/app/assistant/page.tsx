"use client";
import { useCompletion } from "ai/react";

export default function Assistant() {
  const { completion, input, handleInputChange, handleSubmit } = useCompletion({ api: "/api/assistant" });
  return (
    <form onSubmit={handleSubmit}>
      <label htmlFor="q">Ask</label>
      <input id="q" value={input} onChange={handleInputChange} />
      <div dangerouslySetInnerHTML={{ __html: completion }} />
    </form>
  );
}
