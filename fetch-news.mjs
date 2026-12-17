// Collects headlines from weird/odd-news RSS feeds into news.json
// Run with Node 18+: node fetch-news.mjs
import { writeFile } from "node:fs/promises";

// Add more feeds here. Check each site's terms and confirm the feed works first.
const FEEDS = [
  { name: "UPI Odd News", url: "https://rss.upi.com/news/odd_news.rss" },
  { name: "r/nottheonion", url: "https://www.reddit.com/r/nottheonion/.rss" },
];

const clean = (s = "") =>
  s.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/<[^>]+>/g, " ")
   .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
   .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/\s+/g, " ").trim();

const tag = (block, name) => {
  const m = block.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, "i"));
  return m ? m[1] : "";
};

function parse(xml, source) {
  const blocks = xml.match(/<(item|entry)[\s>][\s\S]*?<\/(item|entry)>/gi) || [];
  return blocks.slice(0, 25).map((b) => {
    let link = clean(tag(b, "link"));
    if (!link) { const h = b.match(/<link[^>]*href="([^"]+)"/i); link = h ? h[1] : ""; }
    const date = clean(tag(b, "pubDate") || tag(b, "updated") || tag(b, "published"));
    const snippet = clean(tag(b, "description") || tag(b, "summary")).slice(0, 160);
    return {
      title: clean(tag(b, "title")),
      link,
      source,
      snippet: snippet && snippet.length >= 160 ? snippet + "…" : snippet,
      date: date ? new Date(date).toISOString() : null,
    };
  }).filter((x) => x.title && x.link);
}

const all = [];
for (const f of FEEDS) {
  try {
    const res = await fetch(f.url, { headers: { "User-Agent": "WeirdNewsCollector/1.0 (personal project)" } });
    if (!res.ok) throw new Error(res.status);
    all.push(...parse(await res.text(), f.name));
    console.log("OK  ", f.name);
  } catch (e) {
    console.log("FAIL", f.name, String(e));
  }
}
all.sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
if (all.length) await writeFile("news.json", JSON.stringify({ updated: new Date().toISOString(), items: all }, null, 1));
else console.log("No items fetched; keeping the old news.json");
