import { currentSearchQuery, currentSearchReply, NO_CURRENT_RESULTS } from "./current-search.ts";

export type TelegramLookup = { query: string; explicit: boolean };
const LIMIT = 2;

export function telegramLookupIntents(text: string): { items: TelegramLookup[]; deferred: boolean } {
  const parts = text.trim().split(/(?:\r?\n|(?<=\?)\s+|;\s*|\s+(?:also|and)\s+(?=look up|search|browse))/i);
  const items: TelegramLookup[] = [];
  let deferred = false;
  for (const segment of parts) {
    const part = segment.trim().replace(/^(?:also|and)[,\s]+/i, "");
    if (!part || /^(?:also|and)[.!]?$/i.test(part)) continue;
    const match = currentSearchQuery(part);
    if (!match) { deferred = true; continue; }
    if (items.some(x => x.query.toLowerCase() === match.query.toLowerCase())) continue;
    if (items.length === LIMIT) { deferred = true; continue; }
    items.push(match);
  }
  return { items, deferred };
}

/** Fail closed on absent/unknown paid-overage state; never disclose account data. */
async function freeQuota(key: string, count: number, signal: AbortSignal): Promise<boolean> {
  try {
    const response = await fetch("https://api.tavily.com/usage", {
      headers: { Authorization: `Bearer ${key}` }, redirect: "error", signal,
    });
    if (!response.ok) return false;
    const { account, key: keyUsage } = await response.json();
    const enough = (used: unknown, limit: unknown) => typeof used === "number" &&
      typeof limit === "number" && Number.isInteger(used) && Number.isInteger(limit) &&
      used >= 0 && limit - used >= count;
    return /^(?:researcher|free)$/i.test(account?.current_plan ?? "") && account?.paygo_limit === 0 &&
      enough(account.plan_usage, account.plan_limit) &&
      (keyUsage?.limit == null || enough(keyUsage.usage, keyUsage.limit));
  } catch {
    return false;
  }
}

async function keylessFirecrawl(query: string, signal: AbortSignal): Promise<string | null> {
  try {
    // Official anonymous tier: never attach the configured Firecrawl key as a fallback.
    const res = await fetch("https://api.firecrawl.dev/v2/search", {
      method: "POST", redirect: "error", signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, sources: ["web"], limit: 2 }),
    });
    if (!res.ok) return null;
    const result = await res.json();
    if (result?.success !== true || !Array.isArray(result.data?.web)) return null;
    const rows: string[] = [];
    const seen = new Set<string>();
    const clean = (x: unknown, max: number) => typeof x === "string" ? x.replace(/\s+/g," ").trim().slice(0,max) : "";
    for (const item of result.data.web) {
      if (typeof item?.url !== "string") continue;
      let url: URL;
      try { url = new URL(item.url); } catch { continue; }
      const title = clean(item?.title, 110), excerpt = clean(item?.description, 240);
      if (!/^https?:$/.test(url.protocol) || url.username || url.password ||
          seen.has(url.href) || !title || !excerpt) continue;
      seen.add(url.href);
      rows.push(`• ${title}: ${excerpt}\n${url.href}`);
      if (rows.length === 2) break;
    }
    return rows.length ? "Sources found via Firecrawl:\n\n" + rows.join("\n\n") : null;
  } catch {
    return null;
  }
}

export async function telegramLookupReply(
  plan: ReturnType<typeof telegramLookupIntents>, enabled: boolean, key: string, caller: AbortSignal,
): Promise<string | null> {
  if (!plan.items.length) return null;
  // An explicit search in the same message covers its distinct lookup questions, not other messages.
  const allowed = enabled || plan.items.some(x => x.explicit);
  if (!allowed) return "That needs a current source. Turn on Web Search in Settings, or start your request with “Look up.”";
  const token = key.trim();
  const signal = AbortSignal.any([caller, AbortSignal.timeout(5200)]);
  const primary = token && await freeQuota(token, plan.items.length,
    AbortSignal.any([signal, AbortSignal.timeout(1200)]));
  const parts = await Promise.all(plan.items.map(async item => {
    const primaryReply = primary ? await currentSearchReply(item.query, token,
      AbortSignal.any([signal, AbortSignal.timeout(2100)])) : NO_CURRENT_RESULTS;
    if (primaryReply !== NO_CURRENT_RESULTS) return item.query + "\n" + primaryReply;
    const fallback = signal.aborted ? null : await keylessFirecrawl(item.query, signal);
    return item.query + "\n" + (fallback ?? NO_CURRENT_RESULTS);
  }));
  if (plan.deferred) parts.push("I handled the search questions above. Send any remaining question separately.");
  return parts.join("\n\n");
}
