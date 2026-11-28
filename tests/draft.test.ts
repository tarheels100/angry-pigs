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
  emptyDraft,
  movePiece,
  pieceAnchor,
  pieceAt,
  pieceFootprint,
  pieceSummary,
  validateDraft,
  withParam,
  type Piece,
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
