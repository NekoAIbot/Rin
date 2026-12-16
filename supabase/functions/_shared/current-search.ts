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

function clean(value: unknown, max: number) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

function sourceUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

export async function currentSearchReply(query: string, apiKey: string, signal?: AbortSignal): Promise<string> {
  if (!apiKey) return NO_CURRENT_RESULTS;
  try {
    const timeout = AbortSignal.timeout(SEARCH_BUDGET_MS);
    const response = await fetch("https://api.tavily.com/search", {
      method: "POST",
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
      redirect: "error",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query, search_depth: "basic", max_results: 4, include_answer: false }),
    });
    if (!response.ok) return NO_CURRENT_RESULTS;
    const payload = await response.json();
    if (!Array.isArray(payload?.results)) return NO_CURRENT_RESULTS;
    const rows: string[] = [];
    const seen = new Set();
    for (const entry of payload.results) {
      const url = sourceUrl(entry?.url);
      const title = clean(entry?.title, 110);
      const excerpt = clean(entry?.content, 240);
      if (!url || !title || !excerpt || seen.has(url)) continue;
      seen.add(url);
      rows.push(`• ${title}: ${excerpt}\n${url}`);
      if (rows.length === 3) break;
    }
    return rows.length ? "Here's what the search returned:\n\n" + rows.join("\n\n") : NO_CURRENT_RESULTS;
  } catch {
    return NO_CURRENT_RESULTS;
  }
}

export function textStream(text: string): string {
  return `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`;
}
