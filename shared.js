// Shared pure helpers used by both browser frontend (app.js) and Node SSG (build-ssg.mjs)

export const CHANNELS = [
  { id: "all", label: "今日頭條", icon: "flame" },
  { id: "news", label: "AI 新聞", icon: "news" },
  { id: "video", label: "精選影片", icon: "video" },
  { id: "social", label: "社群貼文", icon: "social" },
  { id: "tool", label: "工具與開源", icon: "tool" },
  { id: "paper", label: "前沿論文", icon: "paper" }
];

export const USE_CASES = [
  "全部用途",
  "寫文案企劃",
  "生圖與剪片",
  "寫程式自動化",
  "辦公提效",
  "副業與變現",
  "前沿趨勢"
];

export const TYPE_META = {
  news: { label: "AI 新聞", cls: "tag-news" },
  video: { label: "影片精選", cls: "tag-video" },
  social: { label: "社群熱議", cls: "tag-social" },
  tool: { label: "工具開源", cls: "tag-tool" },
  paper: { label: "前沿論文", cls: "tag-paper" }
};

export const OFFICIAL_SOURCES = new Set([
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

export function toArray(val) {
  if (Array.isArray(val)) return val;
  if (val === null || val === undefined || val === "") return [];
  return [val];
}

export function safeIdSlug(id = "") {
  return String(id).replace(/[^a-zA-Z0-9_-]/g, "_");
}

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function safeUrl(url) {
  try {
    const u = new URL(String(url ?? ""));
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : "#";
  } catch {
    return "#";
  }
}

export function isValidYouTubeId(id) {
  return typeof id === "string" && /^[a-zA-Z0-9_-]{11}$/.test(id);
}

export function isValidGitHubSlug(author) {
  return typeof author === "string" && /^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(author);
}

export function safeJsonLd(obj) {
  return JSON.stringify(obj)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");
}

export function formatDateTw(iso) {
  if (!iso) return "今日";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString("zh-TW", {
    timeZone: "Asia/Taipei",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  });
}

export function formatTimeShortTw(iso) {
  if (!iso) return "剛剛";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString("zh-TW", {
    timeZone: "Asia/Taipei",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  });
}

export function getCredibilityMeta(item) {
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
