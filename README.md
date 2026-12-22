# AI 脈動日報｜AI Pulse Daily

給台灣上班族、自由工作者與內容創作者的每日 AI 實用指南。  
採用 **GitHub Actions 自動排程 + Node.js 靜態網站生成（SSG）+ GitHub Pages 託管**，以接近零固定成本每日自動彙整全球官方 AI 實驗室、台灣在地科技媒體／政策、繁中與英文 YouTube、社群工程討論與 GitHub 開源工具，並轉譯為繁體中文「30 秒看懂＋台灣職場應用＋可直接複製的 Prompt」。

- 線上網站：https://bring1028.github.io/ai-pulse-daily/
- RSS 訂閱：https://bring1028.github.io/ai-pulse-daily/rss.xml
- Sitemap：https://bring1028.github.io/ai-pulse-daily/sitemap.xml

---

## 核心架構與特色

1. **自動化雲端管線（`.github/workflows/hourly-update.yml`）**
   - 依 GitHub Actions排程與推送自動執行 `.github/scripts/update-feed.mjs`，完成抓取、關鍵字詞界過濾、**權重優先去重（`alsoCoveredBy`）**、綜合評分（來源權重 × 時間衰減 × 社群訊號 × 多方報導加分）、**分類配額與台灣內容保底**，再送交 Gemini API 產生摘要導讀（`toEnrich` 每次上限 15 則並快取已分析項目，控管 API 額度）。
   - 執行 `.github/scripts/build-ssg.mjs` 預先輸出首頁靜態 HTML、每則新聞／工具獨立 SEO 頁面（`/p/<id>/`）、`sitemap.xml` 與 `rss.xml`。
   - 內建失敗警報（`notify-failure`）：排程或部署失敗時自動建立 `[自動化警報]` Issue 通知站長。
2. **新聞可信度與來源追溯標示**
   - 每則卡片與文章頁皆標示發布時間、原始出處與四級查核狀態：**官方確認**、**多方報導**、**單一來源**、**尚待確認**，並附上原廠原文連結。
3. **跨區塊首頁去重**
   - 今日頭條、熱門排行 Top 5 與下方各分類區塊自動排除已曝光條目，避免同則新聞在首頁重複洗版。
4. **可選延伸整合（GA4 / Search Console / Supabase / 電子報）**
   - **GA4 與 Search Console**：可在 GitHub Repository Variables 設定 `GA_MEASUREMENT_ID` 與 `GOOGLE_SITE_VERIFICATION`（或填寫於公開 `config.js`），建置時自動注入首頁與全部 `/p/<id>/` 文章頁。
   - **Supabase 與電子報**：`supabase/schema.sql` 包含按讚、留言、收藏及只寫不讀的 `newsletter_subscribers`（含主題偏好）資料表；亦可將 `config.js` 的 `newsletterActionUrl` 指向 Brevo / Buttondown 表單網址。

---

## 專案目錄結構

- `.github/workflows/hourly-update.yml` — 自動排程抓取、SSG 建置、GitHub Pages 部署與失敗警報
- `.github/scripts/update-feed.mjs` — 多來源抓取、去重合併、可信度標記、評分與分類配額腳本
- `.github/scripts/build-ssg.mjs` — 靜態網站生成器（首頁、`/p/<id>/` 獨立頁、`sitemap.xml`、`rss.xml`）
- `index.html` / `app.js` / `styles.css` / `icons.js` — 靜態預渲染骨架與前端互動水合
- `config.js` — 公開前端設定（不含任何私密金鑰）
- `data/feed.json` — 自動更新產生的精選情報資料（含 `credibility`、`alsoCoveredBy`、`stats`）
- `supabase/schema.sql` — Supabase 資料庫與 RLS 權限結構（含電子報訂閱者表）
- `admin/index.html` — `noindex` 站長檢視頁（檢視活躍來源統計與本機測試設定）
- `scripts/update-feed.ps1` / `server.ps1` / `start.bat` — Windows 本機開發與離線除錯用腳本

---

## 安全與設定檢查清單

- **絕對不要**將 `GEMINI_API_KEY`、Supabase `service_role` key 或任何私人憑證寫入前端程式碼或提交到公開 Repository。
- 雲端 AI 導讀金鑰請只存放於 GitHub Repository **Settings → Secrets and variables → Actions → Secrets (`GEMINI_API_KEY`)**。
- GA4 評估 ID（`GA_MEASUREMENT_ID`）與 Search Console 驗證碼（`GOOGLE_SITE_VERIFICATION`）可存放於 **Variables**（非私密，可於建置時注入 HTML）。
