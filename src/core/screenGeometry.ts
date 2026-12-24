import type { CrossingEdges, SiteTheme, WindowViewport } from '../types';

export interface ChromeOffset {
  chromeOffsetX: number;
  chromeOffsetY: number;
}

export interface ScreenBounds {
  availLeft: number;
  availTop: number;
  availWidth: number;
  availHeight: number;
}

/**
 * Estimates the pixel offset between the outer browser window top-left
 * (window.screenX, window.screenY) and the inner CSS viewport (0, 0).
 */
export function estimateChromeOffset(
  outerWidth: number,
  innerWidth: number,
  outerHeight: number,
  innerHeight: number,
): ChromeOffset {
  const diffX = Math.max(0, outerWidth - innerWidth);
  const diffY = Math.max(0, outerHeight - innerHeight);
  // Horizontal window chrome is usually symmetric left/right borders
  const chromeOffsetX = Math.round(diffX / 2);
  // Vertical window chrome on desktop browsers is almost entirely top tabs + address bar
  const chromeOffsetY = Math.max(0, diffY - Math.min(chromeOffsetX, 12));
  return { chromeOffsetX, chromeOffsetY };
}

/**
 * Computes exact browser chrome offset using a real PointerEvent / MouseEvent:
 *   viewportScreenX = event.screenX - event.clientX
 *   viewportScreenY = event.screenY - event.clientY
 *
 * Returns null if the measured values look anomalous (e.g., synthetic event or extreme zoom).
 */
export function calibrateFromPointer(params: {
  pointerScreenX: number;
  pointerScreenY: number;
  pointerClientX: number;
  pointerClientY: number;
  windowScreenX: number;
  windowScreenY: number;
  outerWidth: number;
  innerWidth: number;
  outerHeight: number;
  innerHeight: number;
}): ChromeOffset | null {
  const measuredViewportX = params.pointerScreenX - params.pointerClientX;
  const measuredViewportY = params.pointerScreenY - params.pointerClientY;
  const chromeOffsetX = Math.round(measuredViewportX - params.windowScreenX);
  const chromeOffsetY = Math.round(measuredViewportY - params.windowScreenY);

  const maxDeltaX = Math.max(0, params.outerWidth - params.innerWidth) + 48;
  const maxDeltaY = Math.max(0, params.outerHeight - params.innerHeight) + 48;

  if (
    !Number.isFinite(chromeOffsetX) ||
    !Number.isFinite(chromeOffsetY) ||
    chromeOffsetX < -16 ||
    chromeOffsetX > maxDeltaX ||
    chromeOffsetY < -16 ||
    chromeOffsetY > maxDeltaY
  ) {
    return null;
  }

  return { chromeOffsetX, chromeOffsetY };
}

/**
 * Projects a global OS screen-space coordinate into this window's local viewport space.
 */
export function projectGlobalToLocal(
  globalX: number,
  globalY: number,
  viewport: Pick<WindowViewport, 'viewportX' | 'viewportY'>,
): { localX: number; localY: number } {
  return {
    localX: globalX - viewport.viewportX,
    localY: globalY - viewport.viewportY,
  };
}

/**
 * Projects a local viewport coordinate into global OS screen-space.
 */
export function projectLocalToGlobal(
  localX: number,
  localY: number,
  viewport: Pick<WindowViewport, 'viewportX' | 'viewportY'>,
): { globalX: number; globalY: number } {
  return {
    globalX: viewport.viewportX + localX,
    globalY: viewport.viewportY + localY,
  };
}

/**
 * Checks whether a card (in local viewport coordinates) is currently straddling
 * one or more edges of the browser viewport (the "passing through the window" zone).
 */
export function detectCrossingEdges(
  localX: number,
  localY: number,
  cardWidth: number,
  cardHeight: number,
  viewportWidth: number,
  viewportHeight: number,
): CrossingEdges {
  const verticallyOverlapping = localY + cardHeight > 0 && localY < viewportHeight;
  const horizontallyOverlapping = localX + cardWidth > 0 && localX < viewportWidth;

  const left = verticallyOverlapping && localX < 0 && localX + cardWidth > 0;
  const right = verticallyOverlapping && localX < viewportWidth && localX + cardWidth > viewportWidth;
  const top = horizontallyOverlapping && localY < 0 && localY + cardHeight > 0;
  const bottom =
    horizontallyOverlapping && localY < viewportHeight && localY + cardHeight > viewportHeight;

  return {
    left,
    right,
    top,
    bottom,
    any: left || right || top || bottom,
  };
}

/**
 * Returns true if any part of the rectangle intersects the viewport (expanded by margin).
 */
export function isRectVisibleInViewport(
  localX: number,
  localY: number,
  cardWidth: number,
  cardHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  margin = 48,
): boolean {
  return (
    localX + cardWidth > -margin &&
    localX < viewportWidth + margin &&
    localY + cardHeight > -margin &&
    localY < viewportHeight + margin
  );
}

/**
 * Computes optimal side-by-side popup placement right next to the current window.
 */
export function computeSideBySidePopupRect(
  current: Pick<WindowViewport, 'screenX' | 'screenY' | 'outerWidth' | 'outerHeight'>,
  bounds: ScreenBounds,
): { left: number; top: number; width: number; height: number } {
  const gap = 12;
  const width = Math.max(460, Math.min(current.outerWidth, Math.floor(bounds.availWidth / 2) - gap));
  const height = Math.max(540, Math.min(current.outerHeight, bounds.availHeight - 24));

  const rightEdge = current.screenX + current.outerWidth;
  const spaceOnRight = bounds.availLeft + bounds.availWidth - rightEdge;

  let left: number;
  if (spaceOnRight >= width * 0.7) {
    left = rightEdge + gap;
  } else if (current.screenX - bounds.availLeft >= width * 0.7) {
    left = Math.max(bounds.availLeft, current.screenX - width - gap);
  } else {
    left = Math.min(
      bounds.availLeft + bounds.availWidth - width,
      bounds.availLeft + Math.floor(bounds.availWidth / 2),
    );
  }

  const top = Math.max(
    bounds.availTop,
    Math.min(current.screenY, bounds.availTop + bounds.availHeight - height),
  );

  return {
    left: Math.round(left),
    top: Math.round(top),
    width: Math.round(width),
    height: Math.round(height),
  };
}

/**
 * Continuously tracks the browser window's absolute screen-space viewport geometry.
 * Detects window drags (screenX/screenY changes) via rAF because browsers do not
 * emit a dedicated "window move" DOM event.
 */
export class ViewportTracker {
  private viewport: WindowViewport;
  private rafId: number | null = null;
  private listeners = new Set<(vp: WindowViewport) => void>();
  private chromeOffsetX = 0;
  private chromeOffsetY = 0;
  private calibrated = false;

  constructor(
    private readonly windowId: string,
    private readonly siteId: SiteTheme,
    private readonly siteName: string,
  ) {
    const est = estimateChromeOffset(
      window.outerWidth,
      window.innerWidth,
      window.outerHeight,
      window.innerHeight,
    );
    this.chromeOffsetX = est.chromeOffsetX;
    this.chromeOffsetY = est.chromeOffsetY;
    this.viewport = this.readSnapshot();
  }

  public getViewport(): WindowViewport {
    return this.viewport;
  }

  public subscribe(listener: (vp: WindowViewport) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public start(): void {
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('pointermove', this.handlePointerCalibration, { passive: true });
    window.addEventListener('pointerdown', this.handlePointerCalibration, { passive: true });
    this.tick();
  }

  public stop(): void {
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('pointermove', this.handlePointerCalibration);
    window.removeEventListener('pointerdown', this.handlePointerCalibration);
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private handleResize = (): void => {
    if (!this.calibrated) {
      const est = estimateChromeOffset(
        window.outerWidth,
        window.innerWidth,
        window.outerHeight,
        window.innerHeight,
      );
      this.chromeOffsetX = est.chromeOffsetX;
      this.chromeOffsetY = est.chromeOffsetY;
    }
    this.checkForChange();
  };

  private handlePointerCalibration = (event: PointerEvent): void => {
    const calibrated = calibrateFromPointer({
      pointerScreenX: event.screenX,
      pointerScreenY: event.screenY,
      pointerClientX: event.clientX,
      pointerClientY: event.clientY,
      windowScreenX: window.screenX,
      windowScreenY: window.screenY,
      outerWidth: window.outerWidth,
      innerWidth: window.innerWidth,
      outerHeight: window.outerHeight,
      innerHeight: window.innerHeight,
    });
    if (!calibrated) return;

    const changed =
      !this.calibrated ||
      Math.abs(calibrated.chromeOffsetX - this.chromeOffsetX) >= 1 ||
      Math.abs(calibrated.chromeOffsetY - this.chromeOffsetY) >= 1;

    this.chromeOffsetX = calibrated.chromeOffsetX;
    this.chromeOffsetY = calibrated.chromeOffsetY;
    this.calibrated = true;

    if (changed) {
      this.checkForChange();
    }
  };

  private tick = (): void => {
    this.checkForChange();
    this.rafId = requestAnimationFrame(this.tick);
  };

  private checkForChange(): void {
    const next = this.readSnapshot();
    const prev = this.viewport;
    const changed =
      next.viewportX !== prev.viewportX ||
      next.viewportY !== prev.viewportY ||
      next.width !== prev.width ||
      next.height !== prev.height ||
      next.outerWidth !== prev.outerWidth ||
      next.outerHeight !== prev.outerHeight ||
      next.calibrated !== prev.calibrated;

    if (changed) {
      this.viewport = next;
      for (const listener of this.listeners) {
        listener(next);
      }
    }
  }

  private readSnapshot(): WindowViewport {
    const screenX = window.screenX;
    const screenY = window.screenY;
    return {
      windowId: this.windowId,
      siteId: this.siteId,
      siteName: this.siteName,
      origin: window.location.origin,
      viewportX: screenX + this.chromeOffsetX,
      viewportY: screenY + this.chromeOffsetY,
      screenX,
      screenY,
      width: window.innerWidth,
      height: window.innerHeight,
      outerWidth: window.outerWidth,
      outerHeight: window.outerHeight,
      chromeOffsetX: this.chromeOffsetX,
      chromeOffsetY: this.chromeOffsetY,
      calibrated: this.calibrated,
      lastSeen: Date.now(),
    };
  }
}
