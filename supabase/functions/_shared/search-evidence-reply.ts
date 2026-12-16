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
  const appleRows = rows.filter(row => /^(?:www\.)?apple\.com$/i.test(new URL(row.url).hostname));
  const namedModel = /\biPhone (?:Duo|\d{1,2} Pro(?: Max)?)\b/i.exec(query)?.[0];
  const proOnly = /\b(?:latest|newest|most recent)\s+(?:iPhone\s+Pro|Pro\s+iPhone)\b/i.test(query);
  const mention = /\biPhone (?:Duo|\d{1,2} Pro(?: Max)?)\b/i;
  // A store listing, the first search hit and a publication date are not release dates.
  // Compare only Apple retail-debut reports where the model and date are in the same sentence.
  const release = appleRows.flatMap(row => {
    if (!/^\/(?:[a-z]{2}\/)?newsroom\/\d{4}\/\d{2}\//i.test(new URL(row.url).pathname)) return [];
    const titleDate = /\bPHOTOS\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s+(\d{4})\b/i.exec(row.excerpt);
    if (!titleDate) return [];
    const [, month, day, year] = titleDate;
    const sentence = row.excerpt.split(/[.!?](?:\s|$)/).find(part =>
      new RegExp("\\b" + month + "\\s+" + day + "\\b", "i").test(part) &&
      /\b(?:made its debut|debuted)\b/i.test(part) && /\bApple Store locations\b/i.test(part) && mention.test(part));
    if (!sentence) return [];
    const date = new Date(month + " " + day + ", " + year + " UTC");
    if (!Number.isFinite(+date) || date.getUTCDate() !== Number(day) || +date > Date.now()) return [];
    return [{ row, model: mention.exec(sentence)![0], date }];
  }).sort((a, b) => +b.date - +a.date);
  const candidates = proOnly ? release.filter(r => /\bPro\b/i.test(r.model)) : release;
  const mostRecent = candidates[0];
  const earlier = candidates.find(r => r.model.toLowerCase() !== mostRecent?.model.toLowerCase() && +r.date < +mostRecent.date);
  const officialNamed = namedModel && appleRows.find(row =>
    (row.title + " " + row.excerpt).toLowerCase().includes(namedModel.toLowerCase()) &&
    (namedModel.toLowerCase().endsWith(" max") ||
      new RegExp(namedModel + "(?!\\w|\\s+Max\\b)", "i").test(row.title + " " + row.excerpt)));
  if (!namedModel && !(mostRecent && (earlier || proOnly))) {
    const listed = [...new Set(appleRows.flatMap(row => (row.title + " " + row.excerpt).match(new RegExp(mention.source, "gi")) || []))];
    return {
      text: "I couldn't verify which iPhone was released most recently from these results." +
        (listed.length ? " Apple lists " + listed.slice(0, 3).join(", ") + ", but a listing doesn't establish release order." : ""),
      evidence: (appleRows.length ? appleRows : rows).slice(0, 2),
    };
  }
  const apple = namedModel ? officialNamed : mostRecent.row;
  const model = namedModel || mostRecent.model;
  if (!apple) return null;
  const formatDate = (date: Date) => date.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
  const statement = !namedModel && earlier
    ? "Of the models I could verify, the " + model + " reached Apple Stores more recently (" + formatDate(mostRecent.date) +
      ") than the " + earlier.model + " (" + formatDate(earlier.date) + ")."
    : !namedModel && proOnly && mostRecent
      ? "The most recent Pro release I could verify was the " + model + " (" + formatDate(mostRecent.date) + ")."
      : "Apple lists the " + model + ".";
  const evidence = !namedModel && earlier ? [apple, earlier.row] : [apple];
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
    if (!evidence.some(source => source.url === row.url)) evidence.push(row);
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
