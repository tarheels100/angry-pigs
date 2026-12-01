import type { LevelDef } from '../levels/index.ts';
import { WORLD_MAX } from '../levels/index.ts';
import {
  BIRD_VARIANTS,
  MATERIAL_CHOICES,
  PIECE_FIELDS,
  PIECE_KINDS,
  PIECE_LABELS,
  clampToDraft,
  defaultPiece,
  draftFromDef,
  draftToJson,
  draftToLevelDef,
  duplicatePieces,
  edgeDelta,
  emptyDraft,
  grabEdge,
  movePiece,
  pieceAnchor,
  pieceAt,
  pieceLocalFootprint,
  pieceParam,
  pieceSummary,
  resizeByDelta,
  resizeFieldFor,
  resizeHandles,
  resizePiece,
  resizeDraftBounds,
  settleDraft,
  translatePieces,
  validateDraft,
  STAGE_BOUNDS_MIN,
  withParam,
  type Draft,
  type FieldSpec,
  type Piece,
  type PieceKind,
  type ResizeEdge,
  type SettledBody,
} from '../levels/draft.ts';

/**
 * The level editor panel (M23, grouped in M24, tool modes in M26, legibility pass in M27). It is DOM chrome only: the
 * model lives in `src/levels/draft.ts`, and the only way it reaches the game is `onPreview`, which
 * hands a `LevelDef` to `game.loadLevel()`. So editing a stage uses the same loader, validation,
 * and physics as a shipped stage (docs/level-format.md).
 *
 * M26 made a canvas press unambiguous. A **tool** decides what a press does — place, move, resize,
 * or delete — instead of guessing from whether the pointer happened to land on a piece. Picking a
 * piece from the palette arms it *and* selects the place tool; `v` grabs. While the panel is open
 * the game's loop is stopped and previews load unsettled (docs/adr.md D46), so a piece put in the
 * air stays in the air until the author presses settle.
 *
 * M27 made the panel say what it means. Selection and resize handles are painted on the canvas
 * (`src/ui/editorOverlay.ts`), edge grabs are measured in the piece's own frame so a turned piece
 * resizes along its own axes, panel sections keep their size when selection changes, and the
 * canvas cursor stays a plain arrow with a tinted pointer dot rather than a shape nobody recognises.
 *
 * M28 made a selection mean *several* pieces. **Select** is the default mode (`Escape`); Shift+press
 * adds a piece, Ctrl+A selects the whole stage. Move drags the whole selection, delete removes it,
 * resize adds one amount to every selected piece's dimension on the dragged axis, and copy stamps the
 * selection at the pointer and selects the copies. The per-piece controls left the panel for a popup
 * at the top right that exists only while something is selected, so they never need scrolling.
 */

/** What a canvas press does. `select` is the default mode and acts on the whole selection (M28). */
export type EditorTool = 'select' | 'place' | 'move' | 'resize' | 'duplicate' | 'delete';

/** Which side/corner of the stage rectangle an interactive resize handle moves. */
export type StageResizeEdge = 'right' | 'bottom' | 'corner';

/** Modifier keys the panel cares about; `shift` means a coarse step, `ctrl` means the undo chord. */
export interface KeyMods {
  shift?: boolean;
  ctrl?: boolean;
}

/** What the canvas overlay paints for the editor (M27). Read-only; presentation draws it. */
export interface EditorOverlayState {
  tool: EditorTool;
  /** Every selected piece, in its own frame plus its turn, so outlines match what is drawn (M28). */
  selected: Array<{ piece: Piece; local: ReturnType<typeof pieceLocalFootprint>; angle: number }>;
  /** Piece edge handle positions in world space; only present in resize mode. */
  handles: Array<{ x: number; y: number; edge: ResizeEdge }>;
  /** The stage rectangle, always visible while editing. */
  bounds: { width: number; height: number };
  /** Stage resize handles in world space; only present in resize mode. */
  boundsHandles: Array<{ x: number; y: number; edge: StageResizeEdge }>;
  /** Where the pointer last was, so the dot follows it instead of the pointer shape. */
  pointer: { x: number; y: number } | null;
  /** The piece edge currently being dragged, so its handle lights up. */
  grabbing: ResizeEdge | null;
  /** The stage edge/corner currently being dragged. */
  grabbingBounds: StageResizeEdge | null;
}

/** The tools, in the order the panel shows them, with the key that selects each. */
const TOOLS: Array<{ tool: EditorTool; label: string; key: string; tip: string }> = [
  { tool: 'select', label: 'select', key: 'Esc', tip: 'the default mode: press a piece to select it, Shift+press to add another. With several selected, move/resize/delete/duplicate act on all of them at once.' },
  { tool: 'place', label: 'place', key: 'q', tip: 'a press puts the armed piece down at the pointer, even on top of another piece — that is how you stack. Pick a piece from the palette below to arm it.' },
  { tool: 'move', label: 'move', key: 'v', tip: 'a press grabs the piece under the pointer and drags it. If several pieces are selected, the drag moves the whole selection together.' },
  { tool: 'resize', label: 'resize', key: 'g', tip: "amber squares appear on each selected piece's own edges; press one and drag it. The amount you pull is added to every selected piece's dimension on that axis." },
  { tool: 'duplicate', label: 'duplicate', key: 'c', tip: 'a press copies the selected pieces to the pointer, keeping their offsets; the copies become the selection.' },
  { tool: 'delete', label: 'delete', key: 'x', tip: 'removes the whole selection; with nothing selected it removes the piece under the pointer. d does the same.' },
];

/**
 * Canvas cursor per tool. M27 keeps the plain arrow in every mode: the exotic shapes (`copy`,
 * `move`, `nesw-resize`) read as blobs at small sizes, so the mode is stated by the tinted
 * pointer dot and label the overlay paints instead (docs/level-editor.md).
 */
export const TOOL_CURSORS: Record<EditorTool, string> = {
  select: 'default',
  place: 'default',
  move: 'default',
  resize: 'default',
  duplicate: 'default',
  delete: 'default',
};

/** Colour of the pointer dot and selection outline per tool (the overlay reads these). */
export const TOOL_TINTS: Record<EditorTool, string> = {
  select: '#8fd0ff',
  place: '#6ef3ff',
  move: '#a8f7ff',
  resize: '#ffd28a',
  duplicate: '#c6ffd6',
  delete: '#ff7a7a',
};

export interface EditorDeps {
  /** Reload the edited level into the running game. Always a full `loadLevel`, never a patch. */
  onPreview(def: LevelDef): void;
  /** Close the panel, load this exact final draft, and hand the pointer back to aiming. */
  onClose(def: LevelDef): void;
  /** Run the settle window, and report where gravity left each body (D46). */
  onSettle(): SettledBody[];
  /** Persist the draft so a design survives a reload. */
  onSave(draft: Draft): void;
  /** A previously saved draft, or null. */
  onLoad(): Draft | null;
  /** The bundled stages, so a shipped level can be opened and modified. */
  stageDefs(): LevelDef[];
  /** Message line for the HUD (the HUD owns the text, the editor does not). */
  onMessage(text: string): void;
  /** The tool changed; presentation may reflect it (the canvas cursor). */
  onTool?(tool: EditorTool): void;
  /** The stage bounds changed; re-frame the editing camera to the new rectangle. */
  onBoundsChanged?(bounds: { width: number; height: number }): void;
  /** Current camera zoom, so handle hit-testing is measured in *screen* pixels (M27). */
  viewZoom?(): number;
  /**
   * Redraw the stage marks (outline, handles, pointer) without reloading the level (M29). The loop
   * is stopped while editing, so a selection or hover that rebuilds nothing would otherwise leave
   * the previous frame's marks on screen.
   */
  onRepaint?(): void;
}

export interface LevelEditor {
  open(): void;
  close(): void;
  isOpen(): boolean;
  /** The current cursor mode. */
  tool(): EditorTool;
  /** Choose a cursor mode. */
  setTool(tool: EditorTool): void;
  /** Run the settle window through the game (button and `s`). */
  settle(): void;
  /** A canvas press while editing: what it does depends on the tool and the current selection. */
  pointerDown(point: { x: number; y: number }, mods?: KeyMods): void;
  /** A canvas move while editing: the dragged piece follows the pointer. */
  pointerMove(point: { x: number; y: number }): void;
  /** A canvas move with no button held: moves the pointer mark only, never a piece (M29). */
  pointerHover(point: { x: number; y: number }): void;
  /** The press ended: the drag's final position is committed. */
  pointerUp(): void;
  /** Keys while editing. Returns true when the editor consumed the key. */
  key(key: string, mods?: KeyMods): boolean;
  /** What the canvas overlay should paint (M27); presentation reads it, never mutates it. */
  overlay(): EditorOverlayState;
  /** The selected pieces, in draft order (M28). Every tool acts on these. */
  selection(): Piece[];
  /** Make the draft a copy of the stage that is currently loaded (M29), clearing the selection. */
  adoptStage(def: LevelDef): void;
  draft(): Draft;
  /** Level JSON for the edited stage, ready to paste into `src/levels/lXX.ts`. */
  exportJson(): string;
  /** Re-render the panel after a change made outside the editor. */
  refresh(): void;
}

/** Horizontal nudge per press, in world units. */
const NUDGE = 10;
/** Rotation per press, in degrees. Shift makes it a quarter turn. */
const TURN = 15;
/** A coarse turn step: a quarter turn, the rotation a level actually needs (M27). */
const QUARTER = 90;
/** How far from a handle a press still counts as grabbing it, in *screen* pixels. */
const HANDLE_PX = 14;
/** How much a shared size button adds or subtracts to every selected piece, in world units (M28). */
const MULTI_STEP = 20;
/** How many previous drafts undo keeps. */
const UNDO_DEPTH = 20;
/** Minimum gap between preview reloads while dragging, in ms. */
const PREVIEW_THROTTLE_MS = 60;

/** The palette, grouped the way a level is built: structure, then targets, then backdrop. */
const PALETTE_GROUPS: { title: string; hint: string; kinds: PieceKind[] }[] = [
  // The digit keys follow `PIECE_KINDS`, not this grouping: 1 block, 2 stack, 3 hut, 4 tower,
  // 5 platform, 6 bridge, 7 wall, 8 ball, 9 bird, 10 prop, 11 static. Each palette button shows its
  // own key, so the shortcut the user reads is the shortcut that works.
  { title: 'Structure', hint: 'blocks, balls, and built shapes; every one can be lifted, turned, and dragged', kinds: ['block', 'stack', 'ball', 'hut', 'tower', 'platform', 'bridge', 'wall'] },
  { title: 'Targets', hint: 'the birds the stage must kill', kinds: ['bird'] },
  { title: 'Backdrop', hint: 'art and immovable slabs; scenery never carries the level', kinds: ['prop', 'static'] },
];

/** What each palette button does, shown as a tooltip. */
const PIECE_TIPS: Record<PieceKind, string> = {
  block: 'A single rectangle of one material. Press the stage to drop it where the pointer is; drag it to stack it.',
  stack: 'A vertical pile of blocks. Its base line follows the pointer.',
  hut: 'A shelter: two columns, a roof, and a front wall. A bird inside is only reachable by breaking the roof.',
  tower: 'Legs under stacked glass storeys, with a roof on top.',
  platform: 'A beam held up by columns. Knock a column out and the beam drops.',
  bridge: 'A deck across a span, held by piers.',
  wall: 'A stacked barrier wall. Put it in front of a shelter, not behind it.',
  ball: 'A circle of one material. Its centre lands where the pointer is.',
  bird: 'A target bird. Lift its perch onto a beam by dragging it upward.',
  prop: 'Backdrop art (tree, ridge, plinth). Painted behind the bodies; collides with nothing.',
  static: 'An immovable slab: ground that bodies land on, or a wall nothing moves. Select it from the piece list to move it.',
};

/** Field keys that belong under "Placement" rather than "Size & material". */
const PLACEMENT_KEYS = ['y', 'angle'];

export function createEditor(deps: EditorDeps, mount: HTMLElement): LevelEditor {
  let draft: Draft = emptyDraft();
  const history: Draft[] = [];
  let armed: PieceKind = 'block';
  /** The selection, in the order it was picked (M28). Empty means nothing selected.
   * A piece not in the draft is dropped, so undo and delete cannot leave a ghost id. */
  let selectedIds: string[] = [];
  /** The pieces a live drag moves, and the point the drag started from. */
  let draggingIds: string[] = [];
  let dragOrigin: { x: number; y: number } | null = null;
  /** The draft a gesture started from. A drag is measured against this, so repeated pointer moves
   * land the piece at one absolute place instead of stacking every delta (M28). */
  let dragSnapshot: Draft | null = null;
  /** An edge grabbed in resize mode; one undo entry per gesture, like a drag. */
  let resizing: { id: string; edge: ResizeEdge } | null = null;
  /** A stage-bounds handle grabbed in resize mode. */
  let resizingBounds: StageResizeEdge | null = null;
  /** The pointer-down point and bounds snapshot for a stage resize gesture. */
  let boundsResizeOrigin: { x: number; y: number } | null = null;
  /** Where the pointer last was, for the overlay's pointer dot and the copy button. */
  let pointer: { x: number; y: number } | null = null;
  /** Select is the default: a press chooses pieces instead of doing something to them (M28). */
  let tool: EditorTool = 'select';
  let lastPreviewAt = 0;
  let open = false;
  let seq = 0;

  const panel = document.createElement('div');
  panel.className = 'editor-panel';
  const title = document.createElement('div');
  title.className = 'editor-title';
  const titleRow = document.createElement('div');
  titleRow.className = 'editor-title-row';
  const titleText = document.createElement('span');
  titleText.className = 'editor-title-text';
  const closeButton = document.createElement('button');
  closeButton.className = 'editor-close';
  closeButton.type = 'button';
  closeButton.textContent = '×';
  closeButton.title = 'close the level editor and play the stage (E)';
  closeButton.addEventListener('click', () => closeEditor());
  titleRow.appendChild(titleText);
  titleRow.appendChild(closeButton);
  title.appendChild(titleRow);
  const toolSection = section('Tool', 'what a press on the stage does: Esc select (default), q place, v move, g resize an edge, c copy, x delete, s settle');
  const paletteSection = section('Place a piece', 'pick a piece, then press the stage; the press puts it exactly where the pointer is');
  // M27: the two sections whose content changes length get a fixed height and scroll inside,
  // so selecting a piece never pushes the sections below it up or down.
  const piecesSection = section('Pieces in the stage', 'click a row to select it; Shift+press on the stage adds another piece; Ctrl+A selects the whole stage; d deletes the selection, Ctrl+Z or u undoes');
  const launcherSection = section('Launcher and ammo', 'the pigs the stage gets and how far the carriage can be pulled');
  const draftSection = section('Draft', 'close the editor and play, save, load, and export the stage you are building');
  const reportSection = section('Report', 'what the level loader says about this stage');
  scrollBody(piecesSection.body, 'editor-pieces');
  scrollBody(reportSection.body, 'editor-scroll');
  // M28: the per-piece controls live in their own popup at the top right. It is only shown while
  // something is selected and takes the vertical space its content needs, so those controls are
  // never scrolled out of view and never shift the panel while you work.
  const popup = document.createElement('div');
  popup.className = 'editor-panel editor-selection';
  popup.style.display = 'none';
  const exportBox = document.createElement('textarea');
  exportBox.className = 'editor-export';
  exportBox.rows = 4;
  exportBox.readOnly = true;
  panel.style.display = 'none';
  // Only createElement / appendChild / removeChild / textContent / className / style / value, the
  // same subset src/ui/screens.ts uses, so the panel is testable with a fake DOM. Tooltips go
  // through the plain `title` property, which the stub tolerates.
  for (const child of [title, toolSection.root, paletteSection.root, piecesSection.root, launcherSection.root, draftSection.root, reportSection.root, exportBox]) {
    panel.appendChild(child);
  }
  mount.appendChild(panel);
  mount.appendChild(popup);

  /** A labelled group: heading, hint, and a body the controls go into. */
  function section(label: string, hint: string): { root: HTMLElement; body: HTMLElement } {
    const root = document.createElement('div');
    root.className = 'editor-section';
    const heading = document.createElement('div');
    heading.className = 'editor-section-title';
    heading.textContent = label;
    const hintEl = document.createElement('div');
    hintEl.className = 'editor-section-hint';
    hintEl.textContent = hint;
    const body = document.createElement('div');
    body.className = 'editor-section-body';
    root.appendChild(heading);
    root.appendChild(hintEl);
    root.appendChild(body);
    return { root, body };
  }

  function clear(node: HTMLElement): void {
    for (const child of [...((node as unknown as { children?: HTMLElement[] }).children ?? [])]) node.removeChild(child);
  }

  /** A section body that scrolls inside a fixed height, so the panel layout never moves. */
  function scrollBody(body: HTMLElement, className: string): HTMLElement {
    body.className = className;
    return body;
  }

  function button(label: string, className: string, onClick: () => void, tip: string): HTMLButtonElement {
    const el = document.createElement('button');
    el.className = className;
    el.type = 'button';
    el.textContent = label;
    el.title = tip;
    el.addEventListener('click', onClick);
    return el;
  }

  /** A numeric parameter as a label with a − button on its left and a + button on its right. */
  function stepper(piece: Piece, field: FieldSpec): HTMLElement {
    const value = pieceParam(piece, field.key);
    const step = (delta: number): void => stepField(piece.id, field.key, delta);
    const row = document.createElement('div');
    row.className = 'editor-field';
    const label = document.createElement('span');
    label.className = 'editor-field-label';
    label.textContent = `${field.label} ${value}`;
    row.appendChild(label);
    row.appendChild(button('−', 'editor-step editor-sign', () => step(-field.step), `decrease ${field.label} by ${field.step}. ${field.tip ?? ''}`));
    row.appendChild(button('+', 'editor-step editor-sign', () => step(field.step), `increase ${field.label} by ${field.step}. ${field.tip ?? ''}`));
    return row;
  }

  /** A vocabulary parameter as one button that cycles through the allowed values. */
  function choice(piece: Piece, field: FieldSpec): HTMLElement {
    const choices = field.choices ?? [];
    const value = String(pieceParam(piece, field.key));
    const at = choices.indexOf(value);
    return button(`${field.label}: ${value}`, 'editor-step', () => {
      const next = choices[(at + 1) % choices.length]!;
      commit({ ...draft, pieces: draft.pieces.map((p) => (p.id === piece.id ? withParam(p, field.key, next) : p)) });
    }, `switch ${field.label} to the next value (${choices.join(', ')}). ${field.tip ?? ''}`);
  }

  function clone(source: Draft): Draft {
    return JSON.parse(JSON.stringify(source)) as Draft;
  }

  /** Re-validate, refresh the export text, and reload the stage in the game when it is loadable. */
  function preview(): void {
    const report = validateDraft(draft);
    exportBox.value = report.errors.length === 0 ? draftToJson(draft) : '';
    // A draft without a bird is not a finished stage, but it must still replace the old preview:
    // otherwise Clear leaves the previous stage visible underneath the editor.
    const onlyMissingTarget = report.errors.every((error) => error.includes('at least one bird'));
    if (report.errors.length === 0 || onlyMissingTarget) deps.onPreview(draftToLevelDef(draft));
    deps.onMessage(
      report.errors.length > 0
        ? `edit: ${report.errors[0]}`
        : report.warnings.length > 0
          ? `edit: ${report.warnings.length} warning(s)`
          : 'edit: ready',
    );
  }

  /** Every structural mutation: push undo, commit, preview, repaint. */
  function commit(next: Draft): void {
    history.push(clone(draft));
    if (history.length > UNDO_DEPTH) history.shift();
    const boundsChanged = next.bounds.width !== draft.bounds.width || next.bounds.height !== draft.bounds.height;
    draft = next;
    preview();
    render();
    if (boundsChanged) deps.onBoundsChanged?.(next.bounds);
  }

  /** Push the state a gesture starts from, so one drag or one edge pull is one undo step. */
  function pushUndo(): void {
    history.push(clone(draft));
    if (history.length > UNDO_DEPTH) history.shift();
  }

  /** Preview on a throttle while a gesture is live, so a held press does not reload every frame. */
  function previewThrottled(): void {
    const now = Date.now();
    if (now - lastPreviewAt >= PREVIEW_THROTTLE_MS) {
      lastPreviewAt = now;
      preview();
      return;
    }
    // Between previews the stage is not rebuilt, so the overlay still has to redraw: the outline and
    // the pointer dot follow the drag even while the world is waiting (M29).
    deps.onRepaint?.();
  }

  /** A drag mutation: the draft changes without another undo entry, and previews on a throttle. */
  /** A drag moves every grabbed piece by the same amount, measured from where the press started
   * (M28). The grab offset is kept, so pressing the corner of a beam does not snap its anchor to
   * the pointer. */
  function dragTo(point: { x: number; y: number }): void {
    const origin = dragOrigin;
    if (!origin || draggingIds.length === 0) return;
    const clamped = clampToDraft(draft, point);
    draft = translatePieces(dragSnapshot ?? draft, draggingIds, { x: clamped.x - origin.x, y: clamped.y - origin.y });
    previewThrottled();
    renderPieces();
    renderSelection();
  }

  /**
   * An edge pull: the piece you dragged follows the pointer, and every other selected piece takes
   * *the same amount* added to or subtracted from its own dimension on that axis (M28). The amount
   * is measured from the piece you grabbed, so a pull of 30 units is 30 units on every piece.
   */
  function resizeTo(point: { x: number; y: number }): void {
    const grab = resizing;
    if (!grab) return;
    const base = dragSnapshot ?? draft;
    const piece = base.pieces.find((p) => p.id === grab.id);
    if (!piece) return;
    const clamped = clampToDraft(draft, point);
    const delta = edgeDelta(piece, grab.edge, clamped);
    const others = new Set(selectedIds.filter((id) => id !== grab.id));
    const next = base.pieces.map((p) => {
      if (p.id === grab.id) return resizePiece(p, grab.edge, clamped);
      if (others.has(p.id)) return resizeByDelta(p, resizeFieldFor(p, grab.edge) ?? '', delta);
      return p;
    });
    if (next.every((p, i) => p === draft.pieces[i])) return;
    draft = { ...draft, pieces: next };
    previewThrottled();
    renderPieces();
    renderSelection();
  }

  function render(): void {
    titleText.textContent = `level editor · ${draft.name} · ${tool}`;
    renderTool();
    renderPalette();
    renderPieces();
    renderSelection();
    renderLauncher();
    renderDraftActions();
    renderReport();
    // The marks on the stage come from the current selection, so every panel redraw repaints them.
    // Before this, the last frame's outlines stayed lit while the panel said something else was
    // selected (M29).
    if (open) deps.onRepaint?.();
  }

  function renderTool(): void {
    clear(toolSection.body);
    const row = document.createElement('div');
    row.className = 'editor-row';
    const icons: Record<EditorTool, string> = { select: '◎', place: '⊕', move: '✥', resize: '▢', duplicate: '⧉', delete: '✕' };
    for (const t of TOOLS) {
      row.appendChild(button(`${icons[t.tool]} ${t.label} [${t.key}]`, tool === t.tool ? 'editor-tool is-active' : 'editor-tool', () => setTool(t.tool), t.tip));
    }
    row.appendChild(button('⥁ settle [s]', 'editor-action', () => settle(), 'let gravity run on the stage as authored, then move each piece to where it came to rest (key s)'));
    toolSection.body.appendChild(row);
  }

  function renderPalette(): void {
    clear(paletteSection.body);
    for (const group of PALETTE_GROUPS) {
      const label = document.createElement('div');
      label.className = 'editor-group-title';
      label.textContent = group.title;
      label.title = group.hint;
      paletteSection.body.appendChild(label);
      const row = document.createElement('div');
      row.className = 'editor-row';
      for (const kind of group.kinds) {
        const index = PIECE_KINDS.indexOf(kind) + 1;
        const shortcut = ` [${index}]`;
        row.appendChild(
          button(`${PIECE_LABELS[kind] ?? kind}${shortcut}`, armed === kind ? 'editor-arm is-active' : 'editor-arm', () => {
            armed = kind;
            // Arming a piece means you want to put one down, so the press becomes a placement.
            setTool('place');
            render();
            deps.onMessage(`edit: placing ${PIECE_LABELS[kind]} — press the stage`);
          }, `${PIECE_TIPS[kind]}${shortcut ? ` Key ${index} arms it.` : ''}`),
        );
      }
      paletteSection.body.appendChild(row);
    }
  }

  function renderPieces(): void {
    clear(piecesSection.body);
    const wanted = new Set(selectedIds);
    for (const piece of draft.pieces) {
      const row = document.createElement('button');
      row.className = wanted.has(piece.id) ? 'editor-piece is-selected' : 'editor-piece';
      row.type = 'button';
      row.textContent = pieceSummary(piece);
      row.title = 'Select this piece (replaces the selection); with the move tool (v) drag it on the stage, press d to delete the selection.';
      row.addEventListener('click', () => {
        select(piece.id, false);
        render();
      });
      piecesSection.body.appendChild(row);
    }
    if (draft.pieces.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'editor-empty';
      empty.textContent = 'no pieces — pick one above and press the stage';
      piecesSection.body.appendChild(empty);
    }
  }

  /** The selected pieces, in draft order, so the popup and the canvas outline agree (M28). */
  function selection(): Piece[] {
    const wanted = new Set(selectedIds);
    return draft.pieces.filter((p) => wanted.has(p.id));
  }

  /**
   * Make the draft a copy of the stage that is actually loaded (M29). The panel's "open stage" button
   * and a stage picked from the menu while editing both go through here, so the panel never describes
   * a stage the canvas no longer holds.
   */
  function adoptStage(def: LevelDef): void {
    draft = draftFromDef(def);
    selectedIds = [];
    draggingIds = [];
    dragOrigin = null;
    dragSnapshot = null;
    resizing = null;
    resizingBounds = null;
    boundsResizeOrigin = null;
    history.length = 0;
    commit(clone(draft));
  }

  /** Pick one piece. `add` (Shift+press) toggles it into the existing selection instead. */
  function select(id: string, add: boolean): void {
    if (add) selectedIds = selectedIds.includes(id) ? selectedIds.filter((s) => s !== id) : [...selectedIds, id];
    else selectedIds = [id];
  }

  /** A group heading inside the selection popup. */
  function appendGroupTitle(text: string, tip: string): void {
    const label = document.createElement('div');
    label.className = 'editor-group-title';
    label.textContent = text;
    label.title = tip;
    popup.appendChild(label);
  }

  /** The d-pad: four arrows around the anchor cell. It nudges the whole selection (M28). */
  function padRow(): HTMLElement {
    const pad = document.createElement('div');
    pad.className = 'editor-dpad';
    const padCell = (text: string, dx: number, dy: number, tip: string): void => {
      pad.appendChild(button(text, 'editor-step', () => moveSelected(dx, dy), tip));
    };
    padCell('', 0, 0, 'blank cell');
    padCell('↑', 0, -NUDGE, `move the selection ${NUDGE} units up — this is how you stack a piece on another one`);
    padCell('', 0, 0, 'blank cell');
    padCell('←', -NUDGE, 0, `move the selection ${NUDGE} units left (key [)`);
    padCell('·', 0, 0, 'the piece\'s anchor: x and y are its anchor position');
    padCell('→', NUDGE, 0, `move the selection ${NUDGE} units right (key ])`);
    padCell('', 0, 0, 'blank cell');
    padCell('↓', 0, NUDGE, `move the selection ${NUDGE} units down`);
    padCell('', 0, 0, 'blank cell');
    return pad;
  }

  /** A shared size row for a multi-selection: one amount added to or subtracted from every piece. */
  function sharedSizeRow(label: string, axis: 'x' | 'y', step: number): HTMLElement {
    const row = document.createElement('div');
    row.className = 'editor-field';
    const text = document.createElement('span');
    text.className = 'editor-field-label';
    text.textContent = `${label} ${selection().length} piece(s)`;
    row.appendChild(text);
    row.appendChild(button('−', 'editor-step editor-sign', () => applySharedSize(axis, -step), `subtract ${step} units from every selected piece's ${label} (its own field, clamped per piece)`));
    row.appendChild(button('+', 'editor-step editor-sign', () => applySharedSize(axis, step), `add ${step} units to every selected piece's ${label} (its own field, clamped per piece)`));
    return row;
  }

  /**
   * The selection popup (M28). It is shown only while something is selected. One piece gets its own
   * fields; several get shared controls that act on all of them at once.
   */
  function renderSelection(): void {
    clear(popup);
    const pieces = selection();
    selectedIds = pieces.map((p) => p.id);
    popup.style.display = pieces.length === 0 ? 'none' : 'block';
    if (pieces.length === 0) return;

    const heading = document.createElement('div');
    heading.className = 'editor-selected';
    heading.textContent = pieces.length === 1
      ? (() => {
        const anchor = pieceAnchor(pieces[0]!);
        return `${PIECE_LABELS[pieces[0]!.kind]} · x ${Math.round(anchor.x)} · y ${Math.round(anchor.y)} · ${Math.round(pieces[0]!.angle ?? 0)}°`;
      })()
      : `${pieces.length} pieces selected`;
    popup.appendChild(heading);
    popup.appendChild(padRow());

    if (pieces.length === 1) {
      const piece = pieces[0]!;
      const fields = PIECE_FIELDS[piece.kind] ?? [];
      appendFieldGroup(fields.filter((f) => !PLACEMENT_KEYS.includes(f.key)), 'Size & material', piece);
      appendFieldGroup(fields.filter((f) => PLACEMENT_KEYS.includes(f.key)), 'Placement', piece);
    } else {
      appendGroupTitle('Size (all selected)', 'each ± button adds or subtracts one amount to every selected piece');
      const grid = document.createElement('div');
      grid.className = 'editor-fields';
      grid.appendChild(sharedSizeRow('width', 'x', MULTI_STEP));
      grid.appendChild(sharedSizeRow('height', 'y', MULTI_STEP));
      // One material decision for the whole group (M29): "make everything stone" is one press.
      grid.appendChild(sharedMaterialRow());
      popup.appendChild(grid);
    }
    appendRotation(pieces[0]!, pieces.length);

    const actions = document.createElement('div');
    actions.className = 'editor-row';
    actions.appendChild(button('⧉ copy [c]', 'editor-step', () => duplicateSelection(), 'copy the selection to the pointer; the copies become the new selection (key c)'));
    actions.appendChild(button('✕ delete [d]', 'editor-step editor-delete', deleteSelected, 'remove every selected piece (key d)'));
    popup.appendChild(actions);

    if (pieces.length > 1) {
      const hint = document.createElement('div');
      hint.className = 'editor-hint';
      hint.textContent = 'the tools act on all of them: v drags the group, g pulls one edge and every piece takes that amount';
      popup.appendChild(hint);
    }
  }

  /**
   * The shared material row for a multi-selection (M29). A press sets every material field of every
   * selected piece — a shelter's legs, roof and screen wall all become the chosen material. Pieces
   * with no material field (birds, scenery, slabs) keep what they are.
   */
  function sharedMaterialRow(): HTMLElement {
    const row = document.createElement('div');
    row.className = 'editor-row';
    const label = document.createElement('div');
    label.className = 'editor-field-label';
    label.textContent = 'material';
    label.title = 'material for every selected piece at once; the parts a structure is built from all take it';
    row.appendChild(label);
    const built = selection().filter((p) => materialKeys(p).length > 0).length;
    const skipped = selection().length - built;
    for (const mat of MATERIAL_CHOICES) {
      row.appendChild(button(mat, 'editor-step', () => {
        commit({
          ...draft,
          pieces: draft.pieces.map((p) => (selectedIds.includes(p.id) ? withMaterial(p, mat) : p)),
        });
        deps.onMessage(`edit: ${built} piece(s) are now ${mat}${skipped > 0 ? `; ${skipped} selected piece(s) have no material` : ''}`);
      }, `make every selected piece ${mat}: glass breaks easiest, metal last`));
    }
    return row;
  }

  /** The fields of a piece that hold a material — the ones whose vocabulary is `MATERIAL_CHOICES`. */
  function materialKeys(piece: Piece): string[] {
    return (PIECE_FIELDS[piece.kind] ?? []).filter((f) => f.choices === MATERIAL_CHOICES).map((f) => f.key);
  }

  function withMaterial(piece: Piece, mat: string): Piece {
    let next = piece;
    for (const key of materialKeys(piece)) next = withParam(next, key, mat);
    return next;
  }

  /**
   * The turn controls, in their own fixed box: a quarter turn is what a level actually needs,
   * and a 15° step is for nudging a beam onto its supports (M27). Statics, props, birds and
   * balls have no angle field, so the box explains why instead of silently doing nothing.
   */
  function appendRotation(piece: Piece, count: number): void {
    appendGroupTitle(
      'Rotation',
      'turns are authored in degrees and applied about the anchor; physics gets radians (docs/level-format.md)',
    );
    const row = document.createElement('div');
    row.className = 'editor-row editor-rotate';
    const turns = rotatable(piece);
    const plural = count > 1 ? ' every selected piece that can turn' : ' this piece';
    const tips = turns
      ? { minus: `turn${plural} about its anchor by degrees`, zero: 'straighten the piece back to 0°' }
      : { minus: 'this piece has no angle — scenery, slabs, birds and circles are never turned', zero: 'this piece has no angle to clear' };
    // The steps are paired, and the quarter turn is the one a level actually uses (M27).
    row.appendChild(button('−15°', 'editor-step', () => rotateSelected(-TURN), `fine turn anticlockwise. ${tips.minus}`));
    row.appendChild(button('+15°', 'editor-step', () => rotateSelected(TURN), `fine turn clockwise. ${tips.minus}`));
    row.appendChild(button('⥮ +90°', 'editor-step', () => rotateSelected(QUARTER), `quarter turn clockwise — the rotation a level usually needs. Shift on −15° turns anticlockwise by a quarter. ${tips.minus}`));
    row.appendChild(button('0° reset', 'editor-step', () => straighten(), tips.zero));
    popup.appendChild(row);
  }

  /** Fields laid out as rows of `label − +`, so a value changing width never moves its buttons. */
  function appendFieldGroup(fields: FieldSpec[], groupTitle: string, piece: Piece): void {
    if (fields.length === 0) return;
    appendGroupTitle(groupTitle, 'these controls apply to the selected piece');
    const grid = document.createElement('div');
    grid.className = 'editor-fields';
    for (const field of fields) {
      if (field.choices) grid.appendChild(choice(piece, field));
      else grid.appendChild(stepper(piece, field));
    }
    popup.appendChild(grid);
  }

  function stepField(id: string, key: string, delta: number): void {
    const piece = draft.pieces.find((p) => p.id === id);
    if (!piece) return;
    const field = PIECE_FIELDS[piece.kind]?.find((f) => f.key === key);
    if (!field) return;
    const current = pieceParam(piece, key);
    if (typeof current !== 'number') return;
    const value = Math.min(field.max, Math.max(field.min, current + delta));
    if (value === current) return;
    commit({ ...draft, pieces: draft.pieces.map((p) => (p.id === id ? withParam(p, key, value) : p)) });
  }

  /** Move the whole selection by the same nudge; structures carry their base line (M28). */
  function moveSelected(dx: number, dy: number): void {
    if (selection().length === 0) return;
    commit(translatePieces(draft, selectedIds, { x: dx, y: dy }));
  }

  /**
   * Add or subtract one amount on a size axis for every selected piece (M28). The field is each
   * piece's own (span for a bridge, course width for a wall), clamped by its own limits.
   */
  function applySharedSize(axis: 'x' | 'y', delta: number): void {
    if (selection().length === 0) return;
    const wanted = new Set(selectedIds);
    const edge: ResizeEdge = axis === 'x' ? 'right' : 'top';
    const next = draft.pieces.map((p) => (wanted.has(p.id) ? resizeByDelta(p, resizeFieldFor(p, edge) ?? '', delta) : p));
    if (next.every((p, i) => p === draft.pieces[i])) {
      deps.onMessage(`edit: none of the selected pieces has a ${axis === 'x' ? 'width' : 'height'} field to change`);
      return;
    }
    commit({ ...draft, pieces: next });
  }

  /** Kinds that carry an angle: everything except scenery, slabs, birds, and circles. */
  function rotatable(piece: Piece): boolean {
    return piece.kind !== 'prop' && piece.kind !== 'static' && piece.kind !== 'bird' && piece.kind !== 'ball';
  }

  /** Turn every selected piece that has an angle, by the same amount. */
  function rotateSelected(delta: number): void {
    const pieces = selection().filter(rotatable);
    if (pieces.length === 0) {
      deps.onMessage('edit: this piece cannot rotate (scenery and slabs have no angle)');
      return;
    }
    const wanted = new Set(pieces.map((p) => p.id));
    commit({
      ...draft,
      pieces: draft.pieces.map((p) => {
        if (!wanted.has(p.id)) return p;
        const current = pieceParam(p, 'angle');
        if (typeof current !== 'number') return p;
        const value = Math.min(180, Math.max(-180, current + delta));
        return withParam(p, 'angle', value);
      }),
    });
  }

  /** Clear the turn on every selected piece that has one (the straighten button). */
  function straighten(): void {
    const pieces = selection().filter(rotatable);
    if (pieces.length === 0) {
      deps.onMessage('edit: this piece cannot rotate (scenery and slabs have no angle)');
      return;
    }
    if (pieces.every((p) => !p.angle)) {
      deps.onMessage('edit: already straight');
      return;
    }
    const wanted = new Set(pieces.map((p) => p.id));
    commit({ ...draft, pieces: draft.pieces.map((p) => (wanted.has(p.id) ? withParam(p, 'angle', 0) : p)) });
  }

  /** Delete every selected piece; with no selection there is nothing to remove (M28). */
  function deleteSelected(): void {
    const pieces = selection();
    if (pieces.length === 0) {
      deps.onMessage('edit: nothing selected — press a piece with the select tool (Esc)');
      return;
    }
    const wanted = new Set(selectedIds);
    selectedIds = [];
    draggingIds = [];
    dragOrigin = null;
    dragSnapshot = null;
    resizing = null;
    resizingBounds = null;
    boundsResizeOrigin = null;
    commit({ ...draft, pieces: draft.pieces.filter((p) => !wanted.has(p.id)) });
    deps.onMessage(`edit: deleted ${pieces.length} piece(s)`);
  }

  /**
   * Copy the selection to a point (M28). Each copy keeps its offset from the selection's average
   * anchor, so a group of pieces is stamped as a group; the copies become the selection, which is
   * what makes the next press (move, resize, delete) act on them.
   */
  function duplicateSelection(point?: { x: number; y: number }, startDrag = false): void {
    const pieces = selection();
    if (pieces.length === 0) {
      deps.onMessage('edit: nothing selected to copy — press a piece with the select tool (Esc)');
      return;
    }
    seq += 1;
    const meanX = pieces.reduce((sum, p) => sum + pieceAnchor(p).x, 0) / pieces.length;
    const meanY = pieces.reduce((sum, p) => sum + pieceAnchor(p).y, 0) / pieces.length;
    const at = point ?? pointer ?? { x: meanX + 60, y: meanY };
    const result = duplicatePieces(draft, selectedIds, clampToDraft(draft, at), (index) => `p${seq}-${index}`);
    if (result.ids.length === 0) return;
    selectedIds = result.ids;
    commit(result.draft);
    if (startDrag) {
      // Duplicate is a press-and-drag gesture: the copies exist on mouse-down, then follow the
      // held pointer as one group until mouse-up.
      draggingIds = [...result.ids];
      dragOrigin = clampToDraft(draft, at);
      dragSnapshot = clone(draft);
    } else {
      draggingIds = [];
      dragOrigin = null;
      dragSnapshot = null;
    }
    deps.onMessage(`edit: copied ${result.ids.length} piece(s) to ${Math.round(at.x)}·${Math.round(at.y)} — the copies are the selection`);
  }

  /** Choose a cursor mode and tell presentation, so the canvas says what a press will do. */
  function setTool(next: EditorTool): void {
    tool = next;
    draggingIds = [];
    dragOrigin = null;
    dragSnapshot = null;
    resizing = null;
    resizingBounds = null;
    boundsResizeOrigin = null;
    deps.onTool?.(next);
    render();
  }

  /** Ask the game to settle the authored arrangement, then move each piece to where gravity left
   * it, so editing continues from what the canvas actually shows (docs/adr.md D46). */
  function settle(): void {
    draggingIds = [];
    dragOrigin = null;
    dragSnapshot = null;
    resizing = null;
    resizingBounds = null;
    boundsResizeOrigin = null;
    const bodies = deps.onSettle();
    pushUndo();
    draft = settleDraft(draft, bodies);
    preview();
    render();
    deps.onMessage('edit: settled — each piece now sits where gravity left it, u undoes the settle');
  }

  function renderLauncher(): void {
    clear(launcherSection.body);
    const label = document.createElement('div');
    label.className = 'editor-ammo';
    label.textContent = `ammo: ${draft.cannon.ammo.join(' ') || 'none'} · max pull ${draft.cannon.maxPull}`;
    launcherSection.body.appendChild(label);
    const row = document.createElement('div');
    row.className = 'editor-row';
    const pigTips: Record<string, string> = {
      basic: 'a plain pig: one good hit',
      heavy: 'a heavy pig: more momentum, more damage',
      bomb: 'a bomb pig: detonates on impact and shoves what survives',
      cluster: 'a cluster pig: splits into several on the way',
    };
    for (const kind of ['basic', 'heavy', 'bomb', 'cluster']) {
      row.appendChild(button(`+ ${kind}`, 'editor-step', () => commit({ ...draft, cannon: { ...draft.cannon, ammo: [...draft.cannon.ammo, kind] } }), `add a ${kind} pig to the end of the ammo (${pigTips[kind]})`));
    }
    row.appendChild(button('remove last', 'editor-step', () => commit({ ...draft, cannon: { ...draft.cannon, ammo: draft.cannon.ammo.slice(0, -1) } }), 'take the last pig off the ammo list'));
    row.appendChild(button(`pull ${draft.cannon.maxPull} −`, 'editor-step', () => commit({ ...draft, cannon: { ...draft.cannon, maxPull: Math.max(20, draft.cannon.maxPull - 5) } }), 'shorten how far the carriage can be pulled — flatter, slower shots'));
    row.appendChild(button(`pull ${draft.cannon.maxPull} +`, 'editor-step', () => commit({ ...draft, cannon: { ...draft.cannon, maxPull: Math.min(140, draft.cannon.maxPull + 5) } }), 'lengthen how far the carriage can be pulled — faster, longer shots'));
    launcherSection.body.appendChild(row);
  }

  /** Stage resize handles: right edge, bottom edge, and the shared bottom-right corner.
   * They sit just inside the border so the whole square remains clickable at the viewport edge. */
  function stageBoundsHandles(): Array<{ x: number; y: number; edge: StageResizeEdge }> {
    const inset = 16;
    return [
      { x: draft.bounds.width - inset, y: draft.bounds.height / 2, edge: 'right' },
      { x: draft.bounds.width / 2, y: draft.bounds.height - inset, edge: 'bottom' },
      { x: draft.bounds.width - inset, y: draft.bounds.height - inset, edge: 'corner' },
    ];
  }

  /** The stage handle under a pointer, measured in screen pixels like piece handles. */
  function stageBoundsHandleAt(point: { x: number; y: number }): StageResizeEdge | null {
    const reach = HANDLE_PX / (deps.viewZoom?.() ?? 0.5);
    for (const handle of stageBoundsHandles()) {
      if (Math.hypot(handle.x - point.x, handle.y - point.y) <= reach) return handle.edge;
    }
    return null;
  }

  /** Move the stage rectangle during an interactive bounds resize. */
  function resizeBoundsTo(point: { x: number; y: number }): void {
    const edge = resizingBounds;
    const base = dragSnapshot;
    if (!edge || !base) return;
    const inset = 16;
    const handleX = edge === 'right' || edge === 'corner' ? base.bounds.width - inset : 0;
    const handleY = edge === 'bottom' || edge === 'corner' ? base.bounds.height - inset : 0;
    const width = edge === 'right' || edge === 'corner' ? point.x + (base.bounds.width - handleX) : base.bounds.width;
    const height = edge === 'bottom' || edge === 'corner' ? point.y + (base.bounds.height - handleY) : base.bounds.height;
    draft = resizeDraftBounds(base, width, height);
    previewThrottled();
    renderPieces();
    renderSelection();
  }

  function renderDraftActions(): void {
    clear(draftSection.body);

    const sizeLabel = document.createElement('div');
    sizeLabel.className = 'editor-ammo';
    sizeLabel.textContent = `stage: ${draft.bounds.width} × ${draft.bounds.height} (max ${WORLD_MAX.width} × ${WORLD_MAX.height})`;
    draftSection.body.appendChild(sizeLabel);
    const sizeRow = document.createElement('div');
    sizeRow.className = 'editor-row';
    const resizeStage = (width: number, height: number): void => {
      const next = resizeDraftBounds(draft, width, height);
      if (next.bounds.width === draft.bounds.width && next.bounds.height === draft.bounds.height) {
        deps.onMessage('edit: stage is already at that size limit');
        return;
      }
      commit(next);
      deps.onMessage(`edit: stage resized to ${draft.bounds.width} × ${draft.bounds.height}`);
    };
    sizeRow.appendChild(button('width −', 'editor-step', () => resizeStage(draft.bounds.width - 400, draft.bounds.height), 'make the stage 400 units narrower'));
    sizeRow.appendChild(button('width +', 'editor-step', () => resizeStage(draft.bounds.width + 400, draft.bounds.height), 'make the stage 400 units wider'));
    sizeRow.appendChild(button('height −', 'editor-step', () => resizeStage(draft.bounds.width, draft.bounds.height - 300), 'make the stage 300 units shorter'));
    sizeRow.appendChild(button('height +', 'editor-step', () => resizeStage(draft.bounds.width, draft.bounds.height + 300), 'make the stage 300 units taller; the ground and existing content move down together'));
    draftSection.body.appendChild(sizeRow);

    const row = document.createElement('div');
    row.className = 'editor-row';
    row.appendChild(button('undo', 'editor-action', undo, 'revert the last change (key u); a whole drag is one step'));
    row.appendChild(button('clear', 'editor-action', () => {
      // Clear is genuinely empty in the piece list. Ground and plinth are stage foundations and
      // are added when the draft is expanded, so the old authored objects cannot survive.
      const cleared = emptyDraft(draft.name);
      cleared.bounds = { ...draft.bounds };
      cleared.cannon = { ...draft.cannon };
      cleared.pieces = [];
      selectedIds = [];
      commit(cleared);
    }, 'throw the authored stage away; the stage foundations remain implicit'));
    row.appendChild(button('close and play', 'editor-action', closeEditor, 'close the editor and play the stage you built (Enter or E). Escape switches to the select tool.'));
    row.appendChild(button('export', 'editor-action', () => { exportBox.value = draftToJson(draft); }, 'write the stage as level JSON below; paste it into src/levels/'));
    row.appendChild(button('save', 'editor-action', () => deps.onSave(clone(draft)), 'store the draft in this browser so it survives a reload'));
    row.appendChild(button('load saved', 'editor-action', () => {
      const saved = deps.onLoad();
      if (saved) {
        const boundsChanged = saved.bounds.width !== draft.bounds.width || saved.bounds.height !== draft.bounds.height;
        draft = saved;
        selectedIds = [];
        draggingIds = [];
        dragOrigin = null;
        dragSnapshot = null;
        resizing = null;
        resizingBounds = null;
        boundsResizeOrigin = null;
        history.length = 0;
        // Load saved changes the whole stage, not only the list. Preview it now so the rendered
        // world and the editable draft are the same thing immediately.
        preview();
        render();
        if (boundsChanged) deps.onBoundsChanged?.(draft.bounds);
        deps.onMessage('edit: saved draft loaded');
      } else deps.onMessage('edit: no saved draft');
    }, 'read the draft back from this browser'));
    draftSection.body.appendChild(row);

    const stagesRow = document.createElement('div');
    stagesRow.className = 'editor-row';
    const stagesLabel = document.createElement('div');
    stagesLabel.className = 'editor-group-title';
    stagesLabel.textContent = 'Open a shipped stage';
    stagesLabel.title = 'Load a bundled stage as a draft. Builder structures arrive as their expanded blocks, so re-exporting reproduces the level.';
    draftSection.body.appendChild(stagesLabel);
    deps.stageDefs().forEach((def) => {
      stagesRow.appendChild(button(`open ${def.name}`, 'editor-action', () => adoptStage(def), `edit a copy of ${def.name}`));
    });
    draftSection.body.appendChild(stagesRow);
  }

  function renderReport(): void {
    const { errors, warnings } = validateDraft(draft);
    clear(reportSection.body);
    for (const line of [...errors, ...warnings]) {
      const row = document.createElement('div');
      row.className = errors.includes(line) ? 'editor-error' : 'editor-warning';
      row.textContent = line;
      reportSection.body.appendChild(row);
    }
    if (errors.length === 0 && warnings.length === 0) {
      const ok = document.createElement('div');
      ok.className = 'editor-ok';
      ok.textContent = 'no errors — solvability is checked by the probes, not here';
      reportSection.body.appendChild(ok);
    }
  }

  function undo(): void {
    const previous = history.pop();
    if (!previous) {
      deps.onMessage('edit: nothing to undo');
      return;
    }
    draft = previous;
    // Keep the selection where it still exists, so undo does not throw away the group you are on.
    selectedIds = selectedIds.filter((id) => previous.pieces.some((piece) => piece.id === id));
    draggingIds = [];
    dragOrigin = null;
    dragSnapshot = null;
    preview();
    render();
  }

  function openPanel(): void {
    if (open) return;
    open = true;
    panel.style.display = 'flex';
    deps.onTool?.(tool);
    deps.onMessage('level editor: the tool decides what a press does — Esc select, q place, v move, g resize, c copy, x delete, s settle');
    render();
  }

  /** Close edit mode and play the draft currently in the editor. */
  function closeEditor(): void {
    if (!open) return;
    closePanel();
    deps.onClose(draftToLevelDef(draft));
  }

  function closePanel(): void {
    if (!open) return;
    open = false;
    draggingIds = [];
    dragOrigin = null;
    dragSnapshot = null;
    resizing = null;
    resizingBounds = null;
    boundsResizeOrigin = null;
    panel.style.display = 'none';
    popup.style.display = 'none';
  }

  render();

  return {
    open(): void {
      openPanel();
    },
    close(): void {
      closeEditor();
    },
    isOpen(): boolean {
      return open;
    },
    tool(): EditorTool {
      return tool;
    },
    setTool(next: EditorTool): void {
      setTool(next);
    },
    settle(): void {
      settle();
    },
    pointerDown(point: { x: number; y: number }, mods: KeyMods = {}): void {
      pointer = point;
      // Reach is measured in screen pixels, not world units, so the handles the overlay paints are
      // exactly the area a press grabs, at any zoom (M27).
      const zoom = deps.viewZoom?.() ?? 0.5;
      const hit = pieceAt(draft, point, tool === 'resize' ? HANDLE_PX / zoom : 1);

      // Select mode chooses pieces and does nothing else; Shift toggles one in or out (M28).
      if (tool === 'select') {
        if (!hit) {
          selectedIds = [];
          render();
          deps.onMessage('edit: nothing here — the selection is empty');
          return;
        }
        select(hit.id, mods.shift === true);
        render();
        const count = selection().length;
        deps.onMessage(count > 1
          ? `edit: ${count} pieces selected — v moves them together, g resizes them by one amount, c copies them, d deletes them`
          : `edit: ${pieceSummary(hit)} selected — v drags it, g shows its edge handles, c copies it`);
        return;
      }

      // Copy mode stamps the selection at the pointer and selects the copies (M28).
      if (tool === 'duplicate') {
        duplicateSelection(point, true);
        return;
      }

      if (tool === 'delete') {
        // With a selection, delete acts on the whole selection; otherwise on the piece under the
        // pointer, so the tool still works when nothing is chosen.
        if (selection().length > 0) {
          deleteSelected();
          return;
        }
        if (!hit) {
          deps.onMessage('edit: nothing under the pointer to delete');
          return;
        }
        selectedIds = [];
        draggingIds = [];
        dragOrigin = null;
        dragSnapshot = null;
        resizingBounds = null;
        boundsResizeOrigin = null;
        commit({ ...draft, pieces: draft.pieces.filter((p) => p.id !== hit.id) });
        deps.onMessage(`edit: deleted ${PIECE_LABELS[hit.kind]} at ${Math.round(hit.x)}·${Math.round(pieceAnchor(hit).y)}`);
        return;
      }
      if (tool === 'resize') {
        const boundsEdge = stageBoundsHandleAt(point);
        if (boundsEdge) {
          pushUndo();
          resizingBounds = boundsEdge;
          boundsResizeOrigin = point;
          dragSnapshot = clone(draft);
          render();
          deps.onMessage(`edit: resizing the stage ${boundsEdge} edge — drag to ${boundsEdge === 'corner' ? 'change width and height' : `change ${boundsEdge}`}`);
          return;
        }
        if (!hit) {
          deps.onMessage('edit: nothing under the pointer to resize');
          return;
        }
        // A press inside the handle square grabs the nearest own edge.
        const edge = grabEdge(hit, point, HANDLE_PX / zoom);
        if (!edge) {
          // A press in the middle of a piece selects it, so resize mode still shows what you are
          // about to drag.
          select(hit.id, mods.shift === true);
          render();
          deps.onMessage(`edit: ${pieceSummary(hit)} — press one of the amber edge squares to drag it`);
          return;
        }
        pushUndo();
        if (!selectedIds.includes(hit.id)) select(hit.id, mods.shift === true);
        resizing = { id: hit.id, edge };
        dragSnapshot = clone(draft);
        render();
        const group = selectedIds.length > 1 ? ` — every selected piece takes the same amount` : '';
        deps.onMessage(`edit: dragging the ${edge} edge of ${PIECE_LABELS[hit.kind]}${hit.angle ? ` (turned ${Math.round(hit.angle)}°, so the drag follows the piece's own axes)` : ''}${group}`);
        return;
      }
      if (tool === 'move') {
        if (!hit) {
          selectedIds = [];
          render();
          deps.onMessage('edit: nothing here — press q (or the place tool) to put a piece down');
          return;
        }
        if (hit.kind === 'static') {
          select(hit.id, mods.shift === true);
          render();
          deps.onMessage('edit: ground and slabs move from the piece list, not from the stage');
          return;
        }
        // The drag's starting state is one undo step, not one per pointer move.
        pushUndo();
        if (!selectedIds.includes(hit.id)) select(hit.id, mods.shift === true);
        draggingIds = [...selectedIds];
        dragOrigin = clampToDraft(draft, point);
        dragSnapshot = clone(draft);
        render();
        deps.onMessage(draggingIds.length > 1
          ? `edit: ${draggingIds.length} pieces selected — drag moves them together`
          : `edit: ${pieceSummary(hit)} — drag to move it`);
        return;
      }
      // Place mode: the press always puts the armed piece down, even on top of another piece.
      seq += 1;
      const clamped = clampToDraft(draft, point);
      const piece = defaultPiece(armed, clamped.x, `p${seq}`, clamped.y);
      if (armed === 'bird') {
        // A fresh target gets a random supported silhouette and facing, so a row of birds does
        // not look mechanically identical. The choice is fixed in the draft once placed.
        const variant = BIRD_VARIANTS[Math.floor(Math.random() * BIRD_VARIANTS.length)]!;
        const facing = Math.random() < 0.5 ? 'left' : 'right';
        Object.assign(piece, { variant, facing });
      }
      selectedIds = [piece.id];
      draggingIds = [piece.id];
      dragOrigin = clamped;
      commit({ ...draft, pieces: [...draft.pieces, piece] });
      // The snapshot is the draft *after* the placement, so holding and moving drags the new piece.
      dragSnapshot = clone(draft);
      deps.onMessage(`edit: placed ${PIECE_LABELS[armed]} at ${Math.round(piece.x)}·${Math.round(pieceAnchor(piece).y)} — hold and move to place it elsewhere`);
    },
    pointerMove(point: { x: number; y: number }): void {
      pointer = point;
      if (resizingBounds) resizeBoundsTo(point);
      else if (resizing) resizeTo(point);
      else dragTo(point);
      deps.onRepaint?.();
    },
    pointerHover(point: { x: number; y: number }): void {
      if (!open) return;
      // The crosshair is confined to the stage bounds: clamp the hover point the same way a
      // placement does, so the dot never drifts into the empty area outside the level rectangle.
      pointer = clampToDraft(draft, point);
      deps.onRepaint?.();
    },
    pointerUp(): void {
      // The pointer dot keeps the last position (M27): it marks where the author is working,
      // and a release in empty stage still has a position to show.
      if (resizingBounds) {
        const edge = resizingBounds;
        resizingBounds = null;
        boundsResizeOrigin = null;
        dragSnapshot = null;
        preview();
        render();
        deps.onBoundsChanged?.(draft.bounds);
        deps.onMessage(`edit: stage resized to ${draft.bounds.width} × ${draft.bounds.height} (${edge} edge)`);
        return;
      }
      const grab = resizing;
      if (grab) {
        const piece = draft.pieces.find((p) => p.id === grab.id);
        resizing = null;
        preview();
        render();
        if (piece) deps.onMessage(`edit: ${pieceSummary(piece)} resized${selectedIds.length > 1 ? ` (and ${selectedIds.length - 1} more by the same amount)` : ''}`);
        return;
      }
      if (draggingIds.length === 0) return;
      const count = draggingIds.length;
      const piece = draft.pieces.find((p) => p.id === draggingIds[0]);
      draggingIds = [];
      dragOrigin = null;
      dragSnapshot = null;
      preview();
      if (piece) deps.onMessage(count > 1 ? `edit: ${pieceSummary(piece)} and ${count - 1} other piece(s) settled here` : `edit: ${pieceSummary(piece)} settled here`);
    },
    key(key: string, mods: KeyMods = {}): boolean {
      if (!open) return false;
      if (mods.ctrl) {
        // Ctrl+Z is the undo chord people already know; `u` still works as the single-key form.
        if (key === 'z') { undo(); return true; }
        // Ctrl+A selects the whole stage, so a big edit can be done in one gesture (M28).
        if (key === 'a') {
          selectedIds = draft.pieces.map((p) => p.id);
          render();
          deps.onMessage(`edit: selected all ${selectedIds.length} pieces — v, g, c, and d act on them together`);
          return true;
        }
        return false;
      }
      // Escape is the select tool, not the way out: closing is the "close and play" button (M28).
      if (key === 'Escape') {
        setTool('select');
        deps.onMessage('edit: tool select — press a piece to select it, Shift+press adds another');
        return true;
      }
      if (key === 'u') { undo(); return true; }
      if (key === 'd' || key === 'Delete') { deleteSelected(); return true; }
      if (key === 'Enter' || key === 'e' || key === 'E') { closeEditor(); return true; }
      if (key === 'q') { setTool('place'); deps.onMessage('edit: tool place — a press puts the armed piece down'); return true; }
      if (key === 'v') { setTool('move'); deps.onMessage('edit: tool move — press a piece to grab it'); return true; }
      if (key === 'g') { setTool('resize'); deps.onMessage('edit: tool resize — press near an edge and drag'); return true; }
      if (key === 'c') { setTool('duplicate'); deps.onMessage('edit: tool copy — press to stamp the selected pieces at the pointer'); return true; }
      if (key === 'x') { setTool('delete'); deps.onMessage('edit: tool delete — press removes the selection, or the piece under the pointer'); return true; }
      if (key === 's') { settle(); return true; }
      if (key === '[') { moveSelected(-NUDGE, 0); return true; }
      if (key === ']') { moveSelected(NUDGE, 0); return true; }
      if (key === ',' || key === '<') { rotateSelected(mods.shift ? -QUARTER : -TURN); return true; }
      if (key === '.' || key === '>') { rotateSelected(mods.shift ? QUARTER : TURN); return true; }
      const digit = Number(key);
      // Keys follow `PIECE_KINDS`, and every palette button prints its key (M29), so a shortcut is
      // never a surprise.
      if (Number.isInteger(digit) && digit >= 1 && digit <= PIECE_KINDS.length) {
        armed = PIECE_KINDS[digit - 1]!;
        setTool('place');
        deps.onMessage(`edit: placing ${PIECE_LABELS[armed]} — press the stage`);
        return true;
      }
      return false;
    },
    draft(): Draft {
      return clone(draft);
    },
    overlay(): EditorOverlayState {
      const pieces = selection();
      return {
        tool,
        // Every selected piece is outlined; a multi-selection shows the whole group (M28).
        selected: pieces.map((piece) => ({ piece, local: pieceLocalFootprint(piece), angle: piece.angle ?? 0 })),
        // Handles appear in resize mode, on every selected piece, so the drag target is never a
        // guess (M27) and a group resize has one handle per piece (M28).
        handles: tool === 'resize' ? pieces.flatMap((piece) => resizeHandles(piece)) : [],
        bounds: { ...draft.bounds },
        boundsHandles: tool === 'resize' ? stageBoundsHandles() : [],
        pointer,
        grabbing: resizing?.edge ?? null,
        grabbingBounds: resizingBounds,
      };
    },
    selection(): Piece[] {
      return selection();
    },
    adoptStage(def: LevelDef): void {
      adoptStage(def);
    },
    exportJson(): string {
      return draftToJson(draft);
    },
    refresh(): void {
      render();
    },
  };
}
