import {
  detectCrossingEdges,
  isRectVisibleInViewport,
  projectGlobalToLocal,
} from '../core/screenGeometry';
import { CARD_DRAG_MIME, sanitizeHtmlSnippet, serializeCardForTransfer } from '../core/stateStore';
import type { CanvasStroke, DomCard, WindowViewport } from '../types';

export interface CardRendererCallbacks {
  getViewport: () => WindowViewport;
  getWindowId: () => string;
  onCardDragStart: (card: DomCard) => void;
  onCardMove: (cardId: string, globalX: number, globalY: number, draggingBy: string | null) => void;
  onCardUpdate: (card: DomCard) => void;
  onCardDelete: (cardId: string) => void;
  onCardBeam: (cardId: string) => void;
  onCursorMove: (globalX: number, globalY: number, draggingCardId: string | null) => void;
}

interface MountedCard {
  root: HTMLDivElement;
  header: HTMLDivElement;
  titleEl: HTMLSpanElement;
  crossingBadge: HTMLSpanElement;
  coordEl: HTMLSpanElement;
  body: HTMLDivElement;
  // Kind-specific interactive refs
  textarea?: HTMLTextAreaElement;
  charCountEl?: HTMLSpanElement;
  counterValueEl?: HTMLDivElement;
  sliderInput?: HTMLInputElement;
  sliderFill?: HTMLDivElement;
  sliderValEl?: HTMLSpanElement;
  canvas?: HTMLCanvasElement;
  canvasStrokeCountEl?: HTMLSpanElement;
  htmlPreview?: HTMLDivElement;
  htmlEditor?: HTMLTextAreaElement;
  lastRenderedVersion: number;
  lastRenderedKind: DomCard['kind'];
  activeColor: string;
}

const CANVAS_COLORS = ['#34d399', '#38bdf8', '#f472b6', '#fbbf24'];

export class CardRenderer {
  private mounted = new Map<string, MountedCard>();
  private draggingCardId: string | null = null;
  private dragOffsetX = 0;
  private dragOffsetY = 0;
  private activePointerId: number | null = null;

  constructor(
    private readonly container: HTMLElement,
    private readonly callbacks: CardRendererCallbacks,
  ) {}

  public isDragging(): boolean {
    return this.draggingCardId !== null;
  }

  public render(cards: DomCard[], viewport: WindowViewport): { crossingCards: number; anyEdge: { left: boolean; right: boolean; top: boolean; bottom: boolean } } {
    const activeIds = new Set<string>();
    let crossingCards = 0;
    const anyEdge = { left: false, right: false, top: false, bottom: false };

    for (const card of cards) {
      activeIds.add(card.id);
      let entry = this.mounted.get(card.id);
      if (!entry || entry.lastRenderedKind !== card.kind) {
        if (entry) entry.root.remove();
        entry = this.mountCard(card);
        this.mounted.set(card.id, entry);
        this.container.appendChild(entry.root);
      }

      const { localX, localY } = projectGlobalToLocal(card.globalX, card.globalY, viewport);
      const visible = isRectVisibleInViewport(
        localX,
        localY,
        card.width,
        card.height,
        viewport.width,
        viewport.height,
        80,
      );
      const crossing = detectCrossingEdges(
        localX,
        localY,
        card.width,
        card.height,
        viewport.width,
        viewport.height,
      );

      if (crossing.any) {
        crossingCards += 1;
        if (crossing.left) anyEdge.left = true;
        if (crossing.right) anyEdge.right = true;
        if (crossing.top) anyEdge.top = true;
        if (crossing.bottom) anyEdge.bottom = true;
      }

      entry.root.style.width = `${card.width}px`;
      entry.root.style.height = `${card.height}px`;
      entry.root.style.zIndex = String(card.zIndex);
      entry.root.style.transform = `translate3d(${Math.round(localX)}px, ${Math.round(localY)}px, 0)`;
      entry.root.style.visibility = visible ? 'visible' : 'hidden';
      entry.root.style.pointerEvents = visible ? 'auto' : 'none';

      entry.root.classList.toggle('is-crossing', crossing.any);
      entry.root.classList.toggle('is-dragging', card.draggingBy !== null);
      entry.root.classList.toggle(
        'is-remote-drag',
        card.draggingBy !== null && card.draggingBy !== this.callbacks.getWindowId(),
      );

      entry.crossingBadge.hidden = !crossing.any;
      entry.coordEl.textContent = `Screen (${Math.round(card.globalX)}, ${Math.round(card.globalY)}) · Local (${Math.round(localX)}, ${Math.round(localY)})`;

      if (entry.lastRenderedVersion !== card.version) {
        this.syncCardContent(entry, card);
        entry.lastRenderedVersion = card.version;
      }
    }

    for (const [id, entry] of this.mounted) {
      if (!activeIds.has(id)) {
        entry.root.remove();
        this.mounted.delete(id);
      }
    }

    return { crossingCards, anyEdge };
  }

  private mountCard(card: DomCard): MountedCard {
    const root = document.createElement('div');
    root.className = `dom-card kind-${card.kind} origin-${card.originSite}`;
    root.dataset.cardId = card.id;
    root.style.setProperty('--card-accent', card.accent);

    const header = document.createElement('div');
    header.className = 'card-header';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'card-title-wrap';

    const originTag = document.createElement('span');
    originTag.className = `origin-pill ${card.originSite}`;
    originTag.textContent = card.originSite === 'site-a' ? 'A' : 'B';
    originTag.title = `Created on ${card.originSite === 'site-a' ? 'Site A' : 'Site B'}`;

    const titleEl = document.createElement('span');
    titleEl.className = 'card-title';
    titleEl.textContent = card.title;

    const crossingBadge = document.createElement('span');
    crossingBadge.className = 'crossing-badge';
    crossingBadge.textContent = '⚡ Crossing';
    crossingBadge.hidden = true;

    titleWrap.append(originTag, titleEl, crossingBadge);

    const actions = document.createElement('div');
    actions.className = 'card-actions';

    // Native HTML5 Cross-Tab Drag & Drop Handle
    const tabDragBtn = document.createElement('button');
    tabDragBtn.type = 'button';
    tabDragBtn.className = 'card-btn tab-drag-btn';
    tabDragBtn.textContent = '↗ Tab';
    tabDragBtn.title = '原生 HTML5 Drag & Drop：拖曳此按鈕到瀏覽器另一個分頁上放開';
    tabDragBtn.draggable = true;
    tabDragBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    tabDragBtn.addEventListener('dragstart', (e) => {
      const current = this.getLatestCardFromDataset(card.id) ?? card;
      if (!e.dataTransfer) return;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData(CARD_DRAG_MIME, serializeCardForTransfer(current));
      e.dataTransfer.setData('text/plain', `${current.title}: ${current.text ?? ''}`);
      root.classList.add('is-tab-dragging');
    });
    tabDragBtn.addEventListener('dragend', () => {
      root.classList.remove('is-tab-dragging');
    });

    // Beam to peer window button
    const beamBtn = document.createElement('button');
    beamBtn.type = 'button';
    beamBtn.className = 'card-btn';
    beamBtn.textContent = '⇄';
    beamBtn.title = '自動飛越邊界傳送到另一個已連線的視窗';
    beamBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    beamBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onCardBeam(card.id);
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'card-btn danger';
    delBtn.textContent = '×';
    delBtn.title = '刪除卡片';
    delBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onCardDelete(card.id);
    });

    actions.append(tabDragBtn, beamBtn, delBtn);
    header.append(titleWrap, actions);

    // Body
    const body = document.createElement('div');
    body.className = 'card-body';

    // Footer coordinates
    const footer = document.createElement('div');
    footer.className = 'card-footer';
    const coordEl = document.createElement('span');
    coordEl.className = 'card-coords';
    footer.appendChild(coordEl);

    root.append(header, body, footer);

    const entry: MountedCard = {
      root,
      header,
      titleEl,
      crossingBadge,
      coordEl,
      body,
      lastRenderedVersion: -1,
      lastRenderedKind: card.kind,
      activeColor: CANVAS_COLORS[0],
    };

    this.attachDragListeners(entry, card.id);
    this.buildKindBody(entry, card);
    return entry;
  }

  private latestCardMap = new Map<string, DomCard>();

  public cacheLatestCards(cards: DomCard[]): void {
    this.latestCardMap.clear();
    for (const c of cards) {
      this.latestCardMap.set(c.id, c);
    }
  }

  private getLatestCardFromDataset(cardId: string): DomCard | undefined {
    return this.latestCardMap.get(cardId);
  }

  private attachDragListeners(entry: MountedCard, cardId: string): void {
    const { header } = entry;

    header.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.button !== 0) return;
      if ((e.target as HTMLElement).closest('button')) return;

      const card = this.latestCardMap.get(cardId);
      if (!card) return;

      const vp = this.callbacks.getViewport();
      this.draggingCardId = cardId;
      this.activePointerId = e.pointerId;
      this.dragOffsetX = vp.viewportX + e.clientX - card.globalX;
      this.dragOffsetY = vp.viewportY + e.clientY - card.globalY;

      try {
        header.setPointerCapture(e.pointerId);
      } catch {
        // Fallback if pointer capture unavailable
      }

      this.callbacks.onCardDragStart(card);
      this.callbacks.onCardMove(
        cardId,
        card.globalX,
        card.globalY,
        this.callbacks.getWindowId(),
      );
      e.preventDefault();
    });

    header.addEventListener('pointermove', (e: PointerEvent) => {
      if (this.draggingCardId !== cardId || this.activePointerId !== e.pointerId) return;
      const vp = this.callbacks.getViewport();
      const pointerGlobalX = vp.viewportX + e.clientX;
      const pointerGlobalY = vp.viewportY + e.clientY;
      const nextGlobalX = pointerGlobalX - this.dragOffsetX;
      const nextGlobalY = pointerGlobalY - this.dragOffsetY;

      this.callbacks.onCardMove(cardId, nextGlobalX, nextGlobalY, this.callbacks.getWindowId());
      this.callbacks.onCursorMove(pointerGlobalX, pointerGlobalY, cardId);
    });

    const finishDrag = (e: PointerEvent) => {
      if (this.draggingCardId !== cardId || this.activePointerId !== e.pointerId) return;
      const vp = this.callbacks.getViewport();
      const nextGlobalX = vp.viewportX + e.clientX - this.dragOffsetX;
      const nextGlobalY = vp.viewportY + e.clientY - this.dragOffsetY;

      this.draggingCardId = null;
      this.activePointerId = null;
      try {
        if (header.hasPointerCapture(e.pointerId)) {
          header.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
      this.callbacks.onCardMove(cardId, nextGlobalX, nextGlobalY, null);
    };

    header.addEventListener('pointerup', finishDrag);
    header.addEventListener('pointercancel', finishDrag);
  }

  private buildKindBody(entry: MountedCard, card: DomCard): void {
    const { body } = entry;
    body.innerHTML = '';

    if (card.kind === 'note') {
      const textarea = document.createElement('textarea');
      textarea.className = 'note-textarea';
      textarea.placeholder = '輸入文字，會即時同步到跨視窗的 DOM...';
      textarea.spellcheck = false;

      const meta = document.createElement('div');
      meta.className = 'note-meta';
      const charCountEl = document.createElement('span');
      const hint = document.createElement('span');
      hint.textContent = '即時雙向同步';
      meta.append(charCountEl, hint);

      textarea.addEventListener('input', () => {
        const latest = this.latestCardMap.get(card.id);
        if (!latest) return;
        const next: DomCard = {
          ...latest,
          text: textarea.value,
          version: latest.version + 1,
          updatedAt: Date.now(),
        };
        charCountEl.textContent = `${textarea.value.length} chars`;
        this.callbacks.onCardUpdate(next);
      });

      body.append(textarea, meta);
      entry.textarea = textarea;
      entry.charCountEl = charCountEl;
      return;
    }

    if (card.kind === 'counter') {
      const topRow = document.createElement('div');
      topRow.className = 'counter-display-row';

      const valueEl = document.createElement('div');
      valueEl.className = 'counter-value';
      topRow.appendChild(valueEl);

      const btnRow = document.createElement('div');
      btnRow.className = 'counter-btns';
      for (const delta of [-5, -1, 1, 5]) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'counter-btn';
        btn.textContent = delta > 0 ? `+${delta}` : String(delta);
        btn.addEventListener('click', () => {
          const latest = this.latestCardMap.get(card.id);
          if (!latest) return;
          const next: DomCard = {
            ...latest,
            count: (latest.count ?? 0) + delta,
            version: latest.version + 1,
            updatedAt: Date.now(),
          };
          this.callbacks.onCardUpdate(next);
        });
        btnRow.appendChild(btn);
      }

      const sliderWrap = document.createElement('div');
      sliderWrap.className = 'slider-wrap';

      const sliderHeader = document.createElement('div');
      sliderHeader.className = 'slider-header';
      const sliderLabel = document.createElement('span');
      sliderLabel.textContent = 'Live Sync Slider';
      const sliderValEl = document.createElement('span');
      sliderHeader.append(sliderLabel, sliderValEl);

      const sliderInput = document.createElement('input');
      sliderInput.type = 'range';
      sliderInput.min = '0';
      sliderInput.max = '100';
      sliderInput.className = 'sync-slider';

      const barTrack = document.createElement('div');
      barTrack.className = 'sync-bar-track';
      const sliderFill = document.createElement('div');
      sliderFill.className = 'sync-bar-fill';
      barTrack.appendChild(sliderFill);

      sliderInput.addEventListener('input', () => {
        const latest = this.latestCardMap.get(card.id);
        if (!latest) return;
        const val = Number(sliderInput.value);
        const next: DomCard = {
          ...latest,
          sliderValue: val,
          version: latest.version + 1,
          updatedAt: Date.now(),
        };
        this.callbacks.onCardUpdate(next);
      });

      sliderWrap.append(sliderHeader, sliderInput, barTrack);
      body.append(topRow, btnRow, sliderWrap);

      entry.counterValueEl = valueEl;
      entry.sliderInput = sliderInput;
      entry.sliderFill = sliderFill;
      entry.sliderValEl = sliderValEl;
      return;
    }

    if (card.kind === 'canvas') {
      const tools = document.createElement('div');
      tools.className = 'canvas-tools';

      const swatches = document.createElement('div');
      swatches.className = 'canvas-swatches';
      for (const color of CANVAS_COLORS) {
        const dot = document.createElement('button');
        dot.type = 'button';
        dot.className = 'color-swatch';
        dot.style.background = color;
        if (color === entry.activeColor) dot.classList.add('active');
        dot.addEventListener('click', () => {
          entry.activeColor = color;
          swatches.querySelectorAll('.color-swatch').forEach((el) => el.classList.remove('active'));
          dot.classList.add('active');
        });
        swatches.appendChild(dot);
      }

      const rightTools = document.createElement('div');
      rightTools.className = 'canvas-tools-right';
      const strokeCountEl = document.createElement('span');
      strokeCountEl.className = 'stroke-count';

      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'mini-action-btn';
      clearBtn.textContent = 'Clear';
      clearBtn.addEventListener('click', () => {
        const latest = this.latestCardMap.get(card.id);
        if (!latest) return;
        this.callbacks.onCardUpdate({
          ...latest,
          strokes: [],
          version: latest.version + 1,
          updatedAt: Date.now(),
        });
      });

      rightTools.append(strokeCountEl, clearBtn);
      tools.append(swatches, rightTools);

      const canvas = document.createElement('canvas');
      canvas.className = 'shared-canvas';
      canvas.width = 258;
      canvas.height = 138;

      let activeStroke: CanvasStroke | null = null;
      let drawingPointerId: number | null = null;
      let lastSyncTime = 0;

      const getLocalCanvasPoint = (ev: PointerEvent) => {
        const rect = canvas.getBoundingClientRect();
        return {
          x: Math.round(((ev.clientX - rect.left) / rect.width) * canvas.width),
          y: Math.round(((ev.clientY - rect.top) / rect.height) * canvas.height),
        };
      };

      canvas.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0) return;
        drawingPointerId = ev.pointerId;
        canvas.setPointerCapture(ev.pointerId);
        const pt = getLocalCanvasPoint(ev);
        activeStroke = {
          color: entry.activeColor,
          size: 3,
          points: [pt],
        };
        const latest = this.latestCardMap.get(card.id);
        if (latest) {
          const strokes = [...(latest.strokes ?? []), activeStroke];
          this.redrawCanvas(canvas, strokes);
          this.callbacks.onCardUpdate({
            ...latest,
            strokes,
            version: latest.version + 1,
            updatedAt: Date.now(),
          });
        }
        ev.stopPropagation();
      });

      canvas.addEventListener('pointermove', (ev) => {
        if (!activeStroke || drawingPointerId !== ev.pointerId) return;
        const pt = getLocalCanvasPoint(ev);
        const lastPt = activeStroke.points[activeStroke.points.length - 1];
        if (lastPt && Math.hypot(pt.x - lastPt.x, pt.y - lastPt.y) < 2) return;
        activeStroke.points.push(pt);

        const latest = this.latestCardMap.get(card.id);
        if (!latest) return;
        const strokes = [...(latest.strokes ?? [])];
        if (strokes.length > 0) {
          strokes[strokes.length - 1] = {
            ...activeStroke,
            points: [...activeStroke.points],
          };
        }
        this.redrawCanvas(canvas, strokes);

        const now = Date.now();
        if (now - lastSyncTime >= 40) {
          lastSyncTime = now;
          this.callbacks.onCardUpdate({
            ...latest,
            strokes,
            version: latest.version + 1,
            updatedAt: now,
          });
        }
      });

      const endStroke = (ev: PointerEvent) => {
        if (!activeStroke || drawingPointerId !== ev.pointerId) return;
        drawingPointerId = null;
        const finished = activeStroke;
        activeStroke = null;
        try {
          if (canvas.hasPointerCapture(ev.pointerId)) {
            canvas.releasePointerCapture(ev.pointerId);
          }
        } catch {
          // Ignore
        }
        const latest = this.latestCardMap.get(card.id);
        if (!latest) return;
        const strokes = [...(latest.strokes ?? [])];
        if (strokes.length > 0) {
          strokes[strokes.length - 1] = {
            ...finished,
            points: [...finished.points],
          };
        }
        this.callbacks.onCardUpdate({
          ...latest,
          strokes,
          version: latest.version + 1,
          updatedAt: Date.now(),
        });
      };

      canvas.addEventListener('pointerup', endStroke);
      canvas.addEventListener('pointercancel', endStroke);

      body.append(tools, canvas);
      entry.canvas = canvas;
      entry.canvasStrokeCountEl = strokeCountEl;
      return;
    }

    if (card.kind === 'html') {
      const preview = document.createElement('div');
      preview.className = 'html-preview';

      const editor = document.createElement('textarea');
      editor.className = 'html-editor';
      editor.spellcheck = false;
      editor.placeholder = '輸入安全 HTML 片段...';

      editor.addEventListener('input', () => {
        const latest = this.latestCardMap.get(card.id);
        if (!latest) return;
        const clean = sanitizeHtmlSnippet(editor.value);
        preview.innerHTML = clean;
        this.callbacks.onCardUpdate({
          ...latest,
          htmlSnippet: clean,
          version: latest.version + 1,
          updatedAt: Date.now(),
        });
      });

      body.append(preview, editor);
      entry.htmlPreview = preview;
      entry.htmlEditor = editor;
    }
  }

  private syncCardContent(entry: MountedCard, card: DomCard): void {
    entry.titleEl.textContent = card.title;

    if (card.kind === 'note' && entry.textarea && entry.charCountEl) {
      const text = card.text ?? '';
      if (document.activeElement !== entry.textarea || entry.textarea.value !== text) {
        entry.textarea.value = text;
      }
      entry.charCountEl.textContent = `${text.length} chars`;
      return;
    }

    if (
      card.kind === 'counter' &&
      entry.counterValueEl &&
      entry.sliderInput &&
      entry.sliderFill &&
      entry.sliderValEl
    ) {
      const count = card.count ?? 0;
      const sliderVal = card.sliderValue ?? 50;
      entry.counterValueEl.textContent = String(count);
      entry.sliderInput.value = String(sliderVal);
      entry.sliderFill.style.width = `${sliderVal}%`;
      entry.sliderValEl.textContent = `${sliderVal}%`;
      return;
    }

    if (card.kind === 'canvas' && entry.canvas && entry.canvasStrokeCountEl) {
      const strokes = card.strokes ?? [];
      this.redrawCanvas(entry.canvas, strokes);
      entry.canvasStrokeCountEl.textContent = `${strokes.length} strokes`;
      return;
    }

    if (card.kind === 'html' && entry.htmlPreview && entry.htmlEditor) {
      const snippet = sanitizeHtmlSnippet(card.htmlSnippet ?? '');
      entry.htmlPreview.innerHTML = snippet;
      if (document.activeElement !== entry.htmlEditor) {
        entry.htmlEditor.value = snippet;
      }
    }
  }

  private redrawCanvas(canvas: HTMLCanvasElement, strokes: CanvasStroke[]): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Subtle dot grid inside canvas pad
    ctx.fillStyle = 'rgba(148, 163, 184, 0.14)';
    for (let x = 14; x < canvas.width; x += 20) {
      for (let y = 14; y < canvas.height; y += 20) {
        ctx.fillRect(x, y, 1.5, 1.5);
      }
    }

    for (const stroke of strokes) {
      if (!stroke.points.length) continue;
      ctx.strokeStyle = stroke.color;
      ctx.fillStyle = stroke.color;
      ctx.lineWidth = stroke.size;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      if (stroke.points.length === 1) {
        ctx.beginPath();
        ctx.arc(stroke.points[0].x, stroke.points[0].y, stroke.size / 2, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }

      ctx.beginPath();
      ctx.moveTo(stroke.points[0].x, stroke.points[0].y);
      for (let i = 1; i < stroke.points.length; i += 1) {
        ctx.lineTo(stroke.points[i].x, stroke.points[i].y);
      }
      ctx.stroke();
    }
  }
}
