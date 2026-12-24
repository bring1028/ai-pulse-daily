# AI 脈動日報｜完整系統與功能架構文件

> 本文件會隨著每次功能與架構異動同步更新，作為專案演進、維運與協作的單一真實架構藍圖。
> 線上站點：https://bring1028.github.io/ai-pulse-daily/

---

## 一、整體系統與資料流架構圖

```mermaid
flowchart TB
  subgraph Sources["1. 42+ 外部資料來源層"]
    S1["官方 AI 實驗室\nOpenAI · Anthropic · Google · DeepMind · NVIDIA · Microsoft · Meta · Mistral · HF"]
    S2["台灣科技媒體與政策\niThome AI · 科技新報 · TechOrange · 電腦王阿達 · INSIDE · T客邦 · 數位時代 · NSTC · MODA"]
    S3["繁中與英文 YouTube\nPAPAYA · 雷蒙三十 · 李宏毅 · 電獺少女 + 5 個英文頻道"]
    S4["社群與開源\nHN Algolia · Lobste.rs · DEV.to · GitHub Trending + GitHub Search API (GITHUB_TOKEN) · HF Papers"]
  end

  subgraph Actions["2. GitHub Actions 自動化管線 (hourly-update.yml)"]
    A1["update-feed.mjs\n1. HTTP 條件快取 (48h / 80筆)\n2. 詞界與繁中 AI 關鍵字過濾\n3. 台灣無時區時間補正 (+08:00) + 未來時間防呆"]
    A2["篩選核心引擎\n1. 權重優先跨來源去重 (alsoCoveredBy)\n2. 四級可信度評級 (官方/多方/單一/待確認)\n3. 綜合評分 + 分類配額 (總計 60 則 / TW≥12 / 中文片≥5)"]
    A3["Gemini API 翻譯與摘要\n英文一手與工具優先翻譯 (上限 15 則/輪)\n產出繁中標題 · 30秒摘要 · 編輯觀點 · 台灣應用 · Prompt · 60秒懶人包 · 今日必學1招"]
    A4["雙資料檔寫入\ndata/feed.json (首頁精選 60 則)\ndata/archive.json (30 天滾動歸檔 ≤600 則)"]
    A5["build-ssg.mjs 靜態編譯\n首頁 index.html + 獨立文章頁 /p/<id>/\nsitemap.xml + rss.xml + ?v= 快取破壞\n(刻意排除 admin/)"]
    A6["notify-failure 警報\n任一步驟失敗自動開立\n[自動化警報] Issue 寄信通知"]
  end

  subgraph Hosting["3. 靜態託管與選用外部服務"]
    H1["GitHub Pages (_site/)\n零固定成本 CDN 分發"]
    H2["GA4 & Search Console\n(Variables / config.js 自動注入)"]
    H3["電子報與社群後端 (選用)\nBrevo / Buttondown 或 Supabase"]
  end

  subgraph Frontend["4. 讀者互動前端 (index.html + app.js + shared.js + cover3d.js + styles.css)"]
    F0["互動式 3D 封面舞台 (cover3d.js)\n60fps 3D 多面體核心與軌道節點 · 滑鼠/觸控/捲動視差 · 可收合偏好記憶"]
    F1["導覽與手機單手體驗\n桌面頂欄 (全繁中切換) · 手機 52px 固定頂欄 + 全螢幕深色重點抽屜 + 底部拇指捷徑列"]
    F2["首頁精選視圖 (跨區塊去重)\n今日頭條 + 60 秒速讀 + 時間軸\n🎯 今天最該學的 1 個動作 (3 分鐘上手)"]
    F3["⚡ 免登入實戰互動箱\n⚔️ AI 工具速查 PK 卡 (7 大工具場景篩選)\n✍️ Prompt 變數填空產生器 (4 套職場模板)"]
    F4["分類榜單與獨立文章頁\nTop 5 排行 · 影音 · 社群 · 新聞 · 工具與論文\nReader Modal (含變數客製 Prompt · 讚/收藏/留言)"]
  end

  Sources --> A1 --> A2 --> A3 --> A4 --> A5 --> H1 --> Frontend
  A5 -.失敗通知.-> A6
  H2 -.嵌入追蹤與搜尋驗證.-> A5
  Frontend -.訂閱/互動/事件.-> H3
```

---

## 二、模組檔案職責一覽

| 檔案路徑 | 所屬層級 | 核心職責與最新規則 |
|---|---|---|
| `.github/workflows/hourly-update.yml` | 雲端排程 | 排程與推送觸發：傳入 `GEMINI_API_KEY`、`GITHUB_TOKEN` 與 `GA_MEASUREMENT_ID` / `GOOGLE_SITE_VERIFICATION`；提交 `feed.json` + `archive.json`；失敗自動開 `[自動化警報]` Issue |
| `.github/scripts/update-feed.mjs` | 抓取與 AI 引擎 | 抓取 42+ 來源、修正台灣無時區日期為 `+08:00` 與未來時間防呆、權重去重與四級可信度、配額精選 60 則（含 11～14 工具）、英文優先 Gemini 翻譯（15 則/輪）、產出 `dailySpotlight` 與 30 天 `archive.json` |
| `.github/scripts/build-ssg.mjs` | 靜態網頁生成器 | 編譯靜態首頁（含今日焦點與 PK 卡預覽）、合併 `feed.json` + `archive.json` 產出 30 天 `/p/<id>/` SEO 頁與 `sitemap.xml` / `rss.xml`、為 CSS/JS 加上 `?v=` 防舊版快取、排除 `admin/` |
| `shared.js` | 前後端共用核心 | 共用頻道/情境常數、XSS 轉義 (`escapeHtml`/`safeUrl`/`safeJsonLd`)、`getCredibilityMeta`、`isZhReady`、`AI_TOOLS_PK` 工具比較資料與 `PROMPT_TEMPLATES` 模板 |
| `cover3d.js` | 3D 互動封面引擎 | 零相依 Canvas 3D 幾何多面體核心與軌道粒子動畫，支援指標傾斜、點擊脈衝波紋、捲動視差、`IntersectionObserver` 離屏休眠與 `prefers-reduced-motion` |
| `index.html` / `styles.css` / `app.js` | 讀者前端 UI | 互動 3D 封面、手機 52px 固定頂欄 + 全螢幕高對比抽屜選單 + 底部快捷膠囊列、跨區塊去重、全繁中過濾、今日必學 1 招、免登入工具 PK 卡／Prompt 填空器、Reader Modal |
| `config.js` | 公開設定 | 網站標題網址、GA4 ID、Search Console 驗證碼、Brevo/Buttondown 電子報網址、Supabase 公開連線設定 |
| `supabase/schema.sql` | 選用資料庫結構 | 按讚 (`item_upvotes`)、留言 (`item_comments`)、收藏 (`user_bookmarks`)、電子報 (`newsletter_subscribers` 只寫不讀 RLS) |
| `scripts/update-feed.ps1` / `server.ps1` / `admin/index.html` | 本機開發與管理 | Windows 本機同步版抓取腳本、本機測試伺服器 (`localhost:8765`) 及僅本機運作的 `/admin/` 儀表板 |
