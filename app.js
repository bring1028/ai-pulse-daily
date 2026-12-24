import { PORTAL_CONFIG } from "./config.js";
import { buildEditorialCover, icon } from "./icons.js";
import { initCover3D } from "./cover3d.js";
import {
  AI_TOOLS_PK,
  CHANNELS,
  PROMPT_TEMPLATES,
  TYPE_META,
  USE_CASES,
  escapeHtml,
  formatDateTw,
  formatTimeShortTw,
  getCredibilityMeta,
  isValidGitHubSlug,
  isValidYouTubeId,
  isZhReady,
  safeIdSlug,
  safeUrl,
  toArray
} from "./shared.js";

const STORAGE_LOCAL_COMMUNITY = "ai_pulse_community_v1";
const STORAGE_NEWSLETTER_LIST = "ai_pulse_newsletter_subscriptions_v1";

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

const ui = {
  serverOnline: false,
  supabase: null,
  supaUser: null,
  activeChannel: "all",
  activeUseCase: "全部用途",
  sortBy: "latest",
  searchQuery: "",
  zhOnlyMode: true,
  studioTab: "pk",
  pkFilter: "全部",
  promptTplId: PROMPT_TEMPLATES[0]?.id || "weekly-report",
  customRole: "",
  customGoal: "",
  customRawInput: "",
  showFullFeed: false,
  openItemId: null,
  tickerIndex: 0,
  isComposing: false,
  lastFocusedEl: null
};

const pendingActions = new Set();

const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));

function showToast(msg, ms = 3200) {
  const el = $("#toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add("hidden"), ms);
}

async function copyTextSafe(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {}
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function isFreshHourly(iso) {
  if (!iso) return false;
  const diff = Date.now() - new Date(iso).getTime();
  return diff >= 0 && diff < 2 * 3600 * 1000;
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
    const el = $("#countdownText");
    if (el) el.textContent = `${mm}:${ss}`;
  }
  tick();
  setInterval(tick, 1000);
}

// ---------- Data & Community Persistence ----------
async function initBackendConnections() {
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

  if (PORTAL_CONFIG.supabaseUrl && PORTAL_CONFIG.supabaseAnonKey) {
    try {
      const { createClient } = await import("https://esm.sh/@supabase/supabase-js@2.49.1");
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

  // Prefer privacy-preserving aggregate RPC if available; fall back to table query for legacy schemas
  const counts = {};
  const rpcRes = await ui.supabase.rpc("get_upvote_counts");
  if (!rpcRes.error && Array.isArray(rpcRes.data)) {
    for (const row of rpcRes.data) {
      counts[row.item_id] = Number(row.vote_count || 0);
    }
  } else {
    const { data: ups, error: upErr } = await ui.supabase
      .from("item_upvotes")
      .select("item_id, user_id")
      .limit(1000);
    if (!upErr) {
      for (const row of ups || []) {
        counts[row.item_id] = (counts[row.item_id] || 0) + 1;
      }
    }
  }
  community.upvoteCounts = counts;

  if (ui.supaUser) {
    const [{ data: myUps }, { data: bms }] = await Promise.all([
      ui.supabase.from("item_upvotes").select("item_id").eq("user_id", ui.supaUser.id),
      ui.supabase.from("user_bookmarks").select("item_id").eq("user_id", ui.supaUser.id)
    ]);
    if (myUps) community.upvotedIds = myUps.map((u) => u.item_id);
    if (bms) {
      const remoteSet = new Set(bms.map((b) => b.item_id));
      const merged = new Set([...remoteSet, ...(community.bookmarks || [])]);
      community.bookmarks = Array.from(merged);
    }
  } else {
    community.upvotedIds = [];
  }

  const { data: coms, error: comErr } = await ui.supabase
    .from("item_comments")
    .select("id, item_id, user_id, author_name, body, created_at")
    .order("created_at", { ascending: false })
    .limit(200);

  if (!comErr) {
    const grouped = {};
    for (const c of coms || []) {
      if (!grouped[c.item_id]) grouped[c.item_id] = [];
      grouped[c.item_id].push({
        id: c.id,
        userId: c.user_id,
        author: c.author_name,
        body: c.body,
        createdAt: c.created_at
      });
    }
    community.comments = grouped;
  }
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
  const url = ui.serverOnline ? `/api/feed?t=${Date.now()}` : "./data/feed.json";
  const res = await fetch(url, ui.serverOnline ? { cache: "no-store" } : undefined);
  if (!res.ok) throw new Error(`無法讀取情報資料（HTTP ${res.status}）`);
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
  if (!src && item.type === "video" && isValidYouTubeId(item.videoId)) {
    src = `https://i.ytimg.com/vi/${item.videoId}/hqdefault.jpg`;
  } else if (!src && item.type === "tool" && isValidGitHubSlug(item.author)) {
    src = `https://opengraph.githubassets.com/1/${item.author}`;
  }
  const safeSrc = safeUrl(src);
  if (safeSrc === "#") {
    return `${buildEditorialCover(item)}${includePlay ? `<div class="play-overlay"><div class="play-circle">${icon("play", 18)}</div></div>` : ""}`;
  }
  return `
    <img class="js-media-img" src="${safeSrc}" data-fallback-id="${escapeHtml(item.id)}" alt="${escapeHtml(item.title)}" loading="lazy" />
    ${includePlay ? `<div class="play-overlay"><div class="play-circle">${icon("play", 18)}</div></div>` : ""}
  `;
}

function getFilteredItems() {
  const q = ui.searchQuery.trim().toLowerCase();
  const list = (feedData.items || []).filter((item) => {
    if (ui.zhOnlyMode && !q && ui.activeChannel !== "saved" && !isZhReady(item)) {
      return false;
    }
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
        item.author,
        item.oneLiner,
        item.editorTake,
        item.taiwanUseCase,
        item.howItHelpsMe,
        item.rawDescription,
        item.copyPrompt,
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
    ? `· 整點更新 ${formatDateTw(feedData.updatedAt)}${statsSuffix}`
    : "· 即時資料";

  const items = feedData.items || [];
  const tickerPool = ui.zhOnlyMode ? items.filter(isZhReady) : items;
  const tickerSource = tickerPool.length ? tickerPool : items;
  if (tickerSource.length) {
    const tickerItem = tickerSource[ui.tickerIndex % Math.min(5, tickerSource.length)];
    const tickerEl = $("#breakingTicker");
    tickerEl.textContent = `【快訊】${tickerItem.title}`;
    tickerEl.href = `./p/${safeIdSlug(tickerItem.id)}/`;
    tickerEl.dataset.openId = tickerItem.id;
  }

  $("#channelNav").innerHTML = CHANNELS.map(
    (c) => `
    <button class="channel-tab ${ui.activeChannel === c.id ? "active" : ""}" type="button" data-channel="${c.id}" aria-current="${ui.activeChannel === c.id ? "page" : "false"}">
      ${icon(c.icon, 14)}
      <span>${c.label}</span>
    </button>
  `
  ).join("");

  const validIds = new Set(items.map((i) => i.id));
  const savedCount = items.length
    ? community.bookmarks.filter((id) => validIds.has(id)).length
    : community.bookmarks.length;
  $("#savedCountBadge").textContent = String(savedCount);
  $("#savedTabBtn").classList.toggle("btn-dark", ui.activeChannel === "saved");
  $("#savedTabBtn").classList.toggle("btn-outline", ui.activeChannel !== "saved");
  $("#savedTabBtn").setAttribute("aria-pressed", ui.activeChannel === "saved" ? "true" : "false");

  const authLabel = $("#authBtnLabel");
  if (authLabel) {
    authLabel.textContent = ui.supabase
      ? (ui.supaUser ? ui.supaUser.email?.split("@")[0] || "會員" : "登入")
      : (community.nickname || "暱稱");
  }

  $("#intentPills").innerHTML =
    `<span class="intent-label">你今天想用 AI 做什麼：</span>` +
    USE_CASES.map(
      (u) => `<button class="intent-pill ${ui.activeUseCase === u ? "active" : ""}" type="button" data-usecase="${u}" aria-pressed="${ui.activeUseCase === u ? "true" : "false"}">${u}</button>`
    ).join("");

  $("#envModeLabel").textContent = ui.serverOnline
    ? "本機預覽伺服器模式（/admin/ 可管理來源）"
    : "靜態預渲染 SEO 版（每小時整點更新）";

  const zhBtn = $("#zhFilterToggle");
  if (zhBtn) {
    const pendingEn = items.filter((i) => !isZhReady(i)).length;
    zhBtn.textContent = ui.zhOnlyMode
      ? `全繁中導讀 ✓${pendingEn ? `（隱藏 ${pendingEn} 則純英）` : ""}`
      : `含待翻譯英文 (${pendingEn})`;
    zhBtn.classList.toggle("btn-dark", ui.zhOnlyMode);
    zhBtn.classList.toggle("btn-outline", !ui.zhOnlyMode);
    zhBtn.setAttribute("aria-pressed", ui.zhOnlyMode ? "true" : "false");
  }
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
  const slug = safeIdSlug(item.id);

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
          <span>· ${escapeHtml(formatTimeShortTw(item.publishedAt))}</span>
        </div>
        <h3 class="card-title"><a href="./p/${escapeHtml(slug)}/" style="color:inherit;">${escapeHtml(item.title)}</a></h3>
        <p class="card-oneliner">${escapeHtml(item.oneLiner || item.rawDescription || "")}</p>
        <div class="card-help-chip">
          <strong>台灣應用：</strong>${escapeHtml(item.taiwanUseCase || item.howItHelpsMe || "點開看詳細應用與實戰 Prompt")}
        </div>
        <div class="card-foot">
          <div style="display:flex; gap:6px; align-items:center;">
            <button class="upvote-inline ${voted ? "voted" : ""}" type="button" data-upvote="${escapeHtml(item.id)}" aria-pressed="${voted ? "true" : "false"}">
              ${icon("arrowUp", 13)}
              <span>${getUpvotes(item)}</span>
            </button>
            ${cCount > 0 ? `<span style="font-size:0.75rem; color:var(--ink-3);">💬 ${cCount}</span>` : ""}
            <a class="btn btn-ghost btn-sm" href="./p/${escapeHtml(slug)}/" data-direct-link="1" title="開啟獨立永久頁面">
              獨立頁 ↗
            </a>
          </div>
          <div style="display:flex; gap:4px; align-items:center;">
            <button class="btn btn-ghost btn-icon" type="button" data-bookmark="${escapeHtml(item.id)}" aria-label="${saved ? "取消收藏" : "加入收藏"}" aria-pressed="${saved ? "true" : "false"}" title="${saved ? "取消收藏" : "收藏"}">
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

  const itemIds = new Set(items.map((i) => i.id));
  const validDigest = (feedData.digest60s || []).filter((d) => d.itemId && itemIds.has(d.itemId));
  const digest = validDigest.length >= 2
    ? validDigest
    : items.slice(0, 4).map((i) => ({ itemId: i.id, tag: i.sourceName, text: i.title }));

  // Timeline always sorted chronologically by publishedAt using currently visible language items
  const timeline = [...items]
    .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime())
    .slice(0, 5);

  const leadSlug = safeIdSlug(lead.id);
  const leadVoted = community.upvotedIds.includes(lead.id);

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
              <span>· ${escapeHtml(formatDateTw(lead.publishedAt))}</span>
            </div>
            <h1 class="headline-title"><a href="./p/${escapeHtml(leadSlug)}/" style="color:inherit;">${escapeHtml(lead.title)}</a></h1>
            <p class="headline-summary" style="margin-top:8px;">${escapeHtml(lead.oneLiner || lead.rawDescription)}</p>
          </div>
          <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;">
            <div style="display:flex; gap:8px; align-items:center;">
              <button class="upvote-inline ${leadVoted ? "voted" : ""}" type="button" data-upvote="${escapeHtml(lead.id)}" aria-pressed="${leadVoted ? "true" : "false"}">
                ${icon("arrowUp", 14)} <span>推 ${getUpvotes(lead)}</span>
              </button>
              <span class="tag-pill tag-use">${escapeHtml(toArray(lead.useCases)[0] || "焦點")}</span>
            </div>
            <button class="btn btn-brand btn-sm" type="button" data-open-id="${escapeHtml(lead.id)}">30 秒看懂 →</button>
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
              <span class="tag-pill ${getCredibilityMeta(s).cls}">${escapeHtml(getCredibilityMeta(s).label)}</span>
              <span>${escapeHtml(s.sourceName)}</span>
              <span>· ${escapeHtml(formatTimeShortTw(s.publishedAt))}</span>
            </div>
            <h2 class="subhero-title"><a href="./p/${escapeHtml(safeIdSlug(s.id))}/" style="color:inherit;">${escapeHtml(s.title)}</a></h2>
            <p class="card-oneliner">${escapeHtml(s.oneLiner || "")}</p>
          </article>
        `
          )
          .join("")}
      </div>
    </div>

    <div class="hero-right">
      <div id="secDigest" class="digest-box">
        <div class="digest-head">
          <div class="digest-title">${icon("zap", 16)} 60 秒今日速讀懶人包</div>
          <span style="font-size:0.72rem; color:#a1a1aa;">重點整理</span>
        </div>
        <div class="digest-list">
          ${digest
            .map(
              (d, idx) => `
            <a class="digest-item" href="./p/${escapeHtml(safeIdSlug(d.itemId || lead.id))}/" data-open-id="${escapeHtml(d.itemId || "")}">
              <span class="digest-num">0${idx + 1}</span>
              <div class="digest-text">
                <strong style="color:#fff;">[${escapeHtml(d.tag)}]</strong> ${escapeHtml(d.text)}
              </div>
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
            <a class="timeline-item" href="./p/${escapeHtml(safeIdSlug(t.id))}/" data-open-id="${escapeHtml(t.id)}">
              <span class="tl-time">${escapeHtml(formatTimeShortTw(t.publishedAt))}</span>
              ${isFreshHourly(t.publishedAt) ? `<span class="badge-new">NEW</span>` : ""}
              <span class="tl-title" style="flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(t.title)}</span>
            </a>
          `
            )
            .join("")}
        </div>
      </div>
    </div>
  `;
}

function buildCustomizedPrompt(basePrompt, roleVal, extraVal) {
  let out = String(basePrompt || "").trim();
  const role = (roleVal || "").trim();
  const extra = (extraVal || "").trim();
  if (role) {
    out = out.replace(/【[^】]*行業[^】]*】/g, role);
  }
  if (role || extra) {
    const parts = [];
    if (role) parts.push(`我的身分／行業：${role}`);
    if (extra) parts.push(`補充情境與目標：${extra}`);
    out = `${out}\n\n【個人化情境】${parts.join("；")}`;
  }
  return out;
}

function renderDailySpotlightHtml(items) {
  const leadFallback = items[0];
  const sp = feedData.dailySpotlight || (leadFallback
    ? {
        itemId: leadFallback.id,
        title: leadFallback.title,
        sourceName: leadFallback.sourceName,
        painPoint: leadFallback.taiwanUseCase || leadFallback.howItHelpsMe || leadFallback.oneLiner,
        steps: [
          `第 1 步（1 分鐘）：掌握用途 — ${leadFallback.oneLiner || ""}`,
          "第 2 步（1 分鐘）：填入你的行業並複製專屬指令",
          "第 3 步（1 分鐘）：貼進 ChatGPT / Claude / Gemini 直接產出成果"
        ],
        copyPrompt: leadFallback.copyPrompt || ""
      }
    : null);

  if (!sp) return "";
  const compiledPrompt = buildCustomizedPrompt(sp.copyPrompt, ui.customRole, "");

  return `
    <section id="secSpotlight" class="spotlight-card" aria-label="今天最該學的 1 個動作">
      <div class="spotlight-head">
        <div>
          <span class="tag-pill tag-hot">🎯 今天最該學的 1 個動作 · 3 分鐘直接做完</span>
          <h2 class="spotlight-title"><a href="./p/${escapeHtml(safeIdSlug(sp.itemId))}/" data-open-id="${escapeHtml(sp.itemId)}" style="color:inherit;">${escapeHtml(sp.title)}</a></h2>
          <p class="spotlight-pain">${escapeHtml(sp.painPoint || "")}</p>
        </div>
        <button class="btn btn-brand btn-sm" type="button" data-open-id="${escapeHtml(sp.itemId)}">看完整拆解 →</button>
      </div>
      <div class="spotlight-steps">
        ${toArray(sp.steps).map((st, idx) => `<div class="spotlight-step"><span class="step-num">0${idx + 1}</span><span>${escapeHtml(st)}</span></div>`).join("")}
      </div>
      ${
        sp.copyPrompt
          ? `<div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center; padding-top:4px;">
              <input id="spotlightRoleInput" class="customizer-input" style="flex:1; min-width:210px;" type="text" value="${escapeHtml(ui.customRole)}" placeholder="輸入你的職業（如：電商小編、人資、PM），立即客製化指令..." />
              <button id="spotlightCopyBtn" class="btn btn-dark btn-sm" type="button">${icon("copy", 13)} 複製今日實戰指令</button>
              <div id="spotlightCompiledPreview" class="hidden">${escapeHtml(compiledPrompt)}</div>
            </div>`
          : ""
      }
    </section>
  `;
}

function buildStudioPromptText() {
  const tpl = PROMPT_TEMPLATES.find((t) => t.id === ui.promptTplId) || PROMPT_TEMPLATES[0];
  if (!tpl) return "";
  const role = ui.customRole.trim() || tpl.rolePlaceholder;
  const goal = ui.customGoal.trim() || tpl.goalPlaceholder;
  const raw = ui.customRawInput.trim() || "（請在此貼上你的資料、文章或筆記內容）";
  return tpl.template.replace("{ROLE}", role).replace("{GOAL}", goal).replace("{INPUT}", raw);
}

function renderInteractiveStudioHtml() {
  const pkCats = ["全部", "寫文案企劃", "辦公提效", "生圖與剪片", "寫程式自動化", "副業與變現"];
  const visibleTools =
    ui.pkFilter === "全部"
      ? AI_TOOLS_PK
      : AI_TOOLS_PK.filter((t) => t.useCases.includes(ui.pkFilter));
  const curTpl = PROMPT_TEMPLATES.find((t) => t.id === ui.promptTplId) || PROMPT_TEMPLATES[0];

  return `
    <section id="secStudio" class="studio-card" aria-label="免登入互動工作台">
      <div class="section-head" style="flex-wrap:wrap; gap:10px;">
        <div>
          <h2 class="section-title">${icon("zap", 20)} 免登入 AI 實戰互動箱（工具 PK 速查 ＋ Prompt 填空產生器）</h2>
        </div>
        <div class="studio-tabs">
          <button type="button" data-studio-tab="pk" class="btn btn-sm ${ui.studioTab === "pk" ? "btn-dark" : "btn-outline"}">⚔️ AI 工具速查 PK 卡</button>
          <button type="button" data-studio-tab="prompt" class="btn btn-sm ${ui.studioTab === "prompt" ? "btn-dark" : "btn-outline"}">✍️ Prompt 變數填空器</button>
        </div>
      </div>

      ${
        ui.studioTab === "pk"
          ? `
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              ${pkCats
                .map(
                  (c) => `<button type="button" data-pk-filter="${escapeHtml(c)}" class="intent-pill ${ui.pkFilter === c ? "active" : ""}">${escapeHtml(c)}</button>`
                )
                .join("")}
            </div>
            <div class="pk-grid">
              ${visibleTools
                .map(
                  (t) => `
                <div class="pk-item">
                  <div class="pk-head">
                    <strong>${escapeHtml(t.name)}</strong>
                    <span class="tag-pill tag-use">${escapeHtml(t.zhQuality)}</span>
                  </div>
                  <div class="pk-row"><span>免費額度：</span>${escapeHtml(t.freeTier)}</div>
                  <div class="pk-row"><span>台灣適合：</span>${escapeHtml(t.bestForTw)}</div>
                  <div class="pk-row"><span>付費評估：</span>${escapeHtml(t.paidWorth)}</div>
                  <div class="pk-row" style="display:flex; justify-content:space-between; align-items:center; gap:8px; padding-top:4px;">
                    <span style="font-weight:500; color:var(--ink-3); font-size:0.78rem;">省錢替代：${escapeHtml(t.altFree)}</span>
                    <a class="btn btn-outline btn-sm" href="${safeUrl(t.officialUrl)}" target="_blank" rel="noopener noreferrer">試用 ↗</a>
                  </div>
                </div>
              `
                )
                .join("")}
            </div>
          `
          : `
            <div style="display:flex; flex-direction:column; gap:10px;">
              <div class="customizer-row">
                <select id="studioPromptTpl" class="customizer-input" aria-label="選擇職場模板">
                  ${PROMPT_TEMPLATES.map((t) => `<option value="${escapeHtml(t.id)}" ${t.id === curTpl.id ? "selected" : ""}>${escapeHtml(t.label)}</option>`).join("")}
                </select>
                <input id="studioRoleInput" class="customizer-input" type="text" value="${escapeHtml(ui.customRole)}" placeholder="你的職稱／產業（例：${escapeHtml(curTpl.rolePlaceholder)}）" />
              </div>
              <input id="studioGoalInput" class="customizer-input" type="text" value="${escapeHtml(ui.customGoal)}" placeholder="想達成的目標（例：${escapeHtml(curTpl.goalPlaceholder)}）" />
              <textarea id="studioRawInput" class="customizer-input" rows="3" placeholder="貼上你的筆記、新聞、報表欄位或任何要處理的內容...">${escapeHtml(ui.customRawInput)}</textarea>
              <div id="studioPromptPreview" class="customizer-preview">${escapeHtml(buildStudioPromptText())}</div>
              <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap;">
                <span style="font-size:0.78rem; color:var(--ink-3);">填好上方欄位會即時更新，複製後直接貼給 ChatGPT / Claude / Gemini 即可產出成品。</span>
                <button id="studioCopyBtn" class="btn btn-brand btn-sm" type="button">${icon("copy", 13)} 一鍵複製客製化指令</button>
              </div>
            </div>
          `
      }
    </section>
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

  if (ui.activeChannel === "all" && ui.activeUseCase === "全部用途" && !ui.searchQuery.trim() && !ui.showFullFeed) {
    const byPop = [...filtered].sort((a, b) => getUpvotes(b) - getUpvotes(a));
    const heroIds = new Set(byPop.slice(0, 3).map((i) => i.id));
    const top5 = byPop.filter((i) => !heroIds.has(i.id)).slice(0, 5);
    const shownIds = new Set([...heroIds, ...top5.map((i) => i.id)]);

    const pickDistinct = (pred, limit) => {
      const chosen = filtered.filter((i) => pred(i) && !shownIds.has(i.id)).slice(0, limit);
      for (const x of chosen) shownIds.add(x.id);
      return chosen;
    };

    const videos = pickDistinct((i) => i.type === "video", 3);
    const socials = pickDistinct((i) => i.type === "social", 4);
    const news = pickDistinct((i) => i.type === "news", 6);
    const toolsAndPapers = pickDistinct((i) => i.type === "tool" || i.type === "paper", 6);

    container.innerHTML = `
      ${renderDailySpotlightHtml(filtered)}
      ${renderInteractiveStudioHtml()}
      <section id="secTop5">
        <div class="section-head">
          <h2 class="section-title">${icon("flame", 20)} 今日熱門排行 Top 5（大家都在推）</h2>
          <button class="section-more" type="button" data-sort-popular="1">看完整熱度排行 →</button>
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
                      <span>· ${escapeHtml(formatTimeShortTw(item.publishedAt))}</span>
                      ${toArray(item.useCases).slice(0, 2).map((u) => `<span class="tag-pill tag-use">${escapeHtml(u)}</span>`).join("")}
                    </div>
                    <div class="rank-title"><a href="./p/${escapeHtml(safeIdSlug(item.id))}/" style="color:inherit;">${escapeHtml(item.title)}</a></div>
                    <div class="rank-desc">${escapeHtml(item.taiwanUseCase || item.howItHelpsMe || item.oneLiner)}</div>
                  </div>
                  <div class="rank-actions">
                    <button class="upvote-btn ${voted ? "voted" : ""}" type="button" data-upvote="${escapeHtml(item.id)}" aria-pressed="${voted ? "true" : "false"}">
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

      ${
        videos.length
          ? `<section id="secVideos">
              <div class="section-head">
                <h2 class="section-title">${icon("video", 20)} 精選 AI 影片（站內直接看＋重點摘要）</h2>
                <button class="section-more" type="button" data-channel-jump="video">看全部影片 →</button>
              </div>
              <div class="cards-grid-3">${videos.map(renderCard).join("")}</div>
            </section>`
          : ""
      }

      ${
        socials.length
          ? `<section id="secSocial">
              <div class="section-head">
                <h2 class="section-title">${icon("social", 20)} 社群熱門貼文與討論（Hacker News / Lobste.rs / DEV）</h2>
                <button class="section-more" type="button" data-channel-jump="social">看全部討論 →</button>
              </div>
              <div class="cards-grid-2">${socials.map(renderCard).join("")}</div>
            </section>`
          : ""
      }

      ${
        news.length
          ? `<section id="secNews">
              <div class="section-head">
                <h2 class="section-title">${icon("news", 20)} 全球與台灣 AI 科技新聞</h2>
                <button class="section-more" type="button" data-channel-jump="news">看全部新聞 →</button>
              </div>
              <div class="cards-grid-3">${news.map(renderCard).join("")}</div>
            </section>`
          : ""
      }

      ${
        toolsAndPapers.length
          ? `<section id="secTools">
              <div class="section-head">
                <h2 class="section-title">${icon("tool", 20)} 實用 AI 工具、開源專案與前沿論文</h2>
                <button class="section-more" type="button" data-channel-jump="tool">看全部工具 →</button>
              </div>
              <div class="cards-grid-3">${toolsAndPapers.map(renderCard).join("")}</div>
            </section>`
          : ""
      }
    `;
    return;
  }

  const titleLabel =
    ui.activeChannel === "saved"
      ? "我的收藏待試用清單"
      : `${CHANNELS.find((c) => c.id === ui.activeChannel)?.label || "探索"} · ${ui.activeUseCase}`;

  container.innerHTML = `
    <section>
      <div class="section-head">
        <h1 class="section-title">${escapeHtml(titleLabel)}（共 ${filtered.length} 則）</h1>
      </div>
      <div class="cards-grid-3">${filtered.map(renderCard).join("")}</div>
    </section>
  `;
}

function renderAll({ updateOpenReader = false } = {}) {
  const filtered = getFilteredItems();
  renderHeader();
  renderHero(filtered);
  renderPortalBody(filtered);
  if (ui.openItemId) {
    if (updateOpenReader) {
      renderReader(ui.openItemId);
    } else {
      updateReaderActionStates(ui.openItemId);
    }
  }
}

// ---------- Reader Modal & Community Interactions ----------
function openReader(id, { syncHash = true } = {}) {
  const item = (feedData.items || []).find((i) => i.id === id);
  if (!item) return;
  ui.lastFocusedEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  ui.openItemId = id;
  trackEvent("open_article", { item_id: item.id, source: item.sourceName, type: item.type });
  renderReader(id);
  const overlay = $("#readerOverlay");
  overlay.classList.remove("hidden");
  overlay.setAttribute("aria-hidden", "false");
  if (syncHash) {
    const targetHash = `#item=${safeIdSlug(id)}`;
    if (window.location.hash !== targetHash) {
      history.pushState({ openItemId: id }, "", targetHash);
    }
  }
  $("#readerCloseBtn")?.focus();
}

function closeReader({ syncHash = true } = {}) {
  if (!ui.openItemId && $("#readerOverlay")?.classList.contains("hidden")) return;
  ui.openItemId = null;
  const overlay = $("#readerOverlay");
  overlay.classList.add("hidden");
  overlay.setAttribute("aria-hidden", "true");
  // Clear readerBody to stop any playing YouTube iframe audio immediately
  const body = $("#readerBody");
  if (body) body.innerHTML = "";
  if (syncHash && window.location.hash.startsWith("#item=")) {
    history.replaceState(null, "", window.location.pathname + window.location.search);
  }
  ui.lastFocusedEl?.focus?.();
  ui.lastFocusedEl = null;
}

function renderReaderCommentsHtml(id) {
  const comments = community.comments?.[id] || [];
  return `
    <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
      <strong style="font-size:0.94rem;">💬 讀者心得與討論（${comments.length}）</strong>
      <span style="font-size:0.78rem; color:var(--ink-3);">目前身分：${escapeHtml(
        ui.supabase ? (ui.supaUser?.email?.split("@")[0] || "未登入（點右方登入）") : (community.nickname || "AI 探索者")
      )}</span>
    </div>
    <form id="commentForm" class="comment-form">
      <input id="commentInput" type="text" maxlength="800" placeholder="分享你的試用心得、替代工具或實戰 Prompt..." required />
      <button class="btn btn-brand btn-sm" type="submit">${icon("send", 13)} 送出</button>
    </form>
    <div id="commentList" style="display:flex; flex-direction:column; gap:8px;">
      ${
        comments.length
          ? comments
              .map((c) => {
                const canDel = !ui.supabase || (ui.supaUser && c.userId === ui.supaUser.id);
                return `
                  <div class="comment-item">
                    <div class="comment-meta" style="display:flex; justify-content:space-between; gap:8px;">
                      <span>${escapeHtml(c.author)} · ${escapeHtml(formatDateTw(c.createdAt))}</span>
                      ${canDel ? `<button class="btn btn-ghost btn-sm" type="button" data-delete-comment="${escapeHtml(String(c.id))}" style="padding:0 6px; font-size:0.72rem;">刪除</button>` : ""}
                    </div>
                    <div>${escapeHtml(c.body)}</div>
                  </div>
                `;
              })
              .join("")
          : `<div style="font-size:0.84rem; color:var(--ink-3);">目前還沒有討論，歡迎成為第一位分享實戰心得的讀者！</div>`
      }
    </div>
  `;
}

function updateReaderActionStates(id) {
  const item = (feedData.items || []).find((i) => i.id === id);
  if (!item) return;
  const saved = community.bookmarks.includes(id);
  const voted = community.upvotedIds.includes(id);
  const bmBtn = $("#readerBookmarkBtn");
  if (bmBtn) {
    bmBtn.innerHTML = `${icon(saved ? "bookmarkFill" : "bookmark", 14)} <span>${saved ? "已收藏" : "收藏"}</span>`;
    bmBtn.setAttribute("aria-pressed", saved ? "true" : "false");
  }
  const upBtn = $("#readerUpvoteBtn");
  if (upBtn) {
    upBtn.classList.toggle("voted", voted);
    upBtn.setAttribute("aria-pressed", voted ? "true" : "false");
    upBtn.innerHTML = `${icon("arrowUp", 14)} <span>推 ${getUpvotes(item)}</span>`;
  }
  const comBox = $("#readerCommunityBox");
  if (comBox) {
    comBox.innerHTML = renderReaderCommentsHtml(id);
    bindCommentForm(id);
  }
}

function bindCommentForm(id) {
  const form = $("#commentForm");
  if (!form) return;
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = $("#commentInput");
    const text = input?.value.trim();
    if (!text) return;
    await addComment(id, text);
  });
}

function renderReader(id) {
  const item = (feedData.items || []).find((i) => i.id === id);
  if (!item) return;

  const tm = TYPE_META[item.type] || TYPE_META.news;
  const saved = community.bookmarks.includes(id);
  const voted = community.upvotedIds.includes(id);
  const cred = getCredibilityMeta(item);

  $("#readerHeadBadges").innerHTML = `
    <span class="tag-pill ${tm.cls}">${tm.label}</span>
    <span class="tag-pill ${cred.cls}" title="${escapeHtml(cred.note || cred.label)}">${escapeHtml(cred.label)}</span>
    <span>來源：${escapeHtml(item.sourceName)}</span>
    <span>· ${escapeHtml(formatDateTw(item.publishedAt))}</span>
  `;

  $("#readerBookmarkBtn").innerHTML = `${icon(saved ? "bookmarkFill" : "bookmark", 14)} <span>${saved ? "已收藏" : "收藏"}</span>`;
  $("#readerBookmarkBtn").setAttribute("aria-pressed", saved ? "true" : "false");

  const mediaBlock =
    item.type === "video" && isValidYouTubeId(item.videoId)
      ? `<div class="video-embed"><iframe src="https://www.youtube.com/embed/${escapeHtml(item.videoId)}" title="${escapeHtml(item.title)}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin" loading="lazy" allowfullscreen></iframe></div>`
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
        ? `<div class="editorial-take-box">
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
                .map((c) => `<a href="${safeUrl(c.url)}" target="_blank" rel="noopener noreferrer" style="margin-right:8px; text-decoration:underline; color:var(--brand);">${escapeHtml(c.name)}</a>`)
                .join("")}</div>`
            : ""
        }
      </div>
    </div>

    ${
      item.copyPrompt
        ? `<div class="prompt-box">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
              <strong style="font-size:0.86rem;">📋 Prompt 變數客製化與一鍵複製</strong>
              <button class="btn btn-outline btn-sm" id="copyPromptBtn" type="button">${icon("copy", 13)} 複製客製化指令</button>
            </div>
            <div class="customizer-row" style="margin:6px 0;">
              <input id="readerVarRole" class="customizer-input" style="background:#27272a; color:#fff; border-color:#3f3f46;" type="text" placeholder="你的職業/行業（選填，例：人資、電商）" />
              <input id="readerVarExtra" class="customizer-input" style="background:#27272a; color:#fff; border-color:#3f3f46;" type="text" placeholder="想套用的對象或限制（選填）" />
            </div>
            <div class="prompt-code" id="promptCodeText">${escapeHtml(item.copyPrompt)}</div>
          </div>`
        : ""
    }

    <div style="display:flex; justify-content:space-between; gap:10px; flex-wrap:wrap; align-items:center; padding-top:8px; border-top:1px solid var(--border);">
      <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
        <button id="readerUpvoteBtn" class="upvote-inline ${voted ? "voted" : ""}" type="button" data-upvote="${escapeHtml(item.id)}" aria-pressed="${voted ? "true" : "false"}">
          ${icon("arrowUp", 14)} <span>推 ${getUpvotes(item)}</span>
        </button>
        <button class="btn btn-outline btn-sm" id="readerPrevBtn" type="button">← 上一則</button>
        <button class="btn btn-outline btn-sm" id="readerNextBtn" type="button">下一則 →</button>
        <a class="btn btn-outline btn-sm" href="./p/${escapeHtml(safeIdSlug(item.id))}/" data-direct-link="1">獨立頁面 ↗</a>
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

    <div id="readerCommunityBox" class="community-box">
      ${renderReaderCommentsHtml(id)}
    </div>
  `;

  if ($("#copyPromptBtn")) {
    const updateReaderPromptPreview = () => {
      const codeEl = $("#promptCodeText");
      if (!codeEl) return;
      codeEl.textContent = buildCustomizedPrompt(
        item.copyPrompt,
        $("#readerVarRole")?.value || "",
        $("#readerVarExtra")?.value || ""
      );
    };
    $("#readerVarRole")?.addEventListener("input", updateReaderPromptPreview);
    $("#readerVarExtra")?.addEventListener("input", updateReaderPromptPreview);
    $("#copyPromptBtn").addEventListener("click", async () => {
      const finalPrompt = buildCustomizedPrompt(
        item.copyPrompt,
        $("#readerVarRole")?.value || "",
        $("#readerVarExtra")?.value || ""
      );
      trackEvent("copy_prompt", { item_id: item.id, source: item.sourceName });
      const ok = await copyTextSafe(finalPrompt);
      showToast(ok ? "已複製客製化 Prompt！可直接貼到 AI 試用" : "瀏覽器限制剪貼簿權限，請手動選取複製");
    });
  }

  $("#readerPrevBtn").addEventListener("click", () => stepReader(-1));
  $("#readerNextBtn").addEventListener("click", () => stepReader(1));
  bindCommentForm(id);
}

function stepReader(delta) {
  const list = getFilteredItems();
  if (!list.length) return;
  const idx = list.findIndex((i) => i.id === ui.openItemId);
  const nextIdx = idx < 0 ? 0 : (idx + delta + list.length) % list.length;
  openReader(list[nextIdx].id);
}

async function toggleUpvote(id) {
  const lockKey = `up:${id}`;
  if (pendingActions.has(lockKey)) return;
  pendingActions.add(lockKey);
  try {
    if (ui.supabase) {
      if (!ui.supaUser) {
        showToast("請先登入會員即可參與雲端投票！");
        openAuthModal();
        return;
      }
      const already = community.upvotedIds.includes(id);
      const { error } = already
        ? await ui.supabase.from("item_upvotes").delete().eq("item_id", id).eq("user_id", ui.supaUser.id)
        : await ui.supabase.from("item_upvotes").insert({ item_id: id, user_id: ui.supaUser.id });
      if (error) {
        showToast(`投票失敗：${error.message}`);
        return;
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
  } finally {
    pendingActions.delete(lockKey);
  }
}

async function toggleBookmark(id) {
  const lockKey = `bm:${id}`;
  if (pendingActions.has(lockKey)) return;
  pendingActions.add(lockKey);
  try {
    if (ui.supabase && ui.supaUser) {
      const already = community.bookmarks.includes(id);
      const { error } = already
        ? await ui.supabase.from("user_bookmarks").delete().eq("item_id", id).eq("user_id", ui.supaUser.id)
        : await ui.supabase.from("user_bookmarks").insert({ item_id: id, user_id: ui.supaUser.id });
      if (error) {
        showToast(`收藏更新失敗：${error.message}`);
        return;
      }
      if (already) {
        community.bookmarks = community.bookmarks.filter((b) => b !== id);
        showToast("已移除收藏");
      } else {
        community.bookmarks.push(id);
        showToast("★ 已加入收藏清單");
      }
      await saveCommunityLocal();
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
  } finally {
    pendingActions.delete(lockKey);
  }
}

async function addComment(id, text) {
  const lockKey = `cmt:${id}`;
  if (pendingActions.has(lockKey)) return;
  pendingActions.add(lockKey);
  try {
    if (ui.supabase) {
      if (!ui.supaUser) {
        showToast("請先登入會員即可發表公開留言！");
        openAuthModal();
        return;
      }
      const authorName = (community.nickname && community.nickname !== "AI 探索者"
        ? community.nickname
        : ui.supaUser.email?.split("@")[0] || "會員"
      ).slice(0, 40);
      const { error } = await ui.supabase.from("item_comments").insert({
        item_id: id,
        user_id: ui.supaUser.id,
        author_name: authorName,
        body: text
      });
      if (error) {
        showToast(`留言送出失敗：${error.message}`);
        return;
      }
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
  } finally {
    pendingActions.delete(lockKey);
  }
}

async function deleteComment(itemId, commentId) {
  if (ui.supabase) {
    if (!ui.supaUser) return;
    const { error } = await ui.supabase
      .from("item_comments")
      .delete()
      .eq("id", commentId)
      .eq("user_id", ui.supaUser.id);
    if (error) {
      showToast(`刪除失敗：${error.message}`);
      return;
    }
    await syncSupabaseCommunity();
  } else {
    community.comments[itemId] = (community.comments[itemId] || []).filter(
      (c) => String(c.id) !== String(commentId)
    );
    await saveCommunityLocal();
  }
  showToast("已刪除留言");
  renderAll();
}

// ---------- Auth / Nickname Modal ----------
function openAuthModal() {
  const body = $("#authModalBody");
  const overlay = $("#authOverlay");
  if (!body || !overlay) return;

  if (ui.supabase) {
    if (ui.supaUser) {
      body.innerHTML = `
        <p style="margin:0;">目前登入帳號：<strong>${escapeHtml(ui.supaUser.email)}</strong></p>
        <div class="form-group">
          <label for="nickInput">留言顯示暱稱</label>
          <input id="nickInput" class="form-input" type="text" value="${escapeHtml(community.nickname)}" maxlength="24" />
        </div>
        <div style="display:flex; justify-content:space-between; gap:10px; flex-wrap:wrap;">
          <button id="supaLogoutBtn" class="btn btn-outline" type="button">登出帳號</button>
          <button id="saveNickBtn" class="btn btn-brand" type="button">儲存暱稱</button>
        </div>
      `;
      $("#supaLogoutBtn").addEventListener("click", async () => {
        await ui.supabase.auth.signOut();
        ui.supaUser = null;
        await syncSupabaseCommunity();
        closeAuthModal();
        renderAll();
        showToast("已登出");
      });
      $("#saveNickBtn").addEventListener("click", async () => {
        community.nickname = $("#nickInput").value.trim() || "AI 探索者";
        await saveCommunityLocal();
        closeAuthModal();
        renderAll();
        showToast(`已切換暱稱為：${community.nickname}`);
      });
    } else {
      body.innerHTML = `
        <div class="form-group">
          <label for="supaEmail">Email</label>
          <input id="supaEmail" class="form-input" type="email" placeholder="you@example.com" />
        </div>
        <div class="form-group">
          <label for="supaPass">密碼（至少 6 碼）</label>
          <input id="supaPass" class="form-input" type="password" />
        </div>
        <div style="display:flex; gap:10px;">
          <button id="supaLoginBtn" class="btn btn-brand" type="button">登入</button>
          <button id="supaSignupBtn" class="btn btn-outline" type="button">註冊新帳號</button>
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
        目前為即時互動體驗模式，設定顯示暱稱後即可在本機按讚投票、收藏與留言討論。（若需跨裝置多人同步，請參考 <code>DEPLOY_GUIDE.md</code> 免費連接 Supabase）
      </p>
      <div class="form-group">
        <label for="nickInput">我的討論暱稱</label>
        <input id="nickInput" class="form-input" type="text" value="${escapeHtml(community.nickname)}" maxlength="24" />
      </div>
      <div style="display:flex; justify-content:flex-end;">
        <button id="saveNickBtn" class="btn btn-brand" type="button">儲存暱稱</button>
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

  overlay.classList.remove("hidden");
  overlay.setAttribute("aria-hidden", "false");
  $("#authCloseBtn")?.focus();
}

function closeAuthModal() {
  const overlay = $("#authOverlay");
  if (!overlay) return;
  overlay.classList.add("hidden");
  overlay.setAttribute("aria-hidden", "true");
}

function resetAllFilters() {
  ui.activeChannel = "all";
  ui.activeUseCase = "全部用途";
  ui.searchQuery = "";
  ui.showFullFeed = false;
  if ($("#searchInput")) $("#searchInput").value = "";
  renderAll();
}

function setNewsletterStatus(msg, kind = "") {
  const el = $("#newsletterStatus");
  if (!el) return;
  if (!msg) {
    el.textContent = "";
    el.className = "newsletter-status hidden";
    return;
  }
  el.textContent = msg;
  el.className = `newsletter-status ${kind ? `is-${kind}` : ""}`.trim();
}

// ---------- Mobile Drawer, Quick Jumps & 3D Cover Controls ----------
function renderMobileDrawer() {
  const body = $("#mobileDrawerBody");
  if (!body) return;
  const items = feedData.items || [];
  const pendingEn = items.filter((i) => !isZhReady(i)).length;
  const savedCount = community.bookmarks.length;

  body.innerHTML = `
    <div>
      <div class="drawer-sec-title">01 · 一鍵直達今日重點</div>
      <div class="drawer-jump-grid">
        <button type="button" class="drawer-jump-card" data-jump="#secSpotlight">
          <span>🎯 今日必學 1 招</span>
          <small>3 分鐘直接上手實作</small>
        </button>
        <button type="button" class="drawer-jump-card" data-jump="#secDigest">
          <span>⚡ 60 秒今日速讀</span>
          <small>掌握 4 大頭條精華</small>
        </button>
        <button type="button" class="drawer-jump-card" data-jump="#secStudio" data-studio-jump="pk">
          <span>⚔️ AI 工具 PK 卡</span>
          <small>7 款工具免費與中文實測</small>
        </button>
        <button type="button" class="drawer-jump-card" data-jump="#secStudio" data-studio-jump="prompt">
          <span>✍️ Prompt 填空器</span>
          <small>職場 4 套指令一鍵產生</small>
        </button>
        <button type="button" class="drawer-jump-card" data-jump="#secTop5">
          <span>🔥 熱門排行 Top 5</span>
          <small>今日社群討論度最高</small>
        </button>
        <button type="button" class="drawer-jump-card" data-jump="#newsletter">
          <span>💌 免費訂閱電子報</span>
          <small>每週精選 5 工具寄到信箱</small>
        </button>
      </div>
    </div>

    <div>
      <div class="drawer-sec-title">02 · 切換內容頻道</div>
      <div class="drawer-channel-list">
        ${CHANNELS.map(
          (c) => `<button type="button" class="drawer-channel-btn ${ui.activeChannel === c.id ? "active" : ""}" data-drawer-channel="${escapeHtml(c.id)}">${escapeHtml(c.label)}</button>`
        ).join("")}
        <button type="button" class="drawer-channel-btn ${ui.activeChannel === "saved" ? "active" : ""}" data-drawer-channel="saved">我的收藏 (${savedCount})</button>
      </div>
    </div>

    <div>
      <div class="drawer-sec-title">03 · 閱讀模式與快速設定</div>
      <div class="drawer-channel-list">
        <button type="button" id="drawerZhToggle" class="drawer-channel-btn ${ui.zhOnlyMode ? "active" : ""}">
          ${ui.zhOnlyMode ? `全繁中導讀 ✓（隱藏 ${pendingEn} 則純英）` : `含待翻譯英文 (${pendingEn})`}
        </button>
        <button type="button" id="drawerCoverToggle" class="drawer-channel-btn">
          ${$("#hero3dCover")?.classList.contains("is-collapsed") ? "展開 3D 互動封面" : "收合 3D 互動封面"}
        </button>
      </div>
    </div>
  `;
}

function openMobileDrawer() {
  renderMobileDrawer();
  const drawer = $("#mobileDrawer");
  if (!drawer) return;
  drawer.classList.remove("hidden");
  drawer.setAttribute("aria-hidden", "false");
  $("#mobileMenuOpenBtn")?.setAttribute("aria-expanded", "true");
  document.body.style.overflow = "hidden";
  $("#mobileDrawerCloseBtn")?.focus();
}

function closeMobileDrawer() {
  const drawer = $("#mobileDrawer");
  if (!drawer || drawer.classList.contains("hidden")) return;
  drawer.classList.add("hidden");
  drawer.setAttribute("aria-hidden", "true");
  $("#mobileMenuOpenBtn")?.setAttribute("aria-expanded", "false");
  document.body.style.overflow = "";
}

function jumpToSection(selector, studioTab = "") {
  closeMobileDrawer();
  let needRender = false;
  if (ui.activeChannel !== "all" || ui.activeUseCase !== "全部用途" || ui.searchQuery.trim() || ui.showFullFeed) {
    ui.activeChannel = "all";
    ui.activeUseCase = "全部用途";
    ui.searchQuery = "";
    ui.showFullFeed = false;
    if ($("#searchInput")) $("#searchInput").value = "";
    needRender = true;
  }
  if (studioTab && ui.studioTab !== studioTab) {
    ui.studioTab = studioTab;
    needRender = true;
  }
  if (needRender) renderAll();
  requestAnimationFrame(() => {
    const target = document.querySelector(selector);
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  });
}

function syncCoverCollapsedState(collapsed) {
  const stage = $("#hero3dCover");
  const btn = $("#cover3dToggleBtn");
  if (!stage) return;
  stage.classList.toggle("is-collapsed", collapsed);
  if (btn) btn.textContent = collapsed ? "展開 3D 封面 ▾" : "收合封面 ▴";
}

function bindCoverAndMobileEvents() {
  try {
    const savedCollapsed = localStorage.getItem("ai_pulse_cover_collapsed_v1") === "1";
    syncCoverCollapsedState(savedCollapsed);
  } catch {}

  $("#cover3dToggleBtn")?.addEventListener("click", (e) => {
    e.stopPropagation();
    const stage = $("#hero3dCover");
    const next = !stage?.classList.contains("is-collapsed");
    syncCoverCollapsedState(next);
    try {
      localStorage.setItem("ai_pulse_cover_collapsed_v1", next ? "1" : "0");
    } catch {}
  });

  $("#mobileSearchBtn")?.addEventListener("click", () => {
    const header = $(".site-header");
    const open = header?.classList.toggle("is-search-open");
    $("#mobileSearchBtn")?.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) $("#searchInput")?.focus();
  });

  $("#mobileMenuOpenBtn")?.addEventListener("click", openMobileDrawer);
  $("#mobileDrawerCloseBtn")?.addEventListener("click", closeMobileDrawer);

  $("#scrollTopBtn")?.addEventListener("click", () => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
}

// ---------- Event Binding ----------
function bindEvents() {
  $("#brandHomeBtn")?.addEventListener("click", (e) => {
    e.preventDefault();
    resetAllFilters();
  });

  $("#clearFiltersBtn")?.addEventListener("click", resetAllFilters);

  $("#channelNav")?.addEventListener("click", (e) => {
    const btn = e.target.closest(".channel-tab[data-channel]");
    if (!btn) return;
    ui.activeChannel = btn.dataset.channel;
    ui.showFullFeed = false;
    window.scrollTo({ top: 0, behavior: "smooth" });
    renderAll();
  });

  $("#savedTabBtn")?.addEventListener("click", () => {
    ui.activeChannel = ui.activeChannel === "saved" ? "all" : "saved";
    ui.showFullFeed = false;
    window.scrollTo({ top: 0, behavior: "smooth" });
    renderAll();
  });

  $("#authModalBtn")?.addEventListener("click", openAuthModal);
  $("#authCloseBtn")?.addEventListener("click", closeAuthModal);
  $("#authOverlay")?.addEventListener("click", (e) => {
    if (e.target === $("#authOverlay")) closeAuthModal();
  });

  $("#intentPills")?.addEventListener("click", (e) => {
    const btn = e.target.closest(".intent-pill[data-usecase]");
    if (!btn) return;
    ui.activeUseCase = btn.dataset.usecase;
    ui.showFullFeed = false;
    renderAll();
  });

  $("#sortSelect")?.addEventListener("change", (e) => {
    ui.sortBy = e.target.value;
    renderAll();
  });

  $("#zhFilterToggle")?.addEventListener("click", () => {
    ui.zhOnlyMode = !ui.zhOnlyMode;
    renderAll();
  });

  document.addEventListener("input", (e) => {
    const t = e.target;
    if (!(t instanceof HTMLElement)) return;
    if (t.id === "spotlightRoleInput") {
      ui.customRole = t.value;
      const roleSync = $("#studioRoleInput");
      if (roleSync && roleSync !== t) roleSync.value = ui.customRole;
      return;
    }
    if (t.id === "studioRoleInput" || t.id === "studioGoalInput" || t.id === "studioRawInput") {
      if (t.id === "studioRoleInput") ui.customRole = t.value;
      if (t.id === "studioGoalInput") ui.customGoal = t.value;
      if (t.id === "studioRawInput") ui.customRawInput = t.value;
      const preview = $("#studioPromptPreview");
      if (preview) preview.textContent = buildStudioPromptText();
    }
  });

  document.addEventListener("change", (e) => {
    const t = e.target;
    if (t instanceof HTMLSelectElement && t.id === "studioPromptTpl") {
      ui.promptTplId = t.value;
      renderAll();
    }
  });

  let searchTimer;
  const searchInput = $("#searchInput");
  if (searchInput) {
    searchInput.addEventListener("compositionstart", () => {
      ui.isComposing = true;
    });
    searchInput.addEventListener("compositionend", (e) => {
      ui.isComposing = false;
      ui.searchQuery = e.target.value;
      clearTimeout(searchTimer);
      renderAll();
    });
    searchInput.addEventListener("input", (e) => {
      if (ui.isComposing) return;
      clearTimeout(searchTimer);
      const val = e.target.value;
      searchTimer = setTimeout(() => {
        ui.searchQuery = val;
        renderAll();
      }, 150);
    });
  }

  if ($("#newsletterForm")) {
    $("#newsletterForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const emailInput = $("#newsletterEmail");
      const submitBtn = $("#newsletterSubmitBtn");
      const rawEmail = emailInput?.value.trim().toLowerCase() || "";
      const topic = $("#newsletterTopic")?.value || "全部精選";

      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(rawEmail)) {
        setNewsletterStatus("請輸入有效的 Email 格式（例如 name@example.com）", "error");
        emailInput?.focus();
        return;
      }

      if (submitBtn) submitBtn.disabled = true;
      setNewsletterStatus("處理中...");

      try {
        const actionUrl = safeUrl(PORTAL_CONFIG.newsletterActionUrl);
        if (PORTAL_CONFIG.newsletterActionUrl && actionUrl !== "#") {
          const form = document.createElement("form");
          form.method = "POST";
          form.action = actionUrl;
          form.target = "_blank";
          form.style.display = "none";
          const emailField = document.createElement("input");
          emailField.type = "hidden";
          emailField.name = "email";
          emailField.value = rawEmail;
          const topicField = document.createElement("input");
          topicField.type = "hidden";
          topicField.name = "topic";
          topicField.value = topic;
          form.append(emailField, topicField);
          document.body.appendChild(form);
          form.submit();
          document.body.removeChild(form);

          trackEvent("newsletter_signup", { topic, mode: "external" });
          setNewsletterStatus("已開啟電子報訂閱頁面，請完成確認！", "success");
          showToast("已為你開啟電子報訂閱確認頁面！");
          if (emailInput) emailInput.value = "";
        } else if (ui.supabase) {
          const { error } = await ui.supabase
            .from("newsletter_subscribers")
            .insert({ email: rawEmail, topic_preference: topic, source_page: window.location.pathname });
          if (error && error.code !== "23505") {
            setNewsletterStatus(`訂閱暫時無法送出：${error.message}`, "error");
            showToast(`訂閱暫時無法寫入：${error.message}`);
            return;
          }
          // Generic confirmation prevents leaking whether an email was previously subscribed
          trackEvent("newsletter_signup", { topic, mode: "supabase" });
          setNewsletterStatus(`已收到訂閱設定（主題：${topic}），感謝加入！`, "success");
          showToast(`訂閱設定已送出（${topic}）`);
          if (emailInput) emailInput.value = "";
        } else {
          try {
            const list = JSON.parse(localStorage.getItem(STORAGE_NEWSLETTER_LIST) || "[]");
            const arr = Array.isArray(list) ? list : [];
            const filtered = arr.filter((x) => x.email !== rawEmail);
            filtered.push({ email: rawEmail, topic, savedAt: new Date().toISOString() });
            localStorage.setItem(STORAGE_NEWSLETTER_LIST, JSON.stringify(filtered));
          } catch {}
          setNewsletterStatus(`已於本機暫存（${rawEmail} · ${topic}）；尚未接上正式寄信服務。`);
          showToast(`已暫存於此裝置（${rawEmail} · ${topic}）`);
          if (emailInput) emailInput.value = "";
        }
      } catch (err) {
        setNewsletterStatus(`送出失敗：${err.message || "請稍後再試"}`, "error");
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });
  }

  $("#footerRssLink")?.addEventListener("click", async (e) => {
    e.preventDefault();
    const rssUrl = new URL("./rss.xml", window.location.href).href;
    const ok = await copyTextSafe(rssUrl);
    showToast(ok ? "已複製 RSS 訂閱網址！可貼至 Feedly 或 Folo 等閱讀器" : `RSS 網址：${rssUrl}`);
  });

  $("#readerCloseBtn")?.addEventListener("click", () => closeReader());
  $("#readerOverlay")?.addEventListener("click", (e) => {
    if (e.target === $("#readerOverlay")) closeReader();
  });

  $("#readerBookmarkBtn")?.addEventListener("click", () => {
    if (ui.openItemId) toggleBookmark(ui.openItemId);
  });

  $("#readerShareBtn")?.addEventListener("click", async () => {
    const item = (feedData.items || []).find((i) => i.id === ui.openItemId);
    if (!item) return;
    const permaUrl = new URL(`./p/${safeIdSlug(item.id)}/`, window.location.href).href;
    const ok = await copyTextSafe(`${item.title}\n${permaUrl}`);
    showToast(ok ? "已複製文章標題與站內連結，快分享給朋友！" : "複製失敗，請手動複製網址");
  });

  // Safe image fallback listener without inline HTML onerror handlers
  document.addEventListener(
    "error",
    (e) => {
      const img = e.target;
      if (!(img instanceof HTMLImageElement) || !img.classList.contains("js-media-img")) return;
      const item = (feedData.items || []).find((i) => i.id === img.dataset.fallbackId);
      if (item) {
        img.outerHTML = buildEditorialCover(item);
      }
    },
    true
  );

  document.addEventListener("click", async (e) => {
    const stTab = e.target.closest("[data-studio-tab]");
    if (stTab) {
      ui.studioTab = stTab.dataset.studioTab;
      renderAll();
      return;
    }

    const pkBtn = e.target.closest("[data-pk-filter]");
    if (pkBtn) {
      ui.pkFilter = pkBtn.dataset.pkFilter;
      renderAll();
      return;
    }

    if (e.target.closest("#spotlightCopyBtn")) {
      const sp = feedData.dailySpotlight || (feedData.items || [])[0];
      const finalPrompt = buildCustomizedPrompt(sp?.copyPrompt || "", ui.customRole, "");
      trackEvent("copy_prompt", { item_id: sp?.itemId || sp?.id || "spotlight", source: "daily_spotlight" });
      const ok = await copyTextSafe(finalPrompt);
      showToast(ok ? "已複製今日實戰指令！直接貼給 AI 即可執行" : "複製失敗，請手動複製");
      return;
    }

    if (e.target.closest("#studioCopyBtn")) {
      const text = buildStudioPromptText();
      trackEvent("copy_prompt", { item_id: ui.promptTplId, source: "prompt_studio" });
      const ok = await copyTextSafe(text);
      showToast(ok ? "已複製客製化 Prompt！直接貼給 AI 即可產出" : "複製失敗，請手動複製");
      return;
    }

    const jumpEl = e.target.closest("[data-jump]");
    if (jumpEl) {
      e.preventDefault();
      jumpToSection(jumpEl.dataset.jump, jumpEl.dataset.studioJump || "");
      return;
    }

    const drawerCh = e.target.closest("[data-drawer-channel]");
    if (drawerCh) {
      ui.activeChannel = drawerCh.dataset.drawerChannel;
      ui.showFullFeed = false;
      closeMobileDrawer();
      renderAll();
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    if (e.target.closest("#drawerZhToggle")) {
      ui.zhOnlyMode = !ui.zhOnlyMode;
      renderAll();
      renderMobileDrawer();
      return;
    }

    if (e.target.closest("#drawerCoverToggle")) {
      const stage = $("#hero3dCover");
      const next = !stage?.classList.contains("is-collapsed");
      syncCoverCollapsedState(next);
      try {
        localStorage.setItem("ai_pulse_cover_collapsed_v1", next ? "1" : "0");
      } catch {}
      renderMobileDrawer();
      return;
    }

    if (e.target.closest("#cover3dToggleBtn")) return;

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

    const delCmt = e.target.closest("[data-delete-comment]");
    if (delCmt && ui.openItemId) {
      e.stopPropagation();
      await deleteComment(ui.openItemId, delCmt.dataset.deleteComment);
      return;
    }

    const chJump = e.target.closest("[data-channel-jump]");
    if (chJump) {
      ui.activeChannel = chJump.dataset.channelJump;
      ui.showFullFeed = false;
      window.scrollTo({ top: 0, behavior: "smooth" });
      renderAll();
      return;
    }

    const sortPop = e.target.closest("[data-sort-popular]");
    if (sortPop) {
      ui.sortBy = "popular";
      if ($("#sortSelect")) $("#sortSelect").value = "popular";
      ui.activeChannel = "all";
      ui.activeUseCase = "全部用途";
      ui.showFullFeed = true;
      window.scrollTo({ top: 0, behavior: "smooth" });
      renderAll();
      return;
    }

    if (e.target.closest("[data-direct-link]")) return;

    const openEl = e.target.closest("[data-open-id]");
    if (openEl) {
      const anchor = e.target.closest("a");
      if (anchor) {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
      }
      if (openEl.dataset.openId) openReader(openEl.dataset.openId);
    }
  });

  window.addEventListener("popstate", () => {
    if (window.location.hash.startsWith("#item=")) {
      const slug = window.location.hash.slice(6);
      const match = (feedData.items || []).find((i) => safeIdSlug(i.id) === slug);
      if (match) {
        openReader(match.id, { syncHash: false });
        return;
      }
    }
    closeReader({ syncHash: false });
  });

  window.addEventListener("keydown", (e) => {
    if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) return;
    if (e.key === "Escape") {
      if (!$("#mobileDrawer")?.classList.contains("hidden")) {
        closeMobileDrawer();
      } else if (!$("#authOverlay")?.classList.contains("hidden")) {
        closeAuthModal();
      } else {
        closeReader();
      }
    } else if (ui.openItemId) {
      if (e.key.toLowerCase() === "j") stepReader(1);
      if (e.key.toLowerCase() === "k") stepReader(-1);
    }
  });
}

async function init() {
  hydrateIcons();
  bindEvents();
  bindCoverAndMobileEvents();
  initCover3D($("#cover3dCanvas"), $("#hero3dCover"));
  startCountdown();
  renderHeader();

  const [, feedRes] = await Promise.allSettled([initBackendConnections(), loadFeed()]);
  if (feedRes.status === "rejected") {
    const body = $("#portalBody");
    if (body) {
      body.innerHTML = `<div class="empty-state-box"><h2 style="margin:0 0 8px;">暫時無法載入情報資料</h2><p style="margin:0; color:var(--ink-3);">${escapeHtml(feedRes.reason?.message || "請重新整理頁面再試一次")}</p></div>`;
    }
    showToast("無法載入情報資料，請稍後重試");
    return;
  }

  renderAll();

  if (window.location.hash.startsWith("#item=")) {
    const slug = window.location.hash.slice(6);
    const match = (feedData.items || []).find((i) => safeIdSlug(i.id) === slug);
    if (match) openReader(match.id, { syncHash: false });
  }
}

init();
