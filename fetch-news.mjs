// Build a static news.json file from public RSS/Atom feeds.
// Requires Node.js 20+. Run: node fetch-news.mjs
// No API keys or third-party npm packages are required.

import { writeFile } from "node:fs/promises";

const MAX_PER_FEED = 30;
const MAX_AGE_DAYS = 45;
const OUTPUT_LIMIT = 120;
const TIMEOUT_MS = 18000;

const FEEDS = [
  { name: "ScienceDaily · Strange & Offbeat", url: "https://www.sciencedaily.com/rss/strange_offbeat.xml", category: "Weird science", trusted: true },
  { name: "UPI · Odd News", url: "https://rss.upi.com/news/odd_news.rss", category: "Odd news" },
  { name: "BBC · Science & Environment", url: "https://feeds.bbci.co.uk/news/science_and_environment/rss.xml", category: "Science & nature" },
  { name: "Phys.org", url: "https://phys.org/rss-feed/", category: "Science & discoveries" },
  { name: "Google News · Bizarre stories", url: "https://news.google.com/rss/search?q=(bizarre+OR+奇妙+OR+unusual+discovery+OR+strange+animal+OR+weird+record)&hl=en-US&gl=US&ceid=US:en", category: "Curious stories" },
  { name: "Google News · Unusual human stories", url: "https://news.google.com/rss/search?q=(unusual+human+story+OR+strange+incident+OR+extraordinary+people)&hl=en-US&gl=US&ceid=US:en", category: "Human curiosities" },
  { name: "Reddit · Not The Onion", url: "https://www.reddit.com/r/nottheonion/.rss", category: "Odd news" }
];

const decodeEntities = (input = "") => String(input)
  .replace(/&#x([0-9a-f]+);?/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&#(\d+);?/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'")
  .replace(/&nbsp;/g, " ");

const cdata = s => s.replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/i, "$1").trim();
const getTag = (block, names) => {
  for (const name of names) {
    const re = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}\\s*>`, "i");
    const match = block.match(re);
    if (match) return cdata(match[1]);
  }
  return "";
};
const attr = (block, tagName, attribute) => {
  const re = new RegExp(`<${tagName}\\b[^>]*\\b${attribute}=["']([^"']+)["'][^>]*>`, "i");
  return block.match(re)?.[1] || "";
};

function plainText(html = "") {
  return decodeEntities(cdata(html)
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")).trim();
}
function extractImage(block) {
  const candidates = [
    attr(block, "media:content", "url"),
    attr(block, "media:thumbnail", "url"),
    attr(block, "enclosure", "url"),
    attr(block, "itunes:image", "href")
  ];
  const html = decodeEntities(getTag(block, ["content:encoded", "description", "summary", "content"]));
  const embedded = html.match(/<img\b[^>]*\bsrc=["']([^"']+)["']/i)?.[1];
  candidates.push(embedded);
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const url = new URL(candidate);
      if (url.protocol === "https:" || url.protocol === "http:") return url.href;
    } catch {}
  }
  return "";
}
function getLink(block) {
  const textLink = getTag(block, ["link"]);
  const atomLink = attr(block, "link", "href");
  const raw = textLink || atomLink || getTag(block, ["guid"]);
  try {
    const url = new URL(decodeEntities(raw));
    return ["https:", "http:"].includes(url.protocol) ? url.href : "";
  } catch { return ""; }
}
function parseFeed(xml, feed) {
  const blocks = xml.match(/<(?:item|entry)\b[\s\S]*?<\/(?:item|entry)\s*>/gi) || [];
  return blocks.slice(0, MAX_PER_FEED).map(block => {
    const title = plainText(getTag(block, ["title"]));
    const rawDescription = getTag(block, ["content:encoded", "description", "summary", "content"]);
    const snippet = plainText(rawDescription).slice(0, 260);
    const rawDate = getTag(block, ["pubDate", "published", "updated", "dc:date"]);
    const parsedDate = rawDate ? new Date(decodeEntities(rawDate)) : null;
    return {
      title, link: getLink(block), source: feed.name, category: feed.category,
      snippet, image: extractImage(block),
      date: parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate.toISOString() : null
    };
  }).filter(item => item.title && item.link);
}
function normalizeUrl(value) {
  try {
    const u = new URL(value);
    u.hash = "";
    for (const key of [...u.searchParams.keys()]) {
      if (/^(utm_|fbclid|gclid)/i.test(key)) u.searchParams.delete(key);
    }
    return u.href.replace(/\/$/, "");
  } catch { return value; }
}
function looksRelevant(item) {
  // Dedicated odd-news feeds are kept. General science feeds are screened
  // with a broad curiosity vocabulary to reduce routine headlines.
  if (item.source.includes("Strange & Offbeat") || item.source.includes("Odd News") || item.source.includes("Not The Onion")) return true;
  const text = `${item.title} ${item.snippet}`.toLowerCase();
  const terms = [
    "bizarre","weird","strange","odd","unusual","mysterious","mystery","rare",
    "unexpected","astonishing","extraordinary","curious","peculiar","record-breaking",
    "world record","new species","ancient","fossil","discovery","discovered","hidden",
    "giant","tiny","deep sea","octopus","penguin","whale","dinosaur","meteorite",
    "archaeolog","lost city","unexpectedly","never before","first time"
  ];
  return terms.some(term => text.includes(term));
}

async function fetchFeed(feed) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(feed.url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "WeirdWorldNews/2.0 (+https://thearunbhandari-afk.github.io/wierd-news/; RSS reader)",
        "Accept": "application/rss+xml, application/atom+xml, application/xml, text/xml, */*"
      }
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const xml = await response.text();
    if (!/<(?:rss|feed|rdf:RDF)\b/i.test(xml)) throw new Error("Response did not look like RSS/Atom XML");
    const parsed = parseFeed(xml, feed);
    console.log(`OK   ${feed.name}: ${parsed.length} articles`);
    return parsed;
  } finally {
    clearTimeout(timer);
  }
}

const settled = await Promise.allSettled(FEEDS.map(fetchFeed));
const fetched = settled.flatMap((result, index) => {
  if (result.status === "fulfilled") return result.value;
  console.error(`FAIL ${FEEDS[index].name}: ${result.reason?.message || result.reason}`);
  return [];
});

const cutoff = Date.now() - MAX_AGE_DAYS * 24 * 60 * 60 * 1000;
const seen = new Set();
const items = fetched
  .filter(item => !item.date || new Date(item.date).getTime() >= cutoff)
  .filter(looksRelevant)
  .sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0))
  .filter(item => {
    const key = normalizeUrl(item.link);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  })
  .slice(0, OUTPUT_LIMIT);

if (items.length === 0) {
  console.error("No articles collected. Keeping the previous news.json unchanged.");
  process.exit(fetched.length === 0 ? 1 : 0);
}

const output = {
  updated: new Date().toISOString(),
  total: items.length,
  sources: [...new Set(items.map(item => item.source))],
  items
};
await writeFile("news.json", JSON.stringify(output, null, 2) + "\n", "utf8");
console.log(`Wrote ${items.length} stories from ${output.sources.length} sources to news.json.`);
