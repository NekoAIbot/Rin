import { currentSearchQuery, tavilyEvidence } from "./current-search.ts";
import { collectEvidence, groundedTelegramAnswer, type SearchEvidence } from "./search-evidence-reply.ts";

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

async function keylessFirecrawl(query: string, signal: AbortSignal): Promise<SearchEvidence[]> {
  try {
    // Official anonymous tier: never attach the configured Firecrawl key as a fallback.
    const res = await fetch("https://api.firecrawl.dev/v2/search", {
      method: "POST", redirect: "error", signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, sources: ["web"], limit: 2 }),
    });
    if (!res.ok) return [];
    const result = await res.json();
    return result?.success === true ? collectEvidence(result.data?.web, "description").slice(0, 2) : [];
  } catch {
    return [];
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
    const rows = primary ? await tavilyEvidence(item.query, token,
      AbortSignal.any([signal, AbortSignal.timeout(2100)])) : [];
    if (rows.length) return groundedTelegramAnswer(item.query, rows, "Tavily");
    const fallback = signal.aborted ? [] : await keylessFirecrawl(item.query, signal);
    return groundedTelegramAnswer(item.query, fallback, "Firecrawl");
  }));
  if (plan.deferred) parts.push("I handled the search questions above. Send any remaining question separately.");
  return parts.join("\n\n");
}
