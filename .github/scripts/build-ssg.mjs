// Zero-dependency Static Site Generator (SSG) for AI Pulse Daily
// Generates pre-rendered index.html, individual /p/<id>/index.html SEO pages, sitemap.xml, robots.txt, and rss.xml into _site/

import fs from "node:fs";
import path from "node:path";
import { PORTAL_CONFIG } from "../../config.js";
import {
  AI_TOOLS_PK,
  escapeHtml as esc,
  formatDateTw,
  getCredibilityMeta,
  isValidGitHubSlug,
  isValidYouTubeId,
  isZhReady,
  safeIdSlug,
  safeJsonLd,
  safeUrl,
  toArray
} from "../../shared.js";

const ROOT = process.cwd();
const OUT_DIR = path.resolve(ROOT, "_site");
const BASE_URL = (PORTAL_CONFIG.siteBaseUrl || "https://bring1028.github.io/ai-pulse-daily").replace(/\/+$/, "");
const FEED_PATH = path.join(ROOT, "data", "feed.json");
const ARCHIVE_PATH = path.join(ROOT, "data", "archive.json");

const TYPE_LABELS = {
  news: "AI 新聞",
  video: "精選影片",
  social: "社群熱議",
  tool: "工具與開源",
  paper: "前沿論文"
};

function safeIsoOrFallback(raw, fallbackIso) {
  const d = new Date(raw || fallbackIso);
  return Number.isNaN(d.getTime()) ? fallbackIso : d.toISOString();
}

function resolveCoverUrl(item) {
  if (item.coverImage) {
    const s = safeUrl(item.coverImage);
    if (s !== "#") return s;
  }
  if (item.type === "video" && isValidYouTubeId(item.videoId)) {
    return `https://i.ytimg.com/vi/${item.videoId}/hqdefault.jpg`;
  }
  if (item.type === "tool" && isValidGitHubSlug(item.author)) {
    return `https://opengraph.githubassets.com/1/${item.author}`;
  }
  return "";
}

function getAnalyticsSnippet() {
  const gaId = process.env.GA_MEASUREMENT_ID || PORTAL_CONFIG.gaMeasurementId || "";
  const gscCode = process.env.GOOGLE_SITE_VERIFICATION || PORTAL_CONFIG.googleSiteVerification || "";

  const parts = [];
  if (gscCode) {
    parts.push(`<meta name="google-site-verification" content="${esc(gscCode)}" />`);
  }
  if (gaId) {
    parts.push(`<script async src="https://www.googletagmanager.com/gtag/js?id=${esc(gaId)}"></script>`);
    parts.push(`<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config',${safeJsonLd(gaId)});</script>`);
  }
  return parts.join("\n  ");
}

function copyStaticAssets() {
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });

  // Note: admin/ is intentionally excluded from public _site/ output (local preview only)
  const copyList = [
    "styles.css",
    "app.js",
    "config.js",
    "icons.js",
    "shared.js",
    "cover3d.js",
    "robots.txt",
    ".nojekyll",
    "data/feed.json"
  ];

  for (const rel of copyList) {
    const src = path.join(ROOT, rel);
    const dst = path.join(OUT_DIR, rel);
    if (!fs.existsSync(src)) continue;
    const stat = fs.statSync(src);
    if (stat.isDirectory()) {
      fs.cpSync(src, dst, { recursive: true });
    } else {
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
    }
  }
}

function renderCardHtml(item) {
  const slug = safeIdSlug(item.id);
  const typeLabel = TYPE_LABELS[item.type] || "AI 情報";
  const useCases = toArray(item.useCases);
  const alsoCovered = toArray(item.alsoCoveredBy);
  const alsoSeen = toArray(item.alsoSeenOn);
  const cred = getCredibilityMeta(item);
  const isTw = Boolean(item.isTaiwan || item.metrics?.isTaiwan);
  const helpText = item.taiwanUseCase || item.howItHelpsMe || "點開看台灣應用解析與實用 Prompt";
  const cover = resolveCoverUrl(item);

  return `
    <article class="media-card" data-open-id="${esc(item.id)}">
      <div class="card-thumb">
        ${cover ? `<img src="${esc(cover)}" alt="${esc(item.title)}" loading="lazy" />` : `<div style="padding:16px; color:#fff; font-weight:800;">${esc(item.sourceName)}</div>`}
      </div>
      <div class="card-inner">
        <div class="meta-row">
          <span class="tag-pill tag-${esc(item.type || "news")}">${esc(typeLabel)}</span>
          <span class="tag-pill ${esc(cred.cls)}" title="${esc(cred.note || cred.label)}">${esc(cred.label)}</span>
          ${isTw ? `<span class="tag-pill tag-use">🇹🇼 台灣</span>` : ""}
          ${alsoSeen.length > 1 || alsoCovered.length ? `<span class="tag-pill tag-hot">🔥 ${Math.max(alsoSeen.length, alsoCovered.length + 1)} 家報導</span>` : ""}
          ${useCases[0] ? `<span class="tag-pill tag-use">${esc(useCases[0])}</span>` : ""}
          <span>來源：${esc(item.sourceName)}</span>
          <span>· ${esc(formatDateTw(item.publishedAt))}</span>
        </div>
        <h3 class="card-title"><a href="./p/${esc(slug)}/" style="color:inherit;">${esc(item.title)}</a></h3>
        <p class="card-oneliner">${esc(item.oneLiner || item.rawDescription || "")}</p>
        <div class="card-help-chip"><strong>台灣應用：</strong>${esc(helpText)}</div>
      </div>
    </article>
  `;
}

function buildHomepageHtml(feed) {
  const template = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const buildVer = encodeURIComponent((feed.updatedAt || new Date().toISOString()).replace(/[^0-9]/g, "").slice(0, 14));
  const allItems = feed.items || [];
  // Prefer Traditional Chinese / Gemini-analyzed items on homepage first impression
  const zhItems = allItems.filter(isZhReady);
  const items = zhItems.length >= 12 ? zhItems : allItems;
  const byPop = [...items].sort((a, b) => (b.heatScore || b.popularity || 80) - (a.heatScore || a.popularity || 80));
  const lead = byPop[0];
  const sub1 = byPop[1];
  const sub2 = byPop[2];
  const heroIds = new Set([lead, sub1, sub2].filter(Boolean).map((x) => x.id));
  const leadCred = lead ? getCredibilityMeta(lead) : null;
  const leadCover = lead ? resolveCoverUrl(lead) : "";

  const itemIds = new Set(items.map((i) => i.id));
  const validDigest = (feed.digest60s || []).filter((d) => d.itemId && itemIds.has(d.itemId));
  const digest = validDigest.length >= 2
    ? validDigest
    : items.slice(0, 4).map((i) => ({ itemId: i.id, tag: i.sourceName, text: i.title }));

  const timeline = [...items]
    .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime())
    .slice(0, 5);

  const heroHtml = lead
    ? `
      <div class="hero-left">
        <article class="headline-card" data-open-id="${esc(lead.id)}">
          <div class="headline-media">
            ${leadCover ? `<img src="${esc(leadCover)}" alt="${esc(lead.title)}" />` : `<div style="padding:24px; color:#fff; font-weight:900; font-size:1.3rem;">${esc(lead.sourceName)}</div>`}
          </div>
          <div class="headline-body">
            <div>
              <div class="meta-row" style="margin-bottom:8px;">
                <span class="tag-pill tag-${esc(lead.type || "news")}">今日頭條</span>
                ${leadCred ? `<span class="tag-pill ${esc(leadCred.cls)}">${esc(leadCred.label)}</span>` : ""}
                <span>來源：${esc(lead.sourceName)}</span>
                <span>· ${esc(formatDateTw(lead.publishedAt))}</span>
              </div>
              <h1 class="headline-title"><a href="./p/${esc(safeIdSlug(lead.id))}/" style="color:inherit;">${esc(lead.title)}</a></h1>
              <p class="headline-summary" style="margin-top:8px;">${esc(lead.oneLiner || lead.rawDescription || "")}</p>
            </div>
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <span class="tag-pill tag-use">${esc(toArray(lead.useCases)[0] || "AI 焦點")}</span>
              <a class="btn btn-brand btn-sm" href="./p/${esc(safeIdSlug(lead.id))}/">30 秒看懂 →</a>
            </div>
          </div>
        </article>
        <div class="subhero-row">
          ${[sub1, sub2]
            .filter(Boolean)
            .map(
              (s) => `
            <article class="subhero-card" data-open-id="${esc(s.id)}">
              <div class="meta-row">
                <span class="tag-pill tag-${esc(s.type || "news")}">${esc(TYPE_LABELS[s.type] || "AI")}</span>
                <span class="tag-pill ${esc(getCredibilityMeta(s).cls)}">${esc(getCredibilityMeta(s).label)}</span>
                <span>${esc(s.sourceName)}</span>
                <span>· ${esc(formatDateTw(s.publishedAt))}</span>
              </div>
              <h2 class="subhero-title"><a href="./p/${esc(safeIdSlug(s.id))}/" style="color:inherit;">${esc(s.title)}</a></h2>
              <p class="card-oneliner">${esc(s.oneLiner || "")}</p>
            </article>
          `
            )
            .join("")}
        </div>
      </div>
      <div class="hero-right">
        <div id="secDigest" class="digest-box">
          <div class="digest-head"><div class="digest-title">60 秒今日速讀懶人包</div></div>
          <div class="digest-list">
            ${digest
              .map(
                (d, i) => `
              <a class="digest-item" href="./p/${esc(safeIdSlug(d.itemId || lead.id))}/" style="color:inherit; text-decoration:none;">
                <span class="digest-num">0${i + 1}</span>
                <div class="digest-text"><strong>[${esc(d.tag)}]</strong> ${esc(d.text)}</div>
              </a>
            `
              )
              .join("")}
          </div>
        </div>
        <div class="timeline-box">
          <div class="timeline-head">
            <span>🕒 整點更新即時時間軸</span>
            <span style="font-size:0.74rem; color:var(--ink-3);">每小時 :00 刷新</span>
          </div>
          <div>
            ${timeline
              .map(
                (t) => `
              <a class="timeline-item" href="./p/${esc(safeIdSlug(t.id))}/">
                <span class="tl-time">${esc(formatDateTw(t.publishedAt))}</span>
                <span class="tl-title" style="flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${esc(t.title)}</span>
              </a>
            `
              )
              .join("")}
          </div>
        </div>
      </div>
    `
    : "";

  const top5 = byPop.filter((i) => !heroIds.has(i.id)).slice(0, 5);
  const shownIds = new Set([...heroIds, ...top5.map((i) => i.id)]);

  const pickDistinct = (pred, limit) => {
    const chosen = items.filter((i) => pred(i) && !shownIds.has(i.id)).slice(0, limit);
    for (const x of chosen) shownIds.add(x.id);
    return chosen;
  };

  const videos = pickDistinct((i) => i.type === "video", 3);
  const socials = pickDistinct((i) => i.type === "social", 4);
  const news = pickDistinct((i) => i.type === "news", 6);
  const tools = pickDistinct((i) => i.type === "tool" || i.type === "paper", 6);

  const spotlight = feed.dailySpotlight || (lead
    ? {
        itemId: lead.id,
        title: lead.title,
        sourceName: lead.sourceName,
        painPoint: lead.taiwanUseCase || lead.howItHelpsMe || lead.oneLiner,
        steps: [
          `第 1 步（1 分鐘）：掌握核心用途 — ${lead.oneLiner || lead.rawDescription || ""}`,
          "第 2 步（1 分鐘）：在下方輸入你的工作身分並一鍵複製專屬指令",
          "第 3 步（1 分鐘）：開啟原文或 AI 工具直接產出結果"
        ],
        copyPrompt: lead.copyPrompt || ""
      }
    : null);

  const spotlightHtml = spotlight
    ? `
    <section id="secSpotlight" class="spotlight-card" aria-label="今天最該學的 1 個動作">
      <div class="spotlight-head">
        <div>
          <span class="tag-pill tag-hot">🎯 今天最該學的 1 個動作 · 3 分鐘上手</span>
          <h2 class="spotlight-title"><a href="./p/${esc(safeIdSlug(spotlight.itemId))}/" style="color:inherit;">${esc(spotlight.title)}</a></h2>
          <p class="spotlight-pain">${esc(spotlight.painPoint || "")}</p>
        </div>
        <a class="btn btn-brand btn-sm" href="./p/${esc(safeIdSlug(spotlight.itemId))}/">看完整步驟 →</a>
      </div>
      <div class="spotlight-steps">
        ${toArray(spotlight.steps).map((st, idx) => `<div class="spotlight-step"><span class="step-num">0${idx + 1}</span><span>${esc(st)}</span></div>`).join("")}
      </div>
    </section>
  `
    : "";

  const pkPreviewHtml = `
    <section id="secStudio" class="studio-card" aria-label="AI 工具速查 PK 卡">
      <div class="section-head">
        <h2 class="section-title">⚡ 免登入 AI 工具速查 PK 卡（台灣實測）</h2>
        <span style="font-size:0.8rem; color:var(--ink-3);">免費額度 × 繁中表現 × 替代方案一次比</span>
      </div>
      <div class="pk-grid">
        ${AI_TOOLS_PK.slice(0, 4)
          .map(
            (t) => `
          <div class="pk-item">
            <div class="pk-head"><strong>${esc(t.name)}</strong><span class="tag-pill tag-use">${esc(t.zhQuality)}</span></div>
            <div class="pk-row"><span>免費版：</span>${esc(t.freeTier)}</div>
            <div class="pk-row"><span>適合你：</span>${esc(t.bestForTw)}</div>
          </div>
        `
          )
          .join("")}
      </div>
    </section>
  `;

  const bodyHtml = `
    ${spotlightHtml}
    ${pkPreviewHtml}
    <section id="secTop5">
      <div class="section-head"><h2 class="section-title">今日熱門排行 Top 5</h2></div>
      <div class="rank-list">
        ${top5
          .map(
            (it, idx) => `
          <div class="rank-row" data-open-id="${esc(it.id)}">
            <div class="rank-num">0${idx + 1}</div>
            <div class="rank-main">
              <div class="meta-row" style="margin-bottom:3px;">
                <span class="tag-pill tag-${esc(it.type || "news")}">${esc(TYPE_LABELS[it.type] || "AI")}</span>
                <span class="tag-pill ${esc(getCredibilityMeta(it).cls)}">${esc(getCredibilityMeta(it).label)}</span>
                <span>${esc(it.sourceName)}</span>
                <span>· ${esc(formatDateTw(it.publishedAt))}</span>
              </div>
              <div class="rank-title"><a href="./p/${esc(safeIdSlug(it.id))}/" style="color:inherit;">${esc(it.title)}</a></div>
              <div class="rank-desc">${esc(it.taiwanUseCase || it.howItHelpsMe || it.oneLiner || "")}</div>
            </div>
          </div>
        `
          )
          .join("")}
      </div>
    </section>
    ${videos.length ? `<section id="secVideos"><div class="section-head"><h2 class="section-title">精選 AI 實測與教學影片</h2></div><div class="cards-grid-3">${videos.map(renderCardHtml).join("")}</div></section>` : ""}
    ${socials.length ? `<section id="secSocial"><div class="section-head"><h2 class="section-title">社群熱門討論（Hacker News / Lobste.rs / DEV）</h2></div><div class="cards-grid-2">${socials.map(renderCardHtml).join("")}</div></section>` : ""}
    ${news.length ? `<section id="secNews"><div class="section-head"><h2 class="section-title">全球官方與台灣 AI 新聞</h2></div><div class="cards-grid-3">${news.map(renderCardHtml).join("")}</div></section>` : ""}
    ${tools.length ? `<section id="secTools"><div class="section-head"><h2 class="section-title">開源 AI 工具與每日論文</h2></div><div class="cards-grid-3">${tools.map(renderCardHtml).join("")}</div></section>` : ""}
  `;

  const ldJson = {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: PORTAL_CONFIG.siteName || "AI 脈動日報",
    url: `${BASE_URL}/`,
    inLanguage: "zh-Hant-TW",
    description: PORTAL_CONFIG.siteTagline || "給台灣上班族與創作者的每日 AI 實用指南"
  };

  let html = template
    .replace("./styles.css", `./styles.css?v=${buildVer}`)
    .replace("./app.js", `./app.js?v=${buildVer}`)
    .replace("<!-- SSG_STRUCTURED_DATA -->", `<script type="application/ld+json">${safeJsonLd(ldJson)}</script>`)
    .replace("<!-- SSG_ANALYTICS_HEAD -->", getAnalyticsSnippet())
    .replace("<!-- SSG_OG_IMAGE -->", leadCover ? `<meta property="og:image" content="${esc(leadCover)}" />` : "")
    .replace("<!-- SSG_UPDATED_LABEL -->", `整點更新 ${esc(formatDateTw(feed.updatedAt))}`)
    .replace("<!-- SSG_TICKER -->", lead ? `【快訊】${esc(lead.title)}` : "AI 脈動日報")
    .replace(/<!-- SSG_HERO_START -->[\s\S]*?<!-- SSG_HERO_END -->/, `<!-- SSG_HERO_START -->\n${heroHtml}\n<!-- SSG_HERO_END -->`)
    .replace(/<!-- SSG_BODY_START -->[\s\S]*?<!-- SSG_BODY_END -->/, `<!-- SSG_BODY_START -->\n${bodyHtml}\n<!-- SSG_BODY_END -->`);

  if (lead) {
    html = html.replace(
      '<a id="breakingTicker" class="pulse-ticker" href="./" title="點擊閱讀最新頭條">',
      `<a id="breakingTicker" class="pulse-ticker" href="./p/${esc(safeIdSlug(lead.id))}/" title="點擊閱讀最新頭條">`
    );
  }

  fs.writeFileSync(path.join(OUT_DIR, "index.html"), html, "utf8");
}

function mergeArchiveItems(feed, archive) {
  const map = new Map();
  for (const it of archive?.items || []) {
    if (it?.id) map.set(it.id, it);
  }
  for (const it of feed?.items || []) {
    if (it?.id) map.set(it.id, it);
  }
  return [...map.values()];
}

function buildArticlePages(feed, archive) {
  const items = mergeArchiveItems(feed, archive);
  for (const item of items) {
    const slug = safeIdSlug(item.id);
    const pageUrl = `${BASE_URL}/p/${slug}/`;
    const typeLabel = TYPE_LABELS[item.type] || "AI 情報";
    const cover = resolveCoverUrl(item);
    const desc = (item.oneLiner || item.howItHelpsMe || item.rawDescription || item.title).slice(0, 155);
    const related = items.filter((x) => x.id !== item.id && x.type === item.type).slice(0, 3);
    const safeItemUrl = safeUrl(item.url);
    const safeDiscussUrl = item.discussionUrl ? safeUrl(item.discussionUrl) : "#";

    const ld = {
      "@context": "https://schema.org",
      "@type": "NewsArticle",
      headline: item.title,
      description: desc,
      datePublished: item.publishedAt,
      author: { "@type": "Organization", name: item.sourceName || item.author },
      publisher: { "@type": "Organization", name: PORTAL_CONFIG.siteName || "AI 脈動日報" },
      mainEntityOfPage: pageUrl,
      isBasedOn: safeItemUrl,
      ...(cover ? { image: [cover] } : {})
    };

    const html = `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${esc(item.title)}｜AI 脈動日報</title>
  <meta name="description" content="${esc(desc)}" />
  <link rel="canonical" href="${esc(pageUrl)}" />
  <meta property="og:type" content="article" />
  <meta property="og:site_name" content="AI 脈動日報" />
  <meta property="og:title" content="${esc(item.title)}" />
  <meta property="og:description" content="${esc(desc)}" />
  <meta property="og:url" content="${esc(pageUrl)}" />
  ${cover ? `<meta property="og:image" content="${esc(cover)}" />` : ""}
  <meta name="twitter:card" content="summary_large_image" />
  <script type="application/ld+json">${safeJsonLd(ld)}</script>
  ${getAnalyticsSnippet()}
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&family=JetBrains+Mono:wght@400;600&family=Noto+Sans+TC:wght@400;500;700;900&display=swap" rel="stylesheet" />
  <link rel="stylesheet" href="../../styles.css" />
</head>
<body>
  <header class="site-header">
    <div class="container header-main">
      <a class="brand" href="../../" style="color:inherit; text-decoration:none;">
        <div class="brand-mark">AI</div>
        <div>
          <div class="brand-title">AI 脈動日報</div>
          <div class="brand-sub">台灣職場 × 創作的每日 AI 實用指南</div>
        </div>
      </a>
      <div class="header-actions">
        <a class="btn btn-outline btn-sm" href="../../">← 回到今日全部情報</a>
        <a class="btn btn-brand btn-sm" href="../../#newsletter">訂閱週報</a>
      </div>
    </div>
  </header>

  <main class="container">
    <article class="article-shell">
      <div class="meta-row">
        <a href="../../">首頁</a> <span>/</span>
        <span class="tag-pill tag-${esc(item.type || "news")}">${esc(typeLabel)}</span>
        <span class="tag-pill ${esc(getCredibilityMeta(item).cls)}" title="${esc(getCredibilityMeta(item).note || "")}">${esc(getCredibilityMeta(item).label)}</span>
        <span>來源：${esc(item.sourceName)}</span>
        <span>· ${esc(formatDateTw(item.publishedAt))}</span>
      </div>

      <h1 style="margin:0; font-size:clamp(1.45rem, 3vw, 2rem); font-weight:900; line-height:1.3;">${esc(item.title)}</h1>

      ${
        item.type === "video" && isValidYouTubeId(item.videoId)
          ? `<div class="video-embed"><iframe src="https://www.youtube.com/embed/${esc(item.videoId)}" title="${esc(item.title)}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin" loading="lazy" allowfullscreen></iframe></div>`
          : cover
          ? `<div class="reader-cover"><img src="${esc(cover)}" alt="${esc(item.title)}" /></div>`
          : ""
      }

      <div class="reader-callout">
        <strong>30 秒看懂：</strong>${esc(item.oneLiner || item.rawDescription || "")}
      </div>

      ${
        item.editorTake || item.taiwanUseCase
          ? `<div class="editorial-take-box">
              ${item.editorTake ? `<div><strong>編輯觀點：</strong>${esc(item.editorTake)}</div>` : ""}
              ${item.taiwanUseCase ? `<div style="margin-top:6px;"><strong>台灣職場／創作應用：</strong>${esc(item.taiwanUseCase)}</div>` : ""}
            </div>`
          : ""
      }

      <div>
        <h2 style="margin:0 0 10px; font-size:1.15rem;">這項技術能做什麼？對我有什麼幫助？</h2>
        <p style="margin:0 0 10px;">${esc(item.howItHelpsMe || "")}</p>
        <ul style="margin:0; padding-left:20px; color:var(--ink-2);">
          ${toArray(item.whatItCanDo).map((x) => `<li>${esc(x)}</li>`).join("")}
        </ul>
      </div>

      ${
        item.copyPrompt
          ? `<div class="prompt-box">
              <div style="display:flex; justify-content:space-between; align-items:center;">
                <strong style="font-size:0.88rem;">馬上試用 Prompt（一鍵複製）</strong>
                <button class="btn btn-outline btn-sm" id="copyBtn" type="button">複製指令</button>
              </div>
              <div class="prompt-code" id="promptTxt">${esc(item.copyPrompt)}</div>
            </div>`
          : ""
      }

      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px; padding-top:12px; border-top:1px solid var(--border);">
        <div style="font-size:0.82rem; color:var(--ink-3);">
          主要出處：<strong>${esc(item.sourceName)}</strong>（${esc(item.originalTitle || item.title)}）
          ${
            toArray(item.alsoCoveredBy).length
              ? `<div style="margin-top:6px;">同步報導與延伸出處：${toArray(item.alsoCoveredBy)
                  .map((c) => `<a href="${esc(safeUrl(c.url))}" target="_blank" rel="noopener noreferrer" style="margin-right:8px; text-decoration:underline;">${esc(c.name)}</a>`)
                  .join("")}</div>`
              : ""
          }
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          ${
            safeDiscussUrl !== "#"
              ? `<a class="btn btn-outline" href="${esc(safeDiscussUrl)}" target="_blank" rel="noopener noreferrer">原社群討論 ↗</a>`
              : ""
          }
          <a class="btn btn-dark" href="${esc(safeItemUrl)}" target="_blank" rel="noopener noreferrer">前往原廠原文 ↗</a>
        </div>
      </div>

      ${
        related.length
          ? `<section style="padding-top:18px; border-top:1px solid var(--border);">
              <h3 style="margin:0 0 12px; font-size:1rem;">延伸閱讀</h3>
              <div style="display:flex; flex-direction:column; gap:8px;">
                ${related.map((r) => `<a href="../${esc(safeIdSlug(r.id))}/" style="font-weight:700;">→ ${esc(r.title)}</a>`).join("")}
              </div>
            </section>`
          : ""
      }
    </article>
  </main>

  <script>
    const btn = document.getElementById("copyBtn");
    const txt = document.getElementById("promptTxt");
    if (btn && txt) {
      btn.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(txt.textContent || "");
          btn.textContent = "已複製！";
          setTimeout(() => (btn.textContent = "複製指令"), 2000);
        } catch {
          btn.textContent = "請手動複製";
        }
      });
    }
  </script>
</body>
</html>`;

    const dir = path.join(OUT_DIR, "p", slug);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "index.html"), html, "utf8");
  }
}

function buildSitemapAndRss(feed, archive) {
  const feedItems = feed.items || [];
  const allSeoItems = mergeArchiveItems(feed, archive);
  const nowIso = safeIsoOrFallback(feed.updatedAt, new Date().toISOString());

  const urls = [
    `  <url><loc>${esc(BASE_URL)}/</loc><lastmod>${nowIso}</lastmod><changefreq>hourly</changefreq><priority>1.0</priority></url>`,
    ...allSeoItems.map((it) => {
      const lm = safeIsoOrFallback(it.publishedAt, nowIso);
      return `  <url><loc>${esc(BASE_URL)}/p/${esc(safeIdSlug(it.id))}/</loc><lastmod>${lm}</lastmod><changefreq>daily</changefreq><priority>0.8</priority></url>`;
    })
  ];

  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
  fs.writeFileSync(path.join(OUT_DIR, "sitemap.xml"), sitemap, "utf8");

  const rssItems = feedItems.slice(0, 30).map((it) => {
    const link = `${BASE_URL}/p/${safeIdSlug(it.id)}/`;
    const pub = new Date(safeIsoOrFallback(it.publishedAt, nowIso)).toUTCString();
    return `    <item>\n      <title>${esc(it.title)}</title>\n      <link>${esc(link)}</link>\n      <guid>${esc(link)}</guid>\n      <pubDate>${esc(pub)}</pubDate>\n      <description>${esc(it.oneLiner || it.rawDescription || "")}</description>\n    </item>`;
  });

  const rss = `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0">\n  <channel>\n    <title>AI 脈動日報｜給台灣上班族與創作者的每日 AI 實用指南</title>\n    <link>${esc(BASE_URL)}/</link>\n    <description>每日自動彙整 AI 新聞、YouTube 影片、社群熱議與免費開源工具，轉譯成台灣職場與創作能馬上使用的白話指南。</description>\n    <language>zh-Hant-TW</language>\n    <lastBuildDate>${esc(new Date().toUTCString())}</lastBuildDate>\n${rssItems.join("\n")}\n  </channel>\n</rss>\n`;
  fs.writeFileSync(path.join(OUT_DIR, "rss.xml"), rss, "utf8");
}

function main() {
  const raw = fs.readFileSync(FEED_PATH, "utf8").replace(/^\uFEFF/, "");
  const feed = JSON.parse(raw);
  let archive = { items: [] };
  if (fs.existsSync(ARCHIVE_PATH)) {
    try {
      archive = JSON.parse(fs.readFileSync(ARCHIVE_PATH, "utf8").replace(/^\uFEFF/, ""));
    } catch {}
  }
  copyStaticAssets();
  buildHomepageHtml(feed);
  buildArticlePages(feed, archive);
  buildSitemapAndRss(feed, archive);
  const totalPages = mergeArchiveItems(feed, archive).length;
  console.log(`SSG built successfully into _site/ (${totalPages} article pages incl. 30-day archive + sitemap.xml + rss.xml)`);
}

main();
