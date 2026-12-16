import { collectEvidence, type SearchEvidence } from "./search-evidence-reply.ts";

/** Deliberate public lookups bypass private-memory enrichment and model guesses. */
export const NO_CURRENT_RESULTS = "I couldn't verify that from current sources. I won't guess.";
const SEARCH_BUDGET_MS = 3000;

export function currentSearchQuery(text: unknown): { query: string; explicit: boolean } | null {
  if (typeof text !== "string") return null;
  const turn = text.trim();
  const explicit = /^(?:(?:please|rin)[, ]+)?(?:search (?:the web )?(?:for )?|look up |browse (?:the web )?for )(.+)$/i.exec(turn);
  if (explicit && explicit[1].trim()) return { query: explicit[1].trim().slice(0, 300), explicit: true };

  // Build a public catalog query, not a copy of the user's personal context.
  const product = /\b(iPhone|iPad|MacBook|Google Pixel|Samsung Galaxy)\b/i.exec(turn);
  if (!product || !/\b(latest|newest|current|most recent|right now|today)\b/i.test(turn)
      || !/(^(?:hey[, ]+)?(?:how much|what|which|is there|tell me)\b|\?$)/i.test(turn)) return null;
  const region = /\b(Nigeria|United States|United Kingdom|Ghana|Canada)\b/i.exec(turn)?.[0];
  const price = /\b(price|cost|how much)\b/i.test(turn);
  return { query: ["latest", product[0], price ? "official model and current price" : "official model",
    region].filter(Boolean).join(" "), explicit: false };
}

export async function tavilyEvidence(query: string, apiKey: string, signal?: AbortSignal): Promise<SearchEvidence[]> {
  if (!apiKey) return [];
  try {
    const timeout = AbortSignal.timeout(SEARCH_BUDGET_MS);
    const response = await fetch("https://api.tavily.com/search", {
      method: "POST",
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
      redirect: "error",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query, search_depth: "basic", max_results: 4, include_answer: false }),
    });
    if (!response.ok) return [];
    const payload = await response.json();
    return collectEvidence(payload?.results, "content");
  } catch {
    return [];
  }
}

export async function currentSearchReply(query: string, apiKey: string, signal?: AbortSignal): Promise<string> {
  const rows = await tavilyEvidence(query, apiKey, signal);
  return rows.length ? "Here's what the search returned:\n\n" + rows.map(
    row => `• ${row.title}: ${row.excerpt.slice(0,240)}\n${row.url}`).join("\n\n") : NO_CURRENT_RESULTS;
}

export function textStream(text: string): string {
  return `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`;
}
