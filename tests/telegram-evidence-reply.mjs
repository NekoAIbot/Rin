import assert from "node:assert/strict";
import { collectEvidence, groundedTelegramAnswer } from "../supabase/functions/_shared/search-evidence-reply.ts";

const reportedIphoneSources = [
  { title: "Buy iPhone", url: "https://www.apple.com/shop/buy-iphone",
    description: "# Shop iPhone ## All models. ### iPhone 18 Pro & iPhone 18 Pro Max - NEW ![iPhone camera details](photo.png)" },
  { title: "Best iPhone in 2026: The Duo Is Out, but Should You Buy It?", url: "https://www.cnet.com/tech/mobile/best-iphone/",
    description: "iPhone 17 now starts at $929, the iPhone Air at $1,099, the once semi-affordable iPhone 17E at $799 and the new iPhone 18 Pro at $1,199. $1,999." },
];
const ios = collectEvidence(reportedIphoneSources, "description");
assert.equal(ios.length, 2);
assert.doesNotMatch(ios[0].excerpt,/###|camera details|photo.png/);
const usOrUnknown = groundedTelegramAnswer("latest iPhone official model and current price", ios, "Firecrawl");
assert.match(usOrUnknown,/Apple's store shows the iPhone 18 Pro and Pro Max/);
assert.match(usOrUnknown,/\$1,199 \(the snippet doesn't confirm the market\)/);
assert.doesNotMatch(usOrUnknown,/\$929|\$1,999|raw markup/);
assert.match(usOrUnknown,/www\.cnet\.com/);
const ng = groundedTelegramAnswer("latest iPhone and current price Nigeria", ios, "Firecrawl");
assert.match(ng,/couldn't verify a current price in Nigeria/);
assert.doesNotMatch(ng,/\$1,199|cnet\.com/);
const funds = collectEvidence([{ ...reportedIphoneSources[1],
  description:"iPhone 18 Pro Max at US$1,599. iPhone 18 Pro at US$1,199." },
  reportedIphoneSources[0]],"description");
assert.match(groundedTelegramAnswer("latest iPhone price", funds, "Tavily"),/US\$1,199/);
assert.doesNotMatch(groundedTelegramAnswer("latest iPhone price", funds, "Tavily"),/US\$1,599/);

const nv = collectEvidence([
  {title:"NVLink Bridge: Electronics",url:"https://www.amazon.com/NVLink-Bridge-Electronics/s?k=NVLink+Bridge",description:"You pay $265.99"},
  {title:"NVLink High-Speed GPU Interconnect",url:"https://www.nvidia.com/en-us/products/workstations/nvlink-bridges/",description:"GPU interconnect with high bandwidth."}
], "description");
const text = groundedTelegramAnswer("nvlink price range", nv, "Firecrawl");
assert.match(text,/couldn’t verify an NVLink price range/);
assert.match(text,/Which two GPUs/);
assert.doesNotMatch(text,/\$265.99/);
assert.match(text,/nvidia.com/);

assert.equal(collectEvidence([
  {title:"Danger",url:"javascript:alert(0)",description:"no"},
  {title:"Login",url:"https://user:pass@example.com/",description:"no"}
], "description").length,0);
assert.match(groundedTelegramAnswer("something", [], "Tavily"),/won't guess/);
console.log("PASS: actual iPhone/NVLink fixture, exact model price, currency/region, weak price evidence, and link safety");
