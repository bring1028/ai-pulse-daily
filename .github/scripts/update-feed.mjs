// Zero-dependency Node 22+ ingestion pipeline for AI Pulse Daily (台灣職場與創作者的每日 AI 實用指南)
// Pipeline stages:
// 1. Fetch verified multi-domain sources (Official AI Labs, Taiwan Tech Media & Policy, zh-TW & Global YouTube, Social, GitHub, HF Papers)
// 2. Strict word-boundary & zh-TW keyword filtering
// 3. Authority-first cross-source deduplication (URL canonicalization + English token / CJK bigram similarity -> alsoCoveredBy)
// 4. Composite ranking score (authority * timeDecay + communityBonus + multiCoverageBonus)
// 5. Category quota selection with Taiwan & zh-TW video guaranteed floors + per-source cap BEFORE Gemini enrichment
// 6. Gemini structured summarization & 60s digest (summary + attribution link only)

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

function shortHash(str = "", len = 16) {
  return crypto.createHash("sha256").update(String(str)).digest("base64url").slice(0, len);
}

const DATA_DIR = path.resolve(process.cwd(), "data");
const FEED_PATH = path.join(DATA_DIR, "feed.json");
const ARCHIVE_PATH = path.join(DATA_DIR, "archive.json");
const CACHE_PATH = path.join(DATA_DIR, "fetch-cache.json");
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || "";
const GITHUB_TOKEN = process.env.GITHUB_TOKEN || "";
const MODEL_CHAIN = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-4-hydrogen"];
const ARCHIVE_RETENTION_DAYS = 30;
const ARCHIVE_MAX_ITEMS = 600;

const QUOTA_CONFIG = {
  totalMax: 60,
  perSourceCap: 4,
  taiwanNewsFloor: 12,
  zhVideoFloor: 5,
  buckets: {
    news: 25,
    video: 10,
    social: 10,
    tool: 11,
    paper: 4
  }
};

// All URLs verified live before inclusion
const NEWS_RSS_FEEDS = [
  // Official First-Hand AI Labs
  { name: "OpenAI News", url: "https://openai.com/news/rss.xml", region: "全球官方", aiOnly: false, auth: 96, isTaiwan: false },
  { name: "Google AI Blog", url: "https://blog.google/technology/ai/rss/", region: "全球官方", aiOnly: false, auth: 95, isTaiwan: false },
  { name: "Google DeepMind", url: "https://deepmind.google/blog/rss.xml", region: "全球官方", aiOnly: false, auth: 95, isTaiwan: false },
  { name: "Mistral AI News", url: "https://mistral.ai/news/rss", region: "全球官方", aiOnly: false, auth: 94, isTaiwan: false },
  { name: "Microsoft Copilot", url: "https://www.microsoft.com/en-us/copilot/blog/feed/", region: "全球官方", aiOnly: false, auth: 94, isTaiwan: false },
  { name: "Microsoft Blog", url: "https://blogs.microsoft.com/feed/", region: "全球官方", aiOnly: true, auth: 93, isTaiwan: false },
  { name: "NVIDIA Blog", url: "https://blogs.nvidia.com/feed/", region: "全球官方", aiOnly: true, auth: 94, isTaiwan: false },
  { name: "NVIDIA Dev Blog", url: "https://developer.nvidia.com/blog/feed", region: "工程技術", aiOnly: true, auth: 92, isTaiwan: false },
  { name: "Meta AI Research", url: "https://engineering.fb.com/category/ai-research/feed/", region: "全球官方", aiOnly: false, auth: 93, isTaiwan: false },
  { name: "Meta ML Engineering", url: "https://engineering.fb.com/category/ml-applications/feed/", region: "工程技術", aiOnly: false, auth: 92, isTaiwan: false },
  { name: "Hugging Face Blog", url: "https://huggingface.co/blog/feed.xml", region: "工程技術", aiOnly: false, auth: 91, isTaiwan: false },
  { name: "Simon Willison", url: "https://simonwillison.net/atom/everything/", region: "AI 專家週報", aiOnly: true, auth: 91, isTaiwan: false },

  // Global Media
  { name: "MIT Tech Review AI", url: "https://www.technologyreview.com/topic/artificial-intelligence/feed", region: "全球媒體", aiOnly: false, auth: 88, isTaiwan: false },
  { name: "The Verge AI", url: "https://www.theverge.com/rss/ai-artificial-intelligence/index.xml", region: "全球媒體", aiOnly: false, auth: 86, isTaiwan: false },
  { name: "TechCrunch AI", url: "https://techcrunch.com/category/artificial-intelligence/feed/", region: "全球媒體", aiOnly: false, auth: 86, isTaiwan: false },
  { name: "Ars Technica", url: "https://feeds.arstechnica.com/arstechnica/technology-lab", region: "全球媒體", aiOnly: true, auth: 86, isTaiwan: false },

  // Taiwan Media & Policy (verified live)
  { name: "iThome AI 專區", url: "https://www.ithome.com.tw/rss/ai", region: "台灣快訊", aiOnly: false, auth: 90, isTaiwan: true },
  { name: "科技新報 TechNews", url: "https://technews.tw/feed/", region: "台灣快訊", aiOnly: true, auth: 89, isTaiwan: true },
  { name: "TechOrange 科技報橘", url: "https://buzzorange.com/techorange/feed/", region: "台灣快訊", aiOnly: true, auth: 88, isTaiwan: true },
  { name: "電腦王阿達", url: "https://www.kocpc.com.tw/feed", region: "台灣快訊", aiOnly: true, auth: 88, isTaiwan: true },
  { name: "INSIDE 硬塞", url: "https://feeds.feedburner.com/inside-blog-taiwan", region: "台灣快訊", aiOnly: true, auth: 88, isTaiwan: true },
  { name: "T客邦", url: "https://feeds.feedburner.com/techbang/daily", region: "台灣快訊", aiOnly: true, auth: 87, isTaiwan: true },
  { name: "國科會 NSTC", url: "https://www.nstc.gov.tw/nstc/rss/news", region: "台灣政策", aiOnly: true, auth: 87, isTaiwan: true }
];

const YOUTUBE_CHANNELS = [
  // Traditional Chinese Taiwan AI / Tech tutorial channels (verified live)
  { id: "UCdEpz2A4DzV__4C1x2quKLw", name: "PAPAYA 電腦教室", lang: "zh-TW", aiOnly: true, auth: 92 },
  { id: "UCKbRtDc_To60dKIvwqwYwwA", name: "雷蒙三十", lang: "zh-TW", aiOnly: true, auth: 91 },
  { id: "UClQy9Goi6U9Xv5ZpurzHkcw", name: "李宏毅 Hung-yi Lee", lang: "zh-TW", aiOnly: false, auth: 92 },
  { id: "UCAr4MVsPBKjhg5eLDDpbDFg", name: "電獺少女", lang: "zh-TW", aiOnly: true, auth: 89 },

  // English Global AI channels
  { id: "UChpleBmo18P08aKCIgti38g", name: "Matt Wolfe", lang: "en", aiOnly: false, auth: 89 },
  { id: "UCbfYPyITQ-7l4upoX8nvctg", name: "Two Minute Papers", lang: "en", aiOnly: false, auth: 89 },
  { id: "UCNJ1Ymd5yFuUPtn21xtRbbw", name: "AI Explained", lang: "en", aiOnly: false, auth: 90 },
  { id: "UCsBjURrPoezykLs9EqgamOA", name: "Fireship", lang: "en", aiOnly: true, auth: 89 },
  { id: "UCawZsQWqfGSbCI5yjkdVkTA", name: "Matthew Berman", lang: "en", aiOnly: false, auth: 88 }
];

// Word-boundary ASCII matching prevents matching substrings like "daily", "email", "Taiwan"
const AI_KEYWORD_RE =
  /(?<![A-Za-z])(ai|llm|llms|gpt|gemini|claude|openai|anthropic|deepseek|llama|mistral|qwen|agent|agents|agentic|rag|mcp|diffusion|sora|veo|genie|copilot|nvidia|transformer|mlx|ollama|comfyui|vllm|ocr|tts|whisper|notebooklm|perplexity|cursor|windsurf|chatgpt|generative|machine learning|neural|inference)(?![A-Za-z])|人工智慧|生成式|大型語言模型|大語言模型|大模型|機器學習|深度學習|神經網路|算力|提示詞|微調|輝達|台積電AI|AI模型|AI工具|AI助理|AI代理|風險分類框架/i;

function isAiRelated(text = "") {
  return AI_KEYWORD_RE.test(text);
}

function decodeXml(str = "") {
  return String(str)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/gi, "'")
    .replace(/&#8217;|&rsquo;|&lsquo;/gi, "'")
    .replace(/&#8212;|&mdash;/gi, "—")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractTag(block, tag) {
  const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"));
  return m ? decodeXml(m[1]) : "";
}

function extractAttr(block, tag, attr) {
  const m = block.match(new RegExp(`<${tag}[^>]*\\b${attr}=["']([^"']+)["']`, "i"));
  return m ? decodeXml(m[1]) : "";
}

function extractAtomLink(block) {
  const alt1 = block.match(/<link[^>]*\brel=["']alternate["'][^>]*\bhref=["']([^"']+)["']/i);
  if (alt1) return decodeXml(alt1[1]);
  const alt2 = block.match(/<link[^>]*\bhref=["']([^"']+)["'][^>]*\brel=["']alternate["']/i);
  if (alt2) return decodeXml(alt2[1]);
  return extractAttr(block, "link", "href") || extractTag(block, "id");
}

function parseRelativeTwDate(str = "") {
  const clean = str.trim();
  const now = Date.now();
  const hrMatch = clean.match(/(\d+)\s*小時前/);
  if (hrMatch) return new Date(now - Number(hrMatch[1]) * 3600000).toISOString();
  const minMatch = clean.match(/(\d+)\s*分鐘前/);
  if (minMatch) return new Date(now - Number(minMatch[1]) * 60000).toISOString();
  const dayMatch = clean.match(/(\d+)\s*天前/);
  if (dayMatch) return new Date(now - Number(dayMatch[1]) * 86400000).toISOString();
  const isoMatch = clean.match(/(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    return new Date(`${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}T08:00:00+08:00`).toISOString();
  }
  const rocMatch = clean.match(/(\d{2,3})[/-](\d{1,2})[/-](\d{1,2})/);
  if (rocMatch) {
    const year = 1911 + Number(rocMatch[1]);
    if (year >= 2000 && year <= 2100) {
      return new Date(`${year}-${rocMatch[2].padStart(2, "0")}-${rocMatch[3].padStart(2, "0")}T08:00:00+08:00`).toISOString();
    }
  }
  const parsed = new Date(clean);
  if (Number.isNaN(parsed.getTime())) return new Date().toISOString();
  return parsed.getTime() > Date.now() + 5 * 60 * 1000 ? new Date().toISOString() : parsed.toISOString();
}

function safeIsoDate(raw, isTaiwan = false) {
  if (!raw) return new Date().toISOString();
  let str = String(raw).trim();
  const hasTz = /(Z|GMT|UTC|[+-]\d{2}:?\d{2})$/i.test(str);
  // Taiwan feeds (e.g. iThome) often emit naive "2026-12-23 11:07" in Asia/Taipei;
  // append +08:00 so UTC runners don't treat it as UTC and display +8h in the future.
  const naiveDt = str.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/);
  if (naiveDt && !hasTz) {
    const [, y, m, d, hh = "08", mm = "00", ss = "00"] = naiveDt;
    const tz = isTaiwan ? "+08:00" : "Z";
    str = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}T${hh.padStart(2, "0")}:${mm.padStart(2, "0")}:${ss.padStart(2, "0")}${tz}`;
  }
  const d = new Date(str);
  if (Number.isNaN(d.getTime())) return new Date().toISOString();
  const maxAllowed = Date.now() + 5 * 60 * 1000;
  return d.getTime() > maxAllowed ? new Date().toISOString() : d.toISOString();
}

function canonicalizeUrl(rawUrl = "") {
  try {
    const u = new URL(rawUrl);
    for (const p of [...u.searchParams.keys()]) {
      if (/^(utm_|ref|source|fbclid|gclid|l)$/i.test(p)) u.searchParams.delete(p);
    }
    u.hash = "";
    return u.toString().replace(/\/$/, "").toLowerCase();
  } catch {
    return rawUrl.trim().toLowerCase();
  }
}

// Mixed tokenizer: English words (>=3 chars) + Chinese character bigrams so both English & zh-TW stories deduplicate accurately
function titleFeatures(title = "") {
  const clean = title.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").trim();
  const feats = new Set();

  // English / alphanumeric tokens
  for (const w of clean.split(/\s+/)) {
    if (/^[a-z0-9]{3,}$/.test(w)) feats.add(w);
  }

  // CJK contiguous sequences -> character bigrams
  const cjkRuns = clean.match(/[\u4e00-\u9fff]+/g) || [];
  for (const run of cjkRuns) {
    if (run.length === 2) {
      feats.add(run);
    } else {
      for (let i = 0; i < run.length - 1; i++) {
        feats.add(run.slice(i, i + 2));
      }
    }
  }
  return feats;
}

function titleSimilarity(a, b) {
  const sa = titleFeatures(a);
  const sb = titleFeatures(b);
  if (sa.size < 3 || sb.size < 3) return 0;
  let inter = 0;
  for (const w of sa) if (sb.has(w)) inter++;
  if (inter < 3 && Math.min(sa.size, sb.size) > 3) return 0;
  if (inter < 2) return 0;
  return inter / Math.min(sa.size, sb.size);
}

let httpCache = {};
function pruneHttpCache(cacheObj) {
  const cutoff = Date.now() - 48 * 3600 * 1000;
  const entries = Object.entries(cacheObj || {})
    .filter(([, v]) => v && typeof v.body === "string" && (v.cachedAt || 0) >= cutoff)
    .sort((a, b) => (b[1].cachedAt || 0) - (a[1].cachedAt || 0))
    .slice(0, 80);
  return Object.fromEntries(entries);
}

async function fetchWithCache(url, timeoutMs = 14000, extraHeaders = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const headers = {
    "User-Agent": "Mozilla/5.0 (compatible; AI-Pulse-Daily-Bot/3.0; +https://bring1028.github.io/ai-pulse-daily/)",
    Accept: "text/html,application/xhtml+xml,application/xml,application/json;q=0.9,*/*;q=0.8",
    "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.8",
    ...extraHeaders
  };
  if (httpCache[url]?.etag) headers["If-None-Match"] = httpCache[url].etag;
  if (httpCache[url]?.lastModified) headers["If-Modified-Since"] = httpCache[url].lastModified;

  try {
    const res = await fetch(url, { signal: ctrl.signal, headers });
    if (res.status === 304 && httpCache[url]?.body) {
      httpCache[url].cachedAt = Date.now();
      return httpCache[url].body;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.text();
    httpCache[url] = {
      etag: res.headers.get("etag") || "",
      lastModified: res.headers.get("last-modified") || "",
      cachedAt: Date.now(),
      body
    };
    return body;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchRssNews() {
  const out = [];
  await Promise.all(
    NEWS_RSS_FEEDS.map(async (feed) => {
      try {
        const xml = await fetchWithCache(feed.url);
        const isAtom = /<entry[\s>]/i.test(xml) && !/<item[\s>]/i.test(xml);
        const blocks = xml.match(isAtom ? /<entry[\s\S]*?<\/entry>/gi : /<item[\s\S]*?<\/item>/gi) || [];
        for (const block of blocks.slice(0, 8)) {
          const title = extractTag(block, "title");
          const link = isAtom
            ? extractAtomLink(block)
            : extractTag(block, "link");
          const desc = extractTag(block, "description") || extractTag(block, "summary") || extractTag(block, "content");
          const pub = extractTag(block, "pubDate") || extractTag(block, "published") || extractTag(block, "updated");
          if (!title || !link) continue;
          if (feed.aiOnly && !isAiRelated(`${title} ${desc}`)) continue;
          const img = extractAttr(block, "media:content", "url") || extractAttr(block, "enclosure", "url") || "";
          out.push({
            id: `news-${shortHash(link)}`,
            type: "news",
            sourceName: feed.name,
            author: feed.name,
            title,
            originalTitle: title,
            url: link,
            coverImage: img,
            publishedAt: safeIsoDate(pub, Boolean(feed.isTaiwan)),
            rawDescription: desc.slice(0, 500),
            authority: feed.auth || 86,
            popularity: feed.auth || 86,
            isTaiwan: Boolean(feed.isTaiwan),
            metrics: { region: feed.region, isTaiwan: Boolean(feed.isTaiwan) }
          });
        }
      } catch (err) {
        console.warn(`RSS skip (${feed.name}): ${err.message}`);
      }
    })
  );
  return out;
}

// First-hand HTML parsers for high-value sources without RSS (Anthropic, BNEXT AI, MODA)
async function fetchCustomHtmlSources() {
  const out = [];

  // 1. Anthropic Newsroom HTML (https://www.anthropic.com/news)
  try {
    const html = await fetchWithCache("https://www.anthropic.com/news");
    const cardRe =
      /<time[^>]*>([^<]+)<\/time>[\s\S]{0,600}?href="(\/(?:news|claude-[^"/]+|features)\/[a-z0-9-]+)"[^>]*>(?:<h[23][^>]*data-component="Headline"[^>]*>([\s\S]*?)<\/h[23]>)?([\s\S]{0,500}?)(?:<\/a>)/gi;
    const altRe =
      /<time[^>]*>([^<]+)<\/time>[\s\S]{0,550}?<a[^>]+href="([^"]+)"[^>]*><h[23][^>]*data-component="Headline"[^>]*>([\s\S]*?)<\/h[23]>(?:<p[^>]*data-component="Body"[^>]*>([\s\S]*?)<\/p>)?/gi;

    let m;
    const seenSlugs = new Set();
    while ((m = altRe.exec(html)) !== null && seenSlugs.size < 8) {
      const dateStr = decodeXml(m[1]);
      const relUrl = m[2];
      const title = decodeXml(m[3]);
      const summary = decodeXml(m[4] || "");
      if (!title || !relUrl || seenSlugs.has(relUrl)) continue;
      seenSlugs.add(relUrl);
      const url = relUrl.startsWith("http") ? relUrl : `https://www.anthropic.com${relUrl}`;
      out.push({
        id: `anth-${shortHash(url)}`,
        type: "news",
        sourceName: "Anthropic News",
        author: "Anthropic",
        title,
        originalTitle: title,
        url,
        coverImage: "",
        publishedAt: safeIsoDate(dateStr),
        rawDescription: summary.slice(0, 500) || "Anthropic 官方最新安全研究、Claude 模型與開發工具公告。",
        authority: 96,
        popularity: 96,
        isTaiwan: false,
        metrics: { region: "全球官方", isTaiwan: false }
      });
    }
    void cardRe;
  } catch (err) {
    console.warn(`Anthropic HTML skip: ${err.message}`);
  }

  // 2. 數位時代 BNEXT AI Category (https://www.bnext.com.tw/categories/ai)
  try {
    const html = await fetchWithCache("https://www.bnext.com.tw/categories/ai");
    const blockRe =
      /<a href="(https:\/\/www\.bnext\.com\.tw\/article\/\d+\/[^"]+)"[^>]*class="absolute inset-0"><\/a>[\s\S]{0,600}?(?:src="(https:\/\/[^"]+)"[\s\S]{0,400}?)?<h2[^>]*>([\s\S]*?)<\/h2>[\s\S]{0,450}?<span>\|<\/span>\s*<span>([^<]+)<\/span>/gi;
    let m;
    const seen = new Set();
    while ((m = blockRe.exec(html)) !== null && seen.size < 8) {
      const url = m[1];
      const img = m[2] || "";
      const title = decodeXml(m[3]);
      const dateStr = decodeXml(m[4]);
      if (!title || seen.has(url)) continue;
      seen.add(url);
      out.push({
        id: `bnext-${shortHash(url)}`,
        type: "news",
        sourceName: "數位時代",
        author: "數位時代",
        title,
        originalTitle: title,
        url,
        coverImage: img,
        publishedAt: parseRelativeTwDate(dateStr),
        rawDescription: `數位時代 AI 與商業應用焦點報導（${dateStr}）。`,
        authority: 89,
        popularity: 89,
        isTaiwan: true,
        metrics: { region: "台灣快訊", isTaiwan: true }
      });
    }
  } catch (err) {
    console.warn(`BNEXT AI skip: ${err.message}`);
  }

  // 3. 數位發展部 MODA Press Releases (https://moda.gov.tw/press/press-releases/372.html)
  try {
    const html = await fetchWithCache("https://moda.gov.tw/press/press-releases/372.html");
    const modaRe =
      /<a href="(\/press\/press-releases\/\d+)"[^>]*title="移至([^"]+)"[\s\S]{0,260}?<div class="listDate[^"]*">([^<]+)<\/div>/gi;
    let m;
    const seen = new Set();
    while ((m = modaRe.exec(html)) !== null && seen.size < 10) {
      const rel = m[1];
      const title = decodeXml(m[2]);
      const dateStr = decodeXml(m[3]);
      if (!title || !isAiRelated(title) || seen.has(rel)) continue;
      seen.add(rel);
      const url = `https://moda.gov.tw${rel}`;
      out.push({
        id: `moda-${shortHash(url)}`,
        type: "news",
        sourceName: "數發部 MODA",
        author: "數位發展部",
        title,
        originalTitle: title,
        url,
        coverImage: "",
        publishedAt: parseRelativeTwDate(dateStr),
        rawDescription: `中華民國數位發展部官方公告（${dateStr}）。`,
        authority: 88,
        popularity: 88,
        isTaiwan: true,
        metrics: { region: "台灣政策", isTaiwan: true }
      });
    }
  } catch (err) {
    console.warn(`MODA skip: ${err.message}`);
  }

  return out;
}

async function fetchYouTube() {
  const out = [];
  await Promise.all(
    YOUTUBE_CHANNELS.map(async (ch) => {
      try {
        const xml = await fetchWithCache(`https://www.youtube.com/feeds/videos.xml?channel_id=${ch.id}`);
        const entries = xml.match(/<entry[\s\S]*?<\/entry>/gi) || [];
        let taken = 0;
        for (const entry of entries.slice(0, 6)) {
          if (taken >= 3) break;
          const videoId = extractTag(entry, "yt:videoId");
          const title = extractTag(entry, "title");
          const published = extractTag(entry, "published");
          const desc = extractTag(entry, "media:description");
          if (!videoId || !title) continue;
          if (ch.aiOnly && !isAiRelated(`${title} ${desc.slice(0, 250)}`)) continue;
          taken++;
          const isTw = ch.lang === "zh-TW";
          out.push({
            id: `yt-${videoId}`,
            type: "video",
            sourceName: `YouTube · ${ch.name}`,
            author: ch.name,
            title,
            originalTitle: title,
            url: `https://www.youtube.com/watch?v=${videoId}`,
            videoId,
            coverImage: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
            publishedAt: safeIsoDate(published),
            rawDescription: desc.slice(0, 500),
            authority: ch.auth || 89,
            popularity: ch.auth || 89,
            isTaiwan: isTw,
            metrics: { channel: ch.name, lang: ch.lang, isTaiwan: isTw }
          });
        }
      } catch (err) {
        console.warn(`YT skip (${ch.name}): ${err.message}`);
      }
    })
  );
  return out;
}

async function fetchSocialPosts() {
  const out = [];

  // 1. Hacker News Algolia API
  try {
    const raw = await fetchWithCache(
      "https://hn.algolia.com/api/v1/search_by_date?query=AI%20OR%20LLM%20OR%20Gemini%20OR%20Claude%20OR%20Agent&tags=story&numericFilters=points>25&hitsPerPage=12"
    );
    const data = JSON.parse(raw);
    for (const hit of data.hits || []) {
      const url = hit.url || `https://news.ycombinator.com/item?id=${hit.objectID}`;
      const pts = Number(hit.points || 0);
      out.push({
        id: `hn-${hit.objectID}`,
        type: "social",
        sourceName: "Hacker News 熱議",
        author: `@${hit.author || "hn"}`,
        title: hit.title,
        originalTitle: hit.title,
        url,
        discussionUrl: `https://news.ycombinator.com/item?id=${hit.objectID}`,
        publishedAt: safeIsoDate(hit.created_at),
        rawDescription: `Hacker News 社群討論：${pts} 票贊同，${hit.num_comments || 0} 則留言。`,
        authority: 84,
        communitySignal: pts + Number(hit.num_comments || 0),
        popularity: Math.min(98, 76 + Math.floor(Math.log10(pts + 1) * 7)),
        isTaiwan: false,
        metrics: { points: pts, comments: hit.num_comments || 0 }
      });
    }
  } catch (err) {
    console.warn(`HN skip: ${err.message}`);
  }

  // 2. Lobste.rs AI & ML tags
  for (const tag of ["ai", "ml"]) {
    try {
      const raw = await fetchWithCache(`https://lobste.rs/t/${tag}.json`);
      const stories = JSON.parse(raw);
      for (const s of (Array.isArray(stories) ? stories : []).slice(0, 6)) {
        if (!s.title || !s.url) continue;
        const score = Number(s.score || 0);
        out.push({
          id: `lob-${s.short_id}`,
          type: "social",
          sourceName: "Lobste.rs 工程討論",
          author: `@${s.submitter_user || "dev"}`,
          title: s.title,
          originalTitle: s.title,
          url: s.url,
          discussionUrl: s.comments_url,
          publishedAt: safeIsoDate(s.created_at),
          rawDescription: `Lobste.rs 深度技術討論：${score} 分、${s.comment_count || 0} 則留言。`,
          authority: 83,
          communitySignal: score * 4 + Number(s.comment_count || 0) * 2,
          popularity: Math.min(94, 78 + Math.min(16, score)),
          isTaiwan: false,
          metrics: { points: score, comments: s.comment_count || 0 }
        });
      }
    } catch (err) {
      console.warn(`Lobsters (${tag}) skip: ${err.message}`);
    }
  }

  // 3. DEV Community (dev.to) AI discussions & practitioner workflows
  try {
    const raw = await fetchWithCache("https://dev.to/api/articles?tag=ai&per_page=8");
    const articles = JSON.parse(raw);
    for (const a of Array.isArray(articles) ? articles : []) {
      if (!a.title || !a.url) continue;
      const reactions = Number(a.public_reactions_count || 0);
      out.push({
        id: `devto-${a.id}`,
        type: "social",
        sourceName: "DEV 開發者社群",
        author: `@${a.user?.username || "dev"}`,
        title: a.title,
        originalTitle: a.title,
        url: a.url,
        discussionUrl: a.url,
        coverImage: a.cover_image || "",
        publishedAt: safeIsoDate(a.published_at),
        rawDescription: (a.description || `DEV.to 實戰分享：${reactions} 個愛心回應。`).slice(0, 450),
        authority: 81,
        communitySignal: reactions * 2 + Number(a.comments_count || 0) * 3,
        popularity: Math.min(92, 76 + Math.floor(Math.log10(reactions + 1) * 7)),
        isTaiwan: false,
        metrics: { points: reactions, comments: a.comments_count || 0 }
      });
    }
  } catch (err) {
    console.warn(`Dev.to skip: ${err.message}`);
  }

  return out;
}

async function fetchGitHubTrendingAndSearch() {
  const out = [];

  // 1. Scrape GitHub Daily Trending
  try {
    const html = await fetchWithCache("https://github.com/trending?since=daily");
    const articleRe = /<article class="Box-row">([\s\S]*?)<\/article>/gi;
    let m;
    while ((m = articleRe.exec(html)) !== null) {
      const block = m[1];
      const hrefMatch = block.match(/<h2[^>]*>[\s\S]*?<a[^>]*href="\/([^/]+\/[^"]+)"/i);
      if (!hrefMatch) continue;
      const fullName = hrefMatch[1].trim();
      const descMatch = block.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
      const desc = descMatch ? decodeXml(descMatch[1]) : "";
      if (!isAiRelated(`${fullName} ${desc}`)) continue;
      out.push({
        id: `gh-trend-${fullName.replace(/[^a-zA-Z0-9]/g, "-")}`,
        type: "tool",
        sourceName: "GitHub 今日趨勢榜",
        author: fullName,
        title: fullName,
        originalTitle: fullName,
        url: `https://github.com/${fullName}`,
        coverImage: `https://opengraph.githubassets.com/1/${fullName}`,
        publishedAt: new Date().toISOString(),
        rawDescription: desc || "GitHub Daily Trending AI project.",
        authority: 90,
        communitySignal: 300,
        popularity: 93,
        isTaiwan: false,
        metrics: { pricing: "免費開源 · 今日暴紅" }
      });
    }
  } catch (err) {
    console.warn(`GH Trending skip: ${err.message}`);
  }

  // 2. GitHub Search API (no parenthesized OR — GitHub Search rejects "(topic:a OR topic:b)")
  const since = new Date(Date.now() - 21 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const ghHeaders = { Accept: "application/vnd.github+json" };
  if (GITHUB_TOKEN) ghHeaders.Authorization = `Bearer ${GITHUB_TOKEN}`;
  const seenRepoIds = new Set();

  const queries = [
    { label: "GitHub AI Agent 工具", q: `topic:ai-agent stars:>300 pushed:>=${since}` },
    { label: "GitHub MCP 與自動化", q: `mcp server stars:>200 pushed:>=${since}` },
    { label: "GitHub 開源模型與工具", q: `llm agent stars:>500 pushed:>=${since}` }
  ];

  for (const spec of queries) {
    try {
      const q = encodeURIComponent(spec.q);
      const raw = await fetchWithCache(
        `https://api.github.com/search/repositories?q=${q}&sort=stars&order=desc&per_page=8`,
        14000,
        ghHeaders
      );
      const data = JSON.parse(raw);
      for (const repo of data.items || []) {
        if (seenRepoIds.has(repo.id)) continue;
        seenRepoIds.add(repo.id);
        const stars = Number(repo.stargazers_count || 0);
        const starsStr = stars >= 1000 ? `${(stars / 1000).toFixed(1)}k` : String(stars);
        out.push({
          id: `gh-${repo.id}`,
          type: "tool",
          sourceName: spec.label,
          author: repo.full_name,
          title: repo.full_name,
          originalTitle: repo.full_name,
          url: repo.html_url,
          coverImage: `https://opengraph.githubassets.com/1/${repo.full_name}`,
          publishedAt: safeIsoDate(repo.pushed_at),
          rawDescription: repo.description || "Open-source AI repository.",
          authority: 88,
          communitySignal: Math.floor(stars / 25),
          popularity: Math.min(97, 76 + Math.floor(Math.log10(stars + 1) * 6)),
          isTaiwan: false,
          metrics: { stars: starsStr, language: repo.language || "AI", pricing: "免費開源" }
        });
      }
    } catch (err) {
      console.warn(`GH Search skip (${spec.label}): ${err.message}`);
    }
  }

  return out;
}

async function fetchHuggingFacePapers() {
  const out = [];
  try {
    const raw = await fetchWithCache("https://huggingface.co/api/daily_papers");
    const papers = JSON.parse(raw);
    for (const item of (Array.isArray(papers) ? papers : []).slice(0, 8)) {
      const paper = item.paper || item;
      const id = paper.id || item.id;
      if (!id || !paper.title) continue;
      const upvotes = Number(paper.upvotes || 0);
      out.push({
        id: `hf-${id}`,
        type: "paper",
        sourceName: "Hugging Face 每日論文",
        author: (paper.authors || []).slice(0, 2).map((a) => a.name).join(", ") || "AI Research",
        title: paper.title,
        originalTitle: paper.title,
        url: `https://huggingface.co/papers/${id}`,
        publishedAt: safeIsoDate(item.publishedAt || paper.publishedAt),
        rawDescription: (paper.summary || item.summary || "").slice(0, 500),
        authority: 85,
        communitySignal: upvotes * 3,
        popularity: Math.min(95, 80 + Math.min(15, upvotes)),
        isTaiwan: false,
        metrics: { upvotes }
      });
    }
  } catch (err) {
    console.warn(`HF Papers skip: ${err.message}`);
  }
  return out;
}

const OFFICIAL_SOURCES = new Set([
  "OpenAI News",
  "Anthropic News",
  "Google AI Blog",
  "Google DeepMind",
  "Mistral AI News",
  "Microsoft Copilot",
  "Microsoft Blog",
  "NVIDIA Blog",
  "NVIDIA Dev Blog",
  "Meta AI Research",
  "Meta ML Engineering",
  "Hugging Face Blog",
  "數發部 MODA",
  "國科會 NSTC"
]);

function computeCredibility(item) {
  const alsoCount = (item.alsoCoveredBy?.length || 0);
  const seenCount = (item.alsoSeenOn?.length || 1);
  if (OFFICIAL_SOURCES.has(item.sourceName)) {
    return { status: "official", label: "官方確認", note: "來自原廠官方或政府公告，來源直接可追溯" };
  }
  if (alsoCount >= 1 || seenCount >= 2) {
    return { status: "corroborated", label: "多方報導", note: `共 ${Math.max(seenCount, alsoCount + 1)} 個可信來源交叉報導` };
  }
  if ((item.authority || 0) >= 84) {
    return { status: "single", label: "單一來源", note: "單一專業科技媒體、開源專案或影片來源" };
  }
  return { status: "unverified", label: "尚待確認", note: "社群早期討論或單一分享，建議搭配原文查證" };
}

// Stage 1 & 2: Authority-first Deduplication (alsoCoveredBy) + Composite Scoring (authority * timeDecay + communityBonus + multiCoverageBonus)
function deduplicateAndScore(items) {
  // Sort by highest authority first, then newest date so official first-hand labs always win primary placement
  const ordered = [...items].sort((a, b) => {
    const authDiff = (b.authority || 80) - (a.authority || 80);
    if (authDiff !== 0) return authDiff;
    return new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime();
  });

  const deduped = [];
  let mergedDuplicates = 0;

  for (const item of ordered) {
    const canonUrl = canonicalizeUrl(item.url);
    const match = deduped.find((d) => {
      if ((d.type === "video") !== (item.type === "video")) return false;
      if (d.type === "video" && item.type === "video" && d.videoId && item.videoId && d.videoId !== item.videoId) {
        return false;
      }
      return (
        canonicalizeUrl(d.url) === canonUrl ||
        titleSimilarity(d.originalTitle || d.title, item.originalTitle || item.title) >= 0.62
      );
    });

    if (match) {
      mergedDuplicates++;
      if (!Array.isArray(match.alsoCoveredBy)) match.alsoCoveredBy = [];
      if (
        item.sourceName !== match.sourceName &&
        !match.alsoCoveredBy.some((c) => c.name === item.sourceName)
      ) {
        match.alsoCoveredBy.push({
          name: item.sourceName,
          url: item.url,
          isTaiwan: Boolean(item.isTaiwan || item.metrics?.isTaiwan)
        });
      }
      match.alsoSeenOn = Array.from(new Set([...(match.alsoSeenOn || [match.sourceName]), item.sourceName]));
      if (item.isTaiwan) {
        match.isTaiwan = true;
        if (match.metrics) match.metrics.isTaiwan = true;
      }
      if (!match.coverImage && item.coverImage) match.coverImage = item.coverImage;
      if (!match.discussionUrl && item.discussionUrl) match.discussionUrl = item.discussionUrl;
      match.communitySignal = Math.max(match.communitySignal || 0, item.communitySignal || 0);
    } else {
      deduped.push({
        ...item,
        alsoCoveredBy: [],
        alsoSeenOn: [item.sourceName]
      });
    }
  }

  const now = Date.now();
  for (const item of deduped) {
    const ageHours = Math.max(0, (now - new Date(item.publishedAt).getTime()) / 3600000);
    // Softer time decay so high-authority official/Taiwan announcements stay competitive for several days
    const timeDecay = Math.max(0.62, 1 / (1 + ageHours / 108));
    const auth = item.authority || item.popularity || 84;
    const communityBonus = item.communitySignal
      ? Math.min(18, Math.log10(item.communitySignal + 1) * 5.2)
      : 0;
    const multiCoverageBonus = Math.max(0, (item.alsoCoveredBy?.length || 0)) * 7;

    const rawScore = auth * timeDecay + communityBonus + multiCoverageBonus;
    item.rankScore = Number(rawScore.toFixed(2));
    item.heatScore = Math.max(55, Math.min(99, Math.round(rawScore)));
    item.credibility = computeCredibility(item);
  }

  return { deduped, mergedDuplicates };
}

// Stage 3: Fixed Category Quotas + Taiwan/zh-TW Guaranteed Floors + Per-Source Cap + Score-Sorted Backfill
function selectWithQuotas(scoredItems) {
  const pool = [...scoredItems].sort((a, b) => (b.rankScore || 0) - (a.rankScore || 0));
  const selected = [];
  const selectedIds = new Set();
  const sourceCounts = new Map();
  const maxByBucket = { news: 30, video: 12, social: 12, tool: 14, paper: 5 };

  const tryPick = (item, maxPerSource = QUOTA_CONFIG.perSourceCap) => {
    if (selectedIds.has(item.id)) return false;
    const srcCount = sourceCounts.get(item.sourceName) || 0;
    if (srcCount >= maxPerSource) return false;
    selected.push(item);
    selectedIds.add(item.id);
    sourceCounts.set(item.sourceName, srcCount + 1);
    return true;
  };

  // Pass 1: Reserve Taiwan news floor
  let twNewsCount = 0;
  for (const item of pool) {
    if (twNewsCount >= QUOTA_CONFIG.taiwanNewsFloor) break;
    if (item.type === "news" && (item.isTaiwan || item.metrics?.isTaiwan)) {
      if (tryPick(item)) twNewsCount++;
    }
  }

  // Pass 2: Reserve Traditional Chinese YouTube floor
  let zhVideoCount = 0;
  for (const item of pool) {
    if (zhVideoCount >= QUOTA_CONFIG.zhVideoFloor) break;
    if (item.type === "video" && (item.metrics?.lang === "zh-TW" || item.isTaiwan)) {
      if (tryPick(item)) zhVideoCount++;
    }
  }

  // Pass 3: Fill each category up to its fixed quota respecting per-source cap
  for (const [type, limit] of Object.entries(QUOTA_CONFIG.buckets)) {
    let current = selected.filter((x) => x.type === type).length;
    for (const item of pool) {
      if (current >= limit) break;
      if (item.type === type && tryPick(item)) {
        current++;
      }
    }
  }

  // Pass 4: Backfill remaining headroom up to totalMax respecting bucket ceilings & per-source cap
  for (const item of pool) {
    if (selected.length >= QUOTA_CONFIG.totalMax) break;
    const typeCount = selected.filter((x) => x.type === item.type).length;
    if (typeCount >= (maxByBucket[item.type] || 15)) continue;
    tryPick(item, QUOTA_CONFIG.perSourceCap);
  }

  // Pass 5: Final backfill allowing up to 5 per source (never uncapped) while respecting bucket ceilings
  if (selected.length < QUOTA_CONFIG.totalMax) {
    for (const item of pool) {
      if (selected.length >= QUOTA_CONFIG.totalMax) break;
      const typeCount = selected.filter((x) => x.type === item.type).length;
      if (typeCount >= (maxByBucket[item.type] || 15)) continue;
      tryPick(item, QUOTA_CONFIG.perSourceCap + 1);
    }
  }

  return selected;
}

const ANALYSIS_SCHEMA = {
  type: "object",
  properties: {
    zhTitle: { type: "string" },
    oneLiner: { type: "string" },
    editorTake: { type: "string", description: "台灣編輯一句話觀點：點出這件事為什麼重要或背後提醒（35字內）" },
    taiwanUseCase: { type: "string", description: "台灣上班族、自由工作者或創作者的具體應用情境（45字內）" },
    useCases: {
      type: "array",
      items: {
        type: "string",
        enum: ["寫文案企劃", "生圖與剪片", "寫程式自動化", "辦公提效", "副業與變現", "前沿趨勢"]
      }
    },
    whatItCanDo: { type: "array", items: { type: "string" } },
    howItHelpsMe: { type: "string" },
    copyPrompt: { type: "string" },
    readiness: { type: "string", enum: ["開箱即用", "需簡單設定", "進階開發"] }
  },
  required: ["zhTitle", "oneLiner", "editorTake", "taiwanUseCase", "useCases", "whatItCanDo", "howItHelpsMe", "copyPrompt", "readiness"]
};

async function callGemini(prompt, schema, timeoutMs = 22000) {
  if (!GEMINI_API_KEY) return null;
  for (const model of MODEL_CHAIN) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const res = await fetch("https://generativelanguage.googleapis.com/v1/interactions", {
          method: "POST",
          signal: ctrl.signal,
          headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_API_KEY },
          body: JSON.stringify({
            model,
            system_instruction:
              "你是台灣科技媒體總編輯，擅長將英文與專業 AI 資訊精煉成「繁體中文摘要導讀 + 原文連結」模式（不逐字全文翻譯），讓一般台灣上班族與創作者 30 秒看懂重點與實用價值。",
            input: prompt,
            response_format: { type: "text", mime_type: "application/json", schema }
          })
        });
        if (res.status === 429 || res.status >= 500) {
          console.warn(`Gemini ${model} HTTP ${res.status} (attempt ${attempt + 1})`);
          if (attempt === 0) {
            await new Promise((r) => setTimeout(r, 1200));
            continue;
          }
          break;
        }
        if (!res.ok) {
          console.warn(`Gemini ${model} failed: HTTP ${res.status}`);
          break;
        }
        const data = await res.json();
        const text =
          data.output_text ||
          (data.steps || [])
            .flatMap((s) => s.content || [])
            .filter((c) => c.type === "text")
            .map((c) => c.text)
            .join("\n");
        if (text) return JSON.parse(text);
        break;
      } catch (err) {
        console.warn(`Gemini ${model} error (attempt ${attempt + 1}): ${err.message}`);
        if (attempt === 0) await new Promise((r) => setTimeout(r, 800));
      } finally {
        clearTimeout(timer);
      }
    }
  }
  return null;
}

function fallbackHeuristics(item) {
  const t = `${item.title} ${item.rawDescription}`.toLowerCase();
  const useCases = [];
  if (/video|image|tts|voice|sora|comfy|flux|audio|music|剪片|生圖/.test(t)) useCases.push("生圖與剪片");
  if (/code|agent|mcp|github|python|typescript|api|開發|程式/.test(t)) useCases.push("寫程式自動化");
  if (/write|blog|marketing|seo|copy|文案|企劃/.test(t)) useCases.push("寫文案企劃");
  if (/office|workflow|notion|slide|email|辦公|效率/.test(t)) useCases.push("辦公提效");
  if (!useCases.length) useCases.push(item.type === "paper" ? "前沿趨勢" : "辦公提效");

  return {
    oneLiner: item.rawDescription || "點開查看來自原始來源的重點摘要與原文連結。",
    useCases,
    whatItCanDo: ["快速掌握此議題核心摘要與多家來源交叉評價", "透過原廠原文連結進一步試用或深度閱讀"],
    howItHelpsMe: "幫你省下跨平台收集與過濾時間，只保留對台灣職場與創作最有幫助的脈絡。",
    copyPrompt: `請用白話台灣繁體中文整理「${item.originalTitle}」的核心重點，並給我 2 個日常工作可以直接試用的方法。`,
    readiness: item.type === "tool" ? "需簡單設定" : "開箱即用"
  };
}

async function main() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(CACHE_PATH)) {
    try {
      httpCache = pruneHttpCache(JSON.parse(fs.readFileSync(CACHE_PATH, "utf8").replace(/^\uFEFF/, "")));
    } catch {}
  }

  let existing = { items: [], digest60s: [], updatedAt: null };
  if (fs.existsSync(FEED_PATH)) {
    try {
      existing = JSON.parse(fs.readFileSync(FEED_PATH, "utf8").replace(/^\uFEFF/, ""));
    } catch {}
  }

  let archive = { updatedAt: null, retentionDays: ARCHIVE_RETENTION_DAYS, items: [] };
  if (fs.existsSync(ARCHIVE_PATH)) {
    try {
      archive = JSON.parse(fs.readFileSync(ARCHIVE_PATH, "utf8").replace(/^\uFEFF/, ""));
    } catch {}
  }

  // Build lookup map from both archive and current feed so previously translated items never lose aiAnalyzed
  const prevMap = new Map();
  for (const old of archive.items || []) {
    if (old?.id) prevMap.set(old.id, old);
  }
  for (const old of existing.items || []) {
    if (old?.id) prevMap.set(old.id, old);
  }

  const [rssNews, customHtml, videos, social, tools, papers] = await Promise.all([
    fetchRssNews(),
    fetchCustomHtmlSources(),
    fetchYouTube(),
    fetchSocialPosts(),
    fetchGitHubTrendingAndSearch(),
    fetchHuggingFacePapers()
  ]);

  const rawFetched = [...rssNews, ...customHtml, ...videos, ...social, ...tools, ...papers];
  if (rawFetched.length === 0) {
    throw new Error("All upstream sources returned 0 items; aborting update to preserve existing feed.json.");
  }

  // Carry over first-seen publishedAt for synthetic-timestamp items (e.g. GitHub Trending) BEFORE scoring
  for (const item of rawFetched) {
    if (item.id.startsWith("gh-trend-")) {
      const old = prevMap.get(item.id);
      if (old?.publishedAt) item.publishedAt = old.publishedAt;
    }
  }

  const { deduped, mergedDuplicates } = deduplicateAndScore(rawFetched);
  const quotaSelected = selectWithQuotas(deduped);
  if (quotaSelected.length < 5) {
    throw new Error(`Too few curated items (${quotaSelected.length}); aborting update to preserve existing feed.json.`);
  }

  // Preserve previous AI analysis ONLY for selected curated items
  const finalItems = quotaSelected.map((item) => {
    const old = prevMap.get(item.id);
    if (old && old.aiAnalyzed) {
      return {
        ...item,
        ...old,
        alsoCoveredBy: item.alsoCoveredBy,
        alsoSeenOn: item.alsoSeenOn,
        rankScore: item.rankScore,
        heatScore: item.heatScore,
        credibility: item.credibility,
        isTaiwan: item.isTaiwan,
        metrics: { ...(old.metrics || {}), ...(item.metrics || {}) }
      };
    }
    return { ...item, aiAnalyzed: false, ...fallbackHeuristics(item) };
  });

  // Sort display order primarily by composite rankScore with recency tiebreaker
  finalItems.sort((a, b) => {
    const sDiff = (b.rankScore || b.heatScore || 0) - (a.rankScore || a.heatScore || 0);
    if (Math.abs(sDiff) > 2.5) return sDiff;
    return new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime();
  });

  // Translation priority: spend the 15 Gemini slots on English first-hand labs/tools/videos BEFORE zh-TW news that are already readable
  const needsEnglishPriority = (item) => {
    const isTw = Boolean(item.isTaiwan || item.metrics?.isTaiwan || item.metrics?.lang === "zh-TW");
    const hasCjk = /[\u4e00-\u9fff]{3,}/.test(item.originalTitle || item.title || "");
    return !isTw && !hasCjk;
  };

  if (GEMINI_API_KEY) {
    const toEnrich = finalItems
      .filter((i) => !i.aiAnalyzed)
      .sort((a, b) => {
        const pDiff = Number(needsEnglishPriority(b)) - Number(needsEnglishPriority(a));
        if (pDiff !== 0) return pDiff;
        return (b.rankScore || b.heatScore || 0) - (a.rankScore || a.heatScore || 0);
      })
      .slice(0, 15);
    for (const item of toEnrich) {
      const prompt = `請為以下 AI 情報產生繁體中文精華標題與 30 秒導讀摘要（注意：僅提供重點導讀與台灣應用角度，不整篇全文照翻）：\n類型：${item.type}\n主要來源：${item.sourceName}${
        item.alsoCoveredBy?.length ? `（另見於：${item.alsoCoveredBy.map((c) => c.name).join("、")}）` : ""
      }\n標題：${item.originalTitle}\n簡述：${item.rawDescription}`;
      const res = await callGemini(prompt, ANALYSIS_SCHEMA);
      if (res) {
        item.title = res.zhTitle || item.title;
        item.oneLiner = res.oneLiner;
        item.editorTake = res.editorTake || "";
        item.taiwanUseCase = res.taiwanUseCase || "";
        item.useCases = res.useCases?.length ? res.useCases : item.useCases;
        item.whatItCanDo = res.whatItCanDo || item.whatItCanDo;
        item.howItHelpsMe = res.howItHelpsMe || item.howItHelpsMe;
        item.copyPrompt = res.copyPrompt || item.copyPrompt;
        item.readiness = res.readiness || item.readiness;
        item.aiAnalyzed = true;
      }
      await new Promise((r) => setTimeout(r, 320));
    }
  }

  const zhPool = finalItems.filter((i) => !needsEnglishPriority(i) || i.aiAnalyzed);
  const validItemIds = new Set((zhPool.length >= 4 ? zhPool : finalItems).map((i) => i.id));
  let digest60s = (existing.digest60s || []).filter((d) => d.itemId && validItemIds.has(d.itemId));
  if (GEMINI_API_KEY && finalItems.length >= 4) {
    const digestCandidates = zhPool.length >= 4 ? zhPool : finalItems;
    const topSample = digestCandidates.slice(0, 10).map((i) => ({
      id: i.id,
      type: i.type,
      source: i.sourceName,
      title: i.title,
      oneLiner: i.oneLiner
    }));
    const digestRes = await callGemini(
      `根據以下本小時精選出的高優先度 AI 情報，整理 4 點「60 秒今日速讀懶人包」，每點不超過 35 字：\n${JSON.stringify(topSample)}`,
      {
        type: "object",
        properties: {
          bullets: {
            type: "array",
            items: {
              type: "object",
              properties: { itemId: { type: "string" }, tag: { type: "string" }, text: { type: "string" } },
              required: ["itemId", "tag", "text"]
            }
          }
        },
        required: ["bullets"]
      }
    );
    const aiBullets = (digestRes?.bullets || []).filter((d) => d.itemId && validItemIds.has(d.itemId));
    if (aiBullets.length >= 2) digest60s = aiBullets.slice(0, 4);
  }

  if (digest60s.length < 2) {
    const digestFallbackPool = zhPool.length >= 4 ? zhPool : finalItems;
    digest60s = digestFallbackPool.slice(0, 4).map((i) => ({ itemId: i.id, tag: i.sourceName, text: i.title }));
  }

  const byType = {};
  for (const it of finalItems) byType[it.type] = (byType[it.type] || 0) + 1;
  const taiwanCount = finalItems.filter((x) => x.isTaiwan || x.metrics?.isTaiwan).length;

  // Build Daily Spotlight ("今天最該學的 1 個動作"): prefer highest-scoring translated tool/guide
  const spotlightCandidate =
    finalItems.find((i) => i.aiAnalyzed && (i.type === "tool" || i.readiness === "開箱即用")) ||
    finalItems.find((i) => i.aiAnalyzed) ||
    finalItems[0];

  let dailySpotlight = existing.dailySpotlight || null;
  if (spotlightCandidate) {
    dailySpotlight = {
      itemId: spotlightCandidate.id,
      title: spotlightCandidate.title,
      sourceName: spotlightCandidate.sourceName,
      painPoint: spotlightCandidate.taiwanUseCase || spotlightCandidate.howItHelpsMe || spotlightCandidate.oneLiner,
      steps: [
        `第 1 步（1 分鐘）：確認用途與場景 — ${spotlightCandidate.whatItCanDo?.[0] || spotlightCandidate.oneLiner}`,
        "第 2 步（1 分鐘）：在下方「Prompt 變數填空器」填入你的行業與需求，按一鍵複製",
        `第 3 步（1 分鐘）：開啟對應工具或原文頁面，貼上指令直接產出第一版可用成果`
      ],
      copyPrompt:
        spotlightCandidate.copyPrompt ||
        `請針對「${spotlightCandidate.title}」，幫我在「【我的行業／職稱】」工作情境下設計 1 個馬上能省下時間的操作流程。`
    };
  }

  // Rolling 30-day archive for persistent /p/<id>/ SEO pages & sitemap
  const nowMs = Date.now();
  const archiveCutoff = nowMs - ARCHIVE_RETENTION_DAYS * 86400 * 1000;
  const maxValidTs = nowMs + 5 * 60 * 1000;
  const archiveMap = new Map();
  for (const old of archive.items || []) {
    if (!old?.id) continue;
    const t = new Date(old.publishedAt || old.archivedAt || 0).getTime();
    if (t >= archiveCutoff && t <= maxValidTs) archiveMap.set(old.id, old);
  }
  for (const item of finalItems) {
    // Archive translated items and Taiwan zh-TW items so SEO pages stay high quality
    const hasZh = item.aiAnalyzed || item.isTaiwan || /[\u4e00-\u9fff]{3,}/.test(item.title || "");
    if (hasZh) {
      archiveMap.set(item.id, { ...item, archivedAt: new Date(nowMs).toISOString() });
    }
  }
  const archiveItems = [...archiveMap.values()]
    .sort((a, b) => new Date(b.publishedAt || 0).getTime() - new Date(a.publishedAt || 0).getTime())
    .slice(0, ARCHIVE_MAX_ITEMS);

  const archiveOutput = {
    updatedAt: new Date(nowMs).toISOString(),
    retentionDays: ARCHIVE_RETENTION_DAYS,
    totalArchived: archiveItems.length,
    items: archiveItems
  };

  const output = {
    updatedAt: new Date(nowMs).toISOString(),
    nextUpdateHint: "每小時整點 (:00) 自動更新",
    stats: {
      rawFetched: rawFetched.length,
      mergedDuplicates,
      totalActive: finalItems.length,
      archivedTotal: archiveItems.length,
      sourceCount: new Set(rawFetched.map((x) => x.sourceName)).size,
      taiwanCount,
      zhVideoCount: finalItems.filter((x) => x.type === "video" && (x.metrics?.lang === "zh-TW" || x.isTaiwan)).length,
      byType
    },
    dailySpotlight,
    digest60s,
    items: finalItems
  };

  fs.writeFileSync(CACHE_PATH, JSON.stringify(pruneHttpCache(httpCache)), "utf8");
  fs.writeFileSync(ARCHIVE_PATH, JSON.stringify(archiveOutput, null, 2), "utf8");
  fs.writeFileSync(FEED_PATH, JSON.stringify(output, null, 2), "utf8");
  console.log(
    `Updated ${output.items.length} curated items (raw=${rawFetched.length}, merged=${mergedDuplicates}, tw=${taiwanCount}, archived=${archiveItems.length}, types=${JSON.stringify(byType)})`
  );
}

main();
