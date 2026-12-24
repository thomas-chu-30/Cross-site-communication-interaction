import { describe, expect, it } from 'vitest';
import {
  StateStore,
  createCard,
  deserializeCardFromTransfer,
  sanitizeHtmlSnippet,
  serializeCardForTransfer,
} from '../src/core/stateStore';

describe('stateStore', () => {
  it('resolves concurrent updates using monotonic card versions', () => {
    const store = new StateStore();
    const card = createCard('note', 'site-a', 200, 200, 11, 'card-1');
    expect(store.upsertCard(card)).toBe(true);

    // Newer version overwrites
    const newer = { ...card, globalX: 500, version: 3, updatedAt: card.updatedAt + 50 };
    expect(store.upsertCard(newer)).toBe(true);
    expect(store.getCard('card-1')?.globalX).toBe(500);

    // Stale version is ignored
    const stale = { ...card, globalX: 100, version: 2, updatedAt: card.updatedAt + 999 };
    expect(store.upsertCard(stale)).toBe(false);
    expect(store.getCard('card-1')?.globalX).toBe(500);
  });

  it('prevents resurrected stale cards after deletion', () => {
    const store = new StateStore();
    const card = createCard('counter', 'site-b', 300, 250, 12, 'card-del');
    store.upsertCard({ ...card, version: 4 });
    expect(store.deleteCard('card-del', 5)).toBe(true);
    expect(store.getCard('card-del')).toBeUndefined();

    // Old snapshot containing deleted card should not resurrect it
    store.mergeSnapshot([{ ...card, version: 4 }]);
    expect(store.getCard('card-del')).toBeUndefined();
  });

  it('sanitizes executable tags and event handlers in HTML snippets', () => {
    const unsafe =
      '<div onclick="alert(1)">Hello</div><script>alert("xss")</script><a href="javascript:evil()">Link</a>';
    const safe = sanitizeHtmlSnippet(unsafe);
    expect(safe).not.toContain('<script');
    expect(safe).not.toContain('onclick');
    expect(safe).not.toContain('javascript:');
    expect(safe).toContain('Hello');
  });

  it('serializes and deserializes cards cleanly for HTML5 cross-tab DataTransfer', () => {
    const original = createCard('counter', 'site-a', 120, 240, 15, 'card-transfer');
    original.count = 99;
    const raw = serializeCardForTransfer(original);
    const restored = deserializeCardFromTransfer(raw);

    expect(restored).not.toBeNull();
    expect(restored?.id).toBe('card-transfer');
    expect(restored?.count).toBe(99);
    expect(restored?.version).toBeGreaterThan(original.version);
  });
});
