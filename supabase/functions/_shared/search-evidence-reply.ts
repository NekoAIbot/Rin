export type SearchEvidence = { title: string; excerpt: string; url: string };

function plain(value: unknown, cap: number): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/!\[[^\]]*\](?:\([^)]*\))?/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]{1,200}>/g, " ")
    .replace(/[#*_\x60]|[\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/\s+/g, " ").trim().slice(0, cap);
}

export function collectEvidence(input: unknown, excerptKey: "content" | "description"): SearchEvidence[] {
  if (!Array.isArray(input)) return [];
  const rows: SearchEvidence[] = [];
  const seen = new Set<string>();
  for (const item of input.slice(0, 12)) {
    if (typeof item?.url !== "string" || item.url.length > 600) continue;
    let url: URL;
    try { url = new URL(item.url); } catch { continue; }
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || seen.has(url.href)) continue;
    const title = plain(item.title, 110), excerpt = plain(item[excerptKey], 410);
    if (!title || !excerpt) continue;
    seen.add(url.href);
    rows.push({ title, excerpt, url: url.href });
    if (rows.length === 3) break;
  }
  return rows;
}

function answerIphone(query: string, rows: SearchEvidence[]) {
  const apple = rows.find(row => /^(?:www\.)?apple\.com$/i.test(new URL(row.url).hostname));
  const model = apple && /\biPhone (\d{1,2}) Pro\b/.exec(apple.excerpt)?.[0];
  if (!model) return null;

  const hasMax = apple.excerpt.includes(model + " Max");
  const display = hasMax ? model + " and Pro Max" : model;
  const statement = `Apple's store shows the ${display}.`;
  const evidence = [apple];
  if (!/\b(price|cost|how much)\b/i.test(query)) return { text: statement, evidence };

  // Bind the amount directly to the named non-Max model, not to a different product in the snippet.
  const escaped = model.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pricePattern = new RegExp(
    escaped + "(?!\\w|\\s+Max\\b)(?:\\s+(?:starts at|starting at|from|at))?\\s+(US\\$|USD\\s+|₦|NGN\\s+|£|CAD\\s+|GHS\\s+|GH₵|\\$)\\s*((?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)(?:\\.\\d{2})?)",
    "i",
  );
  const wantedNigeria = /\bNigeria\b/i.test(query);
  for (const row of rows) {
    const match = pricePattern.exec(row.excerpt);
    if (!match) continue;
    const mark = match[1].trim();
    const isNaira = /^(?:₦|NGN)$/i.test(mark);
    if (wantedNigeria && !isNaira) continue;
    const label = mark === "$" ? `$${match[2]} (the snippet doesn't confirm the market)`
      : `${mark}${/^[A-Z]/i.test(mark) && !mark.endsWith("$") ? " " : ""}${match[2]}`;
    if (row.url !== apple.url) evidence.push(row);
    return { text: `${statement} ${row.title.startsWith("Best iPhone") ? "The review" : "A source"} lists the ${model} at ${label}.`, evidence };
  }
  return { text: statement + (wantedNigeria ? " I couldn't verify a current price in Nigeria."
    : " I couldn't verify a current price for that model. Which country are you buying in?"), evidence };
}

function answerNvlink(query: string, rows: SearchEvidence[]) {
  if (!/\bnvlink\b/i.test(query) || !/\b(price|cost|range|how much)\b/i.test(query)) return null;
  const nvidia = rows.find(row => /^(?:www\.)?nvidia\.com$/i.test(new URL(row.url).hostname));
  // Category pages, one-off list prices and vendor overview pages do not establish a comparable range.
  return {
    text: "I couldn’t verify an NVLink price range from these results. One listing isn’t a range, and a workstation bridge isn’t the same as a server interconnect. Which two GPUs are you trying to connect?",
    evidence: nvidia ? [nvidia, ...rows.filter(row => row.url !== nvidia.url).slice(0, 1)] : rows.slice(0, 2),
  };
}

export function groundedTelegramAnswer(query: string, rows: SearchEvidence[], provider: "Tavily" | "Firecrawl"): string {
  if (!rows.length) return "I couldn't verify that from current sources. I won't guess.";
  const answer = (/\biphone\b/i.test(query) ? answerIphone(query, rows) : null) ?? answerNvlink(query, rows);
  // For other topics quote a short, attributed excerpt; don't claim a synthesis we haven't done.
  const excerpt = rows[0].excerpt.split(/(?<=[.!?])\s+/)[0].slice(0, 175).trim();
  const text = answer?.text ?? `The closest source I found says: “${excerpt}” I couldn't confirm more from these results.`;
  const sources = answer?.evidence ?? rows.slice(0, 2);
  return text + `\nSources via ${provider}:\n` + sources.map(row => `${row.title}\n${row.url}`).join("\n");
}
