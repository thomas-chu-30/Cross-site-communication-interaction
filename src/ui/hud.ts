import type {
  CardKind,
  DomCard,
  SiteTheme,
  TransportStatus,
  WindowViewport,
} from '../types';

export interface HudCallbacks {
  onOpenCrossOriginPeer: () => void;
  onOpenSameOriginPeer: () => void;
  onSpawnCard: (kind: CardKind) => void;
  onRecallCards: () => void;
  onBeamAllToPeer: () => void;
}

export class Hud {
  private inspectorOpen = true;
  private statusEl!: HTMLElement;
  private geometryEl!: HTMLElement;
  private peersEl!: HTMLElement;
  private minimapSvg!: SVGSVGElement;
  private peerCountPill!: HTMLElement;
  private inspectorBody!: HTMLElement;
  private toggleBtn!: HTMLButtonElement;

  constructor(
    private readonly toolbarEl: HTMLElement,
    private readonly hudEl: HTMLElement,
    private readonly config: {
      siteId: SiteTheme;
      siteName: string;
      pairOrigin: string | null;
    },
    private readonly callbacks: HudCallbacks,
  ) {
    this.renderToolbar();
    this.renderInspectorShell();
  }

  private renderToolbar(): void {
    const pairLabel = this.config.pairOrigin
      ? this.config.siteId === 'site-a'
        ? 'Site B (:5174) (跨網站)'
        : 'Site A (:5173) (跨網站)'
      : this.config.siteId === 'site-a'
        ? 'Portal Beta 並排視窗'
        : 'Portal Alpha 並排視窗';
    this.toolbarEl.innerHTML = `
      <div class="toolbar-left">
        <div class="site-badge ${this.config.siteId}">
          <span class="site-dot"></span>
          <strong>${this.config.siteName}</strong>
          <span class="site-origin">${window.location.origin}</span>
        </div>
        <span class="peer-pill" id="peer-count-pill">Peers: 0</span>
      </div>

      <div class="toolbar-center">
        <button type="button" class="tool-btn primary" data-action="open-cross">
          ⚡ 開啟 ${pairLabel}
        </button>
        <button type="button" class="tool-btn" data-action="open-same">
          ⧉ 同源新視窗
        </button>
        <span class="toolbar-divider"></span>
        <button type="button" class="tool-btn subtle" data-spawn="note">+ Note</button>
        <button type="button" class="tool-btn subtle" data-spawn="counter">+ Counter</button>
        <button type="button" class="tool-btn subtle" data-spawn="canvas">+ Canvas</button>
        <button type="button" class="tool-btn subtle" data-spawn="html">+ HTML</button>
      </div>

      <div class="toolbar-right">
        <button type="button" class="tool-btn" data-action="recall" title="將所有卡片召回目前視窗中央">
          🧲 召回卡片
        </button>
        <button type="button" class="tool-btn" data-action="beam-all" title="把全部卡片飛越邊界傳送到隔壁視窗">
          ⇄ 全部傳送
        </button>
        <button type="button" class="tool-btn subtle" data-action="toggle-hud">
          Inspector
        </button>
      </div>
    `;

    this.peerCountPill = this.toolbarEl.querySelector('#peer-count-pill') as HTMLElement;
    this.toggleBtn = this.toolbarEl.querySelector('[data-action="toggle-hud"]') as HTMLButtonElement;

    this.toolbarEl.addEventListener('click', (e) => {
      const target = (e.target as HTMLElement).closest('button');
      if (!target) return;

      const spawn = target.dataset.spawn as CardKind | undefined;
      if (spawn) {
        this.callbacks.onSpawnCard(spawn);
        return;
      }

      switch (target.dataset.action) {
        case 'open-cross':
          this.callbacks.onOpenCrossOriginPeer();
          break;
        case 'open-same':
          this.callbacks.onOpenSameOriginPeer();
          break;
        case 'recall':
          this.callbacks.onRecallCards();
          break;
        case 'beam-all':
          this.callbacks.onBeamAllToPeer();
          break;
        case 'toggle-hud':
          this.inspectorOpen = !this.inspectorOpen;
          this.inspectorBody.hidden = !this.inspectorOpen;
          this.hudEl.classList.toggle('collapsed', !this.inspectorOpen);
          this.toggleBtn.classList.toggle('active', this.inspectorOpen);
          break;
      }
    });

    this.toggleBtn.classList.add('active');
  }

  private renderInspectorShell(): void {
    this.hudEl.innerHTML = `
      <div class="hud-header">
        <span>🛰️ Screen-Space & Transport Inspector</span>
        <span class="hud-hint">拖曳卡片穿過視窗邊緣試試</span>
      </div>
      <div class="hud-body" id="hud-body">
        <section class="hud-section">
          <div class="hud-label">Screen-Space World Minimap</div>
          <svg id="hud-minimap" class="hud-minimap" viewBox="0 0 260 118"></svg>
        </section>
        <section class="hud-section">
          <div class="hud-label">Active Transports</div>
          <div id="hud-transports" class="hud-grid"></div>
        </section>
        <section class="hud-section">
          <div class="hud-label">This Viewport Geometry</div>
          <div id="hud-geometry" class="hud-mono"></div>
        </section>
        <section class="hud-section">
          <div class="hud-label">Connected Windows</div>
          <div id="hud-peers" class="hud-peers"></div>
        </section>
      </div>
    `;

    this.inspectorBody = this.hudEl.querySelector('#hud-body') as HTMLElement;
    this.minimapSvg = this.hudEl.querySelector('#hud-minimap') as unknown as SVGSVGElement;
    this.statusEl = this.hudEl.querySelector('#hud-transports') as HTMLElement;
    this.geometryEl = this.hudEl.querySelector('#hud-geometry') as HTMLElement;
    this.peersEl = this.hudEl.querySelector('#hud-peers') as HTMLElement;
  }

  public update(params: {
    viewport: WindowViewport;
    peers: WindowViewport[];
    cards: DomCard[];
    transport: TransportStatus;
    crossingCards: number;
  }): void {
    const { viewport, peers, cards, transport, crossingCards } = params;

    this.peerCountPill.textContent =
      crossingCards > 0
        ? `Peers: ${peers.length} · ⚡ ${crossingCards} Crossing`
        : `Peers: ${peers.length}`;
    this.peerCountPill.classList.toggle('has-peers', peers.length > 0);
    this.peerCountPill.classList.toggle('is-crossing', crossingCards > 0);

    if (!this.inspectorOpen) return;

    this.statusEl.innerHTML = `
      <div class="t-row">
        <span>BroadcastChannel (同源)</span>
        <span class="pill ${transport.broadcast === 'active' ? 'ok' : 'muted'}">${transport.broadcast}</span>
      </div>
      <div class="t-row">
        <span>MessageChannel (跨站 P2P)</span>
        <span class="pill ${transport.messagePort === 'connected' ? 'ok' : 'muted'}">${
          transport.messagePort === 'connected'
            ? `connected (${transport.messagePortPeers})`
            : transport.messagePort
        }</span>
      </div>
      <div class="t-row">
        <span>WebSocket Relay (跨站/跨瀏覽器)</span>
        <span class="pill ${
          transport.websocket === 'connected'
            ? 'ok'
            : transport.websocket === 'connecting'
              ? 'warn'
              : 'muted'
        }">${transport.websocket === 'offline' && !this.config.pairOrigin ? 'local only' : transport.websocket}</span>
      </div>
      <div class="t-meta">
        TX ${transport.messagesSent} · RX ${transport.messagesReceived}
        ${transport.lastTransport ? `· Last: ${transport.lastTransport}` : ''}
        ${transport.lastLatencyMs !== null ? ` (${transport.lastLatencyMs}ms)` : ''}
      </div>
    `;

    this.geometryEl.innerHTML = `
      <div>Viewport: <strong>(${viewport.viewportX}, ${viewport.viewportY})</strong> · ${viewport.width}×${viewport.height}</div>
      <div>Chrome Offset: (${viewport.chromeOffsetX}, ${viewport.chromeOffsetY})
        <span class="calib-tag ${viewport.calibrated ? 'ok' : ''}">${
          viewport.calibrated ? '✓ pointer-calibrated' : '~ estimated'
        }</span>
      </div>
    `;

    if (peers.length === 0) {
      this.peersEl.innerHTML =
        '<div class="peer-empty">尚未連線其他視窗 — 點上方「開啟跨網站」或再開一個視窗並排即可體驗！</div>';
    } else {
      this.peersEl.innerHTML = peers
        .map(
          (p) => `
          <div class="peer-item">
            <span class="site-dot ${p.siteId}"></span>
            <span class="peer-name">${p.siteName}</span>
            <span class="peer-pos">(${p.viewportX}, ${p.viewportY}) ${p.width}×${p.height}</span>
          </div>`,
        )
        .join('');
    }

    this.renderMinimap(viewport, peers, cards);
  }

  private renderMinimap(
    selfVp: WindowViewport,
    peers: WindowViewport[],
    cards: DomCard[],
  ): void {
    const allWindows = [selfVp, ...peers];

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const w of allWindows) {
      minX = Math.min(minX, w.viewportX);
      minY = Math.min(minY, w.viewportY);
      maxX = Math.max(maxX, w.viewportX + w.width);
      maxY = Math.max(maxY, w.viewportY + w.height);
    }
    for (const c of cards) {
      minX = Math.min(minX, c.globalX);
      minY = Math.min(minY, c.globalY);
      maxX = Math.max(maxX, c.globalX + c.width);
      maxY = Math.max(maxY, c.globalY + c.height);
    }

    const pad = 80;
    minX -= pad;
    minY -= pad;
    maxX += pad;
    maxY += pad;

    const worldW = Math.max(400, maxX - minX);
    const worldH = Math.max(200, maxY - minY);
    const svgW = 260;
    const svgH = 118;
    const scale = Math.min((svgW - 12) / worldW, (svgH - 12) / worldH);
    const offsetX = (svgW - worldW * scale) / 2;
    const offsetY = (svgH - worldH * scale) / 2;

    const tx = (x: number) => offsetX + (x - minX) * scale;
    const ty = (y: number) => offsetY + (y - minY) * scale;

    const winRects = allWindows
      .map((w) => {
        const isSelf = w.windowId === selfVp.windowId;
        const stroke = w.siteId === 'site-a' ? '#38bdf8' : '#34d399';
        const fill =
          w.siteId === 'site-a' ? 'rgba(56, 189, 248, 0.14)' : 'rgba(52, 211, 153, 0.14)';
        return `
          <rect
            x="${tx(w.viewportX).toFixed(1)}"
            y="${ty(w.viewportY).toFixed(1)}"
            width="${Math.max(8, w.width * scale).toFixed(1)}"
            height="${Math.max(8, w.height * scale).toFixed(1)}"
            rx="3"
            fill="${fill}"
            stroke="${stroke}"
            stroke-width="${isSelf ? '1.8' : '1.1'}"
            stroke-dasharray="${isSelf ? '' : '3 2'}"
          />
          <text
            x="${(tx(w.viewportX) + 4).toFixed(1)}"
            y="${(ty(w.viewportY) + 11).toFixed(1)}"
            fill="${stroke}"
            font-size="8"
            font-family="ui-monospace, monospace"
          >${w.siteId === 'site-a' ? 'A' : 'B'}${isSelf ? ' (you)' : ''}</text>
        `;
      })
      .join('');

    const cardRects = cards
      .map(
        (c) => `
        <rect
          x="${tx(c.globalX).toFixed(1)}"
          y="${ty(c.globalY).toFixed(1)}"
          width="${Math.max(5, c.width * scale).toFixed(1)}"
          height="${Math.max(4, c.height * scale).toFixed(1)}"
          rx="1.5"
          fill="${c.accent}"
          fill-opacity="0.82"
          stroke="#0f172a"
          stroke-width="0.6"
        />
      `,
      )
      .join('');

    this.minimapSvg.innerHTML = winRects + cardRects;
  }
}
