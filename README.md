# Cross-Site DOM Portal Lab

> 一個互動式實驗室（Lab），深入拆解並實作「**把一個網頁的 DOM 直接拖曳穿過瀏覽器邊框，無縫進入另一個網站 / 瀏覽器視窗或分頁**」背後的完整前端與跨站通訊技術。

**Live Demo（GitHub Pages）**：https://thomas-chu-30.github.io/Cross-site-communication-interaction/
> 線上靜態版開箱即用 `BroadcastChannel` + `window.open / MessageChannel` + 原生 HTML5 跨分頁拖放（點上方「開啟 Portal Beta 並排視窗」即可立即體驗）；若要測試**不同 Port 跨網站（`:5173` ↔ `:5174`）**與**跨不同瀏覽器（Chrome ↔ Safari）**，請依下方 Quick Start 在本機啟動。

---

## 這個效果到底是什麼技術？

你可能常在社群或創意開發（Creative Coding）影片裡看過這個畫面：
兩個瀏覽器視窗並排在桌面上，使用者在左邊網站抓起一張卡片或元素往右拉，當卡片碰到左邊瀏覽器邊框時，**它直接「穿過」視窗邊界，右半邊即時從右邊網站的視窗邊緣滑出來**；甚至拉到另一個網站後還可以直接編輯、操作，再拉回去。

### 先破除一個常見迷思

基於現代瀏覽器的 **Same-Origin Policy（同源政策）** 與 **Process Isolation（程序隔離 / Site Isolation）**：

> **瀏覽器並不能真的把同一個活生生的 DOM Node 切一半，同時渲染在兩個不同的瀏覽器視窗或兩個不同的網站裡。**

這個看起來像「跨維度傳送門」的視覺效果，本質上是以下 **兩大核心技術** 的精密組合（再加上針對同視窗分頁切換的 **第 3 種原生機制**）：

1. **Screen-Space Coordinate Projection（物理螢幕座標空間投影）**
   讓所有視窗共享同一個「實體螢幕座標系」。當卡片位於兩個視窗交界處時，左視窗繪製左半截（右半截自然被 viewport 裁切），右視窗繪製右半截（左半截被裁切）——視覺上就會產生 **DOM 直接穿透瀏覽器邊框** 的無縫錯覺。
2. **Real-Time Cross-Window / Cross-Origin Sync（跨視窗 / 跨網站即時狀態同步）**
   透過瀏覽器原生的跨視窗通訊 API（同源用 `BroadcastChannel`，跨網站點對點用 `window.open` + `postMessage` + `MessageChannel`，跨獨立瀏覽器用 `WebSocket Relay`），以 60fps 即時同步元素座標、視窗幾何資訊與 DOM 互動狀態。
3. **Native HTML5 Drag & Drop API（`DataTransfer` 跨分頁拖放）**
   若兩個網站開在**同一個瀏覽器視窗的不同分頁（Tab）**而非並排視窗，則透過原生 `draggable="true"` 與 `DataTransfer` 序列化 DOM 狀態，拖曳至瀏覽器分頁列懸停切換分頁後直接放下重建。

---

## 核心架構與原理圖解

```mermaid
flowchart LR
  subgraph OS["實體螢幕世界座標系 Global Screen Space (globalX, globalY)"]
    subgraph WinA["Site A (http://localhost:5173)"]
      GeoA["ViewportTracker\nscreenX/Y + Pointer 校準"]
      RenderA["CardRenderer\nlocalX = globalX - vpA.x"]
    end

    subgraph Hub["Multi-Transport Sync Layer (自動去重 msgId)"]
      BC["BroadcastChannel\n(同源零後端)"]
      MC["postMessage + MessageChannel\n(跨網站 P2P 零後端)"]
      WS["WebSocket Relay :8787\n(跨網站 / 跨不同瀏覽器)"]
    end

    subgraph WinB["Site B (http://localhost:5174)"]
      GeoB["ViewportTracker\nscreenX/Y + Pointer 校準"]
      RenderB["CardRenderer\nlocalX = globalX - vpB.x"]
    end
  end

  GeoA <--> Hub
  RenderA <--> Hub
  Hub <--> GeoB
  Hub <--> RenderB
```

---

## 深入拆解 4 個關鍵技術細節

### 1. 實體螢幕座標換算與「瀏覽器工具列高度校準」

每個瀏覽器視窗可以透過 `window.screenX` / `window.screenY` 取得**視窗外框左上角**在實體螢幕上的位置，但 DOM 真正繪製的起點 `(0, 0)` 其實是在**網址列、分頁列、書籤列下方**（Viewport）。

如果只用 `window.screenY` 計算，兩個視窗（例如一個開了書籤列或 DevTools、一個沒開）在垂直方向就會對不齊！

本專案在 [`src/core/screenGeometry.ts`](./src/core/screenGeometry.ts) 實作了兩段式定位：

1. **初始估算（啟動瞬間即可對齊）**：
   ```ts
   chromeOffsetX = Math.round((window.outerWidth - window.innerWidth) / 2);
   chromeOffsetY = window.outerHeight - window.innerHeight - chromeOffsetX;
   ```
2. **Pointer Event 像素級自動校準（核心技巧）**：
   只要滑鼠在視窗內移動過一次，任何 `PointerEvent` 都同時提供 `event.screenX/Y`（螢幕座標）與 `event.clientX/Y`（視窗內座標）：
   ```ts
   viewportScreenX = event.screenX - event.clientX;
   viewportScreenY = event.screenY - event.clientY;

   chromeOffsetX = viewportScreenX - window.screenX;
   chromeOffsetY = viewportScreenY - window.screenY;
   ```
   這個差值能精準扣除分頁列、書籤列與側邊欄厚度，做到 **1px 不差的跨視窗對齊**。
3. **為什麼要用 `requestAnimationFrame` 持續偵測視窗位置？**
   瀏覽器原生提供 `resize` 事件，但**沒有 `window.onmove` 事件**！因此透過 rAF 輕量檢查 `window.screenX / screenY` 是否改變，使用者就算直接拖曳瀏覽器視窗標題列移動整個視窗，畫面裡的 DOM 卡片與背景座標格線也會精準錨定在實體桌面上。

### 2. 世界座標 ↔ 本地視窗投影

所有 DOM 卡片的位置都統一存成 **實體螢幕座標 `(globalX, globalY)`**：

```ts
// 投影到各自視窗的本地 CSS 座標
localX = card.globalX - myViewport.viewportX;
localY = card.globalY - myViewport.viewportY;

// GPU 合成層平滑位移（60-120fps，不觸發 layout reflow）
cardEl.style.transform = `translate3d(${localX}px, ${localY}px, 0)`;
```

當一張寬度 `280px` 的卡片位於視窗 A 右緣（例如 `localX = 680`，視窗 A 寬度 `800`）：
- 在 **視窗 A**：渲染區間 `[680, 960]` → 左側 `120px` 顯示在視窗 A 內，右側 `160px` 被瀏覽器裁切。
- 在 **視窗 B**（假設緊鄰在右側）：`localX` 約為 `-120` → 左側 `120px` 被裁切，右側 `160px` 即時出現在視窗 B 的左邊緣！

### 3. 滑鼠拖出視窗外不斷線：`setPointerCapture`

一般拖曳若只綁在元件上，滑鼠一移出瀏覽器視窗 A 的邊界就會丟失 `mousemove` 事件。
本專案使用 **Pointer Events API** 的 `header.setPointerCapture(e.pointerId)`：

- 即使你的滑鼠游標已經離開視窗 A、跨過桌面縫隙、甚至移動到視窗 B 上方，視窗 A 仍會持續收到連續的 `pointermove` 與 `e.clientX / e.clientY`（包含超出視窗範圍的座標值）。
- 因此你能一口氣把卡片從左邊網站拖到右邊網站放開，再直接從右邊網站抓起來拖回左邊網站！

### 4. 五種跨視窗 / 跨網站通訊技術總比較

本專案在 [`src/core/transportHub.ts`](./src/core/transportHub.ts) 內建多通道傳輸層（含 `msgId` 去重與版本號衝突解決），一次涵蓋所有常見場景：

| 技術 | 是否支援跨網站 (Cross-Origin) | 是否支援跨不同瀏覽器 (如 Chrome ↔ Safari) | 是否需要後端伺服器 | 延遲 | 本 Lab 實作位置 |
| :--- | :---: | :---: | :---: | :---: | :--- |
| **`BroadcastChannel API`** | ❌ 同源限用 | ❌ 限同瀏覽器設定檔 | ✅ 免後端 | < 1ms | [`broadcastTransport.ts`](./src/core/transports/broadcastTransport.ts) |
| **`window.open` + `postMessage` + `MessageChannel`** | ✅ **支援跨網站** | ❌ 需由同一瀏覽器開啟關聯視窗 | ✅ **免後端** | < 1ms | [`postMessageTransport.ts`](./src/core/transports/postMessageTransport.ts) |
| **`WebSocket Relay`** | ✅ **支援跨網站** | ✅ **支援跨瀏覽器 / 跨裝置** | ⚠️ 需極輕量中繼 Server | ~1–3ms | [`websocketTransport.ts`](./src/core/transports/websocketTransport.ts) + [`server/relay.mjs`](./server/relay.mjs) |
| **HTML5 Drag & Drop (`DataTransfer`)** | ✅ **支援跨網站 / 跨分頁** | ✅ 視作業系統拖放支援 | ✅ **免後端** | 放開瞬間傳輸 | [`cardRenderer.ts`](./src/ui/cardRenderer.ts) + [`main.ts`](./src/main.ts) |
| `localStorage` (`storage` event) | ❌ 同源限用 | ❌ 限同瀏覽器設定檔 | ✅ 免後端 | ~2–5ms | 歷史相容方案（已被 `BroadcastChannel` 取代） |

#### 跨網站安全設計（Security Hygiene）
在跨站通訊實驗中，安全性不能忽略：
- **嚴格驗證 `event.origin` 白名單**：`postMessage` 握手階段只接受預先允許的配對來源，並將 `MessageChannel` 的 `port2` 透過 Transferable Object 傳遞給已驗證的目標網站。
- **跨站 HTML Sanitization**：Live HTML Sandbox 卡片在渲染與接收遠端狀態前，皆會透過 `sanitizeHtmlSnippet()` 移除 `<script>`、`<iframe>`、`on*` 事件屬性與 `javascript:` URL，避免跨站 DOM 同步引入 XSS 風險。

---

## 快速開始（Quick Start）

需求：Node.js 18+（建議 Node 20+）

```bash
# 1. 安裝相依套件
npm install

# 2. 一鍵啟動雙網站（不同 Origin）+ WebSocket Relay
npm run dev
```

啟動後會同時開啟三個服務：
- **Site A (`Portal Alpha`)**：`http://localhost:5173`（藍青色主題）
- **Site B (`Portal Beta`)**：`http://localhost:5174`（翠綠金主題，與 Site A 屬於**不同 Origin**）
- **WebSocket Relay**：`ws://127.0.0.1:8787`（支援手動開啟的獨立視窗或跨不同瀏覽器同步）

---

## 建議體驗的 5 個實驗玩法

1. **實驗 1：真正跨網站 DOM 穿透（`postMessage + MessageChannel`）**
   - 瀏覽器開啟 `http://localhost:5173`（Site A）。
   - 點擊上方 **`⚡ 開啟 Site B (:5174) (跨網站)`**，會自動在旁邊開啟並排視窗並完成 `MessageChannel` P2P 握手。
   - 拖曳任何一張卡片往兩視窗中間的縫隙移動，觀察卡片**同時一半在 Site A、一半在 Site B**，且視窗邊緣會亮起 Portal 感應光暈！
2. **實驗 2：即時互動 DOM 狀態同步**
   - 把 **Sticky Note** 停在兩個視窗正中央（左半邊在 Site A、右半邊在 Site B），直接在左視窗打字，看右視窗的文字同步出現！
   - 試試 **Shared Canvas Pad**：在 Site A 畫一半，拖到 Site B 繼續接著畫；或操作 **Counter / Slider** 與 **Live HTML Snippet**。
3. **實驗 3：移動瀏覽器視窗本身（實體空間透鏡效果）**
   - 直接拖動其中一個瀏覽器視窗的標題列在桌面上移動。
   - 觀察背景格線與 DOM 卡片如何保持固定在螢幕空間，瀏覽器視窗宛如一塊「透視玻璃」滑過卡片上方！
   - 同時打開右下角 **Inspector**，觀察 **Screen-Space World Minimap** 即時呈現所有視窗與卡片的真實螢幕相對位置。
4. **實驗 4：原生跨分頁拖放（同視窗多 Tab）**
   - 把 `http://localhost:5173` 與 `http://localhost:5174` 開在**同一個瀏覽器視窗的兩個分頁**。
   - 按住卡片右上角的 **`↗ Tab`** 按鈕，拖曳到瀏覽器分頁列的另一個分頁標題上停頓一下（瀏覽器會自動切換分頁），放開滑鼠即可把該 DOM 卡片直接投遞到該分頁！
5. **實驗 5：跨不同瀏覽器穿透（Chrome ↔ Safari / Firefox / Arc）**
   - 左邊用 Chrome 開啟 `http://localhost:5173`，右邊用 Safari 或 Firefox 開啟 `http://localhost:5174`。
   - 即使兩個瀏覽器完全獨立（無法使用 `BroadcastChannel` 或 `window.opener`），本專案的 **WebSocket Relay** 會自動接手同步，讓你把 DOM 直接從 Chrome 拉進 Safari！

> 小提示：如果不方便並排，也可以點擊卡片上的 **`⇄`** 按鈕或工具列的 **`⇄ 全部傳送`**，觀看卡片自動飛越視窗邊界傳送到隔壁視窗；如果卡片被拉到畫面外，點 **`🧲 召回卡片`** 即可一鍵找回。

---

## 專案目錄結構

```text
Cross-site-communication-interaction/
├── index.html                           # 主頁面入口（工具列、螢幕座標舞台、Inspector HUD）
├── scripts/
│   └── dev.mjs                          # 一鍵啟動 Site A (:5173)、Site B (:5174)、WS Relay (:8787)
├── server/
│   └── relay.mjs                        # 極輕量 WebSocket Room Relay（跨站/跨瀏覽器橋接）
├── src/
│   ├── main.ts                          # 應用進入點、跨分頁 Drop 接收、飛越動畫與狀態同步排程
│   ├── types.ts                         # 共用協定與型別定義
│   ├── core/
│   │   ├── screenGeometry.ts            # 實體螢幕座標換算、Pointer 自動校準、邊界穿越偵測
│   │   ├── stateStore.ts                # 共享狀態管理、單調版本衝突解決、HTML XSS 淨化
│   │   ├── transportHub.ts              # 多通道訊息路由器（msgId 去重 + 延遲統計）
│   │   └── transports/
│   │       ├── broadcastTransport.ts    # 同源 BroadcastChannel 傳輸層
│   │       ├── postMessageTransport.ts  # 跨網站 window.open + postMessage + MessageChannel 傳輸層
│   │       └── websocketTransport.ts    # 跨網站 / 跨瀏覽器 WebSocket 傳輸層
│   ├── ui/
│   │   ├── cardRenderer.ts              # 4 種互動 DOM 卡片渲染、setPointerCapture 拖曳與原生 Tab 拖放
│   │   ├── portalEffects.ts             # 螢幕鎖定背景格線、邊界穿越光暈、遠端游標投影
│   │   └── hud.ts                       # 工具列與即時技術監視器（含 SVG Screen-Space Minimap）
│   └── styles/
│       └── main.css                     # Site A / Site B 雙主題深色玻璃擬態樣式
└── tests/
    ├── screenGeometry.test.ts           # 螢幕座標投影、Chrome Offset 校準與邊界穿越單元測試
    └── stateStore.test.ts               # 版本衝突解決、刪除墓碑、XSS 淨化與序列化測試
```

---

## 常用指令

```bash
npm run dev        # 同時啟動 Site A (:5173) + Site B (:5174) + WS Relay (:8787)
npm run typecheck  # TypeScript 型別檢查
npm run test       # 執行 Vitest 單元測試
npm run build      # 建置靜態產物（dist/，靜態部署仍完整支援同源 BroadcastChannel 與跨頁拖放）
```

---

## 延伸閱讀關鍵字

如果你想更深入研究這個領域，以下關鍵字與 Web API 非常值得一看：

- **MDN Broadcast Channel API** — 同源多視窗 Pub/Sub 通訊標準
- **MDN Channel Messaging API (`MessageChannel` / `MessagePort`)** — 跨源點對點高速通道
- **MDN Pointer Events (`setPointerCapture`)** — 跨出視窗邊界不斷線的指標追蹤
- **MDN Window Management API (`window.getScreenDetails()`)** — 多螢幕精準顯示器拓撲查詢（Chromium 實驗性強化 API）
- **Multi-Window Three.js / Creative Coding Demos**（例如 Björn Staal 著名的多視窗 3D 連動實驗，核心同樣是 `screenX/Y` + `localStorage`/`BroadcastChannel` 投影）
