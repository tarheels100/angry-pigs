import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { LEVELS, loadLevel, type LevelDef } from '../src/levels/index.ts';
import {
  clampToDraft,
  draftFromDef,
  draftFromJson,
  draftToJson,
  draftToLevelDef,
  defaultPiece,
  duplicatePieces,
  edgeDelta,
  emptyDraft,
  grabEdge,
  movePiece,
  pieceAnchor,
  pieceAt,
  pieceBodyMap,
  pieceFootprint,
  pieceLocalFootprint,
  pieceLocalPoint,
  pieceSummary,
  resizeByDelta,
  resizeDraftBounds,
  resizeFieldFor,
  resizeHandles,
  resizePiece,
  settleDraft,
  translatePieces,
  validateDraft,
  withParam,
  type BallPiece,
  type BlockPiece,
  type Piece,
  type SettledBody,
  type StackPiece,
  type StaticPiece,
  type TowerPiece,
} from '../src/levels/draft.ts';
import { GROUND_TOP } from '../src/levels/pieces.ts';

function withPieces(pieces: Piece[]): ReturnType<typeof emptyDraft> {
  return { ...emptyDraft('draft-test'), pieces };
}

describe('draft model (M23)', () => {
  test('the starting draft loads but is not ready until a bird exists', () => {
    const draft = emptyDraft('draft-01');
    // The ground and plinth are there; the report only asks for a target.
    assert.deepEqual(validateDraft(draft).warnings, []);
    assert.match(validateDraft(draft).errors.join(' '), /at least one bird/);
    const withBird = { ...draft, pieces: [...draft.pieces, defaultPiece('bird', 900, 'bird-1')] };
    assert.deepEqual(validateDraft(withBird), { errors: [], warnings: [] });
    const loaded = loadLevel(draftToLevelDef(withBird));
    assert.equal(loaded.def.name, 'draft-01');
    assert.equal(loaded.targetIds.length, 1);
  });

  test('a bird is required, and unknown ammo is rejected by name', () => {
    const draft = withPieces([
      { id: 'g', kind: 'static', x: 1100, w: 2200, h: 40, y: 860, type: 'ground' },
      defaultPiece('block', 900, 'b1'),
    ]);
    assert.ok(validateDraft(draft).errors.some((e) => e.includes('bird')));

    const armed = { ...draft, cannon: { ...draft.cannon, ammo: ['spark'] } };
    assert.ok(validateDraft(armed).errors.some((e) => e.includes('ammo "spark"')));
  });

  test('structures rest on the ground and expand through the builders', () => {
    const draft = withPieces([
      { id: 'g', kind: 'static', x: 1100, w: 2200, h: 40, y: 860, type: 'ground' },
      defaultPiece('hut', 800, 'h1'),
      defaultPiece('bird', 800, 'bird-1'),
    ]);
    const def = draftToLevelDef(draft);
    assert.ok(def.objects.length >= 4, 'a shelter is several blocks');
    assert.equal(def.targets?.length, 1);
    const shelter = pieceFootprint(draft.pieces[1]!);
    assert.equal(shelter.bottom, GROUND_TOP, 'the shelter sits on the ground surface');
    assert.equal(def.targets![0]!.y, GROUND_TOP - 20, 'a bird rests on the surface');
    assert.deepEqual(validateDraft(draft).errors, []);
  });

  test('overlapping structures are warned about, not silently accepted', () => {
    const draft = withPieces([
      { id: 'g', kind: 'static', x: 1100, w: 2200, h: 40, y: 860, type: 'ground' },
      defaultPiece('bird', 1000, 'bird-1'),
      defaultPiece('wall', 900, 'w1'),
      defaultPiece('block', 900, 'b1'), // same x as the wall
    ]);
    const report = validateDraft(draft);
    assert.ok(report.warnings.some((w) => w.includes('overlaps')), `expected an overlap warning: ${report.warnings.join(' | ')}`);
    assert.deepEqual(report.errors, [], 'an overlap is a warning — the level still loads');
  });

  test('a missing ground and a missing plinth are warnings', () => {
    const draft = withPieces([defaultPiece('bird', 900, 'bird-1')]);
    const report = validateDraft(draft);
    assert.ok(report.warnings.some((w) => w.includes('ground')));
    assert.ok(report.warnings.some((w) => w.includes('plinth')));
  });

  test('editing a parameter changes the expanded level', () => {
    const piece = defaultPiece('block', 900, 'b1');
    const wider = withParam(piece, 'w', 60) as Piece;
    assert.equal(pieceFootprint(wider).right - pieceFootprint(wider).left, 60);
    assert.equal(pieceFootprint(piece).right - pieceFootprint(piece).left, 30);
    // A prop's height re-seats it on the ground rather than floating it.
    const prop = withParam(defaultPiece('prop', 400, 'p1'), 'h', 400) as Piece;
    assert.equal(prop.kind === 'prop' ? prop.y : null, GROUND_TOP - 200);
  });

  test('a shipped stage opens as a draft and re-exports a loadable level', () => {
    for (const def of LEVELS) {
      const draft = draftFromDef(def);
      assert.deepEqual(validateDraft(draft).errors, [], `${def.name}: re-imported draft must load`);
      const reloaded = loadLevel(draftToLevelDef(draft));
      assert.equal(reloaded.bodies.length, loadLevel(def).bodies.length, `${def.name}: body count survives the round trip`);
      assert.equal(reloaded.targetIds.length, loadLevel(def).targetIds.length, `${def.name}: birds survive the round trip`);
    }
  });

  test('level JSON parses back into a draft', () => {
    const json = draftToJson(withPieces([
      { id: 'g', kind: 'static', x: 1100, w: 2200, h: 40, y: 860, type: 'ground' },
      defaultPiece('bird', 900, 'bird-1'),
      defaultPiece('ball', 700, 'ball-1'),
    ]));
    const back = draftFromJson(json);
    assert.equal(back.name, 'draft-test');
    assert.ok(back.pieces.some((p) => p.kind === 'ball'));
    assert.ok(back.pieces.some((p) => p.kind === 'bird'));
    assert.throws(() => draftFromJson('{not json'), /could not be parsed/);
    assert.throws(() => draftFromJson('{"bounds":{"width":1,"height":1},"cannon":{"x":1,"y":1,"maxPull":10,"powerScale":1,"ammo":["basic"]},"statics":[],"objects":[],"targets":[]}'), /level "name"/);
  });

  test('pieceSummary names the piece and its position', () => {
    assert.match(pieceSummary(defaultPiece('hut', 800, 'h1')), /shelter 150x200/);
    assert.match(pieceSummary(defaultPiece('bird', 760, 'b')), /worker bird \(right\) at 760/);
  });

  test('pieceAt finds the piece under a world point', () => {
    const draft = withPieces([
      { id: 'g', kind: 'static', x: 1100, w: 2200, h: 40, y: 860, type: 'ground' },
      defaultPiece('block', 900, 'b1'),
    ]);
    assert.equal(pieceAt(draft, { x: 900, y: GROUND_TOP - 60 })!.id, 'b1');
    assert.equal(pieceAt(draft, { x: 300, y: 400 }), null);
  });

  test('a lifted anchor becomes the surface a piece stands on (M24 free placement)', () => {
    const stack = { id: 's', kind: 'stack', x: 1000, y: 700, material: 'wood', w: 40, h: 90, count: 3 } as Piece;
    const def = draftToLevelDef(withPieces([stack]));
    assert.equal(def.objects![0]!.y, 700 - 45, 'the bottom block rests on the piece anchor');
    assert.equal(def.objects![2]!.y, 700 - 45 - 180);
    const bird = { id: 'b', kind: 'bird', x: 1000, y: 700, r: 20, variant: 'worker', facing: 'right' } as Piece;
    const perch = draftToLevelDef(withPieces([bird])).targets![0]!;
    assert.equal(perch.y, 700 - 20, 'a bird perches on its anchor, not on the floor');
    // And the perch reads back as the same anchor.
    assert.equal(pieceAnchor(draftFromDef(perchLevel(perch)).pieces.find((p) => p.kind === 'bird')!).y, 700);
  });

  test('a rotated structure turns as a whole', () => {
    const hut = {
      id: 'h', kind: 'hut', x: 900, y: GROUND_TOP, angle: 90, width: 150, height: 200,
      columns: 'wood', roof: 'glass', screen: 'wood', screenHeight: 240,
    } as Piece;
    const def = draftToLevelDef(withPieces([hut]));
    assert.ok(def.objects!.every((o) => o.angle === 90), 'every body carries the piece angle');
    const roof = def.objects![def.objects!.length - 1]!;
    assert.ok(Math.abs(roof.x - 900) > 60, 'turning the shelter swung the roof around the anchor');
    assert.ok(pieceFootprint(hut).top > pieceFootprint({ ...hut, angle: 0 }).top, 'turning the shelter lowers its top edge');
  });

  test('movePiece carries a structure and its anchor together', () => {
    const tower = defaultPiece('tower', 900, 't1');
    const moved = movePiece(tower, { x: 1000, y: 600 });
    assert.equal(pieceAnchor(moved).x, 1000);
    assert.equal(pieceAnchor(moved).y, 600);
    const before = pieceFootprint(tower);
    const after = pieceFootprint(moved);
    assert.ok(after.top < before.top, 'the whole tower moved up');
    assert.equal(after.right - after.left, before.right - before.left, 'its width is unchanged');
  });

  test('clampToDraft keeps a dragged piece inside the stage bounds', () => {
    const draft = emptyDraft('draft-test');
    assert.deepEqual(clampToDraft(draft, { x: 5000, y: 1200 }), { x: draft.bounds.width, y: draft.bounds.height });
    assert.deepEqual(clampToDraft(draft, { x: -50, y: 500 }), { x: 0, y: 500 });
  });

  test('an elevated, tilted block round-trips through the level def', () => {
    const block = { id: 'b', kind: 'block', x: 900, y: 500, angle: 30, material: 'glass', w: 30, h: 120 } as Piece;
    const back = draftFromDef(draftToLevelDef(withPieces([block]))).pieces.find((p) => p.kind === 'block')!;
    assert.equal(pieceAnchor(back).y, 500);
    assert.equal(back.angle, 30);
  });

  test('grabEdge reaches a small piece only near its edge', () => {
    const block = { ...defaultPiece('block', 900, 'b1'), y: 800 } as Piece;
    // Footprint 885..915 x 735..865: a narrow block, so its middle is not an edge.
    assert.equal(grabEdge(block, { x: 900, y: 800 }), null, 'a middle press grabs nothing');
    assert.equal(grabEdge(block, { x: 913, y: 800 }), 'right');
    assert.equal(grabEdge(block, { x: 887, y: 820 }), 'left');
    assert.equal(grabEdge(block, { x: 900, y: 737 }), 'top');
    assert.equal(grabEdge(block, { x: 900, y: 863 }), 'bottom');
    // A press must land on the edge line: reach is 18 units, so "near the edge" means on it.
    const wall = { ...defaultPiece('wall', 900, 'w1'), y: 800 } as Piece;
    assert.equal(grabEdge(wall, { x: pieceFootprint(wall).right - 10, y: 700 }), 'right');
    assert.equal(grabEdge(wall, { x: pieceFootprint(wall).right + 25, y: 700 }), null, 'outside reach it is not a grab');
  });

  test('resizing a centre piece keeps the opposite edge fixed', () => {
    const block = { ...defaultPiece('block', 900, 'b1'), y: 800 } as BlockPiece;
    const grown = resizePiece(block, 'right', { x: 950, y: 800 });
    assert.equal(grown.w, 65);
    assert.equal(pieceAnchor(grown).x, 917.5, 'the centre slid right as the block grew from its left edge');
    assert.equal(pieceFootprint(grown).left, pieceFootprint(block).left, 'the left edge did not move');
    const shrunk = resizePiece(block, 'top', { x: 900, y: 820 });
    assert.equal(shrunk.h, 45);
    assert.equal(pieceAnchor(shrunk).y, 842.5);
    assert.equal(pieceFootprint(shrunk).bottom, pieceFootprint(block).bottom, 'the bottom edge did not move');
  });

  test('resizing clamps to the field limits', () => {
    const block = { ...defaultPiece('block', 900, 'b1'), y: 800 } as BlockPiece;
    assert.equal(resizePiece(block, 'right', { x: 7000, y: 800 }).w, 6000, 'width stops at the greatly expanded field max (M30)');
    assert.equal(resizePiece(block, 'right', { x: 886, y: 800 }).w, 4, 'width stops at the field min');
    const ball = { ...defaultPiece('ball', 900, 'ba1'), y: 800 } as BallPiece;
    assert.equal(resizePiece(ball, 'right', { x: 940, y: 800 }).r, 40, 'a ball takes the drag distance as its radius');
    assert.equal(resizePiece(ball, 'right', { x: 980, y: 800 }).r, 80, 'a ball grows by the drag distance');
    assert.equal(resizePiece(ball, 'right', { x: 2000, y: 800 }).r, 1000, 'and stops at the greatly expanded field max (M30)');
  });

  test('a structure grows by the drag distance and keeps its base line', () => {
    // A structure is authored around its centre x and stands on its base line, so pulling an edge
    // grows the shape about that centre rather than pushing one side out.
    const stack = { ...defaultPiece('stack', 1100, 's1'), y: 800 } as StackPiece;
    const before = pieceFootprint(stack);
    const grown = resizePiece(stack, 'right', { x: before.right + 40, y: 800 });
    assert.equal(grown.w, 80, 'each block gained the 40 units the edge was dragged');
    assert.equal(pieceAnchor(grown).x, pieceAnchor(stack).x, 'the pile stayed on its centre');
    assert.ok(pieceFootprint(grown).right > before.right, 'the pile reached further right');
    assert.ok(pieceFootprint(grown).left < before.left, 'and equally far left, about the same centre');
    const tower = { ...defaultPiece('tower', 900, 't1'), y: 800 } as TowerPiece;
    const taller = resizePiece(tower, 'top', { x: 900, y: pieceFootprint(tower).top - 100 });
    assert.equal(taller.legHeight, 300, 'pulling the roof edge up lengthened the legs');
    assert.equal(pieceAnchor(taller).y, 800, 'the tower still stands where it stood');
  });

  test('a turned piece resizes in its own frame (M27)', () => {
    const turned = { ...defaultPiece('block', 900, 'b1'), y: 800, angle: 90 } as Piece;
    assert.equal(resizeFieldFor(turned, 'right'), 'w', 'a turned piece still has a width to drag');
    // Turned 90°, the bar lies flat: its own right edge is the line drawn at world y 815.
    assert.equal(grabEdge(turned, { x: 900, y: 815 }), 'right', 'the grab is measured on the turned edge');
    assert.equal(grabEdge(turned, { x: 900, y: 750 }), null, 'the projected box is not an edge');
    const grown = resizePiece(turned, 'right', { x: 900, y: 850 }) as BlockPiece;
    assert.equal(grown.w, 65, "the piece's own width followed the drag");
    assert.equal(grown.h, 130, 'the axis across the drag did not change');
    const anchor = pieceAnchor(grown);
    assert.equal(Math.round(anchor.x), 900, 'the anchor did not slide along world x');
    assert.equal(Math.round(anchor.y), 818, 'the anchor slid along the turned axis instead');
    assert.equal(grown.angle, 90, 'resizing never changes the turn');
    assert.deepEqual(pieceLocalPoint(turned, { x: 900, y: 850 }), { x: 950, y: 800 }, 'the pointer is read in the piece frame');
  });

  test('resize handles sit on the piece’s own edges and turn with it', () => {
    const block = { ...defaultPiece('block', 900, 'b1'), y: 800 } as BlockPiece;
    const flat = resizeHandles(block);
    assert.deepEqual(flat.map((h) => h.edge), ['left', 'right', 'top', 'bottom']);
    assert.deepEqual({ x: flat[1]!.x, y: flat[1]!.y }, { x: 915, y: 800 }, 'the right handle sits on the right edge');
    const turned = resizeHandles({ ...block, angle: 90 } as Piece);
    assert.equal(Math.round(turned[1]!.x), 900, 'the own right edge became a horizontal line');
    assert.equal(Math.round(turned[1]!.y), 815, 'and it is where the canvas draws it');
  });

  test('a turned piece is hit-tested on its own shape, not its bounding box', () => {
    const bar = { ...defaultPiece('block', 900, 'b1'), y: 800, angle: 45 } as Piece;
    const draft = { ...emptyDraft('hit-test'), pieces: [bar] };
    const fp = pieceFootprint(bar);
    assert.ok(fp.left < 885 && fp.right > 915, 'the projected box is wider than the bar');
    assert.equal(pieceAt(draft, { x: fp.left + 2, y: fp.top + 2 }), null, 'a box corner is empty stage');
    assert.equal(pieceAt(draft, { x: 896.5, y: 796.5 })?.id, 'b1', 'the bar itself is where it is drawn');
  });

  test('pieceBodyMap names the ids the loader will make', () => {
    const draft = emptyDraft('map-test');
    draft.pieces.push({ ...defaultPiece('block', 900, 'b1'), y: 500 } as Piece);
    draft.pieces.push({ ...defaultPiece('stack', 1100, 's1'), y: 800 } as Piece);
    draft.pieces.push({ ...defaultPiece('bird', 1300, 'bi1'), y: 840 } as Piece);
    const loaded = loadLevel(draftToLevelDef(draft));
    const map = pieceBodyMap(draft);
    // The editor reads positions back by id, so the ids must match the loader exactly.
    assert.deepEqual([...loaded.bodies.map((b) => b.id)].sort(), [...map.keys()].sort());
    assert.equal(map.get('static-0'), 'ground', 'the ground slab belongs to the static piece');
    assert.equal(map.get('block-1'), 'b1');
    assert.ok(map.get('block-2'), 'the pile got its own bodies');
    assert.equal(map.get('bird-1'), 'bi1');
  });

  test('settleDraft moves each piece to the position gravity left it in', () => {
    const draft = emptyDraft('settle-test');
    draft.pieces.push({ ...defaultPiece('block', 900, 'b1'), y: 400 } as Piece);
    draft.pieces.push({ ...defaultPiece('tower', 1100, 't1'), y: 800 } as Piece);
    draft.pieces.push({ ...defaultPiece('bird', 1300, 'bi1'), y: 600 } as Piece);
    const settled = settleDraft(draft, [
      { id: 'block-1', x: 905, y: 820, halfWidth: 15, halfHeight: 65 },
      // A structure takes the lowest body's bottom as its base line.
      { id: 'block-2', x: 1080, y: 780, halfWidth: 10, halfHeight: 100 },
      { id: 'block-3', x: 1120, y: 770, halfWidth: 10, halfHeight: 100 },
      { id: 'bird-1', x: 1300, y: 820, radius: 20 },
    ]);
    assert.equal(pieceAnchor(settled.pieces.find((p) => p.kind === 'block')!).y, 820, 'a centre piece takes its body centre');
    assert.equal(pieceAnchor(settled.pieces.find((p) => p.kind === 'tower')!).y, 880, 'the tower rests on its lowest body');
    assert.equal(pieceAnchor(settled.pieces.find((p) => p.kind === 'bird')!).y, 840, 'a bird sits on its settled bottom');
    assert.equal(settled.pieces.find((p) => p.kind === 'block')!.x, 905);
    assert.ok(pieceFootprint(settled.pieces.find((p) => p.kind === 'tower')!).bottom <= 881);
    // Sizes survive: gravity changes where a piece sits, not what it is.
    assert.equal(settled.pieces.find((p) => p.kind === 'tower')!.legHeight, 200);
    assert.equal(settled.pieces.find((p) => p.kind === 'static')!.y, 860, 'the ground slab never moved');
  });
});

/** A minimal level def holding one target, used to read a perch height back. */
function perchLevel(target: NonNullable<LevelDef['targets']>[number]): LevelDef {
  return {
    name: 'perch',
    bounds: { width: 2200, height: 1000 },
    cannon: { x: 120, y: 700, maxPull: 90, powerScale: 0.3, ammo: ['basic'] },
    statics: [{ type: 'ground', x: 1100, y: 860, w: 2200, h: 40 }],
    objects: [],
    targets: [target],
    scenery: [],
  };
}
describe('group gestures for the editor (M28)', () => {
  const blocks = (): Piece[] => [
    { ...defaultPiece('block', 300, 'a'), y: 140 } as BlockPiece,
    { ...defaultPiece('block', 420, 'b'), y: 140 } as BlockPiece,
  ];
  const withPieces = (pieces: Piece[]) => ({ ...emptyDraft('group'), pieces });

  test('edgeDelta measures a pull, and resizeByDelta gives that amount to another piece', () => {
    const [a, b] = blocks();
    // Pulling a's own right edge (315) out to 345 is an amount of 30.
    assert.equal(edgeDelta(a!, 'right', { x: 345, y: 140 }), 30);
    assert.equal(edgeDelta(a!, 'left', { x: 270, y: 140 }), 15, 'pulling the left edge outward measures as growth');
    const grown = resizeByDelta(b!, resizeFieldFor(a!, 'right')!, 30) as BlockPiece;
    assert.equal(grown.w, 60, 'the other piece takes the same amount');
    assert.equal(grown.x, 420, 'a shared delta does not move a piece');
    assert.equal(resizeByDelta(b!, '', 30), b, 'a piece with no field on that axis is left alone');
    assert.equal((resizeByDelta(b!, resizeFieldFor(b!, 'right')!, 10000) as BlockPiece).w, 6000, "the ceiling is the piece's own greatly expanded field (M30)");
    assert.equal((resizeByDelta(b!, resizeFieldFor(b!, 'top')!, -5000) as BlockPiece).h, 4, 'and so is the floor');
  });

  test('resizing stage bounds preserves the composition and moves the ground with it', () => {
    const draft = withPieces([
      { id: 'ground', kind: 'static', x: 1100, w: 36000, h: 40, y: 860, type: 'ground' } as Piece,
      { ...defaultPiece('bird', 900, 'bird'), y: 840 } as Piece,
      { ...defaultPiece('block', 700, 'block'), y: 700 } as Piece,
    ]);
    const grown = resizeDraftBounds(draft, 3000, 1200);
    assert.deepEqual(grown.bounds, { width: 3000, height: 1200 });
    assert.equal(grown.cannon.y, draft.cannon.y + 300, 'the launcher moved with the ground');
    assert.equal(pieceAnchor(grown.pieces.find((p) => p.id === 'bird')!).y, 1140, 'the bird kept its height above the ground');
    assert.equal(pieceAnchor(grown.pieces.find((p) => p.id === 'block')!).y, 1000, 'the block moved down with the stage');
    const ground = grown.pieces.find((p) => p.kind === 'static' && p.type === 'ground') as StaticPiece;
    assert.equal(ground.y, 1160, 'the ground surface moved to the new stage bottom');
    assert.equal(ground.x, 1500, 'the ground was recentered under the wider stage');
  });

  test('translatePieces moves a group by one delta and leaves the rest alone', () => {
    const draft = withPieces([...blocks(), { ...defaultPiece('static', 900, 's'), y: 860 } as Piece]);
    const moved = translatePieces(draft, ['a', 'b'], { x: 20, y: -30 });
    assert.equal(moved.pieces[0]!.x, 320);
    assert.equal(moved.pieces[0]!.y, 110);
    assert.equal(moved.pieces[1]!.x, 440);
    assert.equal(moved.pieces[2]!.x, 900, 'an unselected slab is untouched');
    assert.equal(moved.pieces[2]!.y, 860);
  });

  test('duplicatePieces copies a group to a point and reports the new ids', () => {
    const draft = withPieces(blocks());
    const result = duplicatePieces(draft, ['a', 'b'], { x: 700, y: 300 }, (i) => `copy-${i}`);
    assert.deepEqual(result.ids, ['copy-0', 'copy-1']);
    assert.equal(result.draft.pieces.length, 4);
    // Offsets from the selection's middle (360,140) are kept, so a group lands as a group.
    assert.equal((result.draft.pieces[2] as BlockPiece).x, 640);
    assert.equal((result.draft.pieces[3] as BlockPiece).x, 760);
    assert.equal(result.draft.pieces[2]!.y, 300);
    // Material and the turn are copied; the originals stay where they were.
    const tilted = { ...defaultPiece('hut', 300, 'h'), y: 300, angle: 25 } as Piece;
    const withHut = withPieces([tilted]);
    const copies = duplicatePieces(withHut, ['h'], { x: 500, y: 400 }, () => 'again');
    assert.equal(copies.draft.pieces[1]!.angle, 25, 'the turn is copied');
    assert.equal(withHut.pieces[0]!.x, 300, 'the original stays where it was');
  });

  test('a copied group exports as separate bodies and stays valid', () => {
    // A bird is needed for the stage to be playable; the copies are bodies, the bird a target.
    const pieces: Piece[] = [...blocks(), { ...defaultPiece('bird', 1300, 'bird'), y: 840 } as Piece];
    const result = duplicatePieces(withPieces(pieces), ['a', 'b'], { x: 700, y: 300 }, (i) => `copy-${i}`);
    const def = draftToLevelDef(result.draft);
    assert.equal(def.objects!.length, 4, 'every piece, original and copy, becomes a body');
    assert.equal(def.targets!.length, 1, 'the bird is copied once, as a target');
    assert.equal(validateDraft(result.draft).errors.length, 0, 'the copied stage is still valid');
  });

  test('a turned piece keeps its own frame for hit-testing, handles, and resizing', () => {
    const turned = { ...defaultPiece('block', 300, 'r'), y: 140, angle: 45 } as BlockPiece;
    // Turned 45°, the 30 x 130 bar is a diamond; its axis-aligned bounding box is bigger than the
    // painted bar, so a press must be read in the piece's own axes.
    const local = pieceLocalFootprint(turned);
    // The local frame is the piece's own box, un-rotated; the overlay rotates it when painting.
    assert.equal(local.right - local.left, 30, 'the painted box is the piece\'s own width');
    assert.equal(local.bottom - local.top, 130, 'and its own height');
    assert.equal(pieceAt(withPieces([turned]), { x: 300, y: 140 }, 1)?.id, 'r', 'a press inside the painted bar hits it');
    assert.equal(pieceAt(withPieces([turned]), { x: 355, y: 155 }, 1), null, 'a corner of the bounding box is not the piece');
    assert.equal(resizeHandles(turned).length, 4, "the four handles are drawn in the piece's own frame");
    // Its own right edge sits at world (310.6, 150.6); dragging out to (330, 170) measures along
    // the piece's axis, not the screen axes.
    assert.equal(Math.round(resizePiece(turned, 'right', { x: 310.6, y: 150.6 }).w), 30, 'pressing the own edge changes nothing');
    assert.equal(Math.round(resizePiece(turned, 'right', { x: 330, y: 170 }).w), 57, 'the drag is measured along the piece\'s axis');
  });
});
