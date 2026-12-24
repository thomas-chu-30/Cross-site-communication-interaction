import './styles/main.css';
import {
  ViewportTracker,
  computeSideBySidePopupRect,
  projectLocalToGlobal,
} from './core/screenGeometry';
import {
  CARD_DRAG_MIME,
  StateStore,
  createCard,
  deserializeCardFromTransfer,
} from './core/stateStore';
import { TransportHub } from './core/transportHub';
import type { CardKind, DomCard, SiteTheme, SyncPayload } from './types';
import { CardRenderer } from './ui/cardRenderer';
import { Hud } from './ui/hud';
import { PortalEffects } from './ui/portalEffects';

function resolveSiteConfig(): {
  siteId: SiteTheme;
  siteName: string;
  pairOrigin: string | null;
  relayUrl: string | null;
} {
  const params = new URLSearchParams(window.location.search);
  const envSite = (import.meta.env.VITE_SITE_ID as string | undefined) || '';
  const querySite = params.get('site') || '';
  const portBasedSite: SiteTheme = window.location.port === '5174' ? 'site-b' : 'site-a';

  const siteId: SiteTheme =
    querySite === 'site-b' || envSite === 'site-b'
      ? 'site-b'
      : querySite === 'site-a' || envSite === 'site-a'
        ? 'site-a'
        : portBasedSite;

  const siteName =
    (import.meta.env.VITE_SITE_NAME as string | undefined) ||
    (siteId === 'site-a' ? 'Portal Alpha (Site A)' : 'Portal Beta (Site B)');

  const envPair = import.meta.env.VITE_PAIR_ORIGIN as string | undefined;
  let pairOrigin: string | null = envPair || null;
  if (!pairOrigin && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
    if (window.location.port === '5173') pairOrigin = `http://${window.location.hostname}:5174`;
    else if (window.location.port === '5174') pairOrigin = `http://${window.location.hostname}:5173`;
  }

  const relayUrl =
    (import.meta.env.VITE_RELAY_URL as string | undefined) ||
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
      ? 'ws://127.0.0.1:8787'
      : null);

  return { siteId, siteName, pairOrigin, relayUrl };
}

function bootstrap(): void {
  const config = resolveSiteConfig();
  const windowId = `win-${config.siteId}-${Math.random().toString(36).slice(2, 8)}`;

  document.documentElement.dataset.site = config.siteId;
  document.title = `${config.siteName} — Cross-Site DOM Portal Lab`;

  const toolbarEl = document.getElementById('toolbar')!;
  const stageEl = document.getElementById('stage')!;
  const gridLayer = document.getElementById('grid-layer')!;
  const effectsLayer = document.getElementById('portal-effects')!;
  const cursorsLayer = document.getElementById('peer-cursors')!;
  const cardsLayer = document.getElementById('cards-layer')!;
  const dropOverlay = document.getElementById('drop-overlay')!;
  const hudEl = document.getElementById('hud')!;

  const tracker = new ViewportTracker(windowId, config.siteId, config.siteName);
  const store = new StateStore();
  const hub = new TransportHub(windowId, {
    pairOrigin: config.pairOrigin,
    relayUrl: config.relayUrl,
  });

  const portalEffects = new PortalEffects(gridLayer, effectsLayer, cursorsLayer);

  // Smooth card flight animations (used by "Beam to Peer" & "Recall")
  const animations = new Map<
    string,
    {
      startX: number;
      startY: number;
      targetX: number;
      targetY: number;
      startedAt: number;
      durationMs: number;
    }
  >();

  let lastCursorSentAt = 0;

  const cardRenderer = new CardRenderer(cardsLayer, {
    getViewport: () => tracker.getViewport(),
    getWindowId: () => windowId,
    onCardDragStart: (card) => {
      animations.delete(card.id);
      const nextZ = store.nextZIndex();
      store.moveCard({
        cardId: card.id,
        globalX: card.globalX,
        globalY: card.globalY,
        zIndex: nextZ,
        draggingBy: windowId,
        version: card.version + 1,
        updatedAt: Date.now(),
      });
    },
    onCardMove: (cardId, globalX, globalY, draggingBy) => {
      const existing = store.getCard(cardId);
      if (!existing) return;
      const version = existing.version + 1;
      const updatedAt = Date.now();
      const updated = store.moveCard({
        cardId,
        globalX,
        globalY,
        zIndex: existing.zIndex,
        draggingBy,
        version,
        updatedAt,
      });
      if (!updated) return;
      hub.send({
        type: 'CARD_MOVE',
        cardId,
        globalX,
        globalY,
        zIndex: updated.zIndex,
        draggingBy,
        version,
        updatedAt,
      });
    },
    onCardUpdate: (nextCard) => {
      store.upsertCard(nextCard);
      hub.send({ type: 'CARD_UPSERT', card: nextCard });
    },
    onCardDelete: (cardId) => {
      const existing = store.getCard(cardId);
      const version = (existing?.version ?? 0) + 1;
      store.deleteCard(cardId, version);
      hub.send({ type: 'CARD_DELETE', cardId, version });
    },
    onCardBeam: (cardId) => {
      beamCardToNearestPeer(cardId);
    },
    onCursorMove: (globalX, globalY, draggingCardId) => {
      const now = Date.now();
      if (now - lastCursorSentAt < 25) return;
      lastCursorSentAt = now;
      hub.send({
        type: 'CURSOR_MOVE',
        cursor: {
          windowId,
          siteId: config.siteId,
          globalX,
          globalY,
          draggingCardId,
          updatedAt: now,
        },
      });
    },
  });

  const hud = new Hud(toolbarEl, hudEl, config, {
    onOpenCrossOriginPeer: () => {
      const targetUrl =
        config.pairOrigin ||
        `${window.location.origin}${window.location.pathname}?site=${
          config.siteId === 'site-a' ? 'site-b' : 'site-a'
        }`;
      openSideBySideWindow(targetUrl);
    },
    onOpenSameOriginPeer: () => {
      const url = `${window.location.origin}${window.location.pathname}?site=${config.siteId}`;
      openSideBySideWindow(url);
    },
    onSpawnCard: (kind: CardKind) => {
      const vp = tracker.getViewport();
      const jitter = Math.round((Math.random() - 0.5) * 90);
      const globalX = vp.viewportX + Math.max(40, Math.round(vp.width / 2 - 140 + jitter));
      const globalY = vp.viewportY + Math.max(88, Math.round(vp.height / 2 - 110 + jitter));
      const card = createCard(kind, config.siteId, globalX, globalY, store.nextZIndex());
      store.upsertCard(card);
      hub.send({ type: 'CARD_UPSERT', card });
    },
    onRecallCards: () => {
      const vp = tracker.getViewport();
      const cards = store.getCards();
      cards.forEach((card, index) => {
        const col = index % 2;
        const row = Math.floor(index / 2);
        const targetX = vp.viewportX + 48 + col * Math.min(300, Math.max(120, vp.width - 340));
        const targetY = vp.viewportY + 96 + row * 120;
        startCardAnimation(card, targetX, targetY, 420);
      });
    },
    onBeamAllToPeer: () => {
      const peers = store.getPeers();
      if (peers.length === 0) {
        alert('尚未偵測到其他已開啟的視窗！請先點「開啟跨網站」或「同源新視窗」並排。');
        return;
      }
      const targetPeer = peers[0];
      const cards = store.getCards();
      cards.forEach((card, idx) => {
        const targetX =
          targetPeer.viewportX + 44 + (idx % 2) * Math.min(280, Math.max(80, targetPeer.width - 320));
        const targetY = targetPeer.viewportY + 92 + Math.floor(idx / 2) * 110;
        startCardAnimation(card, targetX, targetY, 560);
      });
    },
  });

  function openSideBySideWindow(url: string): void {
    const vp = tracker.getViewport();
    const screenAny = window.screen as Screen & { availLeft?: number; availTop?: number };
    const rect = computeSideBySidePopupRect(vp, {
      availLeft: screenAny.availLeft ?? 0,
      availTop: screenAny.availTop ?? 0,
      availWidth: window.screen.availWidth,
      availHeight: window.screen.availHeight,
    });
    const win = hub.openPairedWindow(url, rect);
    if (!win) {
      alert('瀏覽器阻擋了彈出視窗，請允許 localhost 彈出視窗，或手動開新視窗前往 ' + url);
    }
  }

  function startCardAnimation(
    card: DomCard,
    targetX: number,
    targetY: number,
    durationMs: number,
  ): void {
    animations.set(card.id, {
      startX: card.globalX,
      startY: card.globalY,
      targetX,
      targetY,
      startedAt: performance.now(),
      durationMs,
    });
  }

  function beamCardToNearestPeer(cardId: string): void {
    const card = store.getCard(cardId);
    if (!card) return;
    const peers = store.getPeers();
    if (peers.length === 0) {
      alert('尚未連線其他視窗，請先點擊上方「開啟跨網站」或「同源新視窗」！');
      return;
    }

    // Choose a peer that does NOT currently contain the center of the card
    const cx = card.globalX + card.width / 2;
    const cy = card.globalY + card.height / 2;
    const otherPeer =
      peers.find(
        (p) => cx < p.viewportX || cx > p.viewportX + p.width || cy < p.viewportY || cy > p.viewportY + p.height,
      ) ?? peers[0];

    const targetX = otherPeer.viewportX + Math.max(32, Math.round((otherPeer.width - card.width) / 2));
    const targetY = otherPeer.viewportY + Math.max(88, Math.round((otherPeer.height - card.height) / 2));
    startCardAnimation(card, targetX, targetY, 520);
  }

  // Native HTML5 Cross-Tab Drag & Drop Receiver
  let dragDepth = 0;

  stageEl.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer?.types.includes(CARD_DRAG_MIME)) return;
    dragDepth += 1;
    dropOverlay.hidden = false;
  });

  stageEl.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types.includes(CARD_DRAG_MIME)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  });

  stageEl.addEventListener('dragleave', () => {
    if (dragDepth > 0) dragDepth -= 1;
    if (dragDepth === 0) dropOverlay.hidden = true;
  });

  stageEl.addEventListener('drop', (e) => {
    dragDepth = 0;
    dropOverlay.hidden = true;
    const raw = e.dataTransfer?.getData(CARD_DRAG_MIME);
    if (!raw) return;
    e.preventDefault();

    const parsed = deserializeCardFromTransfer(raw);
    if (!parsed) return;

    const vp = tracker.getViewport();
    const { globalX, globalY } = projectLocalToGlobal(
      e.clientX - parsed.width / 2,
      e.clientY - parsed.height / 2,
      vp,
    );

    const existing = store.getCard(parsed.id);
    const landed: DomCard = {
      ...parsed,
      globalX,
      globalY,
      zIndex: store.nextZIndex(),
      version: Math.max(parsed.version, existing?.version ?? 0) + 1,
      updatedAt: Date.now(),
    };

    store.upsertCard(landed);
    hub.send({ type: 'CARD_UPSERT', card: landed });
  });

  // Broadcast subtle remote pointer even when not dragging
  stageEl.addEventListener(
    'pointermove',
    (e) => {
      if (cardRenderer.isDragging()) return;
      const now = Date.now();
      if (now - lastCursorSentAt < 45) return;
      lastCursorSentAt = now;
      const vp = tracker.getViewport();
      hub.send({
        type: 'CURSOR_MOVE',
        cursor: {
          windowId,
          siteId: config.siteId,
          globalX: vp.viewportX + e.clientX,
          globalY: vp.viewportY + e.clientY,
          draggingCardId: null,
          updatedAt: now,
        },
      });
    },
    { passive: true },
  );

  // Incoming sync protocol handler
  let receivedRemoteSnapshot = false;

  hub.onMessage((payload: SyncPayload) => {
    switch (payload.type) {
      case 'WINDOW_HELLO':
        store.upsertPeer(payload.viewport);
        hub.send({
          type: 'STATE_SNAPSHOT',
          cards: store.getCards(),
          viewport: tracker.getViewport(),
        });
        break;
      case 'WINDOW_GEOMETRY':
        store.upsertPeer(payload.viewport);
        break;
      case 'WINDOW_BYE':
        store.removePeer(payload.windowId);
        break;
      case 'STATE_REQUEST':
        hub.send({
          type: 'STATE_SNAPSHOT',
          cards: store.getCards(),
          viewport: tracker.getViewport(),
        });
        break;
      case 'STATE_SNAPSHOT':
        receivedRemoteSnapshot = true;
        store.upsertPeer(payload.viewport);
        store.mergeSnapshot(payload.cards);
        break;
      case 'CARD_UPSERT':
        animations.delete(payload.card.id);
        store.upsertCard(payload.card);
        break;
      case 'CARD_MOVE':
        animations.delete(payload.cardId);
        store.moveCard(payload);
        break;
      case 'CARD_DELETE':
        animations.delete(payload.cardId);
        store.deleteCard(payload.cardId, payload.version);
        break;
      case 'CURSOR_MOVE':
        store.upsertCursor(payload.cursor);
        break;
    }
  });

  let renderScheduled = false;
  function scheduleRender(): void {
    if (renderScheduled) return;
    renderScheduled = true;
    requestAnimationFrame(() => {
      renderScheduled = false;
      renderNow();
    });
  }

  function renderNow(): void {
    const vp = tracker.getViewport();
    const cards = store.getCards();
    cardRenderer.cacheLatestCards(cards);
    const { crossingCards, anyEdge } = cardRenderer.render(cards, vp);

    portalEffects.update({
      viewport: vp,
      crossingEdges: anyEdge,
      cursors: store.getCursors(),
    });

    hud.update({
      viewport: vp,
      peers: store.getPeers(),
      cards,
      transport: hub.getStatus(),
      crossingCards,
    });
  }

  // Drive smooth spring-eased card flight animations
  function tickAnimations(now: number): void {
    if (animations.size > 0) {
      for (const [cardId, anim] of animations) {
        const card = store.getCard(cardId);
        if (!card) {
          animations.delete(cardId);
          continue;
        }
        const t = Math.min(1, (now - anim.startedAt) / anim.durationMs);
        // Ease out cubic
        const ease = 1 - Math.pow(1 - t, 3);
        const x = anim.startX + (anim.targetX - anim.startX) * ease;
        const y = anim.startY + (anim.targetY - anim.startY) * ease;
        const version = card.version + 1;
        const updatedAt = Date.now();
        store.moveCard({
          cardId,
          globalX: x,
          globalY: y,
          zIndex: card.zIndex,
          draggingBy: t < 1 ? windowId : null,
          version,
          updatedAt,
        });
        hub.send({
          type: 'CARD_MOVE',
          cardId,
          globalX: x,
          globalY: y,
          zIndex: card.zIndex,
          draggingBy: t < 1 ? windowId : null,
          version,
          updatedAt,
        });
        if (t >= 1) {
          animations.delete(cardId);
        }
      }
    }
    requestAnimationFrame(tickAnimations);
  }
  requestAnimationFrame(tickAnimations);

  store.subscribe(scheduleRender);
  hub.onStatusChange((status) => {
    scheduleRender();
    // Whenever a new MessagePort or WebSocket connects, announce ourselves & sync state
    if (status.messagePort === 'connected' || status.websocket === 'connected') {
      hub.send({ type: 'WINDOW_HELLO', viewport: tracker.getViewport() });
      hub.send({ type: 'STATE_REQUEST', requesterId: windowId });
    }
  });

  tracker.subscribe((vp) => {
    hub.send({ type: 'WINDOW_GEOMETRY', viewport: vp });
    scheduleRender();
  });

  // Start subsystems
  hub.start();
  tracker.start();

  // Announce presence and ask any existing window for state
  hub.send({ type: 'WINDOW_HELLO', viewport: tracker.getViewport() });
  hub.send({ type: 'STATE_REQUEST', requesterId: windowId });

  // Seed starter interactive DOM cards only if no peer already populated the world
  window.setTimeout(() => {
    if (!receivedRemoteSnapshot && store.getCards().length === 0) {
      const created = store.seedStarterCards(tracker.getViewport());
      for (const card of created) {
        hub.send({ type: 'CARD_UPSERT', card });
      }
    }
    renderNow();
  }, 420);

  // Periodic heartbeat & stale peer cleanup
  window.setInterval(() => {
    hub.send({ type: 'WINDOW_GEOMETRY', viewport: tracker.getViewport() });
    store.pruneStalePeers();
  }, 2000);

  window.addEventListener('beforeunload', () => {
    hub.send({ type: 'WINDOW_BYE', windowId });
    tracker.stop();
    hub.stop();
  });

  renderNow();
}

bootstrap();
