import type { SyncEnvelope } from '../../types';

const CHANNEL_NAME = 'cross-site-dom-portal-lab-v1';

/**
 * Same-origin real-time transport using the BroadcastChannel API.
 * Works with zero backend server across any number of browser windows/tabs on the same origin.
 */
export class BroadcastTransport {
  private channel: BroadcastChannel | null = null;
  private supported = typeof BroadcastChannel !== 'undefined';

  public getStatus(): 'active' | 'unsupported' {
    return this.channel ? 'active' : 'unsupported';
  }

  public start(onMessage: (env: SyncEnvelope) => void): void {
    if (!this.supported) return;
    this.channel = new BroadcastChannel(CHANNEL_NAME);
    this.channel.onmessage = (event: MessageEvent<SyncEnvelope>) => {
      if (event.data && typeof event.data === 'object' && 'payload' in event.data) {
        onMessage(event.data);
      }
    };
  }

  public send(envelope: SyncEnvelope): void {
    if (!this.channel) return;
    try {
      this.channel.postMessage(envelope);
    } catch {
      // Channel might be closed during page unload
    }
  }

  public close(): void {
    if (this.channel) {
      this.channel.close();
      this.channel = null;
    }
  }
}
