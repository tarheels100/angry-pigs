import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import type { LevelDef } from '../src/levels/index.ts';
import { LEVELS } from '../src/levels/index.ts';
import { createEditor, type EditorDeps, type EditorTool } from '../src/ui/editor.ts';
import { emptyDraft, pieceAnchor, type SettledBody } from '../src/levels/draft.ts';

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
    assert.match(lastMessage(messages), /closer to an edge/, 'a middle press explains itself');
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

  test('a turned piece is refused by the resize tool', () => {
    const { editor, messages } = makeEditor();
    editor.open();
    editor.key('9');
    editor.pointerDown({ x: 1200, y: 840 });
    editor.key('3'); // the shelter slot
    editor.pointerDown({ x: 900, y: 800 });
    editor.pointerUp();
    editor.key('.');
    assert.ok(editor.key('g'));
    editor.pointerDown({ x: 900, y: 535 }); // on the top edge of the turned shelter's footprint
    assert.match(lastMessage(messages), /cannot be resized/, 'the refusal is explained');
    assert.equal(editor.draft().pieces.find((p) => p.kind === 'hut')!.height, 200, 'the turned shelter kept its size');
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
    const grow = findButton(mount, (text) => text.startsWith('width') && text.endsWith('+'))!;
    grow.click();
    const json = editor.exportJson();
    assert.match(json, /"w": 40/, `width stepped from 30: ${json.slice(0, 80)}`);
    assert.match(json, /"objects"/);
    assert.match(json, /"targets"/);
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
    assert.ok(editor.key(','));
    assert.equal(editor.draft().pieces.find((p) => p.kind === 'hut')!.angle, 0);
    const rotate = findButton(mount, (text) => text.startsWith('rotate'))!;
    assert.match(titleOf(rotate), /turn/i);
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
    const up = findButton(mount, (text) => text === 'up')!;
    assert.match(titleOf(up), /stack/i, 'the move buttons say they stack pieces');
  });

  test('settle asks the game to run gravity on the stage', () => {
    const { editor, mount, settles, messages } = makeEditor();
    editor.open();
    editor.key('s');
    assert.equal(settles(), 1, 'the settle key goes through to the game');
    assert.match(lastMessage(messages), /settled/);
    findButton(mount, (text) => text === 'settle [s]')!.click();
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
    assert.match(findButton(mount, (text) => text === 'place [q]')!.className, /is-active/, 'the active tool is lit');
  });

  test('the tool row and the controls explain themselves on hover', () => {
    const { editor, mount } = makeEditor();
    editor.open();
    for (const label of ['place [q]', 'move [v]', 'resize [g]', 'delete [x]']) {
      const control = findButton(mount, (text) => text === label)!;
      assert.ok(control, `the tool row shows ${label}`);
      assert.ok(titleOf(control).length > 20, `${label} explains itself`);
    }
    assert.match(titleOf(findButton(mount, (text) => text === 'settle [s]')!), /gravity/, 'settle says what it does');
    const shelter = findButton(mount, (text) => text.startsWith('shelter'))!;
    assert.match(titleOf(shelter), /two columns/, 'the palette says what a shelter is');
    const sections = mount.children[0]!.children.filter((c) => c.className === 'editor-section');
    assert.ok(sections.length >= 5, 'the panel is grouped into sections, tools first');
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
