import type { LevelDef } from '../levels/index.ts';
import {
  PIECE_FIELDS,
  PIECE_KINDS,
  PIECE_LABELS,
  clampToDraft,
  defaultPiece,
  draftFromDef,
  draftToJson,
  draftToLevelDef,
  emptyDraft,
  grabEdge,
  movePiece,
  pieceAnchor,
  pieceAt,
  pieceLocalFootprint,
  pieceParam,
  pieceSummary,
  resizeHandles,
  resizePiece,
  settleDraft,
  validateDraft,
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
 */

/** What a canvas press does. */
export type EditorTool = 'place' | 'move' | 'resize' | 'delete';

/** Modifier keys the panel cares about; `shift` means a coarse step, `ctrl` means the undo chord. */
export interface KeyMods {
  shift?: boolean;
  ctrl?: boolean;
}

/** What the canvas overlay paints for the editor (M27). Read-only; presentation draws it. */
export interface EditorOverlayState {
  tool: EditorTool;
  /** The selected piece, in its own frame plus its turn, so the outline matches what is drawn. */
  selected: { piece: Piece; local: ReturnType<typeof pieceLocalFootprint>; angle: number } | null;
  /** Edge handle positions in world space; only present in resize mode. */
  handles: Array<{ x: number; y: number; edge: ResizeEdge }>;
  /** Where the pointer last was, so the dot follows it instead of the pointer shape. */
  pointer: { x: number; y: number } | null;
  /** The edge currently being dragged, so its handle lights up. */
  grabbing: ResizeEdge | null;
}

/** The tools, in the order the panel shows them, with the key that selects each. */
const TOOLS: Array<{ tool: EditorTool; label: string; key: string; tip: string }> = [
  { tool: 'place', label: 'place', key: 'q', tip: 'a press puts the armed piece down at the pointer, even on top of another piece — that is how you stack. Pick a piece from the palette below to arm it.' },
  { tool: 'move', label: 'move', key: 'v', tip: 'a press grabs the piece under the pointer and drags it. Pressing empty stage selects nothing.' },
  { tool: 'resize', label: 'resize', key: 'g', tip: 'amber squares appear on the piece\'s own edges; press one and drag it: width, height, radius, span, or leg height, depending on the piece. A turned piece resizes along its own axes. A press in the middle only selects.' },
  { tool: 'delete', label: 'delete', key: 'x', tip: 'a press on a piece removes it. d deletes the selected piece too.' },
];

/**
 * Canvas cursor per tool. M27 keeps the plain arrow in every mode: the exotic shapes (`copy`,
 * `move`, `nesw-resize`) read as blobs at small sizes, so the mode is stated by the tinted
 * pointer dot and label the overlay paints instead (docs/level-editor.md).
 */
export const TOOL_CURSORS: Record<EditorTool, string> = {
  place: 'default',
  move: 'default',
  resize: 'default',
  delete: 'default',
};

/** Colour of the pointer dot and selection outline per tool (the overlay reads these). */
export const TOOL_TINTS: Record<EditorTool, string> = {
  place: '#6ef3ff',
  move: '#a8f7ff',
  resize: '#ffd28a',
  delete: '#ff7a7a',
};

export interface EditorDeps {
  /** Reload the edited level into the running game. Always a full `loadLevel`, never a patch. */
  onPreview(def: LevelDef): void;
  /** Close the panel and hand the pointer back to aiming. */
  onClose(): void;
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
  /** Current camera zoom, so handle hit-testing is measured in *screen* pixels (M27). */
  viewZoom?(): number;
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
  /** A canvas press while editing: what it does depends on the tool. */
  pointerDown(point: { x: number; y: number }): void;
  /** A canvas move while editing: the dragged piece follows the pointer. */
  pointerMove(point: { x: number; y: number }): void;
  /** The press ended: the drag's final position is committed. */
  pointerUp(): void;
  /** Keys while editing. Returns true when the editor consumed the key. */
  key(key: string, mods?: KeyMods): boolean;
  /** What the canvas overlay should paint (M27); presentation reads it, never mutates it. */
  overlay(): EditorOverlayState;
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
/** How many previous drafts undo keeps. */
const UNDO_DEPTH = 20;
/** Minimum gap between preview reloads while dragging, in ms. */
const PREVIEW_THROTTLE_MS = 60;

/** The palette, grouped the way a level is built: structure, then targets, then backdrop. */
const PALETTE_GROUPS: { title: string; hint: string; kinds: PieceKind[] }[] = [
  // The flattened order is the digit-key order: 1 block, 2 stack, 3 ball, 4 hut … 10 static.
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
  let selectedId: string | null = null;
  let draggingId: string | null = null;
  /** An edge grabbed in resize mode; one undo entry per gesture, like a drag. */
  let resizing: { id: string; edge: ResizeEdge } | null = null;
  /** Where the pointer last was, for the overlay's pointer dot (M27). */
  let pointer: { x: number; y: number } | null = null;
  let tool: EditorTool = 'place';
  let lastPreviewAt = 0;
  let open = false;
  let seq = 0;

  const panel = document.createElement('div');
  panel.className = 'editor-panel';
  const title = document.createElement('div');
  title.className = 'editor-title';
  const toolSection = section('Tool', 'what a press on the stage does: q place, v move, g resize an edge, x delete, s settle');
  const paletteSection = section('Place a piece', 'pick a piece, then press the stage; the press puts it exactly where the pointer is');
  // M27: the two sections whose content changes length get a fixed height and scroll inside,
  // so selecting a piece never pushes the sections below it up or down.
  const piecesSection = section('Pieces in the stage', 'click a row to select it; press d to delete, Ctrl+Z or u to undo');
  const selectedSection = section('Selected piece', 'drag it on the stage, or step it below; [ ] nudge sideways, , and . turn 15°, Shift+, Shift+. turn 90°');
  const launcherSection = section('Launcher and ammo', 'the pigs the stage gets and how far the carriage can be pulled');
  const draftSection = section('Draft', 'save, load, and export the stage you are building');
  const dragSection = section('With a piece selected', 'buttons that only apply sometimes live here, so the sections above never move when you select something');
  const reportSection = section('Report', 'what the level loader says about this stage');
  scrollBody(piecesSection.body, 'editor-pieces');
  scrollBody(selectedSection.body, 'editor-scroll');
  scrollBody(reportSection.body, 'editor-scroll');
  const exportBox = document.createElement('textarea');
  exportBox.className = 'editor-export';
  exportBox.rows = 4;
  exportBox.readOnly = true;
  panel.style.display = 'none';
  // Only createElement / appendChild / removeChild / textContent / className / style / value, the
  // same subset src/ui/screens.ts uses, so the panel is testable with a fake DOM. Tooltips go
  // through the plain `title` property, which the stub tolerates.
  for (const child of [title, toolSection.root, paletteSection.root, piecesSection.root, selectedSection.root, launcherSection.root, draftSection.root, reportSection.root, exportBox]) {
    panel.appendChild(child);
  }
  mount.appendChild(panel);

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
    if (report.errors.length === 0) deps.onPreview(draftToLevelDef(draft));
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
    draft = next;
    preview();
    render();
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
    }
  }

  /** A drag mutation: the draft changes without another undo entry, and previews on a throttle. */
  function dragTo(point: { x: number; y: number }): void {
    const id = draggingId;
    if (!id) return;
    const clamped = clampToDraft(draft, point);
    draft = { ...draft, pieces: draft.pieces.map((p) => (p.id === id ? movePiece(p, clamped) : p)) };
    previewThrottled();
    renderPieces();
    renderSelected();
  }

  /** An edge pull: the piece's size field follows the pointer, still one undo entry. */
  function resizeTo(point: { x: number; y: number }): void {
    const grab = resizing;
    if (!grab) return;
    const piece = draft.pieces.find((p) => p.id === grab.id);
    if (!piece) return;
    const clamped = clampToDraft(draft, point);
    const next = resizePiece(piece, grab.edge, clamped);
    if (next === piece) return;
    draft = { ...draft, pieces: draft.pieces.map((p) => (p.id === piece.id ? next : p)) };
    previewThrottled();
    renderPieces();
    renderSelected();
  }

  function render(): void {
    title.textContent = `level editor · ${draft.name} · ${tool}`;
    renderTool();
    renderPalette();
    renderPieces();
    renderSelected();
    renderDrag();
    renderLauncher();
    renderDraftActions();
    renderReport();
  }

  function renderTool(): void {
    clear(toolSection.body);
    const row = document.createElement('div');
    row.className = 'editor-row';
    const icons: Record<EditorTool, string> = { place: '⊕', move: '✥', resize: '▢', delete: '✕' };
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
        const shortcut = index <= 9 ? ` [${index}]` : '';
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
    for (const piece of draft.pieces) {
      const row = document.createElement('button');
      row.className = piece.id === selectedId ? 'editor-piece is-selected' : 'editor-piece';
      row.type = 'button';
      row.textContent = pieceSummary(piece);
      row.title = 'Select this piece; with the move tool (v) drag it on the stage, press d to delete it.';
      row.addEventListener('click', () => {
        selectedId = piece.id;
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

  function selected(): Piece | null {
    return draft.pieces.find((p) => p.id === selectedId) ?? null;
  }

  function renderSelected(): void {
    clear(selectedSection.body);
    const piece = selected();
    if (!piece) {
      const hint = document.createElement('div');
      hint.className = 'editor-hint';
      hint.textContent = 'nothing selected — press a piece with the move tool (v), or a row in the list';
      selectedSection.body.appendChild(hint);
      return;
    }
    const anchor = pieceAnchor(piece);
    const heading = document.createElement('div');
    heading.className = 'editor-selected';
    heading.textContent = `${PIECE_LABELS[piece.kind]} · x ${Math.round(anchor.x)} · y ${Math.round(anchor.y)} · ${Math.round(piece.angle ?? 0)}°`;
    selectedSection.body.appendChild(heading);

    // A d-pad, so the arrows read as directions rather than four words in a wrapping row.
    const pad = document.createElement('div');
    pad.className = 'editor-dpad';
    const padCell = (text: string, dx: number, dy: number, tip: string): void => {
      pad.appendChild(button(text, 'editor-step', () => moveSelected(dx, dy), tip));
    };
    padCell('', 0, 0, 'blank cell');
    padCell('↑', 0, -NUDGE, `move ${NUDGE} units up — this is how you stack a piece on another one`);
    padCell('', 0, 0, 'blank cell');
    padCell('←', -NUDGE, 0, `move ${NUDGE} units left (key [)`);
    padCell('·', 0, 0, 'the piece\'s anchor: x and y are its anchor position');
    padCell('→', NUDGE, 0, `move ${NUDGE} units right (key ])`);
    padCell('', 0, 0, 'blank cell');
    padCell('↓', 0, NUDGE, `move ${NUDGE} units down`);
    padCell('', 0, 0, 'blank cell');
    selectedSection.body.appendChild(pad);

    const fields = PIECE_FIELDS[piece.kind] ?? [];
    appendFieldGroup(fields.filter((f) => !PLACEMENT_KEYS.includes(f.key)), 'Size & material');
    appendFieldGroup(fields.filter((f) => PLACEMENT_KEYS.includes(f.key)), 'Placement');
    appendRotation(piece);

    selectedSection.body.appendChild(button('✕ delete', 'editor-step editor-delete', deleteSelected, 'remove this piece from the stage (key d)'));
  }

  /**
   * Conditional buttons live in their own section below everything else (M27): a delete button
   * appended inside the selected box pushed the launcher and report down whenever a piece was
   * selected, so the panel jumped around as you worked.
   */
  function renderDrag(): void {
    clear(dragSection.body);
    if (!selected()) {
      const hint = document.createElement('div');
      hint.className = 'editor-hint';
      hint.textContent = 'nothing selected — pick a row above';
      dragSection.body.appendChild(hint);
      return;
    }
    dragSection.body.appendChild(button('✕ delete', 'editor-step editor-delete', deleteSelected, 'remove this piece from the stage (key d)'));
  }

  /**
   * The turn controls, in their own fixed box: a quarter turn is what a level actually needs,
   * and a 15° step is for nudging a beam onto its supports (M27). Statics, props, birds and
   * balls have no angle field, so the box explains why instead of silently doing nothing.
   */
  function appendRotation(piece: Piece): void {
    const label = document.createElement('div');
    label.className = 'editor-group-title';
    label.textContent = 'Rotation';
    label.title = 'Turns are authored in degrees and applied about the anchor; physics gets radians (docs/level-format.md).';
    selectedSection.body.appendChild(label);
    const row = document.createElement('div');
    row.className = 'editor-row editor-rotate';
    const turns = piece.kind !== 'prop' && piece.kind !== 'static' && piece.kind !== 'bird' && piece.kind !== 'ball';
    const tips = turns
      ? { minus: 'turn the piece about its anchor by degrees', zero: 'straighten the piece back to 0°' }
      : { minus: 'this piece has no angle — scenery, slabs, birds and circles are never turned', zero: 'this piece has no angle to clear' };
    row.appendChild(button('−90°', 'editor-step', () => rotateSelected(-QUARTER), `quarter turn anticlockwise. ${tips.minus}`));
    row.appendChild(button('−15°', 'editor-step', () => rotateSelected(-TURN), `fine turn anticlockwise. ${tips.minus}`));
    row.appendChild(button('0°', 'editor-step', () => straighten(), tips.zero));
    row.appendChild(button('+15°', 'editor-step', () => rotateSelected(TURN), `fine turn clockwise. ${tips.minus}`));
    row.appendChild(button('+90°', 'editor-step', () => rotateSelected(QUARTER), `quarter turn clockwise. ${tips.minus}`));
    selectedSection.body.appendChild(row);
  }

  /** Fields laid out as rows of `label − +`, so a value changing width never moves its buttons. */
  function appendFieldGroup(fields: FieldSpec[], groupTitle: string): void {
    if (fields.length === 0) return;
    const label = document.createElement('div');
    label.className = 'editor-group-title';
    label.textContent = groupTitle;
    selectedSection.body.appendChild(label);
    const grid = document.createElement('div');
    grid.className = 'editor-fields';
    for (const field of fields) {
      if (field.choices) grid.appendChild(choice(selected()!, field));
      else grid.appendChild(stepper(selected()!, field));
    }
    selectedSection.body.appendChild(grid);
  }

  function stepField(id: string, key: string, delta: number): void {
    const piece = draft.pieces.find((p) => p.id === id);
    if (!piece) return;
    const field = PIECE_FIELDS[piece.kind]?.find((f) => f.key === key);
    const current = pieceParam(piece, key);
    if (typeof current !== 'number') return;
    const value = current + delta;
    if (field && (value < field.min || value > field.max)) return;
    commit({ ...draft, pieces: draft.pieces.map((p) => (p.id === id ? withParam(p, key, value) : p)) });
  }

  /** Move the selected piece's anchor; a structure or a bird carries its whole shape. */
  function moveSelected(dx: number, dy: number): void {
    const piece = selected();
    if (!piece) return;
    const anchor = pieceAnchor(piece);
    const point = clampToDraft(draft, { x: anchor.x + dx, y: anchor.y + dy });
    commit({ ...draft, pieces: draft.pieces.map((p) => (p.id === piece.id ? movePiece(p, point) : p)) });
  }

  function rotateSelected(delta: number): void {
    const piece = selected();
    if (!piece || piece.kind === 'prop' || piece.kind === 'static' || piece.kind === 'bird' || piece.kind === 'ball') {
      deps.onMessage('edit: this piece cannot rotate (scenery and slabs have no angle)');
      return;
    }
    stepField(piece.id, 'angle', delta);
  }

  /** Clear the turn: the piece returns to 0° about its anchor (the straighten button). */
  function straighten(): void {
    const piece = selected();
    if (!piece || piece.kind === 'prop' || piece.kind === 'static' || piece.kind === 'bird' || piece.kind === 'ball') {
      deps.onMessage('edit: this piece cannot rotate (scenery and slabs have no angle)');
      return;
    }
    if (!piece.angle) {
      deps.onMessage('edit: already straight');
      return;
    }
    commit({ ...draft, pieces: draft.pieces.map((p) => (p.id === piece.id ? withParam(p, 'angle', 0) : p)) });
  }

  function deleteSelected(): void {
    const piece = selected();
    if (!piece) return;
    selectedId = null;
    draggingId = null;
    resizing = null;
    commit({ ...draft, pieces: draft.pieces.filter((p) => p.id !== piece.id) });
  }

  /** Choose a cursor mode and tell presentation, so the canvas says what a press will do. */
  function setTool(next: EditorTool): void {
    tool = next;
    draggingId = null;
    resizing = null;
    deps.onTool?.(next);
    render();
  }

  /** Ask the game to settle the authored arrangement, then move each piece to where gravity left
   * it, so editing continues from what the canvas actually shows (docs/adr.md D46). */
  function settle(): void {
    draggingId = null;
    resizing = null;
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

  function renderDraftActions(): void {
    clear(draftSection.body);
    const row = document.createElement('div');
    row.className = 'editor-row';
    row.appendChild(button('undo', 'editor-action', undo, 'revert the last change (key u); a whole drag is one step'));
    row.appendChild(button('clear', 'editor-action', () => commit(emptyDraft(draft.name)), 'throw the stage away and start from an empty draft with ground and plinth'));
    row.appendChild(button('play', 'editor-action', () => { closePanel(); deps.onClose(); }, 'close the editor and play the stage you built (Enter)'));
    row.appendChild(button('export', 'editor-action', () => { exportBox.value = draftToJson(draft); }, 'write the stage as level JSON below; paste it into src/levels/'));
    row.appendChild(button('save', 'editor-action', () => deps.onSave(clone(draft)), 'store the draft in this browser so it survives a reload'));
    row.appendChild(button('load saved', 'editor-action', () => {
      const saved = deps.onLoad();
      if (saved) {
        draft = saved;
        selectedId = null;
        draggingId = null;
        history.length = 0;
        render();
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
      stagesRow.appendChild(button(`open ${def.name}`, 'editor-action', () => {
        draft = draftFromDef(def);
        selectedId = null;
        draggingId = null;
        history.length = 0;
        commit(clone(draft));
      }, `edit a copy of ${def.name}`));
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
    selectedId = null;
    draggingId = null;
    preview();
    render();
  }

  function openPanel(): void {
    if (open) return;
    open = true;
    panel.style.display = 'flex';
    deps.onTool?.(tool);
    deps.onMessage('level editor: the tool decides what a press does — q place, v move, g resize, x delete, s settle');
    render();
  }

  function closePanel(): void {
    if (!open) return;
    open = false;
    draggingId = null;
    resizing = null;
    panel.style.display = 'none';
  }

  render();

  return {
    open(): void {
      openPanel();
    },
    close(): void {
      closePanel();
      deps.onClose();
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
    pointerDown(point: { x: number; y: number }): void {
      pointer = point;
      // Reach is measured in screen pixels, not world units, so the handles the overlay paints are
      // exactly the area a press grabs, at any zoom (M27).
      const zoom = deps.viewZoom?.() ?? 0.5;
      const hit = pieceAt(draft, point, tool === 'resize' ? HANDLE_PX / zoom : 1);
      if (tool === 'delete') {
        if (!hit) {
          deps.onMessage('edit: nothing under the pointer to delete');
          return;
        }
        selectedId = null;
        draggingId = null;
        commit({ ...draft, pieces: draft.pieces.filter((p) => p.id !== hit.id) });
        deps.onMessage(`edit: deleted ${PIECE_LABELS[hit.kind]} at ${Math.round(hit.x)}·${Math.round(pieceAnchor(hit).y)}`);
        return;
      }
      if (tool === 'resize') {
        if (!hit) {
          deps.onMessage('edit: nothing under the pointer to resize');
          return;
        }
        // A press inside the handle square grabs the nearest own edge.
        const edge = grabEdge(hit, point, HANDLE_PX / zoom);
        if (!edge) {
          // A press in the middle of a piece selects it, so resize mode still shows what you are
          // about to drag.
          selectedId = hit.id;
          render();
          deps.onMessage(`edit: ${pieceSummary(hit)} — press one of the amber edge squares to drag it`);
          return;
        }
        pushUndo();
        selectedId = hit.id;
        resizing = { id: hit.id, edge };
        render();
        deps.onMessage(`edit: dragging the ${edge} edge of ${PIECE_LABELS[hit.kind]}${hit.angle ? ` (turned ${Math.round(hit.angle)}°, so the drag follows the piece's own axes)` : ''}`);
        return;
      }
      if (tool === 'move') {
        if (!hit) {
          selectedId = null;
          render();
          deps.onMessage('edit: nothing here — press q (or the place tool) to put a piece down');
          return;
        }
        if (hit.kind === 'static') {
          selectedId = hit.id;
          render();
          deps.onMessage('edit: ground and slabs move from the piece list, not from the stage');
          return;
        }
        // The drag's starting state is one undo step, not one per pointer move.
        pushUndo();
        selectedId = hit.id;
        draggingId = hit.id;
        render();
        deps.onMessage(`edit: ${pieceSummary(hit)} — drag to move it`);
        return;
      }
      // Place mode: the press always puts the armed piece down, even on top of another piece.
      seq += 1;
      const clamped = clampToDraft(draft, point);
      const piece = defaultPiece(armed, clamped.x, `p${seq}`, clamped.y);
      selectedId = piece.id;
      draggingId = piece.id;
      commit({ ...draft, pieces: [...draft.pieces, piece] });
      deps.onMessage(`edit: placed ${PIECE_LABELS[armed]} at ${Math.round(piece.x)}·${Math.round(pieceAnchor(piece).y)} — hold and move to place it elsewhere`);
    },
    pointerMove(point: { x: number; y: number }): void {
      pointer = point;
      if (resizing) resizeTo(point);
      else dragTo(point);
    },
    pointerUp(): void {
      // The pointer dot keeps the last position (M27): it marks where the author is working,
      // and a release in empty stage still has a position to show.
      const grab = resizing;
      if (grab) {
        const piece = draft.pieces.find((p) => p.id === grab.id);
        resizing = null;
        preview();
        render();
        if (piece) deps.onMessage(`edit: ${pieceSummary(piece)} resized`);
        return;
      }
      if (!draggingId) return;
      const piece = draft.pieces.find((p) => p.id === draggingId);
      draggingId = null;
      preview();
      if (piece) deps.onMessage(`edit: ${pieceSummary(piece)} settled here`);
    },
    key(key: string, mods: KeyMods = {}): boolean {
      if (!open) return false;
      if (mods.ctrl) {
        // Ctrl+Z is the undo chord people already know; `u` still works as the single-key form.
        if (key === 'z') { undo(); return true; }
        return false;
      }
      if (key === 'Escape' || key === 'e') {
        closePanel();
        deps.onClose();
        return true;
      }
      if (key === 'u') { undo(); return true; }
      if (key === 'd' || key === 'Delete') { deleteSelected(); return true; }
      if (key === 'Enter') { closePanel(); deps.onClose(); return true; }
      if (key === 'q') { setTool('place'); deps.onMessage('edit: tool place — a press puts the armed piece down'); return true; }
      if (key === 'v') { setTool('move'); deps.onMessage('edit: tool move — press a piece to grab it'); return true; }
      if (key === 'g') { setTool('resize'); deps.onMessage('edit: tool resize — press near an edge and drag'); return true; }
      if (key === 'x') { setTool('delete'); deps.onMessage('edit: tool delete — press a piece to remove it'); return true; }
      if (key === 's') { settle(); return true; }
      if (key === '[') { moveSelected(-NUDGE, 0); return true; }
      if (key === ']') { moveSelected(NUDGE, 0); return true; }
      if (key === ',' || key === '<') { rotateSelected(mods.shift ? -QUARTER : -TURN); return true; }
      if (key === '.' || key === '>') { rotateSelected(mods.shift ? QUARTER : TURN); return true; }
      const digit = Number(key);
      if (Number.isInteger(digit) && digit >= 1 && digit <= PALETTE_GROUPS.flatMap((g) => g.kinds).length) {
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
      const piece = selected();
      return {
        tool,
        selected: piece ? { piece, local: pieceLocalFootprint(piece), angle: piece.angle ?? 0 } : null,
        // Handles appear in resize mode, and on the selected piece in other modes, so the drag
        // target is never a guess (M27).
        handles: piece && tool === 'resize' ? resizeHandles(piece) : [],
        pointer,
        grabbing: resizing?.edge ?? null,
      };
    },
    exportJson(): string {
      return draftToJson(draft);
    },
    refresh(): void {
      render();
    },
  };
}
