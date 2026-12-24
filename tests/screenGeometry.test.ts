import { describe, expect, it } from 'vitest';
import {
  calibrateFromPointer,
  computeSideBySidePopupRect,
  detectCrossingEdges,
  estimateChromeOffset,
  isRectVisibleInViewport,
  projectGlobalToLocal,
  projectLocalToGlobal,
} from '../src/core/screenGeometry';

describe('screenGeometry', () => {
  it('estimates desktop browser chrome offset from outer/inner dimensions', () => {
    // Typical macOS Chrome: 0px horizontal chrome, 88px top toolbar
    expect(estimateChromeOffset(800, 800, 700, 612)).toEqual({
      chromeOffsetX: 0,
      chromeOffsetY: 88,
    });

    // Window with 8px side borders (16px total) and 92px top chrome + 8px bottom border
    expect(estimateChromeOffset(816, 800, 700, 600)).toEqual({
      chromeOffsetX: 8,
      chromeOffsetY: 92,
    });
  });

  it('calibrates exact viewport chrome offset from pointer events', () => {
    const offset = calibrateFromPointer({
      pointerScreenX: 520,
      pointerScreenY: 310,
      pointerClientX: 120,
      pointerClientY: 118,
      windowScreenX: 400,
      windowScreenY: 100,
      outerWidth: 800,
      innerWidth: 800,
      outerHeight: 700,
      innerHeight: 608,
    });

    expect(offset).toEqual({
      chromeOffsetX: 0,
      chromeOffsetY: 92,
    });
  });

  it('rejects anomalous pointer calibration values', () => {
    const offset = calibrateFromPointer({
      pointerScreenX: 5000,
      pointerScreenY: 5000,
      pointerClientX: 10,
      pointerClientY: 10,
      windowScreenX: 100,
      windowScreenY: 100,
      outerWidth: 800,
      innerWidth: 800,
      outerHeight: 600,
      innerHeight: 520,
    });

    expect(offset).toBeNull();
  });

  it('projects coordinates bidirectionally between screen space and viewport space', () => {
    const vp = { viewportX: 720, viewportY: 188 };
    const local = projectGlobalToLocal(860, 300, vp);
    expect(local).toEqual({ localX: 140, localY: 112 });

    const back = projectLocalToGlobal(local.localX, local.localY, vp);
    expect(back).toEqual({ globalX: 860, globalY: 300 });
  });

  it('detects when a DOM card is straddling a viewport boundary', () => {
    // Card half outside the right edge of an 800x600 viewport
    const rightCross = detectCrossingEdges(700, 120, 280, 220, 800, 600);
    expect(rightCross).toEqual({
      left: false,
      right: true,
      top: false,
      bottom: false,
      any: true,
    });

    // Card half outside the left edge in the neighboring window
    const leftCross = detectCrossingEdges(-180, 120, 280, 220, 800, 600);
    expect(leftCross).toEqual({
      left: true,
      right: false,
      top: false,
      bottom: false,
      any: true,
    });

    // Card fully inside viewport
    const inside = detectCrossingEdges(100, 100, 280, 220, 800, 600);
    expect(inside.any).toBe(false);
  });

  it('determines viewport visibility with margin', () => {
    expect(isRectVisibleInViewport(760, 100, 280, 220, 800, 600, 48)).toBe(true);
    expect(isRectVisibleInViewport(1200, 100, 280, 220, 800, 600, 48)).toBe(false);
  });

  it('places side-by-side popup window next to current window when space permits', () => {
    const rect = computeSideBySidePopupRect(
      { screenX: 40, screenY: 60, outerWidth: 640, outerHeight: 720 },
      { availLeft: 0, availTop: 25, availWidth: 1440, availHeight: 875 },
    );
    expect(rect.left).toBe(692); // 40 + 640 + 12 gap
    expect(rect.top).toBe(60);
    expect(rect.width).toBe(640);
  });
});
