import type { CameraApi } from '../camera/camera.ts';
import { pieceAnchor } from '../levels/draft.ts';
import type { EditorOverlayState } from './editor.ts';
import { TOOL_TINTS } from './editor.ts';

/**
 * The editor's canvas chrome (M27). The panel is DOM; this is the part that has to sit *on the
 * stage*: the selected piece's outline, the resize handle squares, and the pointer dot. Those
 * live in world space, so they land on a rotated piece where it is actually drawn, and they scale
 * by 1/zoom so they stay the same size on screen at any framing.
 *
 * It is a renderer `front` layer (docs/theme-contract.md: presentation draws layers, themes never
 * touch the transform), reads the editor's overlay state, and mutates nothing.
 */
export interface EditorOverlay {
  set(state: EditorOverlayState): void;
  /** Paint inside the camera transform; the renderer calls it after entities. */
  paint(ctx: CanvasRenderingContext2D): void;
}

/** Screen-pixel sizes, converted to world units by the current zoom. */
const OUTLINE_PX = 2;
const HANDLE_PX = 9;
const DOT_PX = 4;
const CROSS_PX = 11;
const LABEL_PX = 11;

export function createEditorOverlay(camera: Pick<CameraApi, 'zoom'>): EditorOverlay {
  let state: EditorOverlayState = {
    tool: 'select', selected: [], handles: [], bounds: { width: 2200, height: 900 }, boundsHandles: [],
    pointer: null, grabbing: null, grabbingBounds: null,
  };

  return {
    set(next: EditorOverlayState): void {
      state = next;
    },
    paint(ctx: CanvasRenderingContext2D): void {
      const zoom = camera.zoom() || 1;
      const px = (n: number): number => n / zoom;
      const tint = TOOL_TINTS[state.tool];

      // The stage rectangle makes the authoring bounds explicit. In resize mode its handles are
      // the outer controls that grow or shrink the stage itself.
      ctx.save();
      ctx.strokeStyle = tint;
      ctx.lineWidth = px(1);
      ctx.setLineDash?.([px(6), px(4)]);
      ctx.strokeRect(0, 0, state.bounds.width, state.bounds.height);
      ctx.setLineDash?.([]);
      for (const handle of state.boundsHandles) {
        const size = px(HANDLE_PX);
        ctx.fillStyle = state.grabbingBounds === handle.edge ? '#ffe6b8' : tint;
        ctx.fillRect(handle.x - size / 2, handle.y - size / 2, size, size);
      }
      ctx.restore();

      // Every selected piece gets its own outline, so a multi-selection reads as a group (M28).
      for (const item of state.selected) {
        const anchor = pieceAnchor(item.piece);
        const local = item.local;
        ctx.save();
        ctx.translate(anchor.x, anchor.y);
        ctx.rotate((item.angle * Math.PI) / 180);
        ctx.strokeStyle = tint;
        ctx.lineWidth = px(OUTLINE_PX);
        ctx.strokeRect(local.left - anchor.x, local.top - anchor.y, local.right - local.left, local.bottom - local.top);
        ctx.restore();
      }

      for (const handle of state.handles) {
        const size = px(HANDLE_PX);
        ctx.fillStyle = state.grabbing === handle.edge ? '#ffe6b8' : tint;
        ctx.fillRect(handle.x - size / 2, handle.y - size / 2, size, size);
      }

      if (state.pointer) {
        ctx.save();
        ctx.strokeStyle = tint;
        ctx.fillStyle = tint;
        ctx.lineWidth = px(1);
        ctx.beginPath();
        ctx.moveTo(state.pointer.x - px(CROSS_PX), state.pointer.y);
        ctx.lineTo(state.pointer.x + px(CROSS_PX), state.pointer.y);
        ctx.moveTo(state.pointer.x, state.pointer.y - px(CROSS_PX));
        ctx.lineTo(state.pointer.x, state.pointer.y + px(CROSS_PX));
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(state.pointer.x, state.pointer.y, px(DOT_PX), 0, Math.PI * 2);
        ctx.fill();
        ctx.font = `${px(LABEL_PX)}px monospace`;
        ctx.fillText(state.tool, state.pointer.x + px(CROSS_PX + 3), state.pointer.y + px(4));
        ctx.restore();
      }
    },
  };
}
