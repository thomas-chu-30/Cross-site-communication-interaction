<p align="center">
  <img src="./assets/banner.jpg" alt="Cross-Site DOM Portal Lab Banner" width="100%" />
</p>

# Cross-Site DOM Portal Lab

**Language:** [English](#english) | [繁體中文](#繁體中文)

**Live Demo (GitHub Pages):** https://thomas-chu-30.github.io/Cross-site-communication-interaction/

---

<a id="english"></a>

## English

> An interactive lab that unpacks and implements the browser technologies behind **dragging live DOM elements straight across the frame of one browser window seamlessly into another website, window, or tab**.

> **About the Live Demo:** The static GitHub Pages build works out of the box with `BroadcastChannel`, `window.open` + `postMessage` / `MessageChannel`, and native HTML5 Cross-Tab Drag & Drop (click **`⚡ 開啟 Portal Beta 並排視窗`** in the toolbar to try it immediately). To test **two distinct origins (`:5173` ↔ `:5174`)** and **cross-browser transfer (e.g., Chrome ↔ Safari)** via WebSocket Relay, run the lab locally using the [Quick Start](#quick-start) guide below.

### What Technology Powers This Effect?

You have probably seen viral creative-coding demos where two browser windows sit side by side: you drag a DOM card toward the edge of Window A, and it appears to **pass straight through the browser bezel**, emerging smoothly into Window B where you can continue interacting with it or drag it right back.

#### Busting a Common Myth

Because of the browser's **Same-Origin Policy** and **Process / Site Isolation**:

> **A browser cannot literally split a single live DOM node in half and render it across two separate browser windows or origins simultaneously.**

Instead, this seamless "inter-window portal" illusion is engineered by combining **two core techniques** (plus a **third native mechanism** for overlapping tabs inside the same browser window):

1. **Screen-Space Coordinate Projection**
   Every window shares a unified **physical screen coordinate space**. When a card straddles the boundary between two windows, Window A renders its left half (naturally clipped at Viewport A's right edge) whilst Window B renders its right half (clipped at Viewport B's left edge) — creating a pixel-aligned illusion that the DOM literally crosses the window border.
2. **Real-Time Cross-Window & Cross-Origin State Synchronisation**
   Using native browser messaging APIs (`BroadcastChannel` for same-origin, `window.open` + `postMessage` + `MessageChannel` for zero-server cross-origin P2P, and a lightweight `WebSocket` relay for independent browsers), all windows synchronise card positions, window geometry, and live interactive DOM state at 60 fps.
3. **Native HTML5 Drag & Drop API (`DataTransfer`)**
   When two sites are open as **different tabs inside the same browser window** (not side by side), dragging the card's `↗ Tab` handle serialises its DOM state into `DataTransfer`, letting you hover over another tab in the browser tab bar and drop the live element straight inside.

---

### Architecture Overview

```mermaid
flowchart LR
  subgraph OS["Global Physical Screen Space (globalX, globalY)"]
    subgraph WinA["Site A (http://localhost:5173)"]
      GeoA["ViewportTracker\nscreenX/Y + Pointer Calibration"]
      RenderA["CardRenderer\nlocalX = globalX - vpA.x"]
    end

    subgraph Hub["Multi-Transport Sync Layer (msgId Deduplication)"]
      BC["BroadcastChannel\n(Same-Origin, Serverless)"]
      MC["postMessage + MessageChannel\n(Cross-Origin P2P, Serverless)"]
      WS["WebSocket Relay :8787\n(Cross-Origin / Cross-Browser)"]
    end

    subgraph WinB["Site B (http://localhost:5174)"]
      GeoB["ViewportTracker\nscreenX/Y + Pointer Calibration"]
      RenderB["CardRenderer\nlocalX = globalX - vpB.x"]
    end
  end

  GeoA <--> Hub
  RenderA <--> Hub
  Hub <--> GeoB
  Hub <--> RenderB
```

---

### Deep Dive: 4 Key Engineering Details

#### 1. Screen-Space Coordinates & Browser Chrome Calibration

`window.screenX` and `window.screenY` report the top-left corner of the **outer browser window** (including tabs, address bar, and bookmarks bar), not the inner DOM viewport `(0, 0)`. Relying on `window.screenY` alone causes vertical misalignment whenever two windows have different toolbars or docked DevTools.

[`src/core/screenGeometry.ts`](./src/core/screenGeometry.ts) solves this in two stages:

1. **Initial Estimation (works immediately on load):**
   ```ts
   chromeOffsetX = Math.round((window.outerWidth - window.innerWidth) / 2);
   chromeOffsetY = window.outerHeight - window.innerHeight - chromeOffsetX;
   ```
2. **Pixel-Exact Pointer Calibration:**
   On the very first `PointerEvent` inside the viewport, both screen-space and viewport-space cursor coordinates are available simultaneously:
   ```ts
   viewportScreenX = event.screenX - event.clientX;
   viewportScreenY = event.screenY - event.clientY;

   chromeOffsetX = viewportScreenX - window.screenX;
   chromeOffsetY = viewportScreenY - window.screenY;
   ```
   This captures the exact toolbar/chrome offset down to the pixel.
3. **Tracking Window Movement via `requestAnimationFrame`:**
   Browsers fire a `resize` event, but there is **no `window.onmove` event**. A lightweight `rAF` watcher monitors `window.screenX` / `screenY` changes so dragging the browser window itself keeps cards and the background grid anchored in physical screen space.

#### 2. World-to-Viewport Projection

Every DOM card stores its coordinates in **global screen CSS pixels** `(globalX, globalY)`:

```ts
localX = card.globalX - myViewport.viewportX;
localY = card.globalY - myViewport.viewportY;

// Compositor-only GPU transform (60–120 fps, zero layout reflow)
cardEl.style.transform = `translate3d(${localX}px, ${localY}px, 0)`;
```

When a `280px`-wide card sits at `localX = 680` inside an `800px`-wide Window A:
- **Window A** renders `[680, 960]` → the left `120px` is visible and the right `160px` is clipped by the viewport edge.
- **Window B** (positioned adjacent to the right) computes `localX ≈ -120` → the left `120px` is clipped and the right `160px` seamlessly appears at Window B's left edge.

#### 3. Continuous Dragging Beyond the Window Edge (`setPointerCapture`)

Standard drag listeners stop receiving pointer events once the cursor leaves the browser window. Calling `header.setPointerCapture(e.pointerId)` locks the pointer stream to the dragging element:

- Even after your cursor exits Window A, crosses the desktop gap, and hovers over Window B, Window A continues receiving smooth `pointermove` coordinates.
- You can drag a card completely into Window B, release it, and immediately grab it from Window B to pull it back.

#### 4. Comparison of Cross-Window & Cross-Origin Communication APIs

[`src/core/transportHub.ts`](./src/core/transportHub.ts) combines multiple transports with a bounded `msgId` deduplication ring buffer and monotonic card versioning:

| Technology | Cross-Origin Support | Cross-Browser Support (e.g., Chrome ↔ Safari) | Backend Required | Latency | Implementation in This Lab |
| :--- | :---: | :---: | :---: | :---: | :--- |
| **`BroadcastChannel API`** | No (Same-Origin only) | No (Same browser profile) | None | < 1 ms | [`broadcastTransport.ts`](./src/core/transports/broadcastTransport.ts) |
| **`window.open` + `postMessage` + `MessageChannel`** | **Yes** | No (Linked popup/opener) | **None** | < 1 ms | [`postMessageTransport.ts`](./src/core/transports/postMessageTransport.ts) |
| **`WebSocket Relay`** | **Yes** | **Yes** | Tiny relay server | ~1–3 ms | [`websocketTransport.ts`](./src/core/transports/websocketTransport.ts) + [`server/relay.mjs`](./server/relay.mjs) |
| **HTML5 Drag & Drop (`DataTransfer`)** | **Yes** (Cross-tab / cross-site) | OS-dependent | **None** | On drop | [`cardRenderer.ts`](./src/ui/cardRenderer.ts) + [`main.ts`](./src/main.ts) |
| `localStorage` (`storage` event) | No (Same-Origin only) | No (Same browser profile) | None | ~2–5 ms | Legacy fallback (superseded by `BroadcastChannel`) |

**Security Hygiene Built In:**
- **Strict Origin Allowlist:** The `postMessage` handshake verifies `event.origin` against an explicit allowlist before transferring a dedicated `MessageChannel` port (`port2`).
- **Cross-Site HTML Sanitisation:** The Live HTML Snippet card strips `<script>`, `<iframe>`, `on*` attributes, and `javascript:` URIs via `sanitizeHtmlSnippet()` before rendering or syncing across sites.

---

<a id="quick-start"></a>

### Quick Start

Prerequisites: Node.js 18+ (Node 20+ recommended).

```bash
# 1. Install dependencies
npm install

# 2. Launch Site A (:5173), Site B (:5174), and WebSocket Relay (:8787)
npm run dev
```

This starts three local services simultaneously:
- **Site A (`Portal Alpha`)**: `http://localhost:5173` (Cyan / Indigo theme)
- **Site B (`Portal Beta`)**: `http://localhost:5174` (Emerald / Amber theme — a genuinely **different origin**)
- **WebSocket Relay**: `ws://127.0.0.1:8787` (Bridges independent windows and different browsers)

### 5 Experiments to Try

1. **True Cross-Origin Window Crossing (`postMessage` + `MessageChannel`)**
   Open `http://localhost:5173`, click **`⚡ 開啟 Site B (:5174) (跨網站)`**, and drag any DOM card across the gap between the two windows to watch it split live across both sites with neon portal edge indicators.
2. **Real-Time Interactive DOM Sync**
   Park the **Sticky Note** halfway across both windows and type in Site A whilst watching the text appear simultaneously in Site B. Try the **Shared Canvas Pad**, **Counter & Slider**, and **Live HTML Snippet** cards too.
3. **Move the Browser Window Itself**
   Drag a browser window's title bar around your desktop — the background grid and cards stay anchored in physical screen space like looking through a moving glass lens. Open the bottom-right **Inspector** to watch the live SVG **Screen-Space World Minimap**.
4. **Native Cross-Tab Drag & Drop**
   Open both sites in **two tabs inside the same window**. Grab a card's **`↗ Tab`** button, drag it onto the other tab in the browser tab bar until the tab activates, and drop it anywhere on the stage.
5. **Cross-Browser Crossing (Chrome ↔ Safari / Firefox / Arc)**
   Open `http://localhost:5173` in Chrome on the left and `http://localhost:5174` in Safari or Firefox on the right. The local WebSocket Relay automatically synchronises them so you can drag DOM cards straight from one browser into another.

### Project Structure

```text
Cross-site-communication-interaction/
├── .github/workflows/deploy-pages.yml   # Automated GitHub Pages CI/CD deployment
├── index.html                           # Main app shell (toolbar, stage, inspector HUD)
├── scripts/dev.mjs                      # Launches Site A (:5173), Site B (:5174), WS Relay (:8787)
├── server/relay.mjs                     # Lightweight WebSocket room relay server
├── src/
│   ├── main.ts                          # Bootstrap, drop handling, flight animations, sync loop
│   ├── types.ts                         # Shared protocol & state types
│   ├── core/
│   │   ├── screenGeometry.ts            # Screen-space projection, pointer calibration, edge crossing
│   │   ├── stateStore.ts                # Shared state store, version conflict resolution, HTML sanitiser
│   │   ├── transportHub.ts              # Multi-transport router with msgId deduplication
│   │   └── transports/
│   │       ├── broadcastTransport.ts    # Same-origin BroadcastChannel transport
│   │       ├── postMessageTransport.ts  # Cross-origin window.open + postMessage + MessageChannel
│   │       └── websocketTransport.ts    # Cross-origin & cross-browser WebSocket transport
│   ├── ui/
│   │   ├── cardRenderer.ts              # 4 interactive DOM card types, pointer capture & tab drag
│   │   ├── portalEffects.ts             # Screen-anchored grid, portal edge glow, remote cursors
│   │   └── hud.ts                       # Toolbar & Technical Inspector with SVG minimap
│   └── styles/main.css                  # Dual-site dark glassmorphic styles
└── tests/
    ├── screenGeometry.test.ts           # Unit tests for coordinate projection & calibration
    └── stateStore.test.ts               # Unit tests for versioning, tombstones, sanitisation
```

### Scripts

```bash
npm run dev        # Start Site A (:5173) + Site B (:5174) + WebSocket Relay (:8787)
npm run typecheck  # TypeScript strict type-check
npm run test       # Run Vitest unit tests
npm run build      # Build static production bundle (dist/)
```

### Further Reading

- **MDN Broadcast Channel API** — Same-origin multi-window Pub/Sub messaging
- **MDN Channel Messaging API (`MessageChannel` / `MessagePort`)** — Direct cross-origin peer-to-peer channels
- **MDN Pointer Events (`setPointerCapture`)** — Uninterrupted pointer tracking past viewport boundaries
- **MDN Window Management API (`window.getScreenDetails()`)** — Multi-monitor topology inspection

---

<a id="繁體中文"></a>

## 繁體中文

[↑ Back to English](#english)

> 一個互動式實驗室（Lab），深入拆解並實作「**把一個網頁的 DOM 直接拖曳穿過瀏覽器邊框，無縫進入另一個網站 / 瀏覽器視窗或分頁**」背後的完整前端與跨站通訊技術。

> **線上版說明：** GitHub Pages 靜態版開箱即用 `BroadcastChannel` + `window.open / MessageChannel` + 原生 HTML5 跨分頁拖放（點上方 **`⚡ 開啟 Portal Beta 並排視窗`** 即可立即體驗）；若要測試**不同 Port 跨網站（`:5173` ↔ `:5174`）**與**跨不同瀏覽器（Chrome ↔ Safari）**，請依下方快速開始在本機啟動。

### 這個效果到底是什麼技術？

你可能常在社群或創意開發（Creative Coding）影片裡看過這個畫面：
兩個瀏覽器視窗並排在桌面上，使用者在左邊網站抓起一張卡片或元素往右拉，當卡片碰到左邊瀏覽器邊框時，**它直接「穿過」視窗邊界，右半邊即時從右邊網站的視窗邊緣滑出來**；甚至拉到另一個網站後還可以直接編輯、操作，再拉回去。

#### 先破除一個常見迷思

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

### 深入拆解 4 個關鍵技術細節

#### 1. 實體螢幕座標換算與「瀏覽器工具列高度校準」

每個瀏覽器視窗可以透過 `window.screenX` / `window.screenY` 取得**視窗外框左上角**在實體螢幕上的位置，但 DOM 真正繪製的起點 `(0, 0)` 其實是在**網址列、分頁列、書籤列下方**（Viewport）。

如果只用 `window.screenY` 計算，兩個視窗（例如一個開了書籤列或 DevTools、一個沒開）在垂直方向就會對不齊。本專案在 [`src/core/screenGeometry.ts`](./src/core/screenGeometry.ts) 實作了兩段式定位：

1. **初始估算**：透過 `outerWidth - innerWidth` 與 `outerHeight - innerHeight` 估算視窗邊框與工具列高度。
2. **Pointer Event 像素級自動校準**：利用 `event.screenX - event.clientX` 與 `event.screenY - event.clientY` 精準算出 Viewport `(0, 0)` 在螢幕上的真實座標，做到 **1px 不差的跨視窗對齊**。
3. **`requestAnimationFrame` 視窗移動偵測**：因瀏覽器沒有 `window.onmove` 事件，透過 rAF 輕量輪詢 `screenX / screenY`，就算拖動瀏覽器視窗標題列本身，DOM 卡片與背景格線依然精準錨定在實體桌面上。

#### 2. 世界座標 ↔ 本地視窗投影

所有 DOM 卡片統一存成 **實體螢幕座標 `(globalX, globalY)`**，各視窗再投影為 `localX = globalX - myViewport.viewportX`、`localY = globalY - myViewport.viewportY`，並使用 `translate3d(...)` 在 GPU 合成層平滑位移。

#### 3. 滑鼠拖出視窗外不斷線：`setPointerCapture`

使用 Pointer Events API 的 `header.setPointerCapture(e.pointerId)`，即使滑鼠游標移出視窗 A、跨過桌面縫隙進入視窗 B，視窗 A 仍會持續收到連續座標，直到放開為止。

#### 4. 五種跨視窗 / 跨網站通訊技術比較

| 技術 | 跨網站 (Cross-Origin) | 跨不同瀏覽器 (如 Chrome ↔ Safari) | 需要後端伺服器 | 延遲 | 本 Lab 實作位置 |
| :--- | :---: | :---: | :---: | :---: | :--- |
| **`BroadcastChannel API`** | ❌ 同源限用 | ❌ 限同瀏覽器設定檔 | ✅ 免後端 | < 1ms | [`broadcastTransport.ts`](./src/core/transports/broadcastTransport.ts) |
| **`window.open` + `postMessage` + `MessageChannel`** | ✅ **支援跨網站** | ❌ 需由同一瀏覽器開啟關聯視窗 | ✅ **免後端** | < 1ms | [`postMessageTransport.ts`](./src/core/transports/postMessageTransport.ts) |
| **`WebSocket Relay`** | ✅ **支援跨網站** | ✅ **支援跨瀏覽器 / 跨裝置** | ⚠️ 需極輕量中繼 Server | ~1–3ms | [`websocketTransport.ts`](./src/core/transports/websocketTransport.ts) + [`server/relay.mjs`](./server/relay.mjs) |
| **HTML5 Drag & Drop (`DataTransfer`)** | ✅ **支援跨網站 / 跨分頁** | ✅ 視作業系統拖放支援 | ✅ **免後端** | 放開瞬間傳輸 | [`cardRenderer.ts`](./src/ui/cardRenderer.ts) + [`main.ts`](./src/main.ts) |
| `localStorage` (`storage` event) | ❌ 同源限用 | ❌ 限同瀏覽器設定檔 | ✅ 免後端 | ~2–5ms | 歷史相容方案（已被 `BroadcastChannel` 取代） |

#### 跨網站安全設計
- **嚴格驗證 `event.origin` 白名單**：`postMessage` 握手階段只接受預先允許的來源，再轉移專屬 `MessageChannel` 的 `port2`。
- **跨站 HTML Sanitization**：Live HTML Snippet 卡片在渲染與接收遠端狀態前，皆會透過 `sanitizeHtmlSnippet()` 移除 `<script>`、`<iframe>`、`on*` 事件屬性與 `javascript:` URL，防止 XSS。

---

### 快速開始與 5 個建議體驗玩法

```bash
npm install
npm run dev
```

啟動後會同時開啟 **Site A (`http://localhost:5173`)**、**Site B (`http://localhost:5174`)** 與 **WebSocket Relay (`ws://127.0.0.1:8787`)**：

1. **真正跨網站 DOM 穿透**：開啟 Site A 後點 **`⚡ 開啟 Site B (:5174) (跨網站)`**，拖曳卡片跨過兩視窗邊框觀察即時分割與 Portal 光暈。
2. **即時互動 DOM 同步**：將 Sticky Note 停在兩視窗中間直接打字，或體驗 Shared Canvas 畫板、Counter / Slider 與 Live HTML Snippet 同步。
3. **拖動瀏覽器視窗本身**：拖曳視窗標題列移動整個瀏覽器，並打開右下角 **Inspector** 觀察 **Screen-Space World Minimap**。
4. **原生跨分頁拖放（同視窗多 Tab）**：按住卡片右上角 **`↗ Tab`** 拖曳至瀏覽器另一個分頁標題上切換分頁並放下。
5. **跨不同瀏覽器穿透**：左邊用 Chrome 開 `localhost:5173`，右邊用 Safari 或 Firefox 開 `localhost:5174`，由 WebSocket Relay 橋接直接跨瀏覽器拖曳 DOM！
