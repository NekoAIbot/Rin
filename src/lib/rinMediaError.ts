// Only render known, operator-reviewed messages. Never expose provider payloads,
// URLs, or details from unsuccessful media calls in the client.
const messages = {
  analysis: new Map([
    ["analysis_unconfigured", "Rin’s image analysis isn’t connected yet."],
    ["analysis_busy", "Rin’s image analysis is busy. Try again later."],
  ]),
  generation: new Map([
    ["generation_unconfigured", "Rin’s image generator isn’t connected yet."],
    ["generation_prompt", "Use a plain-text image description."],
    ["generation_busy", "Rin’s image generator is busy. Try again later."],
    ["generation_timeout", "The generator didn’t respond in time. No image was returned."],
  ]),
};

export async function rinMediaError(error: unknown, action: keyof typeof messages, fallback: string): Promise<string> {
  if (!error || typeof error !== "object" || !("context" in error) || !(error.context instanceof Response)) return fallback;
  const payload = await error.context.json().catch(() => null);
  return typeof payload?.code === "string" ? messages[action].get(payload.code) ?? fallback : fallback;
}
