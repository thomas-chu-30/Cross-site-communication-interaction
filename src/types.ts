export type SiteTheme = 'site-a' | 'site-b';

export type TransportKind = 'broadcast' | 'message-port' | 'websocket';

export type CardKind = 'note' | 'counter' | 'canvas' | 'html';

export interface WindowViewport {
  windowId: string;
  siteId: SiteTheme;
  siteName: string;
  origin: string;
  /** Physical CSS-pixel X coordinate of viewport (0, 0) on the OS screen */
  viewportX: number;
  /** Physical CSS-pixel Y coordinate of viewport (0, 0) on the OS screen */
  viewportY: number;
  /** Outer window coordinates reported by window.screenX / screenY */
  screenX: number;
  screenY: number;
  /** Viewport inner dimensions */
  width: number;
  height: number;
  /** Outer browser window dimensions */
  outerWidth: number;
  outerHeight: number;
  /** Estimated or pointer-calibrated browser chrome offset */
  chromeOffsetX: number;
  chromeOffsetY: number;
  calibrated: boolean;
  lastSeen: number;
}

export interface StrokePoint {
  x: number;
  y: number;
}

export interface CanvasStroke {
  color: string;
  size: number;
  points: StrokePoint[];
}

export interface DomCard {
  id: string;
  kind: CardKind;
  title: string;
  /** Global OS screen-space CSS pixel coordinates */
  globalX: number;
  globalY: number;
  width: number;
  height: number;
  zIndex: number;
  accent: string;
  /** Origin site where this card was created */
  originSite: SiteTheme;
  /** Last window currently dragging this card (null when idle) */
  draggingBy: string | null;
  /** Monotonic state version for last-write-wins sync */
  version: number;
  updatedAt: number;
  /** Kind-specific interactive DOM payloads */
  text?: string;
  count?: number;
  step?: number;
  sliderValue?: number;
  htmlSnippet?: string;
  strokes?: CanvasStroke[];
}

export interface RemoteCursor {
  windowId: string;
  siteId: SiteTheme;
  globalX: number;
  globalY: number;
  draggingCardId: string | null;
  updatedAt: number;
}

export type SyncPayload =
  | {
      type: 'WINDOW_HELLO';
      viewport: WindowViewport;
    }
  | {
      type: 'WINDOW_GEOMETRY';
      viewport: WindowViewport;
    }
  | {
      type: 'WINDOW_BYE';
      windowId: string;
    }
  | {
      type: 'STATE_REQUEST';
      requesterId: string;
    }
  | {
      type: 'STATE_SNAPSHOT';
      cards: DomCard[];
      viewport: WindowViewport;
    }
  | {
      type: 'CARD_UPSERT';
      card: DomCard;
    }
  | {
      type: 'CARD_MOVE';
      cardId: string;
      globalX: number;
      globalY: number;
      zIndex: number;
      draggingBy: string | null;
      version: number;
      updatedAt: number;
    }
  | {
      type: 'CARD_DELETE';
      cardId: string;
      version: number;
    }
  | {
      type: 'CURSOR_MOVE';
      cursor: RemoteCursor;
    };

export interface SyncEnvelope {
  msgId: string;
  senderId: string;
  sentAt: number;
  payload: SyncPayload;
}

export interface TransportStatus {
  broadcast: 'active' | 'unsupported';
  messagePort: 'connected' | 'listening' | 'idle';
  messagePortPeers: number;
  websocket: 'connected' | 'connecting' | 'offline';
  lastTransport: TransportKind | null;
  messagesSent: number;
  messagesReceived: number;
  lastLatencyMs: number | null;
}

export interface CrossingEdges {
  left: boolean;
  right: boolean;
  top: boolean;
  bottom: boolean;
  any: boolean;
}
