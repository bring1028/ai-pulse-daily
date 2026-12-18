# AI Daily Radar｜每日 AI 情報整合與應用雷達

這是一個**零安裝相依套件**（不需要 Node.js 或 Python）即可在 Windows 執行的個人 AI 每日情報站，專為以下需求打造：

- **每日一站整合**：自動匯整 **GitHub 熱門開源專案** 與 **YouTube AI 頻道** 最新內容（免 YouTube API Key，免費透過官方 RSS 抓取）。
- **白話解釋「能做什麼 & 如何幫到我」**：結合 **Google Gemini API**，自動翻譯為台灣繁體中文並拆解：
  1. 一句話白話翻譯
  2. 這項 AI 技術／技能可以做什麼
  3. 對你的 4 大方向幫助（軟體開發自動化、影音創作、辦公行銷、前沿論文趨勢）
  4. 馬上試用的實作步驟

---

## 快速啟動方式（完全免費）

1. 雙擊資料夾中的 **`start.bat`**。
2. 系統會使用 Windows 內建的 PowerShell 啟動本機伺服器（`http://localhost:8765`）並自動開啟瀏覽器。
3. 網站打開後即可直接瀏覽預載的精選示範情報；點擊右上角 **「抓取今日最新情報」** 即可即時抓取最新 GitHub 與 YouTube 動態。

> **如何啟用免費的 Gemini 自動翻譯與解析？**
> 1. 前往 [Google AI Studio](https://aistudio.google.com/apikey) 登入 Google 帳號，免費建立一把 API Key（免綁定信用卡即可使用免費額度）。
> 2. 在網站右上角點選 **「⚙ 來源與 AI 設定」** → 貼上 API Key 並儲存。
> 3. 點擊任何情報卡片上的 **「✨ Gemini 解析」** 或上方的 **「✨ 批量 AI 解析未整理項目」**。

---

## 檔案結構

- `start.bat` — Windows 一鍵啟動器
- `server.ps1` — 零相依本機伺服器（靜態頁面 + GitHub/YouTube/Gemini 代理與本機資料儲存）
- `index.html` / `styles.css` / `app.js` — 儀表板前端介面與邏輯
- `data/seed.js` — 預設精選示範情報與預設訂閱清單
- `data/app-state.json` — 執行後自動產生，儲存你的收藏、已讀、設定與抓到的快取情報
