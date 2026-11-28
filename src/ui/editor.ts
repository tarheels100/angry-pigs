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
  movePiece,
  pieceAnchor,
  pieceAt,
  pieceParam,
  pieceSummary,
  validateDraft,
  withParam,
  type Draft,
  type FieldSpec,
  type Piece,
  type PieceKind,
} from '../levels/draft.ts';

/**
 * The level editor panel (M23, reorganized in M24). It is DOM chrome only: the model lives in
 * `src/levels/draft.ts`, and the only way it reaches the game is `onPreview`, which hands a
 * `LevelDef` to `game.loadLevel()`. So editing a stage uses the same loader, validation, and
 * physics as a shipped stage (docs/level-format.md).
 *
 * Two things changed in M24. Placement is free: a piece's anchor is wherever the pointer pressed,
 * and holding and moving drags the piece there. And the panel is grouped into labelled sections
 * with a hover tooltip on every control, because a tiled row of buttons is not a tool.
 */

export interface EditorDeps {
  /** Reload the edited level into the running game. Always a full `loadLevel`, never a patch. */
  onPreview(def: LevelDef): void;
  /** Close the panel and hand the pointer back to aiming. */
  onClose(): void;
  /** Persist the draft so a design survives a reload. */
  onSave(draft: Draft): void;
  /** A previously saved draft, or null. */
  onLoad(): Draft | null;
  /** The bundled stages, so a shipped level can be opened and modified. */
  stageDefs(): LevelDef[];
  /** Message line for the HUD (the HUD owns the text, the editor does not). */
  onMessage(text: string): void;
}

export interface LevelEditor {
  open(): void;
  close(): void;
  isOpen(): boolean;
  /** A canvas press while editing: place the armed piece, or select and start dragging one. */
  pointerDown(point: { x: number; y: number }): void;
  /** A canvas move while editing: the dragged piece follows the pointer. */
  pointerMove(point: { x: number; y: number }): void;
  /** The press ended: the drag's final position is committed. */
  pointerUp(): void;
  /** Keys while editing. Returns true when the editor consumed the key. */
  key(key: string): boolean;
  draft(): Draft;
  /** Level JSON for the edited stage, ready to paste into `src/levels/lXX.ts`. */
  exportJson(): string;
  /** Re-render the panel after a change made outside the editor. */
  refresh(): void;
}

/** Horizontal nudge per press, in world units. */
const NUDGE = 10;
/** Rotation per press, in degrees. */
const TURN = 15;
/** How many previous drafts undo keeps. */
const UNDO_DEPTH = 20;
/** Minimum gap between preview reloads while dragging, in ms. */
const PREVIEW_THROTTLE_MS = 60;

/** The palette, grouped the way a level is built: structure, then targets, then backdrop. */
const PALETTE_GROUPS: { title: string; hint: string; kinds: PieceKind[] }[] = [
  { title: 'Structure', hint: 'blocks and built shapes; every one can be lifted, turned, and dragged', kinds: ['block', 'stack', 'hut', 'tower', 'platform', 'bridge', 'wall'] },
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
  let lastPreviewAt = 0;
  let open = false;
  let seq = 0;

  const panel = document.createElement('div');
  panel.className = 'editor-panel';
  const title = document.createElement('div');
  title.className = 'editor-title';
  const paletteSection = section('Place a piece', 'pick a piece, then press the stage; drag any piece to move it');
  const piecesSection = section('Pieces in the stage', 'click a row to select it; press d to delete, u to undo');
  const selectedSection = section('Selected piece', 'drag it on the stage, or step it below; [ ] nudge sideways, , and . turn it');
  const launcherSection = section('Launcher and ammo', 'the pigs the stage gets and how far the carriage can be pulled');
  const draftSection = section('Draft', 'save, load, and export the stage you are building');
  const reportSection = section('Report', 'what the level loader says about this stage');
  const exportBox = document.createElement('textarea');
  exportBox.className = 'editor-export';
  exportBox.rows = 10;
  exportBox.readOnly = true;
  panel.style.display = 'none';
  // Only createElement / appendChild / removeChild / textContent / className / style / value, the
  // same subset src/ui/screens.ts uses, so the panel is testable with a fake DOM. Tooltips go
  // through the plain `title` property, which the stub tolerates.
  for (const child of [title, paletteSection.root, piecesSection.root, selectedSection.root, launcherSection.root, draftSection.root, reportSection.root, exportBox]) {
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

  function button(label: string, className: string, onClick: () => void, tip: string): HTMLButtonElement {
    const el = document.createElement('button');
    el.className = className;
    el.type = 'button';
    el.textContent = label;
    el.title = tip;
    el.addEventListener('click', onClick);
    return el;
  }

  /** A numeric parameter as a −/+ pair around its current value. */
  function stepper(piece: Piece, field: FieldSpec): HTMLElement[] {
    const value = pieceParam(piece, field.key);
    const step = (delta: number): void => stepField(piece.id, field.key, delta);
    const label = `${field.label} ${value}`;
    const minus = button(`${label} −`, 'editor-step', () => step(-field.step), `decrease ${field.label}. ${field.tip ?? ''}`);
    const plus = button(`${label} +`, 'editor-step', () => step(field.step), `increase ${field.label}. ${field.tip ?? ''}`);
    return [minus, plus];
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

  /** A drag mutation: the draft changes without another undo entry, and previews on a throttle. */
  function dragTo(point: { x: number; y: number }): void {
    const id = draggingId;
    if (!id) return;
    const clamped = clampToDraft(draft, point);
    draft = { ...draft, pieces: draft.pieces.map((p) => (p.id === id ? movePiece(p, clamped) : p)) };
    const now = Date.now();
    if (now - lastPreviewAt >= PREVIEW_THROTTLE_MS) {
      lastPreviewAt = now;
      preview();
    }
    renderPieces();
    renderSelected();
  }

  function render(): void {
    title.textContent = `level editor · ${draft.name}`;
    renderPalette();
    renderPieces();
    renderSelected();
    renderLauncher();
    renderDraftActions();
    renderReport();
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
      row.title = 'Select this piece; drag it on the stage to move it, press d to delete it.';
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
      hint.textContent = 'nothing selected — press a piece on the stage, or a row in the list';
      selectedSection.body.appendChild(hint);
      return;
    }
    const anchor = pieceAnchor(piece);
    const heading = document.createElement('div');
    heading.className = 'editor-selected';
    heading.textContent = `${PIECE_LABELS[piece.kind]} · x ${Math.round(anchor.x)} · y ${Math.round(anchor.y)}`;
    selectedSection.body.appendChild(heading);

    const positionRow = document.createElement('div');
    positionRow.className = 'editor-row';
    positionRow.appendChild(button('left', 'editor-step', () => moveSelected(-NUDGE, 0), `move ${NUDGE} units left`));
    positionRow.appendChild(button('right', 'editor-step', () => moveSelected(NUDGE, 0), `move ${NUDGE} units right`));
    positionRow.appendChild(button('up', 'editor-step', () => moveSelected(0, -NUDGE), `move ${NUDGE} units up — this is how you stack a piece on another one`));
    positionRow.appendChild(button('down', 'editor-step', () => moveSelected(0, NUDGE), `move ${NUDGE} units down`));
    selectedSection.body.appendChild(positionRow);

    const fields = PIECE_FIELDS[piece.kind] ?? [];
    appendFieldGroup(fields.filter((f) => !PLACEMENT_KEYS.includes(f.key)), 'Size & material');
    appendFieldGroup(fields.filter((f) => PLACEMENT_KEYS.includes(f.key)), 'Placement');

    selectedSection.body.appendChild(button('delete', 'editor-step editor-delete', deleteSelected, 'remove this piece from the stage (key d)'));
  }

  function appendFieldGroup(fields: FieldSpec[], groupTitle: string): void {
    if (fields.length === 0) return;
    const label = document.createElement('div');
    label.className = 'editor-group-title';
    label.textContent = groupTitle;
    selectedSection.body.appendChild(label);
    const row = document.createElement('div');
    row.className = 'editor-row';
    for (const field of fields) {
      if (field.choices) row.appendChild(choice(selected()!, field));
      else for (const el of stepper(selected()!, field)) row.appendChild(el);
    }
    selectedSection.body.appendChild(row);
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

  function deleteSelected(): void {
    const piece = selected();
    if (!piece) return;
    selectedId = null;
    draggingId = null;
    commit({ ...draft, pieces: draft.pieces.filter((p) => p.id !== piece.id) });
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
    deps.onMessage('level editor: press the stage to place, drag to move, e to play');
    render();
  }

  function closePanel(): void {
    if (!open) return;
    open = false;
    draggingId = null;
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
    pointerDown(point: { x: number; y: number }): void {
      const hit = pieceAt(draft, point);
      if (hit && hit.kind !== 'static') {
        // A press on an existing piece selects it and starts a drag; a press on empty stage
        // (including on the ground slab) places the armed piece at that point.
        // The drag's starting state is one undo step, not one per pointer move.
        history.push(clone(draft));
        if (history.length > UNDO_DEPTH) history.shift();
        selectedId = hit.id;
        draggingId = hit.id;
        render();
        deps.onMessage(`edit: ${pieceSummary(hit)} — drag to move it`);
        return;
      }
      seq += 1;
      const clamped = clampToDraft(draft, point);
      const piece = defaultPiece(armed, clamped.x, `p${seq}`, clamped.y);
      selectedId = piece.id;
      draggingId = piece.id;
      commit({ ...draft, pieces: [...draft.pieces, piece] });
      deps.onMessage(`edit: placed ${PIECE_LABELS[armed]} at ${Math.round(piece.x)}·${Math.round(pieceAnchor(piece).y)}`);
    },
    pointerMove(point: { x: number; y: number }): void {
      dragTo(point);
    },
    pointerUp(): void {
      if (!draggingId) return;
      const piece = draft.pieces.find((p) => p.id === draggingId);
      draggingId = null;
      preview();
      if (piece) deps.onMessage(`edit: ${pieceSummary(piece)} settled here`);
    },
    key(key: string): boolean {
      if (!open) return false;
      if (key === 'Escape' || key === 'e') {
        closePanel();
        deps.onClose();
        return true;
      }
      if (key === 'u') { undo(); return true; }
      if (key === 'd' || key === 'Delete') { deleteSelected(); return true; }
      if (key === 'Enter') { closePanel(); deps.onClose(); return true; }
      if (key === '[') { moveSelected(-NUDGE, 0); return true; }
      if (key === ']') { moveSelected(NUDGE, 0); return true; }
      if (key === ',' || key === '<') { rotateSelected(-TURN); return true; }
      if (key === '.' || key === '>') { rotateSelected(TURN); return true; }
      const digit = Number(key);
      if (Number.isInteger(digit) && digit >= 1 && digit <= PALETTE_GROUPS.flatMap((g) => g.kinds).length) {
        armed = PIECE_KINDS[digit - 1]!;
        render();
        deps.onMessage(`edit: placing ${PIECE_LABELS[armed]} — press the stage`);
        return true;
      }
      return false;
    },
    draft(): Draft {
      return clone(draft);
    },
    exportJson(): string {
      return draftToJson(draft);
    },
    refresh(): void {
      render();
    },
  };
}
