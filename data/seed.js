// 預設精選示範情報（含編輯精選視覺封面與實戰解析）

export const DEFAULT_SOURCES = {
  githubQueries: [
    { id: "gh-agents", label: "AI Agents & 自動化框架", query: "topic:ai-agent OR \"mcp\" OR \"coding agent\"", enabled: true },
    { id: "gh-creative", label: "AI 影音與圖像生成", query: "topic:comfyui OR \"video generation\" OR \"text-to-speech\" ai", enabled: true },
    { id: "gh-prod", label: "辦公效率與知識庫工具", query: "\"rag\" OR \"knowledge base\" OR \"workflow\" llm", enabled: true },
    { id: "gh-research", label: "開源模型與推理引擎", query: "topic:llm OR \"local-llm\" OR \"inference\"", enabled: true }
  ],
  youtubeChannels: [
    { id: "UCbfYPyITQ-7l4upoX8nvctg", name: "Two Minute Papers", category: "research", note: "前沿論文與視覺/生成技術拆解", enabled: true },
    { id: "UChpleBmo18P08aKCIgti38g", name: "Matt Wolfe", category: "creative", note: "每週最新 AI 工具、影音創作與產業動態", enabled: true },
    { id: "UCNJ1Ymd5yFuUPtn21xtRbbw", name: "AI Explained", category: "research", note: "模型能力深度實測與基準分析", enabled: true },
    { id: "UCsBjURrPoezykLs9EqgamOA", name: "Fireship", category: "dev", note: "開發者工具、AI Coding 與技術快報", enabled: true },
    { id: "UCawZsQWqfGSbCI5yjkdVkTA", name: "Matthew Berman", category: "dev", note: "開源模型實測、Agent 與本地部署教學", enabled: true }
  ]
};

export const CATEGORY_META = {
  all: { label: "今日探索", short: "探索", desc: "跨平台整合的每日 AI 核心動態" },
  dev: { label: "開發與自動化", short: "開發自動化", desc: "Coding Agent、MCP 工具鏈、自動化腳本" },
  creative: { label: "影音與創作", short: "影音創作", desc: "影片生成、圖像設計、語音與自媒體工作流" },
  productivity: { label: "辦公與行銷", short: "辦公行銷", desc: "知識整理、簡報企劃、個人與團隊效率工具" },
  research: { label: "前沿與論文", short: "前沿論文", desc: "開源模型突破、新架構與產業關鍵趨勢" },
  saved: { label: "待試用清單", short: "收藏清單", desc: "你標記要收藏或安排實測的 AI 技能" }
};

export const ROLE_META = {
  all: { label: "綜合視角", badge: "全方位解析" },
  dev: { label: "寫程式 / 自動化", badge: "開發實戰" },
  creative: { label: "影音 / 內容創作", badge: "創作變現" },
  productivity: { label: "辦公 / 行銷企劃", badge: "效率提升" },
  research: { label: "看懂前沿趨勢", badge: "技術洞察" }
};

export const SEED_ITEMS = [
  {
    id: "seed-gh-mcp-workspace",
    source: "github",
    sourceLabel: "GitHub 熱門開源",
    author: "modelcontextprotocol / servers-hub",
    title: "MCP Workflow Hub：讓 AI 直接幫你整理檔案、操控瀏覽器與同步筆記的標準外掛",
    originalTitle: "modelcontextprotocol/workflow-servers-hub",
    url: "https://github.com/modelcontextprotocol",
    publishedAt: "2026-12-15T06:30:00Z",
    category: "dev",
    tags: ["MCP", "自動化", "開發效率"],
    readiness: "需簡單設定",
    readTime: "3 分鐘讀完",
    impactScore: 95,
    accentTone: "terracotta",
    metrics: { stars: "18.4k", language: "TypeScript" },
    rawDescription: "A curated collection of Model Context Protocol servers enabling AI assistants to safely automate file organization, browser testing, and local SQLite/Notion workflows.",
    analysis: {
      oneLiner: "讓 AI 從「只會聊天」變成「能安全幫你操作電腦資料夾、瀏覽器與資料庫的萬用插座」。",
      whatItCanDo: [
        "統一透過 MCP 協定連接本機資料夾、瀏覽器自動化與個人筆記庫",
        "支援目錄權限白名單，限定 AI 只能存取指定資料夾，避免誤刪重要檔案",
        "免自己寫 API 串接程式，貼上設定檔就能讓桌面端 AI 呼叫外部工具"
      ],
      howItHelpsMe: {
        dev: "省去重寫 API 膠水程式碼的時間，幾分鐘幫 AI 加上讀寫資料庫與跑自動化測試的能力。",
        creative: "自動歸檔剪輯與生成圖片素材，批次依照日期與主題重新命名。",
        productivity: "把「下載報表 → 整理重點 → 寫進 Notion / 筆記」串成一句自然語言指令。",
        research: "理解目前業界統一 AI 工具呼叫標準（MCP）的最新設計模式與安全邊界。"
      },
      quickStart: [
        "挑一個最常重複做的電腦日常任務（例如整理下載資料夾）",
        "參考專案 README 複製對應的 MCP Server JSON 設定",
        "貼到支援 MCP 的桌面 AI 工具中啟用測試"
      ]
    },
    aiAnalyzed: true
  },
  {
    id: "seed-yt-video-editing",
    source: "youtube",
    sourceLabel: "YouTube 頻道精選",
    author: "Matt Wolfe",
    title: "新一代可控 AI 影片工作流實測：用首尾影格＋角色對嘴 10 分鐘完成商業短影音",
    originalTitle: "New Controllable AI Video Workflows Are Changing Content Creation",
    url: "https://www.youtube.com/@mreflow",
    publishedAt: "2026-12-14T18:00:00Z",
    category: "creative",
    tags: ["影片生成", "首尾影格控制", "自媒體"],
    readiness: "開箱即用",
    readTime: "4 分鐘讀完",
    impactScore: 92,
    accentTone: "amber",
    metrics: { channel: "Matt Wolfe", duration: "16:42" },
    rawDescription: "Testing the newest controllable video generation models with first/last frame transitions, voice cloning, and automated b-roll workflows for creators.",
    analysis: {
      oneLiner: "AI 生影片不再像抽盲盒：指定開頭與結尾兩張圖，就能精準控制運鏡轉場並接進日常剪輯。",
      whatItCanDo: [
        "用「首尾兩張關鍵圖」生成平滑轉場動畫，確保產品外觀與主角長相不跑掉",
        "搭配多語系 TTS 語音與口型同步，快速把圖文草稿轉成口播短片",
        "保留原片動作進行局部元素替換（換背景、改光影或加入道具）"
      ],
      howItHelpsMe: {
        dev: "替 Side Project 或開源專案快速做出 15 秒產品展示 Demo 影片。",
        creative: "一人團隊就能完成腳本、分鏡、畫面生成與旁白配音，製作時間大幅縮短。",
        productivity: "把枯燥的產品介紹簡報變成動態短片，提升提案說服力與社群觸及。",
        research: "掌握「時序一致性」與多張參考圖控制技術的最新進展。"
      },
      quickStart: [
        "先準備好故事開頭與結尾的 2 張靜態關鍵畫面",
        "設定 5~8 秒轉場提示詞並描述鏡頭移動方向",
        "最後疊加中文語音旁白與字幕即可發布"
      ]
    },
    aiAnalyzed: true
  },
  {
    id: "seed-yt-knowledge-agent",
    source: "youtube",
    sourceLabel: "YouTube 頻道精選",
    author: "Fireship",
    title: "Deep Research 代理實戰：不再開 30 個分頁，讓 AI 背景跑完競品調研與引用查證",
    originalTitle: "Deep Research Agents & Automated Knowledge Pipelines Explained",
    url: "https://www.youtube.com/@Fireship",
    publishedAt: "2026-12-14T11:20:00Z",
    category: "productivity",
    tags: ["Deep Research", "知識管理", "行銷企劃"],
    readiness: "開箱即用",
    readTime: "3 分鐘讀完",
    impactScore: 90,
    accentTone: "sage",
    metrics: { channel: "Fireship", duration: "08:15" },
    rawDescription: "How multi-step research agents autonomously browse sources, verify citations, and synthesize structured executive briefings.",
    analysis: {
      oneLiner: "把「花 2 小時爬文、比對資料、整理比較表」交給背景型研究代理，你只要花 5 分鐘看結論。",
      whatItCanDo: [
        "自動拆解研究問題、跨網站交叉比對來源並附上可點擊引用出處",
        "直接輸出比較矩陣表格、風險清單與 Markdown 企劃草稿",
        "支援在背景非同步執行數分鐘的深度搜尋，完成後提醒查看"
      ],
      howItHelpsMe: {
        dev: "做技術選型（例如比較 3 個向量資料庫或框架）時，快速産出優缺點對照表。",
        creative: "寫知識型長片或專欄前，先自動彙整好一手數據、論文與案例來源。",
        productivity: "競品分析、市場調研與週報整理時間減少 70% 以上，且每句都有出處可查。",
        research: "看懂 Planning + Tool-use 迴圈如何降低單次回答常見的編造幻覺。"
      },
      quickStart: [
        "下次做調研時要求「先列出調查面向並附來源比較表」",
        "將產出的結構化 Markdown 直接匯入 Notion 或 Obsidian 保存"
      ]
    },
    aiAnalyzed: true
  },
  {
    id: "seed-gh-local-reasoning",
    source: "github",
    sourceLabel: "GitHub 熱門開源",
    author: "open-models / edge-reasoning-eval",
    title: "MoE 輕量邊緣模型評測基準：一般筆電離線跑出穩定 JSON 結構化輸出",
    originalTitle: "open-models/edge-reasoning-eval",
    url: "https://github.com/trending",
    publishedAt: "2026-12-13T21:10:00Z",
    category: "research",
    tags: ["開源模型", "本地部署", "結構化輸出"],
    readiness: "進階開發",
    readTime: "5 分鐘讀完",
    impactScore: 88,
    accentTone: "cobalt",
    metrics: { stars: "9.2k", language: "Python" },
    rawDescription: "Benchmarks and quantization recipes for running MoE open-weight models locally with reliable JSON schema adherence and low memory footprint.",
    analysis: {
      oneLiner: "稀疏專家模型（MoE）讓 30B 聰明度、4B 速度的開源模型能在筆電離線穩定輸出標準 JSON。",
      whatItCanDo: [
        "實測主流開源 MoE 模型在工具呼叫與 JSON Schema 遵從度的表現",
        "提供 4-bit 量化參數與 VRAM 記憶體需求對照表，避免本地部署踩雷",
        "示範如何在不連網環境下批次完成大量文件分類與關鍵資訊萃取"
      ],
      howItHelpsMe: {
        dev: "替內部系統挑選最省成本的意圖分類與路由模型，兼顧低延遲與準確率。",
        creative: "離線批次生成圖像 Prompt 或幫上萬張素材自動打標籤，零 API 費用。",
        productivity: "處理公司機密會議紀錄或合約草稿時，可確保資料完全不離開本機電腦。",
        research: "掌握 MoE 架構如何打破「參數量越大推理越慢」的傳統限制。"
      },
      quickStart: [
        "檢視專案內的 VRAM 對照表，確認自己電腦適合的量化版本",
        "執行內附的 JSON Schema 測試腳本驗證本機推論穩定度"
      ]
    },
    aiAnalyzed: true
  },
  {
    id: "seed-gh-browser-agent",
    source: "github",
    sourceLabel: "GitHub 熱門開源",
    author: "browser-use / web-autopilot",
    title: "視覺＋DOM 雙重定位網頁代理：用白話文叫 AI 幫你自動巡檢網頁、填表與截圖",
    originalTitle: "browser-use/web-autopilot",
    url: "https://github.com/browser-use",
    publishedAt: "2026-12-13T09:45:00Z",
    category: "dev",
    tags: ["網頁自動化", "QA 測試", "Agent"],
    readiness: "需簡單設定",
    readTime: "4 分鐘讀完",
    impactScore: 91,
    accentTone: "terracotta",
    metrics: { stars: "24.6k", language: "Python / JS" },
    rawDescription: "Natural-language browser automation combining accessibility tree inspection with vision fallbacks for resilient web workflows.",
    analysis: {
      oneLiner: "不必再手寫易壞的 CSS Selector，直接用中文指令讓 AI 幫你點按鈕、抓表格與檢查網頁。",
      whatItCanDo: [
        "同時讀取網頁無障礙結構樹與畫面截圖，網站小改版也不容易抓錯位置",
        "支援先跑一次探索後轉成可重複執行的確定性腳本，大幅省下後續 Token",
        "自動為開發中的網站進行端到端流程測試與視覺檢查"
      ],
      howItHelpsMe: {
        dev: "每次更新網站功能後，自動幫你跑一遍註冊、登入與表單流程抓 Bug。",
        creative: "每天自動巡檢靈感網站或競品頁面並整理截圖與熱詞報表。",
        productivity: "解決沒有開放 API 的舊系統（例如定期登入後台匯出報表、跨平台填資料）。",
        research: "觀察 AI Agent 如何結合結構化 DOM 與視覺推理提高操作成功率。"
      },
      quickStart: [
        "先用唯讀模式測試抓取一個公開網頁的標題與價格清單",
        "將成功的操作路徑匯出成固定腳本，每天定時零成本執行"
      ]
    },
    aiAnalyzed: true
  },
  {
    id: "seed-yt-tts-voice",
    source: "youtube",
    sourceLabel: "YouTube 頻道精選",
    author: "Two Minute Papers",
    title: "情緒化雙人對談語音合成突破：文字劇本直接生成含笑聲、停頓的 Podcast 音檔",
    originalTitle: "Expressive Multi-Speaker Voice Design & Audio Synthesis Breakthrough",
    url: "https://www.youtube.com/@TwoMinutePapers",
    publishedAt: "2026-12-12T15:30:00Z",
    category: "creative",
    tags: ["語音合成", "Podcast 生成", "聲音設計"],
    readiness: "開箱即用",
    readTime: "3 分鐘讀完",
    impactScore: 87,
    accentTone: "plum",
    metrics: { channel: "Two Minute Papers", duration: "07:50" },
    rawDescription: "A look at modern expressive text-to-speech systems that synthesize natural pauses, laughter, and multi-speaker podcasts from plain scripts.",
    analysis: {
      oneLiner: "AI 配音徹底擺脫機器人朗讀腔：停頓、驚訝語氣與雙人自然插話都能靠文字提示精準控制。",
      whatItCanDo: [
        "只用一句形容詞（例如「沉穩帶點幽默感的科技頻道男聲」）就設計出專屬聲線",
        "在台詞中加入語氣與停頓標記，一鍵產出雙主持人自然交談的音檔",
        "跨語系保持相同音色特徵，輕鬆替中文內容製作英文或日文配音版本"
      ],
      howItHelpsMe: {
        dev: "為語音助理或教學型產品打造有辨識度、聽起來不刺耳的語音回饋。",
        creative: "不想露臉或家裡環境太吵時，也能產出高完播率的解說影片與 Podcast。",
        productivity: "把每天的 AI 重點日報轉成 3 分鐘「通勤聽的雙人對談語音簡報」。",
        research: "了解端到端音訊 Token 生成相較傳統文字轉音素管線的優勢。"
      },
      quickStart: [
        "挑一篇今天的 AI 重點，改寫成 A 與 B 兩位主持人的 10 句對談短稿",
        "貼進支援角色設定的 TTS 工具生成音檔，實測通勤收聽效果"
      ]
    },
    aiAnalyzed: true
  }
];
