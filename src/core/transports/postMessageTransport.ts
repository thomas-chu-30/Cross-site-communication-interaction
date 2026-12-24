import type { SyncEnvelope } from '../../types';

interface HandshakeReadyMsg {
  __portalHandshake: 'PORTAL_READY';
  windowId: string;
}

interface HandshakeInitPortMsg {
  __portalHandshake: 'PORTAL_INIT_PORT';
  windowId: string;
}

/**
 * Cross-origin peer-to-peer transport using window.open + postMessage + MessageChannel.
 *
 * Security model:
 *  - Every handshake message validates `event.origin` against an explicit origin allowlist.
 *  - Once verified, a dedicated MessageChannel is created and `port2` is transferred via
 *    Transferable Objects, giving both origins a private, zero-server 60fps channel.
 */
export class PostMessageTransport {
  private ports = new Map<string, MessagePort>();
  private allowedOrigins: Set<string>;
  private onMessageCb: ((env: SyncEnvelope) => void) | null = null;
  private onStatusChangeCb: (() => void) | null = null;
  private retryTimer: number | null = null;

  constructor(
    private readonly windowId: string,
    pairOrigin: string | null,
  ) {
    this.allowedOrigins = new Set<string>([
      window.location.origin,
      'http://localhost:5173',
      'http://localhost:5174',
      'http://127.0.0.1:5173',
      'http://127.0.0.1:5174',
    ]);
    if (pairOrigin) {
      try {
        this.allowedOrigins.add(new URL(pairOrigin).origin);
      } catch {
        // Ignore invalid pair origin string
      }
    }
  }

  public getPeerCount(): number {
    return this.ports.size;
  }

  public getStatus(): 'connected' | 'listening' | 'idle' {
    if (this.ports.size > 0) return 'connected';
    return window.opener ? 'listening' : 'idle';
  }

  public start(
    onMessage: (env: SyncEnvelope) => void,
    onStatusChange: () => void,
  ): void {
    this.onMessageCb = onMessage;
    this.onStatusChangeCb = onStatusChange;
    window.addEventListener('message', this.handleWindowMessage);

    // If this window was opened by another website (Site A -> Site B), initiate handshake
    if (window.opener && !window.opener.closed) {
      this.sendReadyToOpener();
      let attempts = 0;
      this.retryTimer = window.setInterval(() => {
        attempts += 1;
        if (this.ports.size > 0 || !window.opener || window.opener.closed || attempts >= 8) {
          if (this.retryTimer !== null) {
            clearInterval(this.retryTimer);
            this.retryTimer = null;
          }
          return;
        }
        this.sendReadyToOpener();
      }, 350);
    }
  }

  public openPairedWindow(
    url: string,
    rect: { left: number; top: number; width: number; height: number },
  ): Window | null {
    try {
      this.allowedOrigins.add(new URL(url).origin);
    } catch {
      // Ignore malformed URL
    }

    const features = [
      'popup=yes',
      `width=${rect.width}`,
      `height=${rect.height}`,
      `left=${rect.left}`,
      `top=${rect.top}`,
      'noopener=no',
    ].join(',');

    return window.open(url, `portal-peer-${Date.now().toString(36)}`, features);
  }

  public send(envelope: SyncEnvelope, excludePeerId?: string): void {
    for (const [peerId, port] of this.ports) {
      if (peerId === excludePeerId) continue;
      try {
        port.postMessage(envelope);
      } catch {
        this.removePort(peerId);
      }
    }
  }

  public close(): void {
    window.removeEventListener('message', this.handleWindowMessage);
    if (this.retryTimer !== null) {
      clearInterval(this.retryTimer);
      this.retryTimer = null;
    }
    for (const port of this.ports.values()) {
      port.close();
    }
    this.ports.clear();
  }

  private sendReadyToOpener(): void {
    if (!window.opener || window.opener.closed) return;
    const msg: HandshakeReadyMsg = {
      __portalHandshake: 'PORTAL_READY',
      windowId: this.windowId,
    };
    for (const origin of this.allowedOrigins) {
      try {
        window.opener.postMessage(msg, origin);
      } catch {
        // Ignore mismatched origin errors
      }
    }
  }

  private handleWindowMessage = (event: MessageEvent): void => {
    if (!this.allowedOrigins.has(event.origin)) return;
    const data = event.data as Partial<HandshakeReadyMsg | HandshakeInitPortMsg> | null;
    if (!data || typeof data !== 'object') return;

    if (data.__portalHandshake === 'PORTAL_READY' && data.windowId && event.source) {
      // Host side: create a dedicated MessageChannel and transfer port2 to the child origin
      const channel = new MessageChannel();
      this.attachPort(data.windowId, channel.port1);

      const initMsg: HandshakeInitPortMsg = {
        __portalHandshake: 'PORTAL_INIT_PORT',
        windowId: this.windowId,
      };
      try {
        (event.source as Window).postMessage(initMsg, event.origin, [channel.port2]);
      } catch {
        channel.port1.close();
        this.removePort(data.windowId);
      }
      return;
    }

    if (
      data.__portalHandshake === 'PORTAL_INIT_PORT' &&
      data.windowId &&
      event.ports &&
      event.ports.length > 0
    ) {
      // Child side: receive the transferred MessagePort
      this.attachPort(data.windowId, event.ports[0]);
      if (this.retryTimer !== null) {
        clearInterval(this.retryTimer);
        this.retryTimer = null;
      }
    }
  };

  private attachPort(peerId: string, port: MessagePort): void {
    const prev = this.ports.get(peerId);
    if (prev) prev.close();

    port.onmessage = (ev: MessageEvent<SyncEnvelope>) => {
      const env = ev.data;
      if (!env || typeof env !== 'object' || !('payload' in env)) return;

      if (env.payload.type === 'WINDOW_BYE') {
        this.removePort(env.payload.windowId);
      }

      // Star relay: forward to other attached MessagePorts so 3+ cross-origin windows sync too
      if (this.ports.size > 1) {
        this.send(env, peerId);
      }

      this.onMessageCb?.(env);
    };

    port.start();
    this.ports.set(peerId, port);
    this.onStatusChangeCb?.();
  }

  private removePort(peerId: string): void {
    const port = this.ports.get(peerId);
    if (port) {
      port.close();
      this.ports.delete(peerId);
      this.onStatusChangeCb?.();
    }
  }
}
