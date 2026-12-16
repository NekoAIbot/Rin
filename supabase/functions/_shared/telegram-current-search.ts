import { currentSearchQuery, currentSearchReply } from "./current-search.ts";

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

export async function telegramLookupReply(
  plan: ReturnType<typeof telegramLookupIntents>, enabled: boolean, key: string, caller: AbortSignal,
): Promise<string | null> {
  if (!plan.items.length) return null;
  // An explicit search in the same message covers its distinct lookup questions, not other messages.
  const allowed = enabled || plan.items.some(x => x.explicit);
  if (!allowed) return "That needs a current source. Turn on Web Search in Settings, or start your request with “Look up.”";
  const token = key.trim();
  if (!token) return "I couldn't verify that from current sources. I won't guess.";
  const signal = AbortSignal.any([caller, AbortSignal.timeout(3500)]);
  if (!await freeQuota(token, plan.items.length, signal)) {
    return "I couldn't verify that within the available free search quota. I won't guess.";
  }
  const parts = await Promise.all(plan.items.map(async item =>
    item.query + "\n" + await currentSearchReply(item.query, token, signal)));
  if (plan.deferred) parts.push("I handled the search questions above. Send any remaining question separately.");
  return parts.join("\n\n");
}
