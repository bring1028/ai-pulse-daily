// Zero-dependency Node 22+ ingestion pipeline inspired by TrendRadar, smol-ai/ainews, and Folo
// Features:
// 1. Multi-source adapters: Global/TW AI News RSS, Builder Blogs, YouTube RSS, Hacker News, Reddit (.json + .rss fallback),
//    Lobste.rs, Product Hunt RSS, GitHub Trending HTML + GitHub Search API, Hugging Face Papers, arXiv API
// 2. Conditional HTTP caching (ETag / Last-Modified) stored in data/fetch-cache.json
// 3. URL canonicalization & token-similarity cross-source deduplication (boosts heat + records alsoSeenOn)
// 4. Time-decay heat ranking + Gemini structured summarization & 60s digest

import fs from "node:fs";
import path from "node:path";

const DATA_DIR = path.resolve(process.cwd(), "data");
const FEED_PATH = path.join(DATA_DIR, "feed.json");
const CACHE_PATH = path.join(DATA_DIR, "fetch-cache.json");
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || "";
const MODEL_CHAIN = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-4-hydrogen"];

const NEWS_RSS_FEEDS = [
  { name: "OpenAI News", url: "https://openai.com/news/rss.xml", region: "全球官方", aiOnly: false, auth: 92 },
  { name: "Google AI Blog", url: "https://blog.google/technology/ai/rss/", region: "全球官方", aiOnly: false, auth: 92 },
  { name: "Google DeepMind", url: "https://deepmind.google/blog/rss.xml", region: "全球官方", aiOnly: false, auth: 90 },
  { name: "The Verge AI", url: "https://www.theverge.com/rss/ai-artificial-intelligence/index.xml", region: "全球媒體", aiOnly: false, auth: 89 },
  { name: "TechCrunch AI", url: "https://techcrunch.com/category/artificial-intelligence/feed/", region: "全球媒體", aiOnly: false, auth: 88 },
  { name: "Hugging Face Blog", url: "https://huggingface.co/blog/feed.xml", region: "工程技術", aiOnly: false, auth: 88 },
  { name: "Simon Willison", url: "https://simonwillison.net/atom/everything/", region: "AI 專家週報", aiOnly: true, auth: 89 },
  { name: "iThome 台灣", url: "https://www.ithome.com.tw/rss.xml", region: "台灣快訊", aiOnly: true, auth: 87 },
  { name: "INSIDE 硬塞", url: "https://feeds.feedburner.com/inside-blog-taiwan", region: "台灣快訊", aiOnly: true, auth: 87 },
  { name: "數位時代", url: "https://www.bnext.com.tw/rss", region: "台灣快訊", aiOnly: true, auth: 86 }
];

const YOUTUBE_CHANNELS = [
  { id: "UChpleBmo18P08aKCIgti38g", name: "Matt Wolfe" },
  { id: "UCbfYPyITQ-7l4upoX8nvctg", name: "Two Minute Papers" },
  { id: "UCNJ1Ymd5yFuUPtn21xtRbbw", name: "AI Explained" },
  { id: "UCsBjURrPoezykLs9EqgamOA", name: "Fireship" },
  { id: "UCawZsQWqfGSbCI5yjkdVkTA", name: "Matthew Berman" }
];

const AI_KEYWORD_RE = /\b(ai|llm|gpt|gemini|claude|openai|anthropic|deepseek|llama|agent|agentic|rag|mcp|diffusion|sora|genie|copilot|nvidia|transformer|mlx|ollama|comfyui|vllm|ocr|tts|whisper)\b|人工智慧|生成式|大模型|機器學習|算力|自動化/i;

function decodeXml(str = "") {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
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
  return m ? m[1] : "";
}

function canonicalizeUrl(rawUrl = "") {
  try {
    const u = new URL(rawUrl);
    for (const p of [...u.searchParams.keys()]) {
      if (/^(utm_|ref|source|fbclid|gclid)/i.test(p)) u.searchParams.delete(p);
    }
    u.hash = "";
    return u.toString().replace(/\/$/, "").toLowerCase();
  } catch {
    return rawUrl.trim().toLowerCase();
  }
}

function titleTokens(title = "") {
  return new Set(
    title
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 3)
  );
}

function titleSimilarity(a, b) {
  const sa = titleTokens(a);
  const sb = titleTokens(b);
  if (sa.size < 3 || sb.size < 3) return 0;
  let inter = 0;
  for (const w of sa) if (sb.has(w)) inter++;
  return inter / Math.min(sa.size, sb.size);
}

let httpCache = {};
async function fetchWithCache(url, timeoutMs = 12000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const headers = { "User-Agent": "AI-Pulse-Daily-Bot/2.1 (+https://github.com)" };
  if (httpCache[url]?.etag) headers["If-None-Match"] = httpCache[url].etag;
  if (httpCache[url]?.lastModified) headers["If-Modified-Since"] = httpCache[url].lastModified;

  try {
    const res = await fetch(url, { signal: ctrl.signal, headers });
    if (res.status === 304 && httpCache[url]?.body) {
      return httpCache[url].body;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.text();
    httpCache[url] = {
      etag: res.headers.get("etag") || "",
      lastModified: res.headers.get("last-modified") || "",
      body
    };
    return body;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchRssNews() {
  const out = [];
  for (const feed of NEWS_RSS_FEEDS) {
    try {
      const xml = await fetchWithCache(feed.url);
      const isAtom = /<entry[\s>]/i.test(xml);
      const blocks = xml.match(isAtom ? /<entry[\s\S]*?<\/entry>/gi : /<item[\s\S]*?<\/item>/gi) || [];
      for (const block of blocks.slice(0, 6)) {
        const title = extractTag(block, "title");
        const link = isAtom ? extractAttr(block, "link", "href") || extractTag(block, "id") : extractTag(block, "link");
        const desc = extractTag(block, "description") || extractTag(block, "summary") || extractTag(block, "content");
        const pub = extractTag(block, "pubDate") || extractTag(block, "published") || extractTag(block, "updated");
        if (!title || !link) continue;
        if (feed.aiOnly && !AI_KEYWORD_RE.test(`${title} ${desc}`)) continue;
        const img = extractAttr(block, "media:content", "url") || extractAttr(block, "enclosure", "url") || "";
        out.push({
          id: `news-${Buffer.from(link).toString("base64url").slice(0, 22)}`,
          type: "news",
          sourceName: feed.name,
          author: feed.name,
          title,
          originalTitle: title,
          url: link,
          coverImage: img,
          publishedAt: pub ? new Date(pub).toISOString() : new Date().toISOString(),
          rawDescription: desc.slice(0, 500),
          popularity: feed.auth || 87,
          metrics: { region: feed.region }
        });
      }
    } catch (err) {
      console.warn(`RSS skip (${feed.name}): ${err.message}`);
    }
  }
  return out;
}

async function fetchProductHunt() {
  const out = [];
  try {
    const xml = await fetchWithCache("https://www.producthunt.com/feed");
    const entries = xml.match(/<entry[\s\S]*?<\/entry>/gi) || [];
    for (const entry of entries.slice(0, 14)) {
      const title = extractTag(entry, "title");
      const link = extractAttr(entry, "link", "href") || extractTag(entry, "id");
      const desc = extractTag(entry, "content") || extractTag(entry, "summary");
      const pub = extractTag(entry, "published") || extractTag(entry, "updated");
      if (!title || !link) continue;
      if (!AI_KEYWORD_RE.test(`${title} ${desc}`)) continue;
      out.push({
        id: `ph-${Buffer.from(link).toString("base64url").slice(0, 20)}`,
        type: "tool",
        sourceName: "Product Hunt 新品",
        author: extractTag(entry, "name") || "Product Hunt Maker",
        title,
        originalTitle: title,
        url: link,
        coverImage: "",
        publishedAt: pub ? new Date(pub).toISOString() : new Date().toISOString(),
        rawDescription: desc.slice(0, 450),
        popularity: 89,
        metrics: { pricing: "新產品發布" }
      });
    }
  } catch (err) {
    console.warn(`Product Hunt skip: ${err.message}`);
  }
  return out;
}

async function fetchYouTube() {
  const out = [];
  for (const ch of YOUTUBE_CHANNELS) {
    try {
      const xml = await fetchWithCache(`https://www.youtube.com/feeds/videos.xml?channel_id=${ch.id}`);
      const entries = xml.match(/<entry[\s\S]*?<\/entry>/gi) || [];
      for (const entry of entries.slice(0, 3)) {
        const videoId = extractTag(entry, "yt:videoId");
        const title = extractTag(entry, "title");
        const published = extractTag(entry, "published");
        const desc = extractTag(entry, "media:description");
        if (!videoId || !title) continue;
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
          publishedAt: published || new Date().toISOString(),
          rawDescription: desc.slice(0, 500),
          popularity: 88,
          metrics: { channel: ch.name }
        });
      }
    } catch (err) {
      console.warn(`YT skip (${ch.name}): ${err.message}`);
    }
  }
  return out;
}

async function fetchSocialPosts() {
  const out = [];
  // 1. Hacker News Algolia API
  try {
    const raw = await fetchWithCache("https://hn.algolia.com/api/v1/search_by_date?query=AI%20OR%20LLM%20OR%20Gemini%20OR%20Agent&tags=story&numericFilters=points>40&hitsPerPage=8");
    const data = JSON.parse(raw);
    for (const hit of data.hits || []) {
      const url = hit.url || `https://news.ycombinator.com/item?id=${hit.objectID}`;
      out.push({
        id: `hn-${hit.objectID}`,
        type: "social",
        sourceName: "Hacker News 熱議",
        author: `@${hit.author || "hn"}`,
        title: hit.title,
        originalTitle: hit.title,
        url,
        discussionUrl: `https://news.ycombinator.com/item?id=${hit.objectID}`,
        publishedAt: hit.created_at || new Date().toISOString(),
        rawDescription: `Hacker News 社群討論：${hit.points} 票贊同，${hit.num_comments} 則留言。`,
        popularity: Math.min(99, 76 + Math.floor(Math.log10((hit.points || 10) + 1) * 7)),
        metrics: { points: hit.points, comments: hit.num_comments }
      });
    }
  } catch (err) {
    console.warn(`HN skip: ${err.message}`);
  }

  // 2. Lobste.rs AI / LLM tag JSON
  try {
    const raw = await fetchWithCache("https://lobste.rs/t/ai.json");
    const stories = JSON.parse(raw);
    for (const s of (Array.isArray(stories) ? stories : []).slice(0, 5)) {
      if (!s.title || !s.url) continue;
      out.push({
        id: `lob-${s.short_id}`,
        type: "social",
        sourceName: "Lobste.rs 工程討論",
        author: `@${s.submitter_user || "dev"}`,
        title: s.title,
        originalTitle: s.title,
        url: s.url,
        discussionUrl: s.comments_url,
        publishedAt: s.created_at || new Date().toISOString(),
        rawDescription: `Lobste.rs 深度技術討論：${s.score} 分、${s.comment_count} 則留言。`,
        popularity: Math.min(94, 78 + Math.min(16, Number(s.score || 0))),
        metrics: { points: s.score, comments: s.comment_count }
      });
    }
  } catch (err) {
    console.warn(`Lobsters skip: ${err.message}`);
  }

  // 3. Reddit (.json with .rss fallback)
  for (const sub of ["artificial", "LocalLLaMA", "ChatGPT"]) {
    let added = false;
    try {
      const raw = await fetchWithCache(`https://www.reddit.com/r/${sub}/hot.json?limit=6`);
      const data = JSON.parse(raw);
      for (const child of data?.data?.children || []) {
        const p = child.data;
        if (!p || p.stickied) continue;
        added = true;
        out.push({
          id: `reddit-${p.id}`,
          type: "social",
          sourceName: `Reddit r/${sub}`,
          author: `u/${p.author}`,
          title: p.title,
          originalTitle: p.title,
          url: p.url_overridden_by_dest || `https://www.reddit.com${p.permalink}`,
          discussionUrl: `https://www.reddit.com${p.permalink}`,
          coverImage: p.thumbnail?.startsWith("http") ? p.thumbnail : "",
          publishedAt: new Date((p.created_utc || Date.now() / 1000) * 1000).toISOString(),
          rawDescription: (p.selftext || `Reddit r/${sub} 熱門貼文：${p.ups} 個讚、${p.num_comments} 則討論。`).slice(0, 500),
          popularity: Math.min(98, 75 + Math.floor(Math.log10((p.ups || 10) + 1) * 7)),
          metrics: { points: p.ups, comments: p.num_comments }
        });
      }
    } catch {
      // Fallback to RSS feed if .json blocked
    }
    if (!added) {
      try {
        const xml = await fetchWithCache(`https://www.reddit.com/r/${sub}/hot.rss`);
        const entries = xml.match(/<entry[\s\S]*?<\/entry>/gi) || [];
        for (const entry of entries.slice(0, 4)) {
          const title = extractTag(entry, "title");
          const link = extractAttr(entry, "link", "href") || extractTag(entry, "id");
          const pub = extractTag(entry, "updated") || extractTag(entry, "published");
          if (!title || !link) continue;
          out.push({
            id: `reddit-${Buffer.from(link).toString("base64url").slice(0, 16)}`,
            type: "social",
            sourceName: `Reddit r/${sub}`,
            author: `r/${sub}`,
            title,
            originalTitle: title,
            url: link,
            discussionUrl: link,
            publishedAt: pub || new Date().toISOString(),
            rawDescription: extractTag(entry, "content").slice(0, 400),
            popularity: 84,
            metrics: { channel: `r/${sub}` }
          });
        }
      } catch (err) {
        console.warn(`Reddit RSS skip (${sub}): ${err.message}`);
      }
    }
  }
  return out;
}

async function fetchGitHubTrendingAndSearch() {
  const out = [];
  // 1. Scrape GitHub Trending daily HTML (catches sudden viral repos before Search API indexes them)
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
      if (!AI_KEYWORD_RE.test(`${fullName} ${desc}`)) continue;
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
        popularity: 94,
        metrics: { pricing: "免費開源 · 今日暴紅" }
      });
    }
  } catch (err) {
    console.warn(`GH Trending skip: ${err.message}`);
  }

  // 2. GitHub Search API
  const since = new Date(Date.now() - 14 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  try {
    const q = encodeURIComponent(`(topic:ai-agent OR topic:llm OR "mcp" OR topic:comfyui) pushed:>=${since}`);
    const raw = await fetchWithCache(`https://api.github.com/search/repositories?q=${q}&sort=stars&order=desc&per_page=8`);
    const data = JSON.parse(raw);
    for (const repo of data.items || []) {
      const stars = repo.stargazers_count || 0;
      const starsStr = stars >= 1000 ? `${(stars / 1000).toFixed(1)}k` : String(stars);
      out.push({
        id: `gh-${repo.id}`,
        type: "tool",
        sourceName: "GitHub 開源工具",
        author: repo.full_name,
        title: repo.full_name,
        originalTitle: repo.full_name,
        url: repo.html_url,
        coverImage: `https://opengraph.githubassets.com/1/${repo.full_name}`,
        publishedAt: repo.pushed_at || new Date().toISOString(),
        rawDescription: repo.description || "Open-source AI repository.",
        popularity: Math.min(98, 74 + Math.floor(Math.log10(stars + 1) * 6)),
        metrics: { stars: starsStr, language: repo.language || "AI", pricing: "免費開源" }
      });
    }
  } catch (err) {
    console.warn(`GH Search skip: ${err.message}`);
  }
  return out;
}

async function fetchPapers() {
  const out = [];
  // 1. Hugging Face Daily Papers
  try {
    const raw = await fetchWithCache("https://huggingface.co/api/daily_papers");
    const papers = JSON.parse(raw);
    for (const item of (Array.isArray(papers) ? papers : []).slice(0, 6)) {
      const paper = item.paper || item;
      const id = paper.id || item.id;
      if (!id || !paper.title) continue;
      out.push({
        id: `hf-${id}`,
        type: "paper",
        sourceName: "Hugging Face 每日論文",
        author: (paper.authors || []).slice(0, 2).map((a) => a.name).join(", ") || "AI Research",
        title: paper.title,
        originalTitle: paper.title,
        url: `https://huggingface.co/papers/${id}`,
        publishedAt: item.publishedAt || paper.publishedAt || new Date().toISOString(),
        rawDescription: (paper.summary || item.summary || "").slice(0, 500),
        popularity: Math.min(96, 80 + Math.min(16, Number(paper.upvotes || 0))),
        metrics: { upvotes: paper.upvotes || 0 }
      });
    }
  } catch (err) {
    console.warn(`HF Papers skip: ${err.message}`);
  }

  // 2. arXiv Official API (cs.AI + cs.CL)
  try {
    const xml = await fetchWithCache("http://export.arxiv.org/api/query?search_query=cat:cs.AI+OR+cat:cs.CL&sortBy=submittedDate&sortOrder=descending&max_results=6");
    const entries = xml.match(/<entry[\s\S]*?<\/entry>/gi) || [];
    for (const entry of entries) {
      const title = extractTag(entry, "title");
      const link = extractTag(entry, "id");
      const summary = extractTag(entry, "summary");
      const pub = extractTag(entry, "published");
      if (!title || !link) continue;
      if (!AI_KEYWORD_RE.test(`${title} ${summary}`)) continue;
      out.push({
        id: `arxiv-${Buffer.from(link).toString("base64url").slice(0, 16)}`,
        type: "paper",
        sourceName: "arXiv 最新預印本",
        author: "arXiv cs.AI / cs.CL",
        title,
        originalTitle: title,
        url: link,
        publishedAt: pub || new Date().toISOString(),
        rawDescription: summary.slice(0, 500),
        popularity: 83,
        metrics: { category: "cs.AI" }
      });
    }
  } catch (err) {
    console.warn(`arXiv skip: ${err.message}`);
  }
  return out;
}

// Cross-source deduplication + consensus boosting (TrendRadar / smol-ai style)
function deduplicateAndScore(items) {
  const deduped = [];
  let mergedDuplicates = 0;

  for (const item of items) {
    const canonUrl = canonicalizeUrl(item.url);
    const match = deduped.find(
      (d) =>
        canonicalizeUrl(d.url) === canonUrl ||
        titleSimilarity(d.originalTitle || d.title, item.originalTitle || item.title) >= 0.62
    );

    if (match) {
      mergedDuplicates++;
      match.alsoSeenOn = Array.from(new Set([...(match.alsoSeenOn || [match.sourceName]), item.sourceName]));
      match.popularity = Math.min(99, (match.popularity || 84) + 4);
      if (!match.coverImage && item.coverImage) match.coverImage = item.coverImage;
      if (!match.discussionUrl && item.discussionUrl) match.discussionUrl = item.discussionUrl;
    } else {
      deduped.push({ ...item, alsoSeenOn: [item.sourceName] });
    }
  }

  // Time-decay heat score so fresh breaking items lead
  const now = Date.now();
  for (const item of deduped) {
    const ageHours = Math.max(0, (now - new Date(item.publishedAt).getTime()) / 3600000);
    const decay = Math.min(18, Math.floor(ageHours * 0.45));
    const consensusBonus = ((item.alsoSeenOn || []).length - 1) * 5;
    item.heatScore = Math.max(50, Math.min(99, (item.popularity || 82) + consensusBonus - decay));
  }
  return { deduped, mergedDuplicates };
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

async function callGemini(prompt, schema) {
  if (!GEMINI_API_KEY) return null;
  for (const model of MODEL_CHAIN) {
    try {
      const res = await fetch("https://generativelanguage.googleapis.com/v1/interactions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_API_KEY },
        body: JSON.stringify({
          model,
          system_instruction: "你是台灣科技媒體總編輯，擅長將英文與專業 AI 資訊翻譯成一般大眾都想點擊、秒懂用途的繁體中文導讀。",
          input: prompt,
          response_format: { type: "text", mime_type: "application/json", schema }
        })
      });
      if (!res.ok) continue;
      const data = await res.json();
      const text =
        data.output_text ||
        (data.steps || []).flatMap((s) => s.content || []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
      if (text) return JSON.parse(text);
    } catch {}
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
    oneLiner: item.rawDescription || "點開查看來自原始來源的詳細內容與實用方向。",
    useCases,
    whatItCanDo: ["掌握此領域最新公開動態與社群評價", "可依原文連結快速試用或追蹤後續更新"],
    howItHelpsMe: "幫助你省下跨平台搜尋的時間，第一時間掌握相關應用方向。",
    copyPrompt: `請用白話台灣繁體中文向我解釋「${item.originalTitle}」的核心用途，並給我 2 個日常工作可以直接試用的方法。`,
    readiness: item.type === "tool" ? "需簡單設定" : "開箱即用"
  };
}

async function main() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(CACHE_PATH)) {
    try { httpCache = JSON.parse(fs.readFileSync(CACHE_PATH, "utf8")); } catch {}
  }

  let existing = { items: [], digest60s: [], updatedAt: null };
  if (fs.existsSync(FEED_PATH)) {
    try { existing = JSON.parse(fs.readFileSync(FEED_PATH, "utf8")); } catch {}
  }

  const [news, ph, videos, social, tools, papers] = await Promise.all([
    fetchRssNews(),
    fetchProductHunt(),
    fetchYouTube(),
    fetchSocialPosts(),
    fetchGitHubTrendingAndSearch(),
    fetchPapers()
  ]);

  const rawFetched = [...news, ...ph, ...videos, ...social, ...tools, ...papers];
  const { deduped, mergedDuplicates } = deduplicateAndScore(rawFetched);

  const prevMap = new Map((existing.items || []).map((i) => [i.id, i]));
  const merged = [];

  for (const item of deduped) {
    const old = prevMap.get(item.id);
    if (old && old.aiAnalyzed) {
      merged.push({ ...item, ...old, alsoSeenOn: item.alsoSeenOn, heatScore: item.heatScore });
    } else {
      merged.push({ ...item, aiAnalyzed: false, ...fallbackHeuristics(item) });
    }
  }

  for (const old of existing.items || []) {
    if (!merged.some((m) => m.id === old.id) && merged.length < 75) {
      merged.push(old);
    }
  }

  merged.sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());

  if (GEMINI_API_KEY) {
    const toEnrich = [...merged].filter((i) => !i.aiAnalyzed).sort((a, b) => (b.heatScore || 80) - (a.heatScore || 80)).slice(0, 10);
    for (const item of toEnrich) {
      const prompt = `請為以下 AI 情報產生吸引讀者點擊的繁體中文標題、30秒看懂摘要、適用場景標籤、具體功能與可複製 Prompt：\n類型：${item.type}\n來源：${item.sourceName}\n標題：${item.originalTitle}\n內容：${item.rawDescription}`;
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
      await new Promise((r) => setTimeout(r, 350));
    }
  }

  let digest60s = existing.digest60s || [];
  if (GEMINI_API_KEY && merged.length >= 4) {
    const topSample = [...merged].sort((a, b) => (b.heatScore || 80) - (a.heatScore || 80)).slice(0, 10).map((i) => ({ id: i.id, type: i.type, title: i.title, oneLiner: i.oneLiner }));
    const digestRes = await callGemini(
      `根據以下最新小時抓到的 AI 情報，整理 4 點「60 秒今日速讀懶人包」，每點不超過 35 字：\n${JSON.stringify(topSample)}`,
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
    if (digestRes?.bullets?.length) digest60s = digestRes.bullets.slice(0, 4);
  }

  if (!digest60s.length) {
    digest60s = merged.slice(0, 4).map((i) => ({ itemId: i.id, tag: i.sourceName, text: i.title }));
  }

  const output = {
    updatedAt: new Date().toISOString(),
    nextUpdateHint: "每小時整點 (:00) 自動更新",
    stats: {
      rawFetched: rawFetched.length,
      mergedDuplicates,
      totalActive: Math.min(70, merged.length),
      sourceCount: new Set(rawFetched.map((x) => x.sourceName)).size
    },
    digest60s,
    items: merged.slice(0, 70)
  };

  fs.writeFileSync(CACHE_PATH, JSON.stringify(httpCache), "utf8");
  fs.writeFileSync(FEED_PATH, JSON.stringify(output, null, 2), "utf8");
  console.log(`Updated ${output.items.length} items (raw ${rawFetched.length}, merged ${mergedDuplicates} dupes)`);
}

main();
