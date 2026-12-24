import { projectGlobalToLocal } from '../core/screenGeometry';
import type { RemoteCursor, WindowViewport } from '../types';

/**
 * Renders:
 *  1. Screen-space anchored background grid (glides naturally when moving the browser window)
 *  2. Neon portal edge shimmer along edges where a DOM card is crossing the window frame
 *  3. Live remote peer cursor indicators projected into local viewport coordinates
 */
export class PortalEffects {
  private edgeEls: Record<'left' | 'right' | 'top' | 'bottom', HTMLDivElement>;
  private cursorEls = new Map<string, HTMLDivElement>();

  constructor(
    private readonly gridLayer: HTMLElement,
    private readonly effectsLayer: HTMLElement,
    private readonly cursorsLayer: HTMLElement,
  ) {
    this.edgeEls = {
      left: this.createEdge('left'),
      right: this.createEdge('right'),
      top: this.createEdge('top'),
      bottom: this.createEdge('bottom'),
    };
  }

  public update(params: {
    viewport: WindowViewport;
    crossingEdges: { left: boolean; right: boolean; top: boolean; bottom: boolean };
    cursors: RemoteCursor[];
  }): void {
    const { viewport, crossingEdges, cursors } = params;

    // Anchor the 40px background grid directly to physical screen coordinates!
    const offsetX = ((-viewport.viewportX % 40) + 40) % 40;
    const offsetY = ((-viewport.viewportY % 40) + 40) % 40;
    this.gridLayer.style.backgroundPosition = `${offsetX}px ${offsetY}px`;

    this.edgeEls.left.classList.toggle('active', crossingEdges.left);
    this.edgeEls.right.classList.toggle('active', crossingEdges.right);
    this.edgeEls.top.classList.toggle('active', crossingEdges.top);
    this.edgeEls.bottom.classList.toggle('active', crossingEdges.bottom);

    const activeCursorIds = new Set<string>();
    for (const cursor of cursors) {
      activeCursorIds.add(cursor.windowId);
      const { localX, localY } = projectGlobalToLocal(cursor.globalX, cursor.globalY, viewport);
      const inView =
        localX >= -24 &&
        localX <= viewport.width + 24 &&
        localY >= -24 &&
        localY <= viewport.height + 24;

      let el = this.cursorEls.get(cursor.windowId);
      if (!el) {
        el = document.createElement('div');
        el.className = `remote-cursor ${cursor.siteId}`;
        el.innerHTML = `<span class="cursor-dot"></span><span class="cursor-label">${
          cursor.siteId === 'site-a' ? 'Site A' : 'Site B'
        }</span>`;
        this.cursorsLayer.appendChild(el);
        this.cursorEls.set(cursor.windowId, el);
      }

      el.style.visibility = inView ? 'visible' : 'hidden';
      el.style.transform = `translate3d(${Math.round(localX)}px, ${Math.round(localY)}px, 0)`;
    }

    for (const [id, el] of this.cursorEls) {
      if (!activeCursorIds.has(id)) {
        el.remove();
        this.cursorEls.delete(id);
      }
    }
  }

  private createEdge(side: 'left' | 'right' | 'top' | 'bottom'): HTMLDivElement {
    const el = document.createElement('div');
    el.className = `portal-edge portal-edge-${side}`;
    this.effectsLayer.appendChild(el);
    return el;
  }
}
