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

// Determines whether an item has readable Traditional Chinese copy (Gemini-analyzed or native zh-TW)
export function isZhReady(item) {
  if (!item) return false;
  if (item.aiAnalyzed || item.isTaiwan || item.metrics?.isTaiwan || item.metrics?.lang === "zh-TW") return true;
  return /[\u4e00-\u9fff]{3,}/.test(item.title || "");
}

// Interactive AI Tool Comparison PK Data (for zero-login sticky utility + future transparent affiliate links)
export const AI_TOOLS_PK = [
  {
    id: "chatgpt",
    name: "ChatGPT (Plus / Free)",
    category: "全能對話",
    useCases: ["寫文案企劃", "辦公提效", "寫程式自動化"],
    freeTier: "免費版可有限度使用旗艦推理＋聯網＋生圖，尖峰易降速",
    zhQuality: "★★★★★ 極佳",
    bestForTw: "跨領域通用、語音模式練習、上傳財報／PDF 做數據整理",
    paidWorth: "Plus ($20/月) 適合每天高頻使用與語音／深度推理",
    altFree: "可用 Gemini 免費版或 Claude 免費額度互補",
    officialUrl: "https://chatgpt.com/"
  },
  {
    id: "claude",
    name: "Claude (Pro / Free)",
    category: "長文與寫作",
    useCases: ["寫文案企劃", "寫程式自動化"],
    freeTier: "免費版可使用主力模型，但對話較長時很快碰到每 5 小時上限",
    zhQuality: "★★★★★ 最自然",
    bestForTw: "繁體中文文案最不像翻譯腔、Artifacts 互動原型、Claude Code 寫程式",
    paidWorth: "Pro ($20/月) 對文字工作者與工程師投資報酬率極高",
    altFree: "長文件可先用 NotebookLM 免費整理再丟給 Claude 潤稿",
    officialUrl: "https://claude.ai/"
  },
  {
    id: "gemini",
    name: "Google Gemini",
    category: "辦公與生態系",
    useCases: ["辦公提效", "生圖與剪片", "寫文案企劃"],
    freeTier: "免費版額度大方，支援超長上下文、圖片生成與 Google 帳號登入即用",
    zhQuality: "★★★★☆ 優",
    bestForTw: "直接串 Gmail / Google 雲端硬碟 / Docs、查即時資訊與看影片",
    paidWorth: "Google One AI 進階版含 2TB 雲端空間，台灣用戶 CP 值高",
    altFree: "一般職場文書免費版已夠 8 成日常需求",
    officialUrl: "https://gemini.google.com/"
  },
  {
    id: "notebooklm",
    name: "NotebookLM",
    category: "資料研究",
    useCases: ["辦公提效", "前沿趨勢"],
    freeTier: "目前個人版免費額度極高，可建多個筆記本、匯入 PDF / 網頁 / YouTube",
    zhQuality: "★★★★★ 極佳",
    bestForTw: "只根據你上傳的資料回答（極少胡說八道）、一鍵生成雙人語音摘要 Podcast",
    paidWorth: "免費版就非常強大，一般上班族與學生先用免費版即可",
    altFree: "本身就是 Google 最強免費研究神器",
    officialUrl: "https://notebooklm.google.com/"
  },
  {
    id: "perplexity",
    name: "Perplexity AI",
    category: "AI 搜尋查證",
    useCases: ["辦公提效", "前沿趨勢"],
    freeTier: "免費搜尋無限次，每天送數次 Pro 深度搜尋額度",
    zhQuality: "★★★★☆ 優",
    bestForTw: "做簡報找數據必附來源網址，大幅降低自己翻十個網頁的時間",
    paidWorth: "需要大量產業研究與查證來源再升級 Pro",
    altFree: "搭配本站每則附「原廠出處＋可信度標記」更快交叉查證",
    officialUrl: "https://www.perplexity.ai/"
  },
  {
    id: "canva",
    name: "Canva AI 設計",
    category: "簡報與社群圖",
    useCases: ["生圖與剪片", "寫文案企劃", "副業與變現"],
    freeTier: "免費版即有大量台灣可用中文字型與範本，部分 Magic AI 工具限額",
    zhQuality: "★★★★★ 在地字型強",
    bestForTw: "IG 貼文、Threads 配圖、職場提案簡報 10 分鐘套版出圖",
    paidWorth: "Pro (約 NT$360/月) 一鍵去背、無限素材對自媒體極省時間",
    altFree: "免費版配合 Gemini 生圖後匯入 Canva 排版最省錢",
    officialUrl: "https://www.canva.com/"
  },
  {
    id: "cursor",
    name: "Cursor / AI Coding",
    category: "寫程式自動化",
    useCases: ["寫程式自動化", "副業與變現"],
    freeTier: "免費 Hobby 版送試用額度與基本補全，輕量改小腳本夠用",
    zhQuality: "★★★★☆ 懂中文指令",
    bestForTw: "用中文下指令就能生出 Excel 自動化腳本、個人網站或工作流小工具",
    paidWorth: "Pro ($20/月) 適合想靠 AI 做副業網頁或自動化接案者",
    altFree: "VS Code + 免費 Copilot 額度或 Antigravity 工具鏈",
    officialUrl: "https://cursor.com/"
  }
];

export const PROMPT_TEMPLATES = [
  {
    id: "weekly-report",
    label: "週報 / 主管匯報 30 秒生成",
    rolePlaceholder: "行銷專員 / 行政 / 專案經理",
    goalPlaceholder: "把這週零散工作事項整理成主管一看就懂的成果與下週計畫",
    template:
      "請以台灣職場「{ROLE}」的專業口吻，幫我將以下內容整理成一封給主管看的週報（繁體中文、條列重點＋量化成果＋下週優先待辦 3 項，避免空話）：\n\n目標需求：{GOAL}\n原始資料：\n{INPUT}"
  },
  {
    id: "threads-post",
    label: "新聞轉 Threads / IG 爆文",
    rolePlaceholder: "台灣 AI 實用技巧分享者",
    goalPlaceholder: "寫成 180 字內有共鳴、結尾帶引導留言的繁中短文",
    template:
      "你是「{ROLE}」，請把以下 AI 新知改寫成台灣上班族愛看的社群短貼文。要求：1) 第一句直接點出痛點或反直覺結論 2) 白話說明怎麼省時間 3) 語氣像朋友聊天不說教 4) 目的：{GOAL}。\n\n參考內容：\n{INPUT}"
  },
  {
    id: "excel-fix",
    label: "Excel / Google 試算表救星",
    rolePlaceholder: "財務 / 營運 / 行政人員",
    goalPlaceholder: "交叉比對兩張表的訂單編號並自動算出加總",
    template:
      "我在工作上身分是「{ROLE}」，目前使用 Excel / Google Sheets 遇到需求：「{GOAL}」。請直接給我可直接複製的公式（如 XLOOKUP / QUERY / FILTER），並用 3 步驟白話說明欄位要填在哪裡。\n\n我的欄位狀況：\n{INPUT}"
  },
  {
    id: "meeting-action",
    label: "會議紀錄秒變待辦清單",
    rolePlaceholder: "PM / 團隊窗口",
    goalPlaceholder: "抽出決議事項、負責人與本週截止項目",
    template:
      "請協助擔任「{ROLE}」的我，從以下雜亂筆記中精煉出會議結論（{GOAL}）。請輸出三個表格區塊：1) 本次拍板決議 2) 待辦行動清單（含建議負責人與期限欄位）3) 尚待確認的風險點。\n\n會議筆記：\n{INPUT}"
  }
];
