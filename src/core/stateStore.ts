import type {
  CardKind,
  DomCard,
  RemoteCursor,
  SiteTheme,
  WindowViewport,
} from '../types';

export const CARD_DRAG_MIME = 'application/x-cross-site-dom-card';

const ACCENTS: Record<CardKind, string> = {
  note: '#38bdf8',
  counter: '#a78bfa',
  canvas: '#34d399',
  html: '#fbbf24',
};

const DEFAULT_HTML_SNIPPET = `<div style="display:flex;align-items:center;gap:10px;padding:10px;border-radius:10px;background:rgba(251,191,36,0.14);border:1px solid rgba(251,191,36,0.35)">
  <span style="font-size:24px">🚀</span>
  <div>
    <strong style="color:#fde68a;display:block">Live Cross-Site DOM</strong>
    <small style="color:#cbd5e1">Edit HTML & drag across windows!</small>
  </div>
</div>`;

/**
 * Strips executable tags and event-handler attributes from user-supplied HTML snippets
 * so cross-site DOM transfer stays XSS-safe.
 */
export function sanitizeHtmlSnippet(raw: string): string {
  // Fast fallback in non-DOM test environments
  if (typeof DOMParser === 'undefined') {
    return raw
      .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
      .replace(/<iframe[\s\S]*?>[\s\S]*?<\/iframe>/gi, '')
      .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/javascript:/gi, '');
  }

  const doc = new DOMParser().parseFromString(raw, 'text/html');
  const blockedTags = new Set([
    'SCRIPT',
    'IFRAME',
    'OBJECT',
    'EMBED',
    'LINK',
    'META',
    'BASE',
    'FORM',
  ]);

  const walk = (node: Element) => {
    const children = Array.from(node.children);
    for (const child of children) {
      if (blockedTags.has(child.tagName)) {
        child.remove();
        continue;
      }
      for (const attr of Array.from(child.attributes)) {
        const name = attr.name.toLowerCase();
        const value = attr.value.trim().toLowerCase();
        if (name.startsWith('on') || value.startsWith('javascript:')) {
          child.removeAttribute(attr.name);
        }
      }
      walk(child);
    }
  };

  walk(doc.body);
  return doc.body.innerHTML;
}

export function createCard(
  kind: CardKind,
  originSite: SiteTheme,
  globalX: number,
  globalY: number,
  zIndex: number,
  id?: string,
): DomCard {
  const cardId = id ?? `card-${kind}-${Math.random().toString(36).slice(2, 8)}`;
  const now = Date.now();

  switch (kind) {
    case 'note':
      return {
        id: cardId,
        kind: 'note',
        title: 'Sticky Note DOM',
        globalX,
        globalY,
        width: 280,
        height: 220,
        zIndex,
        accent: ACCENTS.note,
        originSite,
        draggingBy: null,
        version: 1,
        updatedAt: now,
        text: '把我往瀏覽器視窗邊緣拖曳！\n當我穿過視窗邊框時，另一半會即時出現在隔壁網站裡 ✨',
      };
    case 'counter':
      return {
        id: cardId,
        kind: 'counter',
        title: 'Interactive State Widget',
        globalX,
        globalY,
        width: 276,
        height: 215,
        zIndex,
        accent: ACCENTS.counter,
        originSite,
        draggingBy: null,
        version: 1,
        updatedAt: now,
        count: 42,
        step: 1,
        sliderValue: 64,
      };
    case 'canvas':
      return {
        id: cardId,
        kind: 'canvas',
        title: 'Shared Canvas Pad',
        globalX,
        globalY,
        width: 290,
        height: 250,
        zIndex,
        accent: ACCENTS.canvas,
        originSite,
        draggingBy: null,
        version: 1,
        updatedAt: now,
        strokes: [],
      };
    case 'html':
      return {
        id: cardId,
        kind: 'html',
        title: 'Live HTML Snippet',
        globalX,
        globalY,
        width: 300,
        height: 245,
        zIndex,
        accent: ACCENTS.html,
        originSite,
        draggingBy: null,
        version: 1,
        updatedAt: now,
        htmlSnippet: DEFAULT_HTML_SNIPPET,
      };
  }
}

export function serializeCardForTransfer(card: DomCard): string {
  return JSON.stringify(card);
}

export function deserializeCardFromTransfer(raw: string): DomCard | null {
  try {
    const parsed = JSON.parse(raw) as Partial<DomCard>;
    if (
      !parsed ||
      typeof parsed.id !== 'string' ||
      typeof parsed.kind !== 'string' ||
      typeof parsed.width !== 'number' ||
      typeof parsed.height !== 'number'
    ) {
      return null;
    }
    return {
      id: parsed.id,
      kind: parsed.kind as CardKind,
      title: typeof parsed.title === 'string' ? parsed.title : 'Transferred DOM Card',
      globalX: typeof parsed.globalX === 'number' ? parsed.globalX : 0,
      globalY: typeof parsed.globalY === 'number' ? parsed.globalY : 0,
      width: parsed.width,
      height: parsed.height,
      zIndex: typeof parsed.zIndex === 'number' ? parsed.zIndex : 10,
      accent: typeof parsed.accent === 'string' ? parsed.accent : '#38bdf8',
      originSite: parsed.originSite === 'site-b' ? 'site-b' : 'site-a',
      draggingBy: null,
      version: typeof parsed.version === 'number' ? parsed.version + 1 : 2,
      updatedAt: Date.now(),
      text: parsed.text,
      count: parsed.count,
      step: parsed.step,
      sliderValue: parsed.sliderValue,
      htmlSnippet: parsed.htmlSnippet ? sanitizeHtmlSnippet(parsed.htmlSnippet) : undefined,
      strokes: Array.isArray(parsed.strokes) ? parsed.strokes : undefined,
    };
  } catch {
    return null;
  }
}

/**
 * Centralized shared-world state store with monotonic version conflict resolution.
 */
export class StateStore {
  private cards = new Map<string, DomCard>();
  private deletedVersions = new Map<string, number>();
  private peers = new Map<string, WindowViewport>();
  private cursors = new Map<string, RemoteCursor>();
  private maxZ = 10;
  private listeners = new Set<() => void>();

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public emit(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  public getCards(): DomCard[] {
    return Array.from(this.cards.values()).sort((a, b) => a.zIndex - b.zIndex);
  }

  public getCard(id: string): DomCard | undefined {
    return this.cards.get(id);
  }

  public nextZIndex(): number {
    this.maxZ += 1;
    return this.maxZ;
  }

  public seedStarterCards(viewport: WindowViewport): DomCard[] {
    if (this.cards.size > 0) return [];
    const baseX = viewport.viewportX + Math.max(36, Math.round(viewport.width * 0.08));
    const baseY = viewport.viewportY + 92;

    const note = createCard('note', viewport.siteId, baseX, baseY, this.nextZIndex(), 'starter-note');
    const counter = createCard(
      'counter',
      viewport.siteId,
      baseX + Math.min(310, Math.max(80, viewport.width - 330)),
      baseY + 48,
      this.nextZIndex(),
      'starter-counter',
    );
    const canvas = createCard(
      'canvas',
      viewport.siteId,
      baseX + 60,
      baseY + 250,
      this.nextZIndex(),
      'starter-canvas',
    );

    const created = [note, counter, canvas];
    for (const card of created) {
      this.cards.set(card.id, card);
    }
    this.emit();
    return created;
  }

  public upsertCard(incoming: DomCard): boolean {
    const deletedVer = this.deletedVersions.get(incoming.id);
    if (deletedVer !== undefined && incoming.version <= deletedVer) {
      return false;
    }

    const existing = this.cards.get(incoming.id);
    if (existing) {
      if (incoming.version < existing.version) return false;
      if (incoming.version === existing.version && incoming.updatedAt < existing.updatedAt) {
        return false;
      }
    }

    const sanitized: DomCard = {
      ...incoming,
      htmlSnippet:
        incoming.htmlSnippet !== undefined ? sanitizeHtmlSnippet(incoming.htmlSnippet) : undefined,
    };

    if (sanitized.zIndex > this.maxZ) {
      this.maxZ = sanitized.zIndex;
    }

    this.cards.set(sanitized.id, sanitized);
    this.emit();
    return true;
  }

  public moveCard(params: {
    cardId: string;
    globalX: number;
    globalY: number;
    zIndex: number;
    draggingBy: string | null;
    version: number;
    updatedAt: number;
  }): DomCard | null {
    const existing = this.cards.get(params.cardId);
    if (!existing) return null;
    if (params.version < existing.version) return null;
    if (params.version === existing.version && params.updatedAt < existing.updatedAt) return null;

    const updated: DomCard = {
      ...existing,
      globalX: params.globalX,
      globalY: params.globalY,
      zIndex: params.zIndex,
      draggingBy: params.draggingBy,
      version: params.version,
      updatedAt: params.updatedAt,
    };

    if (updated.zIndex > this.maxZ) {
      this.maxZ = updated.zIndex;
    }

    this.cards.set(updated.id, updated);
    this.emit();
    return updated;
  }

  public deleteCard(cardId: string, version: number): boolean {
    const existing = this.cards.get(cardId);
    const prevDeleted = this.deletedVersions.get(cardId) ?? 0;
    const effectiveVersion = Math.max(version, existing?.version ?? 0, prevDeleted);
    this.deletedVersions.set(cardId, effectiveVersion);

    if (!existing) return false;
    this.cards.delete(cardId);
    this.emit();
    return true;
  }

  public mergeSnapshot(cards: DomCard[]): void {
    let changed = false;
    for (const card of cards) {
      const deletedVer = this.deletedVersions.get(card.id);
      if (deletedVer !== undefined && card.version <= deletedVer) continue;
      const existing = this.cards.get(card.id);
      if (
        existing &&
        (card.version < existing.version ||
          (card.version === existing.version && card.updatedAt <= existing.updatedAt))
      ) {
        continue;
      }
      this.cards.set(card.id, {
        ...card,
        htmlSnippet:
          card.htmlSnippet !== undefined ? sanitizeHtmlSnippet(card.htmlSnippet) : undefined,
      });
      if (card.zIndex > this.maxZ) this.maxZ = card.zIndex;
      changed = true;
    }
    if (changed) this.emit();
  }

  public upsertPeer(vp: WindowViewport): void {
    this.peers.set(vp.windowId, { ...vp, lastSeen: Date.now() });
    this.emit();
  }

  public removePeer(windowId: string): void {
    const hadPeer = this.peers.delete(windowId);
    const hadCursor = this.cursors.delete(windowId);
    if (hadPeer || hadCursor) this.emit();
  }

  public getPeers(): WindowViewport[] {
    return Array.from(this.peers.values());
  }

  public upsertCursor(cursor: RemoteCursor): void {
    this.cursors.set(cursor.windowId, { ...cursor, updatedAt: Date.now() });
    this.emit();
  }

  public getCursors(): RemoteCursor[] {
    return Array.from(this.cursors.values());
  }

  public pruneStalePeers(maxAgeMs = 8000): void {
    const now = Date.now();
    let changed = false;
    for (const [id, peer] of this.peers) {
      if (now - peer.lastSeen > maxAgeMs) {
        this.peers.delete(id);
        this.cursors.delete(id);
        changed = true;
      }
    }
    for (const [id, cursor] of this.cursors) {
      if (now - cursor.updatedAt > 4000) {
        this.cursors.delete(id);
        changed = true;
      }
    }
    if (changed) this.emit();
  }
}
