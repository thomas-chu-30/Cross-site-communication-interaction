import type { SyncEnvelope, SyncPayload, TransportKind, TransportStatus } from '../types';
import { BroadcastTransport } from './transports/broadcastTransport';
import { PostMessageTransport } from './transports/postMessageTransport';
import { WebSocketTransport } from './transports/websocketTransport';

/**
 * Unified Multi-Transport Hub.
 *
 * Simultaneously orchestrates:
 *   1. BroadcastChannel (same-origin, zero-server)
 *   2. window.open + postMessage + MessageChannel (cross-origin, zero-server)
 *   3. WebSocket Relay (cross-origin & cross-browser, optional server)
 *
 * Deduplicates envelopes via a bounded msgId ring buffer so messages delivered
 * over multiple transports never trigger duplicate work.
 */
export class TransportHub {
  private readonly broadcast: BroadcastTransport;
  private readonly postMessage: PostMessageTransport;
  private readonly websocket: WebSocketTransport;

  private seq = 0;
  private seenQueue: string[] = [];
  private seenSet = new Set<string>();
  private messageListeners = new Set<(payload: SyncPayload, via: TransportKind) => void>();
  private statusListeners = new Set<(status: TransportStatus) => void>();

  private lastTransport: TransportKind | null = null;
  private messagesSent = 0;
  private messagesReceived = 0;
  private lastLatencyMs: number | null = null;

  constructor(
    private readonly windowId: string,
    options: {
      pairOrigin: string | null;
      relayUrl: string | null;
    },
  ) {
    this.broadcast = new BroadcastTransport();
    this.postMessage = new PostMessageTransport(windowId, options.pairOrigin);
    this.websocket = new WebSocketTransport(options.relayUrl);
  }

  public start(): void {
    this.broadcast.start((env) => this.handleIncoming(env, 'broadcast'));
    this.postMessage.start(
      (env) => this.handleIncoming(env, 'message-port'),
      () => this.emitStatus(),
    );
    this.websocket.start(
      (env) => this.handleIncoming(env, 'websocket'),
      () => this.emitStatus(),
    );
    this.emitStatus();
  }

  public stop(): void {
    this.broadcast.close();
    this.postMessage.close();
    this.websocket.close();
  }

  public openPairedWindow(
    url: string,
    rect: { left: number; top: number; width: number; height: number },
  ): Window | null {
    return this.postMessage.openPairedWindow(url, rect);
  }

  public send(payload: SyncPayload): void {
    const envelope: SyncEnvelope = {
      msgId: `${this.windowId}:${++this.seq}`,
      senderId: this.windowId,
      sentAt: Date.now(),
      payload,
    };
    this.rememberMsgId(envelope.msgId);
    this.messagesSent += 1;

    this.broadcast.send(envelope);
    this.postMessage.send(envelope);
    this.websocket.send(envelope);
  }

  public onMessage(listener: (payload: SyncPayload, via: TransportKind) => void): () => void {
    this.messageListeners.add(listener);
    return () => this.messageListeners.delete(listener);
  }

  public onStatusChange(listener: (status: TransportStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  public getStatus(): TransportStatus {
    return {
      broadcast: this.broadcast.getStatus(),
      messagePort: this.postMessage.getStatus(),
      messagePortPeers: this.postMessage.getPeerCount(),
      websocket: this.websocket.getStatus(),
      lastTransport: this.lastTransport,
      messagesSent: this.messagesSent,
      messagesReceived: this.messagesReceived,
      lastLatencyMs: this.lastLatencyMs,
    };
  }

  private handleIncoming(envelope: SyncEnvelope, via: TransportKind): void {
    if (envelope.senderId === this.windowId) return;
    if (this.seenSet.has(envelope.msgId)) return;

    this.rememberMsgId(envelope.msgId);
    this.messagesReceived += 1;
    this.lastTransport = via;
    this.lastLatencyMs = Math.max(0, Date.now() - envelope.sentAt);

    for (const listener of this.messageListeners) {
      listener(envelope.payload, via);
    }
  }

  private rememberMsgId(msgId: string): void {
    this.seenSet.add(msgId);
    this.seenQueue.push(msgId);
    if (this.seenQueue.length > 600) {
      const oldest = this.seenQueue.shift();
      if (oldest) this.seenSet.delete(oldest);
    }
  }

  private emitStatus(): void {
    const snapshot = this.getStatus();
    for (const listener of this.statusListeners) {
      listener(snapshot);
    }
  }
}
