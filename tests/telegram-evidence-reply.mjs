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
assert.match(usOrUnknown,/couldn't verify which iPhone was released most recently/);
assert.doesNotMatch(usOrUnknown,/\$1,199/);
assert.doesNotMatch(usOrUnknown,/\$929|\$1,999|raw markup/);
assert.match(usOrUnknown,/www\.apple\.com/);
const ng = groundedTelegramAnswer("iPhone 18 Pro and current price Nigeria", ios, "Firecrawl");
assert.match(ng,/couldn't verify a current price in Nigeria/);
assert.doesNotMatch(ng,/\$1,199|cnet\.com/);
const funds = collectEvidence([{ ...reportedIphoneSources[1],
  description:"iPhone 18 Pro Max at US$1,599. iPhone 18 Pro at US$1,199." },
  reportedIphoneSources[0]],"description");
assert.match(groundedTelegramAnswer("iPhone 18 Pro price", funds, "Tavily"),/US\$1,199/);
assert.doesNotMatch(groundedTelegramAnswer("iPhone 18 Pro price", funds, "Tavily"),/US\$1,599/);

const releases = collectEvidence([
  reportedIphoneSources[0],
  {title:"iPhone Duo arrives at Apple Store locations worldwide",url:"https://www.apple.com/newsroom/2026/10/iphone-duo-arrives-at-apple-store-locations-worldwide/",description:"PHOTOS October 23, 2026. On Friday, October 23, the iPhone Duo made its debut at Apple Store locations worldwide."},
  {title:"The latest iPhone lineups arrive in stores worldwide",url:"https://www.apple.com/newsroom/2026/09/the-latest-iphone-apple-watch-and-airpods-lineups-arrive-in-stores-worldwide/",description:"PHOTOS September 18, 2026. On Friday, September 18, Apple debuted iPhone 18 Pro and iPhone 18 Pro Max at Apple Store locations worldwide."},
], "description");
const latest = groundedTelegramAnswer("latest iPhone price in Nigeria", releases, "Firecrawl");
assert.match(latest,/iPhone Duo reached Apple Stores more recently \(October 23, 2026\) than the iPhone 18 Pro \(September 18, 2026\)/);
assert.match(latest,/couldn't verify a current price in Nigeria/);
assert.doesNotMatch(latest,/\$|₦/);
assert.doesNotMatch(groundedTelegramAnswer("latest iPhone", releases.filter(r => !r.title.includes("latest")), "Firecrawl"),/more recently/);
assert.match(groundedTelegramAnswer("latest iPhone", releases.map(r => ({...r,excerpt:r.excerpt.replace("PHOTOS October","PRESS RELEASE October")})), "Firecrawl"),/couldn't verify which/);

const pro = groundedTelegramAnswer("latest iPhone Pro in Nigeria", releases, "Firecrawl");
assert.match(pro,/most recent Pro release I could verify was the iPhone 18 Pro/);
assert.doesNotMatch(pro,/iPhone Duo/);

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
