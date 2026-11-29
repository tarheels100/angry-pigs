import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import type { LevelDef } from '../src/levels/index.ts';
import { LEVELS } from '../src/levels/index.ts';
import { createEditor, type EditorDeps, type EditorTool } from '../src/ui/editor.ts';
import { emptyDraft, pieceAnchor, PIECE_KINDS, PIECE_LABELS, type BlockPiece, type SettledBody } from '../src/levels/draft.ts';

/**
 * Fake DOM for the editor panel (M23). The panel only uses createElement, appendChild,
 * removeChild, textContent, className, style, and click listeners — the same subset
 * tests/screens.test.ts stubs — so its behaviour is checked headlessly and the real
 * browser behaviour in tests/browser/game.browser.mjs.
 */
interface FakeNode {
  tagName: string;
  className: string;
  textContent: string;
  style: Record<string, string>;
  children: FakeNode[];
  parentNode: FakeNode | null;
  value: string;
  listeners: Map<string, Array<() => void>>;
  appendChild(child: FakeNode): void;
  removeChild(child: FakeNode): void;
  addEventListener(type: string, handler: () => void): void;
  dispatch(type: string): void;
  click(): void;
}

function fakeNode(tagName: string): FakeNode {
  const node: FakeNode = {
    tagName,
    className: '',
    textContent: '',
    style: {},
    children: [],
    parentNode: null,
    value: '',
    listeners: new Map(),
    appendChild(child) {
      child.parentNode = this;
      this.children.push(child);
    },
    removeChild(child) {
      const at = this.children.indexOf(child);
      if (at >= 0) this.children.splice(at, 1);
      child.parentNode = null;
    },
    addEventListener(type, handler) {
      const list = this.listeners.get(type) ?? [];
      list.push(handler);
      this.listeners.set(type, list);
    },
    dispatch(type) {
      for (const handler of this.listeners.get(type) ?? []) handler();
    },
    click() {
      this.dispatch('click');
    },
  };
  return node;
}

function withDocument(): void {
  (globalThis as Record<string, unknown>).document = {
    createElement: (tag: string) => fakeNode(tag),
  };
}

function collect(node: FakeNode, className: string): FakeNode[] {
  const found = node.className === className ? [node] : [];
  for (const child of node.children) found.push(...collect(child, className));
  return found;
}

function findButton(node: FakeNode, match: (text: string) => boolean): FakeNode | null {
  for (const child of node.children) {
    if (child.tagName === 'button' && match(child.textContent)) return child;
    const nested = findButton(child, match);
    if (nested) return nested;
  }
  return null;
}

function titleOf(node: FakeNode): string {
  return (node as unknown as { title: string }).title ?? '';
}

/** A parameter row: `label − +`. The label is a span, so the buttons are found by position. */
function fieldRow(node: FakeNode, label: string): FakeNode | null {
  for (const child of node.children) {
    if (child.className === 'editor-field' && child.children[0]?.textContent.startsWith(label)) return child;
    const nested = fieldRow(child, label);
    if (nested) return nested;
  }
  return null;
}

interface EditorFixture {
  editor: ReturnType<typeof createEditor>;
  mount: FakeNode;
  previews: LevelDef[];
  messages: string[];
  closes: () => number;
  settles: () => number;
  tools: EditorTool[];
  /** What the fake game reports after a settle; a test fills it before pressing `s`.
   * Ids follow the loader's scheme: `static-i`, `block-n`, `ball-n`, `bird-n`.
   */
  settleBodies: SettledBody[];
}

function makeEditor(): EditorFixture {
  withDocument();
  const previews: LevelDef[] = [];
  const settleBodies: SettledBody[] = [];
  let closed = 0;
  let settled = 0;
  const messages: string[] = [];
  const tools: EditorTool[] = [];
  const deps: EditorDeps = {
    onPreview: (def) => previews.push(def),
    onClose: () => { closed += 1; },
    onSettle: () => { settled += 1; return settleBodies; },
    onSave: () => {},
    onLoad: () => emptyDraft('from-store'),
    stageDefs: () => LEVELS,
    onMessage: (text) => messages.push(text),
    onTool: (tool) => { tools.push(tool); },
  };
  const mount = fakeNode('div');
  const editor = createEditor(deps, mount as unknown as HTMLElement);
  return { editor, mount, previews, messages, closes: () => closed, settles: () => settled, tools, settleBodies };
}

/** The last message the editor sent to the HUD. */
function lastMessage(messages: string[]): string {
  return messages[messages.length - 1] ?? '';
}

describe('level editor UI (M23)', () => {
  test('opening shows the panel and closing hands control back', () => {
    const { editor, mount, messages, closes } = makeEditor();
    const panel = mount.children[0]!;
    assert.equal(panel.style.display, 'none', 'the panel starts hidden');
    editor.open();
    assert.equal(panel.style.display, 'flex');
    assert.equal(editor.isOpen(), true);
    assert.ok(editor.key('Escape'));
    assert.equal(editor.isOpen(), false);
    assert.equal(panel.style.display, 'none');
    assert.equal(closes(), 1, 'closing hands control back to the game');
    assert.ok(messages.length > 0, 'the HUD gets a message');
  });

  test('a press in place mode puts the armed piece down and previews the level', () => {
    const { editor, previews } = makeEditor();
    editor.open();
    // 9 is the bird slot in the palette; a bird alone is a complete, loadable stage.
    assert.ok(editor.key('9'));
    editor.pointerDown({ x: 900, y: 800 });
    const last = previews[previews.length - 1];
    assert.ok(last, 'placing a piece reloaded the level');
    assert.equal(last!.targets!.length, 1);
    assert.equal(last!.targets![0]!.x, 900);
  });

  test('place mode stacks on top of an existing piece rather than selecting it', () => {
    const { editor, mount } = makeEditor();
    editor.open();
    editor.pointerDown({ x: 900, y: 800 }); // a column, armed by default
    editor.pointerUp();
    const before = editor.draft().pieces.length;
    editor.pointerDown({ x: 900, y: 820 }); // the same column again
    assert.equal(editor.draft().pieces.length, before + 1, 'place mode placed, it did not select');
    // The first column is still reachable through the piece list.
    const listed = findButton(mount, (text) => text.includes('rectangle 30x130'));
    assert.ok(listed, 'the piece list shows the column');
  });

  test('the move tool grabs an existing piece and never places one', () => {
    const { editor, mount, messages } = makeEditor();
    editor.open();
    editor.pointerDown({ x: 900, y: 800 });
    editor.pointerUp();
    assert.ok(editor.key('v'));
    editor.pointerDown({ x: 900, y: 820 }); // same column footprint
    assert.equal(editor.draft().pieces.length, 3, 'the press selected, it did not place');
    const selected = findButton(mount, (text) => text.includes('rectangle 30x130'));
    assert.ok(selected, 'the piece list shows the column');
    assert.match(selected!.className, /is-selected/);
    assert.match(lastMessage(messages), /drag to move it/);
    // A press on empty stage in move mode selects nothing rather than placing.
    editor.pointerDown({ x: 1500, y: 780 });
    assert.equal(editor.draft().pieces.length, 3, 'move mode never places');
    assert.match(lastMessage(messages), /nothing here/, 'an empty press says so');
  });

  test('dragging a freshly placed piece moves it, and one drag is one undo step', () => {
    const { editor, previews } = makeEditor();
    editor.open();
    editor.key('9'); // a bird first, so the stage is loadable while the block is being moved
    editor.pointerDown({ x: 1200, y: 840 });
    editor.key('1');
    editor.pointerDown({ x: 900, y: 800 }); // a block whose centre is the press point
    editor.pointerMove({ x: 950, y: 700 });
    editor.pointerUp();
    const piece = editor.draft().pieces.find((p) => p.kind === 'block')!;
    assert.equal(pieceAnchor(piece).x, 950);
    assert.equal(pieceAnchor(piece).y, 700, 'the block is lifted off the floor');
    const last = previews[previews.length - 1]!;
    assert.ok(last.objects!.some((o) => Math.abs(o.y - 700) < 1), 'the preview shows the piece at its new height');
    assert.ok(editor.key('u'));
    assert.equal(editor.draft().pieces.find((p) => p.kind === 'block'), undefined, 'undo takes the fresh placement back');
  });

  test('a drag of an existing piece with the move tool undoes as one step', () => {
    const { editor } = makeEditor();
    editor.open();
    editor.key('9');
    editor.pointerDown({ x: 1200, y: 840 });
    editor.key('2'); // the stack slot
    editor.pointerDown({ x: 1100, y: 800 });
    editor.pointerUp();
    const moved = editor.draft().pieces.find((p) => p.kind === 'stack')!;
    assert.equal(pieceAnchor(moved).y, 800);
    // Grab the pile with the move tool and drag it upward: a structure carries its whole shape.
    editor.key('v');
    editor.pointerDown({ x: 1100, y: 790 });
    editor.pointerMove({ x: 1100, y: 600 });
    editor.pointerUp();
    assert.equal(pieceAnchor(editor.draft().pieces.find((p) => p.kind === 'stack')!).y, 600);
    assert.ok(editor.key('u'));
    assert.equal(pieceAnchor(editor.draft().pieces.find((p) => p.kind === 'stack')!).y, 800, 'the whole drag reverted');
  });

  test('the resize tool pulls an edge, and one pull is one undo step', () => {
    const { editor, messages } = makeEditor();
    editor.open();
    editor.key('9');
    editor.pointerDown({ x: 1200, y: 840 });
    editor.key('1');
    editor.pointerDown({ x: 900, y: 800 }); // centre 900,800: footprint 885..915 x 735..865
    editor.pointerUp();
    assert.ok(editor.key('g'));
    // A press in the middle selects instead of grabbing, and says so.
    editor.pointerDown({ x: 900, y: 800 });
    assert.equal(editor.draft().pieces.find((p) => p.kind === 'block')!.w, 30, 'a middle press did not resize');
    assert.match(lastMessage(messages), /edge squares/, 'a middle press explains itself');
    editor.pointerUp();
    editor.pointerUp();
    // A press near the right edge, dragged outward: the left edge stays where it was.
    editor.pointerDown({ x: 913, y: 800 });
    editor.pointerMove({ x: 950, y: 800 });
    editor.pointerUp();
    const wide = editor.draft().pieces.find((p) => p.kind === 'block')!;
    assert.equal(wide.w, 65, 'the width followed the edge');
    assert.equal(pieceAnchor(wide).x, 917.5, 'the centre moved as the block grew from its left edge');
    assert.match(editor.exportJson(), /"w": 65/, 'the exported body carries the new width');
    assert.ok(editor.key('u'));
    assert.equal(editor.draft().pieces.find((p) => p.kind === 'block')!.w, 30, 'the whole pull reverted');
  });

  test('a turned piece resizes along its own axes', () => {
    const { editor, messages } = makeEditor();
    editor.open();
    editor.key('9');
    editor.pointerDown({ x: 1200, y: 840 });
    editor.key('1');
    editor.pointerDown({ x: 900, y: 800 }); // centre 900,800: own edges 885..915 x 735..865
    editor.pointerUp();
    assert.ok(editor.key('.', { shift: true }), 'Shift+. is a quarter turn');
    assert.equal(editor.draft().pieces.find((p) => p.kind === 'block')!.angle, 90, 'a 90° turn is exactly 90°');
    assert.ok(editor.key('g'));
    // The block's own right edge, turned 90°, is the line drawn at world y 815. Pressing it and
    // dragging to 850 grows the block *along its own axis*, keeping its own left edge fixed.
    editor.pointerDown({ x: 900, y: 815 });
    assert.match(lastMessage(messages), /dragging the right edge/, 'the turned piece is grabbed, not refused');
    editor.pointerMove({ x: 900, y: 850 });
    editor.pointerUp();
    const turned = editor.draft().pieces.find((p) => p.kind === 'block') as BlockPiece | undefined;
    assert.ok(turned, 'the turned block is still in the draft');
    assert.equal(turned.w, 65, "the piece's own width followed the drag");
    assert.equal(turned.h, 130, 'the axis across the drag did not change');
    const anchor = pieceAnchor(turned);
    assert.deepEqual({ x: Math.round(anchor.x), y: Math.round(anchor.y) }, { x: 900, y: 818 }, 'the anchor slid along the turned axis');
    assert.match(editor.exportJson(), /"w": 65/, 'the exported body carries the new width');
    assert.match(editor.exportJson(), /"angle": 90/, 'the turn is authored in degrees');
  });

  test("pressing the painted handle square grabs the edge, even a hair outside it (M27)", () => {
    const { editor, mount, messages } = makeEditor();
    editor.open();
    editor.key('1');
    editor.pointerDown({ x: 800, y: 400 });
    editor.pointerUp();
    editor.setTool('resize');
    const piece = editor.draft().pieces.find((p) => p.kind === 'block') as BlockPiece;
    const anchor = pieceAnchor(piece);
    // The handle sits on the edge; half of its painted square is outside the shape.
    editor.pointerDown({ x: anchor.x + piece.w / 2 + 6, y: anchor.y });
    assert.match(lastMessage(messages), /dragging the right edge/, 'a press on the handle square starts a resize');
    editor.pointerUp();
    assert.ok(editor.overlay().selected, 'the piece stays selected after the resize');
    const panel = mount.children[0]!;
    assert.equal(collect(panel, 'editor-dpad').length, 1, 'the arrow buttons are a d-pad, not a scattered row');
    const arms = [...collect(panel, 'editor-arm'), ...collect(panel, 'editor-arm is-active')];
    assert.equal(arms.length, PIECE_KINDS.length, 'one palette button per piece kind, ball included');
    assert.ok(arms.every((b) => titleOf(b).length > 0), 'every palette button explains itself');
    // Digit keys cover the first nine; the two backdrop pieces are only reachable from the panel.
    for (let digit = 1; digit <= 9; digit++) {
      assert.ok(editor.key(String(digit)), `key ${digit} is a palette slot`);
      const active = collect(panel, 'editor-arm is-active');
      assert.equal(active.length, 1, `key ${digit} arms exactly one piece`);
      assert.equal(active[0]!.textContent.replace(/ \[\d+]$/, ''), PIECE_LABELS[PIECE_KINDS[digit - 1]!], `key ${digit} arms ${PIECE_KINDS[digit - 1]}`);
    }
    assert.ok(!editor.key('0'), 'key 0 is not a palette slot');
  });

  test('a press inside a turned piece hits the piece, not its bounding box', () => {
    const { editor, messages } = makeEditor();
    editor.open();
    editor.key('1');
    editor.pointerDown({ x: 1420, y: 700 });
    editor.pointerUp();
    editor.key('.');
    editor.key('.');
    editor.key('.'); // 45°: the bar is a diagonal, its bounding box a fat square
    assert.equal(editor.draft().pieces.find((p) => p.kind === 'block')!.angle, 45);
    editor.key('v');
    // The turned bar reads as a box spanning roughly 1363..1477 x 643..757; that corner is empty stage.
    editor.pointerDown({ x: 1365, y: 645 });
    assert.match(lastMessage(messages), /nothing here/, 'the projected corner is not a hitbox');
    // The bar itself, along its own axis, is selectable.
    editor.pointerDown({ x: 1416.5, y: 696.5 });
    assert.match(lastMessage(messages), /drag to move/, 'the drawn bar itself is selectable');
  });

  test('the delete tool removes the piece under the pointer', () => {
    const { editor, messages } = makeEditor();
    editor.open();
    editor.pointerDown({ x: 700, y: 800 });
    editor.pointerDown({ x: 1200, y: 800 });
    assert.equal(editor.draft().pieces.length, 4); // ground, plinth, two columns
    assert.ok(editor.key('x'));
    editor.pointerDown({ x: 1200, y: 800 });
    assert.equal(editor.draft().pieces.length, 3);
    assert.match(lastMessage(messages), /deleted/);
    assert.ok(editor.key('u'));
    assert.equal(editor.draft().pieces.length, 4, 'undo brings the deleted piece back');
    editor.pointerDown({ x: 1500, y: 760 });
    assert.match(lastMessage(messages), /nothing under the pointer/, 'an empty press says so');
  });

  test('d deletes the selected piece and undo brings it back', () => {
    const { editor } = makeEditor();
    editor.open();
    editor.pointerDown({ x: 700, y: 800 });
    editor.pointerDown({ x: 1200, y: 800 });
    assert.equal(editor.draft().pieces.length, 4);
    assert.ok(editor.key('d')); // the last placed column is the selected one
    assert.equal(editor.draft().pieces.length, 3);
    assert.ok(editor.key('u'));
    assert.equal(editor.draft().pieces.length, 4, 'undo brings the deleted piece back');
  });

  test('stepping a parameter changes the exported level', () => {
    const { editor, mount } = makeEditor();
    editor.open();
    editor.pointerDown({ x: 900, y: 800 });
    editor.pointerUp();
    const row = fieldRow(mount, 'width')!;
    assert.ok(row, 'the width field is a label with − and + beside it');
    assert.equal(row.children[0]!.textContent, 'width 30', 'the value sits in the label, not on the buttons');
    row.children[2]!.click(); // the + button
    const json = editor.exportJson();
    assert.match(json, /"w": 40/, `width stepped from 30: ${json.slice(0, 80)}`);
    assert.match(json, /"objects"/);
    assert.match(json, /"targets"/);
    row.children[1]!.click(); // the − button
    assert.match(editor.exportJson(), /"w": 30/, '− gives the value back');
  });

  test('turning a piece rotates every body it produced', () => {
    const { editor, mount } = makeEditor();
    editor.open();
    editor.key('9');
    editor.pointerDown({ x: 1200, y: 840 });
    editor.key('3'); // the shelter slot
    editor.pointerDown({ x: 900, y: 800 });
    editor.pointerUp();
    assert.ok(editor.key('.'), '. turns the selected piece');
    const piece = editor.draft().pieces.find((p) => p.kind === 'hut')!;
    assert.equal(piece.angle, 15);
    assert.match(editor.exportJson(), /"angle": 15/, 'every body of the shelter arrives tilted');
    assert.ok(editor.key('.', { shift: true }), 'Shift+. turns a quarter turn');
    assert.equal(editor.draft().pieces.find((p) => p.kind === 'hut')!.angle, 105);
    assert.ok(editor.key(','), ', turns back');
    assert.equal(editor.draft().pieces.find((p) => p.kind === 'hut')!.angle, 90);
    const straighten = findButton(mount, (text) => text === '0°')!;
    assert.match(titleOf(straighten), /straighten/i, 'the rotation box offers a way back to flat');
    straighten.click();
    assert.equal(editor.draft().pieces.find((p) => p.kind === 'hut')!.angle, 0, '0° clears the turn');
    assert.match(editor.exportJson(), /"angle": 0|"objects"/, 'a straightened shelter exports without a tilt');
  });

  test('nudging the selected piece moves it without a drag', () => {
    const { editor, mount } = makeEditor();
    editor.open();
    editor.key('9');
    editor.pointerDown({ x: 1200, y: 840 });
    editor.key('1');
    editor.pointerDown({ x: 900, y: 800 });
    editor.pointerUp();
    assert.ok(editor.key('['));
    assert.equal(pieceAnchor(editor.draft().pieces.find((p) => p.kind === 'block')!).x, 890);
    const up = findButton(mount, (text) => text === '↑')!;
    assert.match(titleOf(up), /stack/i, 'the d-pad says the up arrow stacks pieces');
  });

  test('Ctrl+Z undoes, and the plain z chord is left alone', () => {
    const { editor } = makeEditor();
    editor.open();
    editor.pointerDown({ x: 700, y: 800 });
    editor.pointerDown({ x: 1200, y: 800 });
    assert.equal(editor.draft().pieces.length, 4);
    assert.ok(editor.key('z', { ctrl: true }), 'Ctrl+Z is consumed while editing');
    assert.equal(editor.draft().pieces.length, 3, 'the chord undoes the last placement');
    assert.equal(editor.key('z'), false, 'a bare z is still the game\'s');
    assert.equal(editor.key('z', { ctrl: true }), true);
    assert.equal(editor.draft().pieces.length, 2, 'the chord undoes again');
  });

  test('the overlay reports selection, handles, and the pointer', () => {
    const { editor } = makeEditor();
    editor.open();
    editor.pointerDown({ x: 900, y: 800 });
    const selected = editor.overlay();
    assert.equal(selected.tool, 'place');
    assert.ok(selected.selected, 'a placed piece is outlined');
    assert.equal(selected.selected!.piece.kind, 'block');
    assert.deepEqual(selected.handles, [], 'handles only appear in resize mode');
    assert.equal(selected.pointer!.x, 900, 'the pointer dot follows the press');
    editor.key('g');
    editor.pointerDown({ x: 913, y: 800 });
    const resizing = editor.overlay();
    assert.equal(resizing.handles.length, 4, 'resize mode shows four edge handles');
    assert.equal(resizing.grabbing, 'right', 'the grabbed handle is the one being dragged');
    editor.pointerUp();
    editor.key('d');
    assert.equal(editor.overlay().selected, null, 'deleting leaves nothing outlined');
  });

  test('settle asks the game to run gravity on the stage', () => {
    const { editor, mount, settles, messages } = makeEditor();
    editor.open();
    editor.key('s');
    assert.equal(settles(), 1, 'the settle key goes through to the game');
    assert.match(lastMessage(messages), /settled/);
    findButton(mount, (text) => text.includes('settle [s]'))!.click();
    assert.equal(settles(), 2, 'the settle button does the same thing');
  });

  test('settle moves a piece to where gravity left it, and undoes as one step', () => {
    const { editor, settleBodies } = makeEditor();
    editor.open();
    editor.key('9');
    editor.pointerDown({ x: 1200, y: 840 });
    editor.key('1');
    editor.pointerDown({ x: 900, y: 500 }); // a block hung in the air
    editor.pointerUp();
    // The game reports the block come to rest on the ground.
    settleBodies.push({ id: 'block-1', x: 900, y: 820, halfWidth: 15, halfHeight: 65 });
    assert.ok(editor.key('s'));
    const settled = editor.draft().pieces.find((p) => p.kind === 'block')!;
    assert.equal(settled.y, 820, 'the piece took the settled height');
    assert.match(editor.exportJson(), /"y": 820/, 'the exported stage sits where the canvas shows it');
    const previewed = editor.draft().pieces.find((p) => p.kind === 'bird')!;
    assert.equal(pieceAnchor(previewed).y, 840, 'the bird on the ground did not move');
    assert.ok(editor.key('u'));
    assert.equal(editor.draft().pieces.find((p) => p.kind === 'block')!.y, 500, 'one undo restores the authored position');
  });

  test('arming a piece switches to the place tool, and presentation is told', () => {
    const { editor, mount, tools } = makeEditor();
    editor.open();
    assert.equal(editor.tool(), 'place', 'editing starts in place mode');
    assert.ok(editor.key('v'));
    assert.equal(editor.tool(), 'move');
    findButton(mount, (text) => text.startsWith('block'))!.click();
    assert.equal(editor.tool(), 'place', 'arming a piece means a press places it');
    assert.deepEqual(tools, ['place', 'move', 'place'], 'every mode change is reported');
    assert.match(findButton(mount, (text) => text.includes('place [q]'))!.className, /is-active/, 'the active tool is lit');
  });

  test('the tool row and the controls explain themselves on hover', () => {
    const { editor, mount } = makeEditor();
    editor.open();
    editor.pointerDown({ x: 1420, y: 700 });
    editor.pointerUp(); // a selected piece, so the Selected box and its buttons exist
    for (const label of ['place [q]', 'move [v]', 'resize [g]', 'delete [x]']) {
      const control = findButton(mount, (text) => text.includes(label))!;
      assert.ok(control, `the tool row shows ${label}`);
      assert.ok(titleOf(control).length > 20, `${label} explains itself`);
    }
    assert.match(titleOf(findButton(mount, (text) => text.includes('settle [s]'))!), /gravity/, 'settle says what it does');
    assert.match(titleOf(findButton(mount, (text) => text === '+90°')!), /quarter turn/, 'the quarter turn says what it does');
    const shelter = findButton(mount, (text) => text.startsWith('shelter'))!;
    assert.match(titleOf(shelter), /two columns/, 'the palette says what a shelter is');
    const sections = mount.children[0]!.children.filter((c) => c.className === 'editor-section');
    assert.ok(sections.length >= 5, 'the panel is grouped into sections, tools first');
    // M27: the sections whose content changes length scroll inside a fixed height (CSS), so the
    // panel below them never moves when a piece is selected.
    const scrollers = mount.children[0]!.children.flatMap((s) => s.children.filter((c) => c.className === 'editor-pieces' || c.className === 'editor-scroll'));
    assert.ok(scrollers.some((c) => c.className === 'editor-pieces'), 'the piece list scrolls inside the panel');
    assert.ok(scrollers.some((c) => c.className === 'editor-scroll'), 'the selected box scrolls inside the panel');
    // The panel's own layout is stable: selecting a piece never adds or removes a section.
    const sectionsBefore = mount.children[0]!.children.length;
    editor.pointerDown({ x: 700, y: 800 });
    editor.pointerUp();
    assert.equal(mount.children[0]!.children.length, sectionsBefore, 'buttons pop up inside a section, not as new panel rows');
  });

  test('a shipped stage opens for editing', () => {
    const { editor, mount, previews } = makeEditor();
    editor.open();
    findButton(mount, (text) => text === 'open stage-01')!.click();
    const draft = editor.draft();
    assert.equal(draft.name, 'stage-01');
    assert.ok(draft.pieces.some((p) => p.kind === 'bird'), 'stage 01 brings its birds');
    assert.ok(previews.length > 0, 'the opened stage is previewed in the game');
  });

  test('keys outside the editor are left to the game', () => {
    const { editor } = makeEditor();
    editor.open();
    assert.equal(editor.key('r'), false, 'restart stays a game key');
    assert.equal(editor.key('t'), false, 'theme switching stays a game key');
    assert.equal(editor.key('m'), false, 'music stays a game key while editing');
    assert.equal(editor.key('n'), false, 'stage switching stays a game key');
    assert.equal(editor.key('o'), false, 'the options overlay stays a game key');
    // When the editor is closed it consumes nothing.
    editor.close();
    assert.equal(editor.key('u'), false);
    assert.equal(editor.key('s'), false);
  });

  test('a static slab is selected, not dragged, from the canvas', () => {
    const { editor, messages } = makeEditor();
    editor.open();
    editor.key('v');
    editor.pointerDown({ x: 900, y: 860 }); // inside the ground slab (footprint 840..880)
    assert.match(lastMessage(messages), /piece list/, 'slabs move from the list, not the stage');
    assert.equal(editor.draft().pieces.find((p) => p.kind === 'static')!.y, 860, 'the slab did not move');
  });
});
