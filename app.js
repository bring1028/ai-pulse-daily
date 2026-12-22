import { PORTAL_CONFIG } from "./config.js";
import { buildEditorialCover, icon } from "./icons.js";

const STORAGE_LOCAL_COMMUNITY = "ai_pulse_community_v1";
const STORAGE_SETTINGS = "ai_pulse_settings_v1";

const CHANNELS = [
  { id: "all", label: "今日頭條", icon: "flame" },
  { id: "news", label: "AI 新聞", icon: "news" },
  { id: "video", label: "精選影片", icon: "video" },
  { id: "social", label: "社群貼文", icon: "social" },
  { id: "tool", label: "工具與開源", icon: "tool" },
  { id: "paper", label: "前沿論文", icon: "paper" }
];

const USE_CASES = [
  "全部用途",
  "寫文案企劃",
  "生圖與剪片",
  "寫程式自動化",
  "辦公提效",
  "副業與變現",
  "前沿趨勢"
];

const TYPE_META = {
  news: { label: "AI 新聞", cls: "tag-news" },
  video: { label: "影片精選", cls: "tag-video" },
  social: { label: "社群熱議", cls: "tag-social" },
  tool: { label: "工具開源", cls: "tag-tool" },
  paper: { label: "前沿論文", cls: "tag-paper" }
};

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

function getCredibilityMeta(item) {
  if (item?.credibility?.status && item?.credibility?.label) {
    const clsMap = {
      official: "tag-cred-official",
      corroborated: "tag-cred-corroborated",
      single: "tag-cred-single",
      unverified: "tag-cred-unverified"
    };
    return { ...item.credibility, cls: clsMap[item.credibility.status] || "tag-cred-single" };
  }
  const alsoCount = toArray(item?.alsoCoveredBy).length;
  const seenCount = toArray(item?.alsoSeenOn).length;
  if (OFFICIAL_SOURCES.has(item?.sourceName)) {
    return { status: "official", label: "官方確認", cls: "tag-cred-official", note: "來自原廠官方或政府公告，來源直接可追溯" };
  }
  if (alsoCount >= 1 || seenCount >= 2) {
    return { status: "corroborated", label: "多方報導", cls: "tag-cred-corroborated", note: "多家可信科技媒體或社群同步報導" };
  }
  if ((item?.authority || item?.popularity || 84) >= 84) {
    return { status: "single", label: "單一來源", cls: "tag-cred-single", note: "單一專業科技媒體、開源專案或影片來源" };
  }
  return { status: "unverified", label: "尚待確認", cls: "tag-cred-unverified", note: "社群早期討論，建議搭配原廠來源交叉確認" };
}

function trackEvent(eventName, params = {}) {
  try {
    if (typeof window.gtag === "function") {
      window.gtag("event", eventName, params);
    }
  } catch {}
}

let feedData = { updatedAt: null, digest60s: [], items: [] };
let community = {
  nickname: "AI 探索者",
  upvotedIds: [],
  upvoteCounts: {},
  bookmarks: [],
  comments: {}
};
let settings = {
  geminiApiKey: "",
  geminiModel: "gemini-3.5-flash-lite"
};

let ui = {
  serverOnline: false,
  supabase: null,
  supaUser: null,
  activeChannel: "all",
  activeUseCase: "全部用途",
  sortBy: "latest",
  searchQuery: "",
  showFullFeed: false,
  openItemId: null,
  tickerIndex: 0
};

const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));

function toArray(val) {
  if (Array.isArray(val)) return val;
  if (val === null || val === undefined || val === "") return [];
  return [val];
}

function safeIdSlug(id = "") {
  return String(id).replace(/[^a-zA-Z0-9_-]/g, "_");
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : "#";
  } catch {
    return "#";
  }
}

function showToast(msg, ms = 3200) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add("hidden"), ms);
}

function formatTimeShort(iso) {
  if (!iso) return "剛剛";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit", hour12: false });
}

function formatDateFull(iso) {
  if (!iso) return "今日";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("zh-TW", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
}

function isFreshHourly(iso) {
  if (!iso) return false;
  return Date.now() - new Date(iso).getTime() < 2 * 3600 * 1000;
}

function hydrateIcons() {
  $$(".ic-slot[data-ic]").forEach((el) => {
    el.innerHTML = icon(el.dataset.ic, 15);
  });
}

// ---------- Hourly :00 Countdown ----------
function startCountdown() {
  function tick() {
    const now = new Date();
    const nextHour = new Date(now);
    nextHour.setHours(now.getHours() + 1, 0, 0, 0);
    const diffSec = Math.max(0, Math.floor((nextHour.getTime() - now.getTime()) / 1000));
    const mm = String(Math.floor(diffSec / 60)).padStart(2, "0");
    const ss = String(diffSec % 60).padStart(2, "0");
    $("#countdownText").textContent = `${mm}:${ss}`;
  }
  tick();
  setInterval(tick, 1000);
}

// ---------- Data & Community Persistence ----------
async function initBackendConnections() {
  try {
    const savedSet = localStorage.getItem(STORAGE_SETTINGS);
    if (savedSet) settings = { ...settings, ...JSON.parse(savedSet) };
    // Migrate old API key if present from v1/v2
    if (!settings.geminiApiKey) {
      const oldRaw = localStorage.getItem("ai_daily_radar_state_v2") || localStorage.getItem("ai_daily_radar_state_v1");
      if (oldRaw) {
        const parsed = JSON.parse(oldRaw);
        if (parsed?.settings?.geminiApiKey) settings.geminiApiKey = parsed.settings.geminiApiKey;
      }
    }
  } catch {}

  try {
    const savedCom = localStorage.getItem(STORAGE_LOCAL_COMMUNITY);
    if (savedCom) community = { ...community, ...JSON.parse(savedCom) };
  } catch {}

  const isLocalHost = ["localhost", "127.0.0.1"].includes(window.location.hostname);
  if (isLocalHost && window.location.protocol.startsWith("http")) {
    try {
      const h = await fetch("/api/health", { cache: "no-store" });
      if (h.ok) {
        ui.serverOnline = true;
        const comRes = await fetch("/api/community", { cache: "no-store" });
        if (comRes.ok) {
          const serverCom = await comRes.json();
          if (serverCom && typeof serverCom === "object") {
            community = { ...community, ...serverCom };
          }
        }
      }
    } catch {
      ui.serverOnline = false;
    }
  }

  // Optional Supabase multi-user community integration
  if (PORTAL_CONFIG.supabaseUrl && PORTAL_CONFIG.supabaseAnonKey) {
    try {
      const { createClient } = await import("https://esm.sh/@supabase/supabase-js@2");
      ui.supabase = createClient(PORTAL_CONFIG.supabaseUrl, PORTAL_CONFIG.supabaseAnonKey);
      const { data } = await ui.supabase.auth.getUser();
      ui.supaUser = data?.user || null;
      await syncSupabaseCommunity();
    } catch (err) {
      console.warn("Supabase init skipped:", err);
    }
  }
}

async function syncSupabaseCommunity() {
  if (!ui.supabase) return;
  const [{ data: ups }, { data: coms }] = await Promise.all([
    ui.supabase.from("item_upvotes").select("item_id, user_id"),
    ui.supabase.from("item_comments").select("id, item_id, author_name, body, created_at").order("created_at", { ascending: false }).limit(200)
  ]);

  const counts = {};
  const myUps = [];
  for (const row of ups || []) {
    counts[row.item_id] = (counts[row.item_id] || 0) + 1;
    if (ui.supaUser && row.user_id === ui.supaUser.id) myUps.push(row.item_id);
  }
  community.upvoteCounts = counts;
  if (ui.supaUser) {
    community.upvotedIds = myUps;
    const { data: bms } = await ui.supabase.from("user_bookmarks").select("item_id").eq("user_id", ui.supaUser.id);
    if (bms) community.bookmarks = bms.map((b) => b.item_id);
  }

  const grouped = {};
  for (const c of coms || []) {
    if (!grouped[c.item_id]) grouped[c.item_id] = [];
    grouped[c.item_id].push({
      id: c.id,
      author: c.author_name,
      body: c.body,
      createdAt: c.created_at
    });
  }
  community.comments = grouped;
}

async function saveCommunityLocal() {
  try {
    localStorage.setItem(STORAGE_LOCAL_COMMUNITY, JSON.stringify(community));
  } catch {}
  if (ui.serverOnline) {
    try {
      await fetch("/api/community", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(community)
      });
    } catch {}
  }
}

async function loadFeed() {
  const url = ui.serverOnline ? "/api/feed" : "./data/feed.json";
  const res = await fetch(`${url}?t=${Date.now()}`, { cache: "no-store" });
  if (!res.ok) throw new Error("無法讀取 feed.json");
  feedData = await res.json();
}

// ---------- Helpers for Metrics & Media ----------
function getUpvotes(item) {
  const base = Number(item.heatScore || item.popularity || 80);
  const delta = Number(community.upvoteCounts?.[item.id] || 0);
  return base + delta;
}

function getCommentCount(item) {
  return (community.comments?.[item.id] || []).length;
}

function renderMedia(item, includePlay = false) {
  let src = item.coverImage;
  if (!src && item.type === "video" && item.videoId) {
    src = `https://i.ytimg.com/vi/${item.videoId}/hqdefault.jpg`;
  } else if (!src && item.type === "tool" && item.author?.includes("/")) {
    src = `https://opengraph.githubassets.com/1/${item.author}`;
  }
  const fallback = buildEditorialCover(item);
  if (!src) {
    return `${fallback}${includePlay ? `<div class="play-overlay"><div class="play-circle">${icon("play", 18)}</div></div>` : ""}`;
  }
  return `
    <img src="${safeUrl(src)}" alt="${escapeHtml(item.title)}" loading="lazy"
      onerror="this.parentElement.innerHTML = decodeURIComponent('${encodeURIComponent(fallback)}')" />
    ${includePlay ? `<div class="play-overlay"><div class="play-circle">${icon("play", 18)}</div></div>` : ""}
  `;
}

function getFilteredItems() {
  const q = ui.searchQuery.trim().toLowerCase();
  const list = (feedData.items || []).filter((item) => {
    if (ui.activeChannel === "saved") {
      if (!community.bookmarks.includes(item.id)) return false;
    } else if (ui.activeChannel !== "all" && item.type !== ui.activeChannel) {
      return false;
    }

    if (ui.activeUseCase !== "全部用途") {
      if (!toArray(item.useCases).includes(ui.activeUseCase)) return false;
    }

    if (q) {
      const hay = [
        item.title,
        item.originalTitle,
        item.sourceName,
        item.oneLiner,
        item.howItHelpsMe,
        ...toArray(item.useCases),
        ...toArray(item.whatItCanDo)
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (ui.sortBy === "popular") {
    return [...list].sort((a, b) => getUpvotes(b) - getUpvotes(a));
  }
  return [...list].sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());
}

// ---------- Render Functions ----------
function renderHeader() {
  const st = feedData.stats;
  const statsSuffix = st?.sourceCount
    ? ` · 掃描 ${st.sourceCount} 源${st.mergedDuplicates ? ` / 合併重複 ${st.mergedDuplicates} 則` : ""}`
    : "";
  $("#lastUpdatedBadge").textContent = feedData.updatedAt
    ? `· 整點更新 ${formatDateFull(feedData.updatedAt)}${statsSuffix}`
    : "· 即時資料";

  const items = feedData.items || [];
  if (items.length) {
    const tickerItem = items[ui.tickerIndex % Math.min(5, items.length)];
    $("#breakingTicker").textContent = `【快訊】${tickerItem.title}`;
    $("#breakingTicker").dataset.openId = tickerItem.id;
  }

  $("#channelNav").innerHTML = CHANNELS.map(
    (c) => `
    <button class="channel-tab ${ui.activeChannel === c.id ? "active" : ""}" data-channel="${c.id}">
      ${icon(c.icon, 14)}
      <span>${c.label}</span>
    </button>
  `
  ).join("");

  $("#savedCountBadge").textContent = String(community.bookmarks.length);
  $("#savedTabBtn").classList.toggle("btn-dark", ui.activeChannel === "saved");
  $("#savedTabBtn").classList.toggle("btn-outline", ui.activeChannel !== "saved");

  $("#intentPills").innerHTML =
    `<span class="intent-label">你今天想用 AI 做什麼：</span>` +
    USE_CASES.map(
      (u) => `<button class="intent-pill ${ui.activeUseCase === u ? "active" : ""}" data-usecase="${u}">${u}</button>`
    ).join("");

  $("#envModeLabel").textContent = ui.serverOnline
    ? "本機預覽伺服器模式（/admin/ 可管理來源）"
    : "靜態預渲染 SEO 版（每日自動更新）";
}

function renderCard(item) {
  const tm = TYPE_META[item.type] || TYPE_META.news;
  const voted = community.upvotedIds.includes(item.id);
  const saved = community.bookmarks.includes(item.id);
  const cCount = getCommentCount(item);
  const alsoCovered = toArray(item.alsoCoveredBy);
  const alsoSeen = toArray(item.alsoSeenOn);
  const cred = getCredibilityMeta(item);
  const isTw = Boolean(item.isTaiwan || item.metrics?.isTaiwan);

  return `
    <article class="media-card" data-open-id="${escapeHtml(item.id)}">
      <div class="card-thumb">
        ${renderMedia(item, item.type === "video")}
      </div>
      <div class="card-inner">
        <div class="meta-row">
          <span class="tag-pill ${tm.cls}">${tm.label}</span>
          <span class="tag-pill ${cred.cls}" title="${escapeHtml(cred.note || cred.label)}">${escapeHtml(cred.label)}</span>
          ${isTw ? `<span class="tag-pill tag-use">🇹🇼 台灣</span>` : ""}
          ${alsoSeen.length > 1 || alsoCovered.length ? `<span class="tag-pill tag-hot">🔥 ${Math.max(alsoSeen.length, alsoCovered.length + 1)} 家報導</span>` : ""}
          ${toArray(item.useCases).slice(0, 1).map((u) => `<span class="tag-pill tag-use">${escapeHtml(u)}</span>`).join("")}
          <span>來源：${escapeHtml(item.sourceName)}</span>
          <span>· ${formatTimeShort(item.publishedAt)}</span>
        </div>
        <h3 class="card-title">${escapeHtml(item.title)}</h3>
        <p class="card-oneliner">${escapeHtml(item.oneLiner || item.rawDescription || "")}</p>
        <div class="card-help-chip">
          <strong>台灣應用：</strong>${escapeHtml(item.taiwanUseCase || item.howItHelpsMe || "點開看詳細應用與實戰 Prompt")}
        </div>
        <div class="card-foot">
          <div style="display:flex; gap:6px; align-items:center;">
            <button class="upvote-inline ${voted ? "voted" : ""}" data-upvote="${escapeHtml(item.id)}">
              ${icon("arrowUp", 13)}
              <span>${getUpvotes(item)}</span>
            </button>
            <a class="btn btn-ghost btn-sm" href="./p/${escapeHtml(safeIdSlug(item.id))}/" onclick="event.stopPropagation()" title="開啟獨立永久頁面">
              獨立頁 ↗
            </a>
          </div>
          <div style="display:flex; gap:4px; align-items:center;">
            <button class="btn btn-ghost btn-icon" data-bookmark="${escapeHtml(item.id)}" title="收藏">
              ${icon(saved ? "bookmarkFill" : "bookmark", 15)}
            </button>
          </div>
        </div>
      </div>
    </article>
  `;
}

function renderHero(items) {
  const hero = $("#heroSection");
  const showHero =
    ui.activeChannel === "all" &&
    ui.activeUseCase === "全部用途" &&
    !ui.searchQuery.trim() &&
    !ui.showFullFeed &&
    items.length >= 3;

  if (!showHero) {
    hero.classList.add("hidden");
    return;
  }
  hero.classList.remove("hidden");

  const byPop = [...items].sort((a, b) => getUpvotes(b) - getUpvotes(a));
  const lead = byPop[0];
  const sub1 = byPop[1];
  const sub2 = byPop[2];

  const digest = (feedData.digest60s || []).length
    ? feedData.digest60s
    : items.slice(0, 4).map((i) => ({ itemId: i.id, tag: i.sourceName, text: i.title }));

  const timeline = [...items].slice(0, 5);

  hero.innerHTML = `
    <div class="hero-left">
      <article class="headline-card" data-open-id="${escapeHtml(lead.id)}">
        <div class="headline-media">
          ${renderMedia(lead, lead.type === "video")}
        </div>
        <div class="headline-body">
          <div>
            <div class="meta-row" style="margin-bottom:8px;">
              <span class="tag-pill ${(TYPE_META[lead.type] || TYPE_META.news).cls}">今日頭條</span>
              <span class="tag-pill ${getCredibilityMeta(lead).cls}">${escapeHtml(getCredibilityMeta(lead).label)}</span>
              <span>來源：${escapeHtml(lead.sourceName)}</span>
              <span>· ${formatDateFull(lead.publishedAt)}</span>
            </div>
            <h1 class="headline-title">${escapeHtml(lead.title)}</h1>
            <p class="headline-summary" style="margin-top:8px;">${escapeHtml(lead.oneLiner || lead.rawDescription)}</p>
          </div>
          <div style="display:flex; align-items:center; justify-content:space-between; gap:8px;">
            <div style="display:flex; gap:8px; align-items:center;">
              <button class="upvote-inline ${community.upvotedIds.includes(lead.id) ? "voted" : ""}" data-upvote="${escapeHtml(lead.id)}">
                ${icon("arrowUp", 14)} <span>推 ${getUpvotes(lead)}</span>
              </button>
              <span class="tag-pill tag-use">${escapeHtml(toArray(lead.useCases)[0] || "焦點")}</span>
            </div>
            <button class="btn btn-brand btn-sm" data-open-id="${escapeHtml(lead.id)}">30 秒看懂 →</button>
          </div>
        </div>
      </article>

      <div class="subhero-row">
        ${[sub1, sub2]
          .map(
            (s) => `
          <article class="subhero-card" data-open-id="${escapeHtml(s.id)}">
            <div class="meta-row">
              <span class="tag-pill ${(TYPE_META[s.type] || TYPE_META.news).cls}">${(TYPE_META[s.type] || TYPE_META.news).label}</span>
              <span>${escapeHtml(s.sourceName)}</span>
            </div>
            <h2 class="subhero-title">${escapeHtml(s.title)}</h2>
            <p class="card-oneliner">${escapeHtml(s.oneLiner || "")}</p>
          </article>
        `
          )
          .join("")}
      </div>
    </div>

    <div class="hero-right">
      <div class="digest-box">
        <div class="digest-head">
          <div class="digest-title">${icon("zap", 16)} 60 秒今日速讀懶人包</div>
          <span style="font-size:0.72rem; color:#a1a1aa;">重點整理</span>
        </div>
        <div class="digest-list">
          ${digest
            .map(
              (d, idx) => `
            <div class="digest-item" data-open-id="${escapeHtml(d.itemId || "")}">
              <span class="digest-num">0${idx + 1}</span>
              <div class="digest-text">
                <strong style="color:#fff;">[${escapeHtml(d.tag)}]</strong> ${escapeHtml(d.text)}
              </div>
            </div>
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
            <div class="timeline-item" data-open-id="${escapeHtml(t.id)}">
              <span class="tl-time">${formatTimeShort(t.publishedAt)}</span>
              ${isFreshHourly(t.publishedAt) ? `<span class="badge-new">NEW</span>` : ""}
              <span class="tl-title" style="flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(t.title)}</span>
            </div>
          `
            )
            .join("")}
        </div>
      </div>
    </div>
  `;
}

function renderPortalBody(filtered) {
  const container = $("#portalBody");
  const empty = $("#emptyState");

  if (!filtered.length) {
    container.innerHTML = "";
    empty.classList.remove("hidden");
    return;
  }
  empty.classList.add("hidden");

  // Overview Mode: Structured multi-media sections (deduplicated against Hero & Top 5 so items don't repeat down the page)
  if (ui.activeChannel === "all" && ui.activeUseCase === "全部用途" && !ui.searchQuery.trim() && !ui.showFullFeed) {
    const byPop = [...filtered].sort((a, b) => getUpvotes(b) - getUpvotes(a));
    const heroIds = new Set(byPop.slice(0, 3).map((i) => i.id));
    const top5 = byPop.filter((i) => !heroIds.has(i.id)).slice(0, 5);
    const shownIds = new Set([...heroIds, ...top5.map((i) => i.id)]);

    const pickDistinct = (pred, limit) => {
      const fresh = filtered.filter((i) => pred(i) && !shownIds.has(i.id));
      const chosen = fresh.length >= limit ? fresh.slice(0, limit) : filtered.filter(pred).slice(0, limit);
      for (const x of chosen) shownIds.add(x.id);
      return chosen;
    };

    const videos = pickDistinct((i) => i.type === "video", 3);
    const socials = pickDistinct((i) => i.type === "social", 4);
    const news = pickDistinct((i) => i.type === "news", 6);
    const toolsAndPapers = pickDistinct((i) => i.type === "tool" || i.type === "paper", 6);

    container.innerHTML = `
      <!-- 1. Product Hunt Style Leaderboard -->
      <section>
        <div class="section-head">
          <h2 class="section-title">${icon("flame", 20)} 今日熱門排行 Top 5（大家都在推）</h2>
          <button class="section-more" data-sort-popular="1">看完整熱度排行 →</button>
        </div>
        <div class="rank-list">
          ${top5
            .map((item, idx) => {
              const voted = community.upvotedIds.includes(item.id);
              const tm = TYPE_META[item.type] || TYPE_META.news;
              return `
                <div class="rank-row" data-open-id="${escapeHtml(item.id)}">
                  <div class="rank-num">0${idx + 1}</div>
                  <div class="rank-main">
                    <div class="meta-row" style="margin-bottom:3px;">
                      <span class="tag-pill ${tm.cls}">${tm.label}</span>
                      <span class="tag-pill ${getCredibilityMeta(item).cls}">${escapeHtml(getCredibilityMeta(item).label)}</span>
                      <span>${escapeHtml(item.sourceName)}</span>
                      <span>· ${formatTimeShort(item.publishedAt)}</span>
                      ${toArray(item.useCases).slice(0, 2).map((u) => `<span class="tag-pill tag-use">${escapeHtml(u)}</span>`).join("")}
                    </div>
                    <div class="rank-title">${escapeHtml(item.title)}</div>
                    <div class="rank-desc">${escapeHtml(item.howItHelpsMe || item.oneLiner)}</div>
                  </div>
                  <div class="rank-actions">
                    <button class="upvote-btn ${voted ? "voted" : ""}" data-upvote="${escapeHtml(item.id)}">
                      ${icon("arrowUp", 14)}
                      <span>${getUpvotes(item)}</span>
                    </button>
                  </div>
                </div>
              `;
            })
            .join("")}
        </div>
      </section>

      <!-- 2. Video Showcase -->
      ${
        videos.length
          ? `<section>
              <div class="section-head">
                <h2 class="section-title">${icon("video", 20)} 精選 AI 影片（站內直接看＋重點摘要）</h2>
                <button class="section-more" data-channel-jump="video">看全部影片 →</button>
              </div>
              <div class="cards-grid-3">${videos.map(renderCard).join("")}</div>
            </section>`
          : ""
      }

      <!-- 3. Social Discussions -->
      ${
        socials.length
          ? `<section>
              <div class="section-head">
                <h2 class="section-title">${icon("social", 20)} 社群熱門貼文與討論（Hacker News / Lobste.rs / DEV）</h2>
                <button class="section-more" data-channel-jump="social">看全部討論 →</button>
              </div>
              <div class="cards-grid-2">${socials.map(renderCard).join("")}</div>
            </section>`
          : ""
      }

      <!-- 4. Global & Taiwan AI News -->
      ${
        news.length
          ? `<section>
              <div class="section-head">
                <h2 class="section-title">${icon("news", 20)} 全球與台灣 AI 科技新聞</h2>
                <button class="section-more" data-channel-jump="news">看全部新聞 →</button>
              </div>
              <div class="cards-grid-3">${news.map(renderCard).join("")}</div>
            </section>`
          : ""
      }

      <!-- 5. Tools & Papers -->
      ${
        toolsAndPapers.length
          ? `<section>
              <div class="section-head">
                <h2 class="section-title">${icon("tool", 20)} 實用 AI 工具、開源專案與前沿論文</h2>
                <button class="section-more" data-channel-jump="tool">看全部工具 →</button>
              </div>
              <div class="cards-grid-3">${toolsAndPapers.map(renderCard).join("")}</div>
            </section>`
          : ""
      }
    `;
    return;
  }

  // Channel / Filtered Grid View
  const titleLabel =
    ui.activeChannel === "saved"
      ? "我的收藏待試用清單"
      : `${CHANNELS.find((c) => c.id === ui.activeChannel)?.label || "探索"} · ${ui.activeUseCase}`;

  container.innerHTML = `
    <section>
      <div class="section-head">
        <h2 class="section-title">${escapeHtml(titleLabel)}（共 ${filtered.length} 則）</h2>
      </div>
      <div class="cards-grid-3">${filtered.map(renderCard).join("")}</div>
    </section>
  `;
}

function renderAll() {
  const filtered = getFilteredItems();
  renderHeader();
  renderHero(filtered);
  renderPortalBody(filtered);
  if (ui.openItemId) renderReader(ui.openItemId);
}

// ---------- Reader Modal & Community Interactions ----------
function openReader(id) {
  const item = (feedData.items || []).find((i) => i.id === id);
  if (!item) return;
  ui.openItemId = id;
  renderReader(id);
  $("#readerOverlay").classList.remove("hidden");
  $("#readerOverlay").setAttribute("aria-hidden", "false");
}

function closeReader() {
  ui.openItemId = null;
  $("#readerOverlay").classList.add("hidden");
  $("#readerOverlay").setAttribute("aria-hidden", "true");
}

function renderReader(id) {
  const item = (feedData.items || []).find((i) => i.id === id);
  if (!item) return;

  const tm = TYPE_META[item.type] || TYPE_META.news;
  const saved = community.bookmarks.includes(id);
  const voted = community.upvotedIds.includes(id);
  const comments = community.comments?.[id] || [];

  const cred = getCredibilityMeta(item);
  trackEvent("open_article", { item_id: item.id, source: item.sourceName, type: item.type });

  $("#readerHeadBadges").innerHTML = `
    <span class="tag-pill ${tm.cls}">${tm.label}</span>
    <span class="tag-pill ${cred.cls}" title="${escapeHtml(cred.note || cred.label)}">${escapeHtml(cred.label)}</span>
    <span>來源：${escapeHtml(item.sourceName)}</span>
    <span>· ${formatDateFull(item.publishedAt)}</span>
  `;

  $("#readerBookmarkBtn").innerHTML = `${icon(saved ? "bookmarkFill" : "bookmark", 14)} <span>${saved ? "已收藏" : "收藏"}</span>`;

  const mediaBlock =
    item.type === "video" && item.videoId
      ? `<div class="video-embed"><iframe src="https://www.youtube.com/embed/${escapeHtml(item.videoId)}" title="${escapeHtml(item.title)}" allowfullscreen></iframe></div>`
      : `<div class="reader-cover">${renderMedia(item)}</div>`;

  $("#readerBody").innerHTML = `
    ${mediaBlock}

    <div>
      <h2 id="readerTitle" class="reader-title">${escapeHtml(item.title)}</h2>
      <div class="meta-row" style="margin-top:8px;">
        <span>作者／來源：${escapeHtml(item.author)}</span>
        ${toArray(item.alsoSeenOn).length > 1 ? `<span class="tag-pill tag-hot">🔥 跨平台同時報導：${escapeHtml(toArray(item.alsoSeenOn).join(" + "))}</span>` : ""}
        ${toArray(item.useCases).map((u) => `<span class="tag-pill tag-use">${escapeHtml(u)}</span>`).join("")}
        ${item.readiness ? `<span class="tag-pill tag-use">${escapeHtml(item.readiness)}</span>` : ""}
      </div>
    </div>

    <div class="reader-callout">
      <strong>30 秒看懂：</strong>${escapeHtml(item.oneLiner || item.rawDescription || "")}
    </div>

    ${
      item.editorTake || item.taiwanUseCase
        ? `<div style="background:#fff0ed; border-left:4px solid var(--brand); padding:12px 16px; border-radius:0 10px 10px 0; font-size:0.9rem;">
            ${item.editorTake ? `<div><strong>編輯觀點：</strong>${escapeHtml(item.editorTake)}</div>` : ""}
            ${item.taiwanUseCase ? `<div style="margin-top:4px;"><strong>台灣職場／創作應用：</strong>${escapeHtml(item.taiwanUseCase)}</div>` : ""}
          </div>`
        : ""
    }

    <div>
      <h4 style="margin:0 0 8px;">它能做什麼？對我有什麼幫助？</h4>
      <p style="margin:0 0 10px; font-size:0.93rem;">${escapeHtml(item.howItHelpsMe || "")}</p>
      <ul style="margin:0; padding-left:20px; font-size:0.9rem; color:var(--ink-2);">
        ${toArray(item.whatItCanDo).map((x) => `<li>${escapeHtml(x)}</li>`).join("")}
      </ul>
      <div style="margin-top:10px; font-size:0.8rem; color:var(--ink-3);">
        主要出處：${escapeHtml(item.sourceName)}（本文為繁體中文整理導讀，完整內容請點擊下方前往原廠原文）
        ${
          toArray(item.alsoCoveredBy).length
            ? `<div style="margin-top:6px;">同步報導與延伸出處：${toArray(item.alsoCoveredBy)
                .map((c) => `<a href="${escapeHtml(c.url)}" target="_blank" rel="noopener noreferrer" style="margin-right:8px; text-decoration:underline; color:var(--brand);">${escapeHtml(c.name)}</a>`)
                .join("")}</div>`
            : ""
        }
      </div>
    </div>

    ${
      item.copyPrompt
        ? `<div class="prompt-box">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <strong style="font-size:0.86rem;">📋 馬上試用 Prompt / 指令（一鍵複製）</strong>
              <button class="btn btn-outline btn-sm" id="copyPromptBtn">${icon("copy", 13)} 複製內容</button>
            </div>
            <div class="prompt-code" id="promptCodeText">${escapeHtml(item.copyPrompt)}</div>
          </div>`
        : ""
    }

    <div style="display:flex; justify-content:space-between; gap:10px; flex-wrap:wrap; align-items:center; padding-top:8px; border-top:1px solid var(--border);">
      <div style="display:flex; gap:8px; align-items:center;">
        <button class="btn btn-outline btn-sm" id="readerPrevBtn">← 上一則</button>
        <button class="btn btn-outline btn-sm" id="readerNextBtn">下一則 →</button>
        <a class="btn btn-outline btn-sm" href="./p/${escapeHtml(safeIdSlug(item.id))}/">獨立頁面 ↗</a>
      </div>
      <div style="display:flex; gap:8px; align-items:center;">
        ${
          item.discussionUrl
            ? `<a class="btn btn-outline btn-sm" href="${safeUrl(item.discussionUrl)}" target="_blank" rel="noopener noreferrer">原社群討論 ↗</a>`
            : ""
        }
        <a class="btn btn-dark btn-sm" href="${safeUrl(item.url)}" target="_blank" rel="noopener noreferrer">
          ${icon("external", 14)} 前往原始出處
        </a>
      </div>
    </div>
  `;

  if ($("#copyPromptBtn")) {
    $("#copyPromptBtn").addEventListener("click", async () => {
      await navigator.clipboard.writeText(item.copyPrompt);
      showToast("已複製實用 Prompt！可直接貼到 AI 試用");
    });
  }

  $("#readerPrevBtn").addEventListener("click", () => stepReader(-1));
  $("#readerNextBtn").addEventListener("click", () => stepReader(1));
}

function stepReader(delta) {
  const list = getFilteredItems();
  if (!list.length) return;
  const idx = list.findIndex((i) => i.id === ui.openItemId);
  const nextIdx = idx < 0 ? 0 : (idx + delta + list.length) % list.length;
  openReader(list[nextIdx].id);
}

async function toggleUpvote(id) {
  if (ui.supabase) {
    if (!ui.supaUser) {
      showToast("請先登入會員即可參與雲端投票！");
      openAuthModal();
      return;
    }
    const already = community.upvotedIds.includes(id);
    if (already) {
      await ui.supabase.from("item_upvotes").delete().eq("item_id", id).eq("user_id", ui.supaUser.id);
    } else {
      await ui.supabase.from("item_upvotes").insert({ item_id: id, user_id: ui.supaUser.id });
    }
    await syncSupabaseCommunity();
  } else {
    const idx = community.upvotedIds.indexOf(id);
    if (idx >= 0) {
      community.upvotedIds.splice(idx, 1);
      community.upvoteCounts[id] = Math.max(0, (community.upvoteCounts[id] || 1) - 1);
    } else {
      community.upvotedIds.push(id);
      community.upvoteCounts[id] = (community.upvoteCounts[id] || 0) + 1;
    }
    await saveCommunityLocal();
  }
  renderAll();
}

async function toggleBookmark(id) {
  if (ui.supabase && ui.supaUser) {
    const already = community.bookmarks.includes(id);
    if (already) {
      await ui.supabase.from("user_bookmarks").delete().eq("item_id", id).eq("user_id", ui.supaUser.id);
    } else {
      await ui.supabase.from("user_bookmarks").insert({ item_id: id, user_id: ui.supaUser.id });
    }
    await syncSupabaseCommunity();
  } else {
    const idx = community.bookmarks.indexOf(id);
    if (idx >= 0) {
      community.bookmarks.splice(idx, 1);
      showToast("已移除收藏");
    } else {
      community.bookmarks.push(id);
      showToast("★ 已加入收藏清單");
    }
    await saveCommunityLocal();
  }
  renderAll();
}

async function addComment(id, text) {
  if (ui.supabase) {
    if (!ui.supaUser) {
      showToast("請先登入會員即可發表公開留言！");
      openAuthModal();
      return;
    }
    const authorName = ui.supaUser.email?.split("@")[0] || "會員";
    await ui.supabase.from("item_comments").insert({
      item_id: id,
      user_id: ui.supaUser.id,
      author_name: authorName,
      body: text
    });
    await syncSupabaseCommunity();
  } else {
    if (!community.comments[id]) community.comments[id] = [];
    community.comments[id].unshift({
      id: `c-${Date.now()}`,
      author: community.nickname || "AI 探索者",
      body: text,
      createdAt: new Date().toISOString()
    });
    await saveCommunityLocal();
  }
  showToast("留言已送出！");
  renderAll();
}

// ---------- Live Refresh & Gemini Enrichment ----------
async function refreshFeedAction() {
  const btn = $("#refreshBtn");
  btn.disabled = true;
  $("#refreshBtnText").textContent = "抓取中...";
  try {
    if (ui.serverOnline) {
      showToast("正在同步抓取全球／台灣 AI 新聞、YouTube、Reddit、HN、GitHub 與論文...", 4000);
      const res = await fetch("/api/refresh-all", { method: "POST" });
      if (!res.ok) throw new Error("更新失敗");
      feedData = await res.json();
      showToast(`更新完成！目前共整合 ${(feedData.items || []).length} 則最新情報`);
    } else {
      await loadFeed();
      showToast("已載入最新雲端整點快取！");
    }
    renderAll();
  } catch (err) {
    showToast(`更新失敗：${err.message}`, 4000);
  } finally {
    btn.disabled = false;
    $("#refreshBtnText").textContent = "立即抓取更新";
  }
}

const MODEL_CHAIN = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-4-hydrogen", "gemini-4-neon"];

async function enrichItemWithGemini(id) {
  const item = (feedData.items || []).find((i) => i.id === id);
  if (!item) return;
  const apiKey = settings.geminiApiKey?.trim();
  if (!apiKey) {
    showToast("請先點擊右上角齒輪填入免費 Gemini API Key");
    openSettingsModal();
    return;
  }

  const schema = {
    type: "object",
    properties: {
      zhTitle: { type: "string" },
      oneLiner: { type: "string" },
      useCases: { type: "array", items: { type: "string", enum: USE_CASES.slice(1) } },
      whatItCanDo: { type: "array", items: { type: "string" } },
      howItHelpsMe: { type: "string" },
      copyPrompt: { type: "string" },
      readiness: { type: "string", enum: ["開箱即用", "需簡單設定", "進階開發"] }
    },
    required: ["zhTitle", "oneLiner", "useCases", "whatItCanDo", "howItHelpsMe", "copyPrompt", "readiness"]
  };

  showToast("正在請 Gemini 翻譯並撰寫白話導讀...");
  const primary = settings.geminiModel || "gemini-3.5-flash-lite";
  const candidates = [primary, ...MODEL_CHAIN.filter((m) => m !== primary)];

  for (const model of candidates) {
    const payload = {
      model,
      system_instruction: "你是台灣科技媒體總編輯，擅長將英文與專業 AI 資訊翻譯成一般大眾都想點擊、秒懂用途的繁體中文導讀。",
      input: `類型：${item.type}\n來源：${item.sourceName}\n標題：${item.originalTitle || item.title}\n內容：${item.rawDescription || ""}`,
      response_format: { type: "text", mime_type: "application/json", schema }
    };
    try {
      const res = ui.serverOnline
        ? await fetch("/api/gemini", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ apiKey, payload })
          })
        : await fetch("https://generativelanguage.googleapis.com/v1/interactions", {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
            body: JSON.stringify(payload)
          });

      if (!res.ok) continue;
      const data = await res.json();
      const text =
        data.output_text ||
        (data.steps || [])
          .flatMap((s) => s.content || [])
          .filter((c) => c.type === "text")
          .map((c) => c.text)
          .join("\n");
      if (!text) continue;
      const parsed = JSON.parse(text);

      item.title = parsed.zhTitle || item.title;
      item.oneLiner = parsed.oneLiner;
      item.useCases = parsed.useCases?.length ? parsed.useCases : item.useCases;
      item.whatItCanDo = parsed.whatItCanDo || item.whatItCanDo;
      item.howItHelpsMe = parsed.howItHelpsMe || item.howItHelpsMe;
      item.copyPrompt = parsed.copyPrompt || item.copyPrompt;
      item.readiness = parsed.readiness || item.readiness;
      item.aiAnalyzed = true;

      if (ui.serverOnline) {
        await fetch("/api/feed", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(feedData)
        });
      }
      renderAll();
      showToast("✨ AI 白話導讀已完成！");
      return;
    } catch {}
  }
  showToast("目前模型忙碌或金鑰有誤，請稍後再試。", 4000);
}

// ---------- Auth & Settings Modals ----------
function openAuthModal() {
  const body = $("#authModalBody");
  if (ui.supabase) {
    if (ui.supaUser) {
      body.innerHTML = `
        <p>目前登入帳號：<strong>${escapeHtml(ui.supaUser.email)}</strong></p>
        <button id="supaLogoutBtn" class="btn btn-outline">登出帳號</button>
      `;
      $("#supaLogoutBtn").addEventListener("click", async () => {
        await ui.supabase.auth.signOut();
        ui.supaUser = null;
        await syncSupabaseCommunity();
        closeAuthModal();
        renderAll();
        showToast("已登出");
      });
    } else {
      body.innerHTML = `
        <div class="form-group">
          <label>Email</label>
          <input id="supaEmail" class="form-input" type="email" placeholder="you@example.com" />
        </div>
        <div class="form-group">
          <label>密碼（至少 6 碼）</label>
          <input id="supaPass" class="form-input" type="password" />
        </div>
        <div style="display:flex; gap:10px;">
          <button id="supaLoginBtn" class="btn btn-brand">登入</button>
          <button id="supaSignupBtn" class="btn btn-outline">註冊新帳號</button>
        </div>
      `;
      $("#supaLoginBtn").addEventListener("click", async () => {
        const { data, error } = await ui.supabase.auth.signInWithPassword({
          email: $("#supaEmail").value.trim(),
          password: $("#supaPass").value
        });
        if (error) return showToast(error.message);
        ui.supaUser = data.user;
        await syncSupabaseCommunity();
        closeAuthModal();
        renderAll();
        showToast("登入成功！");
      });
      $("#supaSignupBtn").addEventListener("click", async () => {
        const { error } = await ui.supabase.auth.signUp({
          email: $("#supaEmail").value.trim(),
          password: $("#supaPass").value
        });
        if (error) return showToast(error.message);
        showToast("註冊成功！請檢查信箱驗證或直接登入");
      });
    }
  } else {
    body.innerHTML = `
      <p style="margin:0; font-size:0.88rem; color:var(--ink-2);">
        目前為即時互動體驗模式，設定你的顯示暱稱後即可立即按讚投票、收藏與留言討論。（若需跨裝置多人同步，請參考 <code>DEPLOY_GUIDE.md</code> 免費連接 Supabase）
      </p>
      <div class="form-group">
        <label for="nickInput">我的討論暱稱</label>
        <input id="nickInput" class="form-input" type="text" value="${escapeHtml(community.nickname)}" maxlength="24" />
      </div>
      <div style="display:flex; justify-content:flex-end;">
        <button id="saveNickBtn" class="btn btn-brand">儲存暱稱</button>
      </div>
    `;
    $("#saveNickBtn").addEventListener("click", async () => {
      community.nickname = $("#nickInput").value.trim() || "AI 探索者";
      await saveCommunityLocal();
      closeAuthModal();
      renderAll();
      showToast(`已切換暱稱為：${community.nickname}`);
    });
  }

  $("#authOverlay").classList.remove("hidden");
  $("#authOverlay").setAttribute("aria-hidden", "false");
}

function closeAuthModal() {
  $("#authOverlay").classList.add("hidden");
  $("#authOverlay").setAttribute("aria-hidden", "true");
}

function openSettingsModal() {
  const st = feedData.stats || {};
  const items = feedData.items || [];
  const countsBySource = {};
  for (const it of items) {
    countsBySource[it.sourceName] = (countsBySource[it.sourceName] || 0) + 1;
  }

  $("#adminKpiGrid").innerHTML = `
    <div class="admin-kpi-card">
      <div class="admin-kpi-num">${st.sourceCount || Object.keys(countsBySource).length} 源</div>
      <div class="admin-kpi-lbl">活躍 RSS / API 來源</div>
    </div>
    <div class="admin-kpi-card">
      <div class="admin-kpi-num">${items.length} 則</div>
      <div class="admin-kpi-lbl">目前收錄最新情報</div>
    </div>
    <div class="admin-kpi-card">
      <div class="admin-kpi-num">${st.mergedDuplicates || 0} 則</div>
      <div class="admin-kpi-lbl">跨平台自動去重合併</div>
    </div>
    <div class="admin-kpi-card">
      <div class="admin-kpi-num">${$("#countdownText").textContent}</div>
      <div class="admin-kpi-lbl">距離下次 :00 自動更新</div>
    </div>
  `;

  $("#adminSourceBreakdown").innerHTML = Object.entries(countsBySource)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(
      ([name, cnt]) => `
      <div class="admin-source-row">
        <strong>${escapeHtml(name)}</strong>
        <span class="tag-pill tag-use">${cnt} 則</span>
      </div>
    `
    )
    .join("");

  $("#geminiApiKeyInput").value = settings.geminiApiKey || "";
  $("#geminiModelSelect").value = settings.geminiModel || "gemini-3.5-flash-lite";
  $("#settingsOverlay").classList.remove("hidden");
  $("#settingsOverlay").setAttribute("aria-hidden", "false");
}

function closeSettingsModal() {
  $("#settingsOverlay").classList.add("hidden");
  $("#settingsOverlay").setAttribute("aria-hidden", "true");
}

// ---------- Event Binding ----------
function bindEvents() {
  $("#brandHomeBtn").addEventListener("click", (e) => {
    e.preventDefault();
    ui.activeChannel = "all";
    ui.activeUseCase = "全部用途";
    ui.searchQuery = "";
    ui.showFullFeed = false;
    $("#searchInput").value = "";
    renderAll();
  });

  $("#channelNav").addEventListener("click", (e) => {
    const btn = e.target.closest(".channel-tab[data-channel]");
    if (!btn) return;
    ui.activeChannel = btn.dataset.channel;
    ui.showFullFeed = false;
    renderAll();
  });

  $("#savedTabBtn").addEventListener("click", () => {
    ui.activeChannel = ui.activeChannel === "saved" ? "all" : "saved";
    renderAll();
  });

  $("#intentPills").addEventListener("click", (e) => {
    const btn = e.target.closest(".intent-pill[data-usecase]");
    if (!btn) return;
    ui.activeUseCase = btn.dataset.usecase;
    renderAll();
  });

  $("#sortSelect").addEventListener("change", (e) => {
    ui.sortBy = e.target.value;
    renderAll();
  });

  $("#searchInput").addEventListener("input", (e) => {
    ui.searchQuery = e.target.value;
    renderAll();
  });

  if ($("#newsletterForm")) {
    $("#newsletterForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const email = $("#newsletterEmail")?.value.trim();
      const topic = $("#newsletterTopic")?.value || "全部精選";
      if (!email) return;

      trackEvent("newsletter_signup", { topic });

      if (PORTAL_CONFIG.newsletterActionUrl) {
        const sep = PORTAL_CONFIG.newsletterActionUrl.includes("?") ? "&" : "?";
        window.open(`${PORTAL_CONFIG.newsletterActionUrl}${sep}email=${encodeURIComponent(email)}&topic=${encodeURIComponent(topic)}`, "_blank", "noopener");
        showToast("已為你開啟電子報訂閱確認頁面！");
      } else if (ui.supabase) {
        const { error } = await ui.supabase
          .from("newsletter_subscribers")
          .insert({ email, topic_preference: topic, source_page: window.location.pathname });
        if (error) {
          showToast(error.code === "23505" ? `你已訂閱過囉（${email}）！` : `訂閱暫時無法寫入：${error.message}`);
        } else {
          showToast(`訂閱成功！已紀錄你偏好的「${topic}」主題（${email}）`);
        }
      } else {
        localStorage.setItem("ai_pulse_newsletter_email", JSON.stringify({ email, topic, savedAt: new Date().toISOString() }));
        showToast(`已暫存於此裝置（${email} · ${topic}）；站長接上電子報服務後即可正式寄發！`);
      }
      if ($("#newsletterEmail")) $("#newsletterEmail").value = "";
    });
  }

  if ($("#footerRssLink")) {
    $("#footerRssLink").addEventListener("click", async (e) => {
      e.preventDefault();
      const rssUrl = new URL("./rss.xml", window.location.href).href;
      await navigator.clipboard.writeText(rssUrl);
      showToast("已複製 RSS 訂閱網址！可貼至 Feedly 或 Folo 等閱讀器");
    });
  }

  $("#readerCloseBtn").addEventListener("click", closeReader);
  $("#readerOverlay").addEventListener("click", (e) => {
    if (e.target === $("#readerOverlay")) closeReader();
  });

  $("#readerBookmarkBtn").addEventListener("click", () => {
    if (ui.openItemId) toggleBookmark(ui.openItemId);
  });

  $("#readerShareBtn").addEventListener("click", async () => {
    const item = (feedData.items || []).find((i) => i.id === ui.openItemId);
    if (!item) return;
    await navigator.clipboard.writeText(`${item.title}\n${item.url}`);
    showToast("已複製文章標題與連結，快分享給朋友！");
  });

  document.addEventListener("click", async (e) => {
    const up = e.target.closest("[data-upvote]");
    if (up) {
      e.stopPropagation();
      await toggleUpvote(up.dataset.upvote);
      return;
    }

    const bm = e.target.closest("[data-bookmark]");
    if (bm) {
      e.stopPropagation();
      await toggleBookmark(bm.dataset.bookmark);
      return;
    }

    const chJump = e.target.closest("[data-channel-jump]");
    if (chJump) {
      ui.activeChannel = chJump.dataset.channelJump;
      window.scrollTo({ top: 0, behavior: "smooth" });
      renderAll();
      return;
    }

    const sortPop = e.target.closest("[data-sort-popular]");
    if (sortPop) {
      ui.sortBy = "popular";
      $("#sortSelect").value = "popular";
      ui.activeChannel = "all";
      ui.activeUseCase = "全部用途";
      ui.showFullFeed = true;
      window.scrollTo({ top: 0, behavior: "smooth" });
      renderAll();
      return;
    }

    const openEl = e.target.closest("[data-open-id]");
    if (openEl && !e.target.closest("a")) {
      openReader(openEl.dataset.openId);
    }
  });

  window.addEventListener("keydown", (e) => {
    if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) return;
    if (e.key === "Escape") {
      closeReader();
    } else if (ui.openItemId) {
      if (e.key.toLowerCase() === "j") stepReader(1);
      if (e.key.toLowerCase() === "k") stepReader(-1);
    }
  });
}

async function init() {
  hydrateIcons();
  bindEvents();
  startCountdown();
  await initBackendConnections();
  await loadFeed();
  renderAll();
}

init();
