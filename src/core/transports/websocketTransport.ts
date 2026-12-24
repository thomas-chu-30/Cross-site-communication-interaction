import type { SyncEnvelope } from '../../types';

/**
 * Cross-origin & cross-browser WebSocket relay transport.
 * Enables syncing even between completely independent browser windows (or Chrome <-> Safari)
 * where neither BroadcastChannel nor window.opener is available.
 *
 * Gracefully degrades to "offline" when running without the local relay server.
 */
export class WebSocketTransport {
  private ws: WebSocket | null = null;
  private status: 'connected' | 'connecting' | 'offline' = 'offline';
  private closedManually = false;
  private reconnectDelay = 1200;
  private reconnectTimer: number | null = null;
  private onMessageCb: ((env: SyncEnvelope) => void) | null = null;
  private onStatusChangeCb: (() => void) | null = null;

  constructor(private readonly relayUrl: string | null) {}

  public getStatus(): 'connected' | 'connecting' | 'offline' {
    return this.status;
  }

  public start(
    onMessage: (env: SyncEnvelope) => void,
    onStatusChange: () => void,
  ): void {
    this.onMessageCb = onMessage;
    this.onStatusChangeCb = onStatusChange;
    if (!this.relayUrl) return;
    this.connect();
  }

  public send(envelope: SyncEnvelope): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(JSON.stringify(envelope));
    } catch {
      // Ignore send race during disconnect
    }
  }

  public close(): void {
    this.closedManually = true;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.setStatus('offline');
  }

  private connect(): void {
    if (!this.relayUrl || this.closedManually) return;
    this.setStatus('connecting');

    try {
      const url = new URL(this.relayUrl);
      url.searchParams.set('room', 'portal-lab');
      const ws = new WebSocket(url.toString());
      this.ws = ws;

      ws.onopen = () => {
        this.reconnectDelay = 1200;
        this.setStatus('connected');
      };

      ws.onmessage = (event: MessageEvent) => {
        if (typeof event.data !== 'string') return;
        try {
          const parsed = JSON.parse(event.data) as SyncEnvelope;
          if (parsed && typeof parsed === 'object' && 'payload' in parsed) {
            this.onMessageCb?.(parsed);
          }
        } catch {
          // Ignore malformed relay payloads
        }
      };

      ws.onclose = () => {
        this.ws = null;
        this.setStatus('offline');
        this.scheduleReconnect();
      };

      ws.onerror = () => {
        // Error is followed by close event; keep console quiet in static-only mode
      };
    } catch {
      this.setStatus('offline');
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.closedManually || !this.relayUrl) return;
    if (this.reconnectTimer !== null) return;
    const delay = this.reconnectDelay;
    this.reconnectDelay = Math.min(this.reconnectDelay * 1.6, 12000);
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private setStatus(next: 'connected' | 'connecting' | 'offline'): void {
    if (this.status === next) return;
    this.status = next;
    this.onStatusChangeCb?.();
  }
}
