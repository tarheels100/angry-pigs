import type { LevelDef, LevelObject, LevelStatic, SceneryItem } from './index.ts';
import { validateLevel, WORLD_MAX } from './index.ts';
import { GROUND_TOP, GROUND_WIDTH, barrierWall, bird, bridge, hut, platform, stackUp, tower, type BlockMaterial } from './pieces.ts';
import { isPigTypeId } from '../game/pigs.ts';

/**
 * Level drafting model (M23). The editor in `src/ui/editor.ts` is DOM chrome; this module is
 * the data it manipulates, and it is the half that can be tested headlessly.
 *
 * A draft is a list of **pieces**, each one a call into `src/levels/pieces.ts` (level rule 11:
 * structures are built from the builders, not hand-placed coordinates). `draftToLevelDef` expands
 * a draft into a `LevelDef`, which the existing loader validates and compiles, so an edited stage
 * is the same kind of data a shipped stage is (docs/level-format.md).
 */

/** Materials a structural piece may use. Birds are always `feather`; props have none. */
export const MATERIAL_CHOICES: BlockMaterial[] = ['glass', 'wood', 'stone', 'metal'];
/** Bird silhouettes a theme knows how to paint (docs/theme-contract.md, D39). */
export const BIRD_VARIANTS = ['runner', 'worker', 'broody'] as const;

export type PieceKind =
  | 'block'
  | 'ball'
  | 'bird'
  | 'hut'
  | 'tower'
  | 'platform'
  | 'bridge'
  | 'wall'
  | 'stack'
  | 'prop'
  | 'static';

/** Palette order, left to right in the editor: structure first, then birds, then art. */
export const PIECE_KINDS: PieceKind[] = ['block', 'stack', 'hut', 'tower', 'platform', 'bridge', 'wall', 'ball', 'bird', 'prop', 'static'];

export const PIECE_LABELS: Record<PieceKind, string> = {
  block: 'block',
  stack: 'stack',
  hut: 'shelter',
  tower: 'tower',
  platform: 'beam + legs',
  bridge: 'bridge',
  wall: 'barrier wall',
  ball: 'ball',
  bird: 'bird',
  prop: 'scenery',
  static: 'platform (static)',
};

export interface PieceBase {
  /** Stable id within a draft; the editor selects and deletes by it. */
  id: string;
  kind: PieceKind;
  /** World x of the piece's anchor. */
  x: number;
  /**
   * World y of the piece's anchor. A piece is placed anywhere, not against the floor (M24):
   * for a block, ball, prop or static the anchor is its **centre**; for a structure or a bird it
   * is the **base line** the piece stands on. Omitted means the ground (`GROUND_TOP`).
   */
  y?: number;
  /** Rotation in degrees about the anchor, applied to the piece's expanded bodies. Only kinds
   * that produce `LevelObject`s can rotate — statics and scenery have no angle (docs/level-format.md).
   */
  angle?: number | undefined;
}

export interface BlockPiece extends PieceBase { kind: 'block'; material: BlockMaterial; w: number; h: number; }
export interface BallPiece extends PieceBase { kind: 'ball'; material: BlockMaterial; r: number; }
export interface BirdPiece extends PieceBase { kind: 'bird'; r: number; variant: string; facing: 'right' | 'left'; }
export interface HutPiece extends PieceBase { kind: 'hut'; width: number; height: number; columns: BlockMaterial; roof: BlockMaterial; screen: BlockMaterial; screenHeight: number; }
export interface TowerPiece extends PieceBase { kind: 'tower'; width: number; legs: number; legHeight: number; storeyColumns: number; storeyHeight: number; storeys: number; roof: BlockMaterial; }
export interface PlatformPiece extends PieceBase { kind: 'platform'; span: number; height: number; supports: number; material: BlockMaterial; beam: BlockMaterial; }
export interface BridgePiece extends PieceBase { kind: 'bridge'; span: number; height: number; piers: number; material: BlockMaterial; deck: BlockMaterial; }
export interface WallPiece extends PieceBase { kind: 'wall'; courseW: number; courseH: number; courses: number; columns: number; material: BlockMaterial; }
export interface StackPiece extends PieceBase { kind: 'stack'; material: BlockMaterial; w: number; h: number; count: number; }
export interface PropPiece extends PieceBase { kind: 'prop'; prop: string; w: number; h: number; y: number; }
export interface StaticPiece extends PieceBase { kind: 'static'; w: number; h: number; y: number; type: 'ground' | 'wall'; }

export type Piece =
  | BlockPiece | BallPiece | BirdPiece | HutPiece | TowerPiece | PlatformPiece
  | BridgePiece | WallPiece | StackPiece | PropPiece | StaticPiece;

export interface Draft {
  name: string;
  bounds: { width: number; height: number };
  cannon: { x: number; y: number; maxPull: number; powerScale: number; ammo: string[] };
  pieces: Piece[];
}

export interface DraftReport {
  /** Things that make the stage unloadable or unplayable. */
  errors: string[];
  /** Things that are allowed but usually a mistake (docs/level-format.md rules). */
  warnings: string[];
}

/** A footprint in world units, used for overlap checks and for hit-testing a click. */
export interface Footprint { left: number; right: number; top: number; bottom: number; }

/** Numeric/enum parameters the editor exposes per kind. `materials` fields cycle `MATERIAL_CHOICES`. */
export interface FieldSpec {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  /** A field whose values are a fixed vocabulary rather than a range. */
  choices?: string[];
  /** Hover text for the control; the editor shows it as a tooltip. */
  tip?: string;
}

/**
 * Size limits (M28, widened in M29). These are *authoring* limits, not physics limits: they exist
 * so a field cannot be stepped to zero or to something the renderer cannot paint. What bounds a
 * piece is the stage itself — the gameplay frame is 2200 x 900, while editor stages may declare
 * up to `WORLD_MAX` (12000 x 3000). Width and height limits are therefore much larger than the
 * normal camera frame; the loader still rejects body centres outside the declared stage bounds.
 */
const SIZE_MIN = 4;
/** Large authoring maxima: the stage can be much wider and taller than the normal camera frame. */
const BLOCK_MAX = 6000;
const STRUCTURE_MAX = 6000;
const SPAN_MAX = GROUND_WIDTH;
const ART_MAX = GROUND_WIDTH;
const STAGE_HEIGHT = WORLD_MAX.height;
/** Tallest thing that can stand on the ground and leave the frame's readable area. */
const VERTICAL_MAX = STAGE_HEIGHT - 60;

/** Height limits shared by every piece: inside the stage bounds, above the ground. */
const HEIGHT_MIN = 20;
const HEIGHT_MAX = STAGE_HEIGHT;

const Y_FIELD = (label: string, tip: string): FieldSpec => ({ key: 'y', label, min: HEIGHT_MIN, max: HEIGHT_MAX, step: 10, tip });
const ROTATE_FIELD: FieldSpec = {
  key: 'angle',
  label: 'rotate',
  min: -180,
  max: 180,
  step: 15,
  tip: 'turn the piece about its anchor, in degrees. Bodies arrive at this angle.',
};

export const PIECE_FIELDS: Record<PieceKind, FieldSpec[]> = {
  block: [
    { key: 'w', label: 'width', min: SIZE_MIN, max: BLOCK_MAX, step: 10, tip: 'full width of the rectangle, in world units' },
    { key: 'h', label: 'height', min: SIZE_MIN, max: STAGE_HEIGHT, step: 20, tip: 'full height of the rectangle, in world units' },
    Y_FIELD('centre height', 'height of the rectangle\'s centre above the world floor — drag it up to stack it'),
    { key: 'material', label: 'material', min: 0, max: 0, step: 1, choices: MATERIAL_CHOICES, tip: 'what it is made of: glass breaks easiest, metal last' },
    ROTATE_FIELD,
  ],
  stack: [
    { key: 'count', label: 'blocks', min: 1, max: 60, step: 1, tip: 'how many blocks are piled' },
    { key: 'w', label: 'width', min: SIZE_MIN, max: BLOCK_MAX, step: 10, tip: 'full width of each block' },
    { key: 'h', label: 'block height', min: SIZE_MIN, max: 1000, step: 20, tip: 'height of each block in the pile' },
    { key: 'material', label: 'material', min: 0, max: 0, step: 1, choices: MATERIAL_CHOICES, tip: 'what the pile is made of' },
    Y_FIELD('base height', 'the floor the pile stands on — lift it to hang a pile in the air'),
    ROTATE_FIELD,
  ],
  hut: [
    { key: 'width', label: 'inside width', min: 20, max: STRUCTURE_MAX, step: 20, tip: 'gap between the two support columns' },
    { key: 'height', label: 'leg height', min: 20, max: VERTICAL_MAX, step: 20, tip: 'how tall the support columns are' },
    { key: 'columns', label: 'legs', min: 0, max: 0, step: 1, choices: MATERIAL_CHOICES, tip: 'material of the support columns' },
    { key: 'roof', label: 'roof', min: 0, max: 0, step: 1, choices: MATERIAL_CHOICES, tip: 'material of the roof slab' },
    { key: 'screen', label: 'screen wall', min: 0, max: 0, step: 1, choices: MATERIAL_CHOICES, tip: 'material of the front wall facing the launcher' },
    { key: 'screenHeight', label: 'screen height', min: 10, max: VERTICAL_MAX, step: 20, tip: 'how tall the front wall is' },
    Y_FIELD('base height', 'the floor the shelter stands on'),
    ROTATE_FIELD,
  ],
  tower: [
    { key: 'width', label: 'width', min: 20, max: STRUCTURE_MAX, step: 20, tip: 'how wide the tower is' },
    { key: 'legs', label: 'legs', min: 1, max: 12, step: 1, tip: 'how many columns carry the storeys' },
    { key: 'legHeight', label: 'leg height', min: 20, max: VERTICAL_MAX, step: 20, tip: 'height of the leg columns under the first storey' },
    { key: 'storeys', label: 'storeys', min: 1, max: 40, step: 1, tip: 'how many glass storeys are stacked' },
    { key: 'storeyColumns', label: 'storey columns', min: 1, max: 12, step: 1, tip: 'how many blocks per storey' },
    { key: 'storeyHeight', label: 'storey height', min: 10, max: 1500, step: 20, tip: 'height of one storey' },
    { key: 'roof', label: 'roof', min: 0, max: 0, step: 1, choices: MATERIAL_CHOICES, tip: 'material of the roof slab' },
    Y_FIELD('base height', 'the floor the tower stands on'),
    ROTATE_FIELD,
  ],
  platform: [
    { key: 'span', label: 'span', min: 20, max: SPAN_MAX, step: 20, tip: 'width of the beam' },
    { key: 'height', label: 'leg height', min: 20, max: VERTICAL_MAX, step: 20, tip: 'how high the beam sits above the base' },
    { key: 'supports', label: 'supports', min: 1, max: 12, step: 1, tip: 'how many columns hold the beam' },
    { key: 'material', label: 'legs', min: 0, max: 0, step: 1, choices: MATERIAL_CHOICES, tip: 'material of the support columns' },
    { key: 'beam', label: 'beam', min: 0, max: 0, step: 1, choices: MATERIAL_CHOICES, tip: 'material of the beam that crushes' },
    Y_FIELD('base height', 'the floor the legs stand on'),
    ROTATE_FIELD,
  ],
  bridge: [
    { key: 'span', label: 'span', min: 40, max: SPAN_MAX, step: 40, tip: 'distance the deck covers' },
    { key: 'height', label: 'pier height', min: 20, max: VERTICAL_MAX, step: 20, tip: 'how high the deck sits above the base' },
    { key: 'piers', label: 'piers', min: 2, max: 12, step: 1, tip: 'how many piers hold the deck up' },
    { key: 'material', label: 'piers', min: 0, max: 0, step: 1, choices: MATERIAL_CHOICES, tip: 'material of the piers' },
    { key: 'deck', label: 'deck', min: 0, max: 0, step: 1, choices: MATERIAL_CHOICES, tip: 'material of the deck' },
    Y_FIELD('base height', 'the floor the piers stand on'),
    ROTATE_FIELD,
  ],
  wall: [
    { key: 'courseW', label: 'course width', min: SIZE_MIN, max: 1500, step: 10, tip: 'width of one brick course' },
    { key: 'courseH', label: 'course height', min: SIZE_MIN, max: 1500, step: 10, tip: 'height of one brick course' },
    { key: 'courses', label: 'courses', min: 1, max: 60, step: 1, tip: 'how many courses tall the wall is' },
    { key: 'columns', label: 'columns', min: 1, max: 24, step: 1, tip: 'how many bricks wide the wall is' },
    { key: 'material', label: 'material', min: 0, max: 0, step: 1, choices: MATERIAL_CHOICES, tip: 'what the wall is built from' },
    Y_FIELD('base height', 'the floor the wall stands on'),
    ROTATE_FIELD,
  ],
  ball: [
    { key: 'r', label: 'radius', min: 3, max: 1000, step: 4, tip: 'radius of the ball' },
    Y_FIELD('centre height', 'height of the ball\'s centre above the world floor'),
    { key: 'material', label: 'material', min: 0, max: 0, step: 1, choices: MATERIAL_CHOICES, tip: 'what the ball is made of' },
  ],
  bird: [
    { key: 'r', label: 'radius', min: 4, max: 1000, step: 2, tip: 'size of the bird' },
    { key: 'variant', label: 'silhouette', min: 0, max: 0, step: 1, choices: [...BIRD_VARIANTS], tip: 'the shape the theme paints (art only, never physics)' },
    { key: 'facing', label: 'facing', min: 0, max: 0, step: 1, choices: ['right', 'left'], tip: 'which way the bird looks' },
    Y_FIELD('perch height', 'the surface the bird sits on — lift it onto a beam'),
  ],
  prop: [
    { key: 'prop', label: 'kind', min: 0, max: 0, step: 1, choices: ['tree', 'ridge', 'plinth'], tip: 'which backdrop art to paint; scenery never carries the level' },
    { key: 'w', label: 'width', min: 10, max: ART_MAX, step: 20, tip: 'width of the art' },
    { key: 'h', label: 'height', min: 10, max: STAGE_HEIGHT, step: 20, tip: 'height of the art' },
    Y_FIELD('centre height', 'height of the art\'s centre above the world floor'),
  ],
  static: [
    { key: 'w', label: 'width', min: 20, max: SPAN_MAX, step: 40, tip: 'width of the immovable slab' },
    { key: 'h', label: 'height', min: SIZE_MIN, max: STAGE_HEIGHT, step: 10, tip: 'thickness of the slab' },
    Y_FIELD('centre height', 'height of the slab\'s centre: a wall floats, a floor catches falling bodies'),
    { key: 'type', label: 'type', min: 0, max: 0, step: 1, choices: ['ground', 'wall'], tip: 'ground is the floor bodies land on; wall is a fixed barrier' },
  ],
};

/** Sensible starting parameters per kind, tuned to the shipped stages. `y` is the anchor the
 * piece is placed at — the pressed point in the editor, the ground when it is omitted. */
export function defaultPiece(kind: PieceKind, x: number, id: string, y?: number): Piece {
  const anchor = y ?? GROUND_TOP;
  switch (kind) {
    // A centre piece pressed on empty stage defaults to resting on the ground, so a piece placed
    // without a height still sits where shipped stages sit.
    case 'block': return { id, kind, x, y: y ?? GROUND_TOP - 65, material: 'glass', w: 30, h: 130 };
    case 'stack': return { id, kind, x, y: anchor, material: 'wood', w: 40, h: 90, count: 3 };
    case 'hut': return { id, kind, x, y: anchor, width: 150, height: 200, columns: 'wood', roof: 'glass', screen: 'wood', screenHeight: 240 };
    case 'tower': return { id, kind, x, y: anchor, width: 120, legs: 2, legHeight: 200, storeys: 1, storeyColumns: 2, storeyHeight: 150, roof: 'glass' };
    case 'platform': return { id, kind, x, y: anchor, span: 180, height: 150, supports: 2, material: 'wood', beam: 'glass' };
    case 'bridge': return { id, kind, x, y: anchor, span: 400, height: 200, piers: 3, material: 'wood', deck: 'glass' };
    case 'wall': return { id, kind, x, y: anchor, courseW: 80, courseH: 90, courses: 3, columns: 1, material: 'stone' };
    case 'ball': return { id, kind, x, y: y ?? GROUND_TOP - 20, material: 'wood', r: 20 };
    case 'bird': return { id, kind, x, y: anchor, r: 20, variant: 'worker', facing: 'right' };
    case 'prop': return { id, kind, x, prop: 'tree', w: 110, h: 520, y: y ?? GROUND_TOP - 260 };
    case 'static': return { id, kind, x, w: 300, h: 30, y: y ?? GROUND_TOP - 15, type: 'ground' };
  }
}

/** The anchor a piece rests on and rotates about. */
export function pieceAnchor(piece: Piece): { x: number; y: number } {
  const y = piece.y ?? GROUND_TOP;
  return { x: piece.x, y };
}

/**
 * Clamp a world point into the stage bounds so a dragged piece stays loadable. The loader checks
 * body centres against `bounds`, so an anchor outside them is an error rather than a warning.
 */
export function clampToDraft(draft: Draft, point: { x: number; y: number }): { x: number; y: number } {
  return {
    x: Math.min(draft.bounds.width, Math.max(0, point.x)),
    y: Math.min(draft.bounds.height, Math.max(HEIGHT_MIN, point.y)),
  };
}

/**
 * Move a piece's anchor. Structures and birds carry their base line, so the whole piece travels;
 * blocks, balls, props and statics carry their centre.
 */
export function movePiece(piece: Piece, point: { x: number; y: number }): Piece {
  const anchor = pieceAnchor(piece);
  const dx = point.x - anchor.x;
  const dy = point.y - anchor.y;
  const next = { ...piece, x: piece.x + dx } as Piece;
  if (piece.kind === 'prop' || piece.kind === 'static') {
    next.y = (piece as PropPiece | StaticPiece).y + dy;
  } else {
    next.y = anchor.y + dy;
  }
  return next;
}

export const STAGE_BOUNDS_MIN = { width: 2200, height: 900 };

export function emptyDraft(name = 'custom-stage'): Draft {
  return {
    name,
    bounds: { ...STAGE_BOUNDS_MIN },
    // The launcher sits on a plinth at y 700 in every shipped stage (level rule 10).
    cannon: { x: 120, y: 700, maxPull: 90, powerScale: 0.3, ammo: ['basic', 'basic', 'basic'] },
    pieces: [
      { id: 'ground', kind: 'static', x: 1100, w: GROUND_WIDTH, h: 40, y: 860, type: 'ground' },
      { id: 'plinth', kind: 'prop', x: 120, prop: 'plinth', w: 150, h: 84, y: 798 },
    ],
  };
}

/**
 * Resize a draft's stage bounds while preserving the authored composition.
 *
 * The stage's top-left corner stays at world (0, 0). Expanding height therefore moves the
 * ground, launcher, and every piece down by the same amount, keeping the floor's 60-unit bottom
 * margin and all relative positions intact. Expanding width leaves content in place and recentres
 * the ground shelf under the wider stage.
 */
export function resizeDraftBounds(draft: Draft, width: number, height: number): Draft {
  const nextWidth = Math.round(Math.min(WORLD_MAX.width, Math.max(STAGE_BOUNDS_MIN.width, width)));
  const nextHeight = Math.round(Math.min(WORLD_MAX.height, Math.max(STAGE_BOUNDS_MIN.height, height)));
  const dy = nextHeight - draft.bounds.height;
  const pieces = draft.pieces.map((piece) => {
    const anchor = pieceAnchor(piece);
    const moved = movePiece(piece, { x: anchor.x, y: anchor.y + dy });
    if (piece.kind === 'static' && piece.type === 'ground') {
      return { ...moved, x: nextWidth / 2, w: GROUND_WIDTH } as Piece;
    }
    return moved;
  });
  return {
    ...draft,
    bounds: { width: nextWidth, height: nextHeight },
    cannon: { ...draft.cannon, y: draft.cannon.y + dy },
    pieces,
  };
}

/** Read one numeric or vocabulary parameter of a piece. The editor drives fields generically.
 * Optional fields read as their default: an omitted `y` is the ground, an omitted `angle` is 0°. */
export function pieceParam(piece: Piece, key: string): number | string {
  const value = (piece as unknown as Record<string, unknown>)[key];
  if (value === undefined && key === 'y') return pieceAnchor(piece).y;
  if (value === undefined && key === 'angle') return 0;
  if (typeof value === 'number') return value;
  if (typeof value === 'string') return value;
  throw new Error(`piece "${piece.kind}" has no parameter "${key}"`);
}

/** Write one parameter. Returns a new piece; drafts are replaced rather than mutated in place. */
export function withParam(piece: Piece, key: string, value: number | string): Piece {
  const next = { ...(piece as unknown as Record<string, unknown>), [key]: value } as unknown as Piece;
  // Scenery is drawn from its own height, so re-seating it only applies when the height changes;
  // an explicit `y` edit is the author's choice and is left alone (M24 free placement).
  if (next.kind === 'prop' && key === 'h') next.y = GROUND_TOP - next.h / 2;
  return next;
}

/**
 * Put the bodies a piece produced at its anchor. A `base` piece (a structure, a bird) is lifted by
 * the anchor's height above the ground, because builders author from `GROUND_TOP` upward; a `centre`
 * piece (a block, a ball) is already authored at the anchor. Then both rotate about the anchor, so
 * a rotated shelter turns as a whole rather than falling apart (docs/level-format.md).
 */
function placeBodies(objects: LevelObject[], piece: Piece, mode: 'base' | 'centre'): LevelObject[] {
  const anchor = pieceAnchor(piece);
  const lift = mode === 'base' ? anchor.y - GROUND_TOP : 0;
  const degrees = piece.angle ?? 0;
  if (lift === 0 && degrees === 0) return objects;
  const rad = (degrees * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return objects.map((o) => {
    const y = o.y + lift;
    const dx = o.x - anchor.x;
    const dy = y - anchor.y;
    return {
      ...o,
      x: anchor.x + dx * cos - dy * sin,
      y: anchor.y + dx * sin + dy * cos,
      angle: (o.angle ?? 0) + degrees,
    };
  });
}

/** Expand one piece into the level data the loader consumes. */
export function expandPiece(piece: Piece): { objects: LevelObject[]; targets: LevelObject[]; scenery: SceneryItem[]; statics: LevelStatic[] } {
  const base = pieceAnchor(piece).y;
  switch (piece.kind) {
    case 'block':
      return {
        objects: placeBodies([{ type: 'block', material: piece.material, x: piece.x, y: base, w: piece.w, h: piece.h }], piece, 'centre'),
        targets: [], scenery: [], statics: [],
      };
    case 'stack':
      return {
        objects: placeBodies(stackUp(piece.x, Array.from({ length: piece.count }, () => ({ material: piece.material, w: piece.w, h: piece.h }))).blocks, piece, 'base'),
        targets: [], scenery: [], statics: [],
      };
    case 'hut':
      return {
        objects: placeBodies(hut(piece.x, {
          width: piece.width, height: piece.height, columns: piece.columns, roof: piece.roof, screen: piece.screen, screenHeight: piece.screenHeight,
        }), piece, 'base'),
        targets: [], scenery: [], statics: [],
      };
    case 'tower':
      return {
        objects: placeBodies(tower(piece.x, {
          width: piece.width,
          legs: piece.legs,
          legHeight: piece.legHeight,
          roof: piece.roof,
          storeys: Array.from({ length: piece.storeys }, () => ({ material: 'glass' as BlockMaterial, columns: piece.storeyColumns, height: piece.storeyHeight })),
        }), piece, 'base'),
        targets: [], scenery: [], statics: [],
      };
    case 'platform':
      return { objects: placeBodies(platform(piece.x, { span: piece.span, height: piece.height, supports: piece.supports, material: piece.material, beam: piece.beam }), piece, 'base'), targets: [], scenery: [], statics: [] };
    case 'bridge':
      return { objects: placeBodies(bridge(piece.x - piece.span / 2, piece.x + piece.span / 2, { height: piece.height, piers: piece.piers, material: piece.material, deck: piece.deck }), piece, 'base'), targets: [], scenery: [], statics: [] };
    case 'wall':
      return { objects: placeBodies(barrierWall(piece.x, { courseW: piece.courseW, courseH: piece.courseH, courses: piece.courses, columns: piece.columns, material: piece.material }), piece, 'base'), targets: [], scenery: [], statics: [] };
    case 'ball':
      return { objects: placeBodies([{ type: 'ball', material: piece.material, x: piece.x, y: base, r: piece.r }], piece, 'centre'), targets: [], scenery: [], statics: [] };
    case 'bird':
      // A bird sits on its anchor surface, so a perch lifted onto a beam imports and exports the same way.
      return { objects: [], targets: placeBodies([bird(piece.x, piece.r, GROUND_TOP, piece.variant, piece.facing)], piece, 'base'), scenery: [], statics: [] };
    case 'prop':
      return { objects: [], targets: [], scenery: [{ kind: piece.prop, x: piece.x, y: piece.y, w: piece.w, h: piece.h }], statics: [] };
    case 'static':
      return { objects: [], targets: [], scenery: [], statics: [{ type: piece.type, x: piece.x, y: piece.y, w: piece.w, h: piece.h }] };
  }
}

export function draftToLevelDef(draft: Draft): LevelDef {
  const objects: LevelObject[] = [];
  const targets: LevelObject[] = [];
  const scenery: SceneryItem[] = [];
  const statics: LevelStatic[] = [];
  for (const piece of draft.pieces) {
    const expanded = expandPiece(piece);
    objects.push(...expanded.objects);
    targets.push(...expanded.targets);
    scenery.push(...expanded.scenery);
    statics.push(...expanded.statics);
  }
  // Ground and the launcher's plinth are stage foundations, not authored pieces. Keeping them
  // implicit means Clear can empty the piece list while the stage still has a floor to build on.
  if (!statics.some((s) => s.type === 'ground')) {
    statics.push({ type: 'ground', x: draft.bounds.width / 2, y: draft.bounds.height - 40, w: GROUND_WIDTH, h: 40 });
  }
  if (!scenery.some((s) => s.kind === 'plinth')) {
    scenery.push({ kind: 'plinth', x: draft.cannon.x, y: draft.cannon.y + 98, w: 150, h: 84 });
  }
  return {
    name: draft.name,
    bounds: { ...draft.bounds },
    cannon: { x: draft.cannon.x, y: draft.cannon.y, maxPull: draft.cannon.maxPull, powerScale: draft.cannon.powerScale, ammo: [...draft.cannon.ammo] },
    statics,
    objects,
    targets,
    scenery,
  };
}

/** Axis-aligned bounds of a piece's expanded bodies (rotation included), or of the prop/static itself. */
export function pieceFootprint(piece: Piece): Footprint {
  if (piece.kind === 'prop' || piece.kind === 'static') {
    return { left: piece.x - piece.w / 2, right: piece.x + piece.w / 2, top: piece.y - piece.h / 2, bottom: piece.y + piece.h / 2 };
  }
  if (piece.kind === 'bird') {
    const perch = pieceAnchor(piece).y;
    return { left: piece.x - piece.r, right: piece.x + piece.r, top: perch - piece.r * 2, bottom: perch };
  }
  const anchor = pieceAnchor(piece);
  const rad = ((piece.angle ?? 0) * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  for (const o of expandPiece(piece).objects) {
    const hw = (o.w ?? (o.r ?? 0) * 2) / 2;
    const hh = (o.h ?? (o.r ?? 0) * 2) / 2;
    // A rotated box's axis-aligned bounds: its half-extents projected on each axis.
    const ex = hw * cos + hh * sin;
    const ey = hw * sin + hh * cos;
    left = Math.min(left, o.x - ex);
    right = Math.max(right, o.x + ex);
    top = Math.min(top, o.y - ey);
    bottom = Math.max(bottom, o.y + ey);
  }
  if (!Number.isFinite(left)) return { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y };
  return { left, right, top, bottom };
}

/** A short one-line description for the piece list. */
export function pieceSummary(piece: Piece): string {
  const anchor = pieceAnchor(piece);
  const where = `${Math.round(anchor.x)}·${Math.round(anchor.y)}`;
  const turned = piece.angle ? ` ${piece.angle}°` : '';
  switch (piece.kind) {
    case 'block': return `${piece.material} rectangle ${piece.w}x${piece.h} at ${where}${turned}`;
    case 'stack': return `${piece.count}x ${piece.material} ${piece.w}x${piece.h} at ${where}${turned}`;
    case 'hut': return `shelter ${piece.width}x${piece.height}, ${piece.columns} legs, ${piece.roof} roof at ${where}${turned}`;
    case 'tower': return `tower ${piece.width} wide, ${piece.storeys} storey(s) at ${where}${turned}`;
    case 'platform': return `beam on ${piece.supports} legs, span ${piece.span} at ${where}${turned}`;
    case 'bridge': return `bridge span ${piece.span}, ${piece.piers} piers at ${where}${turned}`;
    case 'wall': return `${piece.material} wall ${piece.columns}x${piece.courses} courses at ${where}${turned}`;
    case 'ball': return `${piece.material} ball r${piece.r} at ${where}`;
    case 'bird': return `${piece.variant} bird (${piece.facing}) at ${where}`;
    case 'prop': return `${piece.prop} prop ${piece.w}x${piece.h} at ${where}`;
    case 'static': return `${piece.type} ${piece.w}x${piece.h} at ${where}`;
  }
}

/**
 * Validate a draft. The loader's own rules run first (name, bounds, ammo, targets), then the
 * authoring rules the editor can see without simulating: overlapping structures, scenery over the
 * playfield, and a launcher with no plinth. Solvability is *not* checked here — that is the
 * probes' job (docs/level-format.md rule 12, docs/adr.md D38).
 */
export function validateDraft(draft: Draft): DraftReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (draft.pieces.filter((p) => p.kind === 'bird').length === 0) errors.push('add at least one bird — a stage with no target cannot be won');
  for (const id of draft.cannon.ammo) {
    if (!isPigTypeId(id)) errors.push(`ammo "${id}" is not a pig type (basic, heavy, bomb, cluster)`);
  }
  if (draft.cannon.ammo.length === 0) errors.push('the launcher needs at least one pig');

  let def: LevelDef;
  try {
    def = draftToLevelDef(draft);
    validateLevel(def, { allowNoTargets: true });
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
    return { errors, warnings };
  }

  // Two structures occupying the same space arrive already interpenetrating, which is how
  // stage 02 once ended up with pigs inside a wall (docs/adr.md D37).
  const structural = draft.pieces.filter((p) => p.kind !== 'bird' && p.kind !== 'prop' && p.kind !== 'static');
  for (let i = 0; i < structural.length; i++) {
    for (let j = i + 1; j < structural.length; j++) {
      const a = pieceFootprint(structural[i]!);
      const b = pieceFootprint(structural[j]!);
      const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (overlapX > 2 && overlapY > 2) {
        warnings.push(
          `${structural[i]!.kind} at ${Math.round(structural[i]!.x)}·${Math.round(pieceAnchor(structural[i]!).y)}` +
            ` overlaps ${structural[j]!.kind} at ${Math.round(structural[j]!.x)}·${Math.round(pieceAnchor(structural[j]!).y)}` +
            ' — bodies arrive interpenetrating, so nudge one apart',
        );
      }
    }
  }

  // Rule 7: scenery must not sit over the band a projectile travels through.
  for (const prop of draft.pieces.filter((p) => p.kind === 'prop')) {
    if (prop.prop === 'plinth') continue; // the plinth is allowed under the launcher
    const fp = pieceFootprint(prop);
    for (const other of structural) {
      const ofp = pieceFootprint(other);
      if (Math.min(fp.right, ofp.right) - Math.max(fp.left, ofp.left) > 2 && Math.min(fp.bottom, ofp.bottom) - Math.max(fp.top, ofp.top) > 2) {
        warnings.push(`${prop.prop} prop at ${Math.round(prop.x)} overlaps ${other.kind} at ${Math.round(other.x)} — scenery never carries the level`);
      }
    }
  }

  if (draft.pieces.length > 0) {
    if (!draft.pieces.some((p) => p.kind === 'prop' && p.prop === 'plinth')) {
      warnings.push('no plinth prop under the launcher — the carriage will read as floating');
    }
    if (!draft.pieces.some((p) => p.kind === 'static' && p.type === 'ground')) {
      warnings.push('no ground static — bodies will fall out of the world');
    }
  }
  return { errors, warnings };
}

/** The draft as level JSON, ready to paste into `src/levels/lXX.ts`. */
export function draftToJson(draft: Draft): string {
  return JSON.stringify(draftToLevelDef(draft), null, 2);
}

/**
 * Read a `LevelDef` back into a draft. Builder pieces cannot be recovered from expanded
 * objects, so an imported stage becomes its literal objects, balls and props — editable, and
 * still expandable to the same level data (docs/level-format.md).
 */
export function draftFromDef(def: LevelDef): Draft {
  const pieces: Piece[] = [];
  let n = 0;
  for (const s of def.statics ?? []) {
    pieces.push({ id: `import-static-${n++}`, kind: 'static', x: s.x, w: s.w, h: s.h, y: s.y, type: s.type });
  }
  for (const o of def.objects ?? []) {
    if (o.target) {
      const variant = (o.variant ?? 'worker').replace('-flipped', '');
      pieces.push({
        id: `import-bird-${n++}`, kind: 'bird', x: o.x, y: o.y + (o.r ?? 20), r: o.r ?? 20,
        variant: (BIRD_VARIANTS as readonly string[]).includes(variant) ? variant : 'worker',
        facing: (o.variant ?? '').endsWith('-flipped') ? 'left' : 'right',
      });
    } else if (o.type === 'ball') {
      pieces.push({ id: `import-ball-${n++}`, kind: 'ball', x: o.x, material: o.material as BlockMaterial, r: o.r ?? 20, y: o.y, angle: o.angle });
    } else {
      // A block keeps its own centre height and angle: an elevated or tilted roof imports as a
      // block at that height and angle, so re-exporting a shipped stage reproduces it.
      pieces.push({ id: `import-block-${n++}`, kind: 'block', x: o.x, y: o.y, material: o.material as BlockMaterial, w: o.w ?? 40, h: o.h ?? 40, angle: o.angle });
    }
  }
  for (const s of def.targets ?? []) {
    const variant = (s.variant ?? 'worker').replace('-flipped', '');
    pieces.push({
      id: `import-target-${n++}`, kind: 'bird', x: s.x, y: s.y + (s.r ?? 20), r: s.r ?? 20,
      variant: (BIRD_VARIANTS as readonly string[]).includes(variant) ? variant : 'worker',
      facing: (s.variant ?? '').endsWith('-flipped') ? 'left' : 'right',
    });
  }
  for (const s of def.scenery ?? []) {
    pieces.push({ id: `import-prop-${n++}`, kind: 'prop', x: s.x, prop: s.kind, w: s.w ?? (s.r ?? 16) * 2, h: s.h ?? (s.r ?? 16) * 2, y: s.y });
  }
  return {
    name: def.name,
    bounds: { ...def.bounds },
    cannon: { ...def.cannon, ammo: [...def.cannon.ammo] },
    pieces,
  };
}

export function draftFromJson(json: string): Draft {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('level JSON: could not be parsed');
  }
  if (typeof parsed !== 'object' || parsed === null) throw new Error('level JSON: expected an object');
  const def = parsed as LevelDef;
  if (!def.name) throw new Error('level "name": required');
  if (!def.cannon) throw new Error('level "cannon": required');
  return draftFromDef(def);
}

/**
 * Hit-test a world point against the draft's pieces, topmost (last placed) first.
 * The test uses the piece's **own** frame, so a tilted bar is pressed where it is drawn; the
 * axis-aligned bounding box of a rotated shape is not a hitbox (M27).
 */
/**
 * Hit test, in the piece's own frame. `slack` widens the shape: a press a hair outside the edge
 * still counts (screen rounding), and resize mode widens it by the handle reach so pressing the
 * outer half of a painted handle grabs it (M27). The last piece placed wins, because it is drawn
 * on top.
 */
export function pieceAt(draft: Draft, point: { x: number; y: number }, slack = 1): Piece | null {
  for (const piece of [...draft.pieces].reverse()) {
    const fp = pieceLocalFootprint(piece);
    const local = pieceLocalPoint(piece, point);
    if (local.x >= fp.left - slack && local.x <= fp.right + slack && local.y >= fp.top - slack && local.y <= fp.bottom + slack) return piece;
  }
  return null;
}

/**
 * Resize by dragging an edge (M26). The editor's resize mode grabs the nearest edge of a piece's
 * footprint and drags it; the size field that edge controls changes.
 */
export type ResizeEdge = 'left' | 'right' | 'top' | 'bottom';

/** Kinds whose anchor is their centre, so resizing keeps the opposite edge where it was. */
const CENTRE_KINDS: PieceKind[] = ['block', 'ball', 'prop', 'static'];

/** Which size field an edge drag changes, per kind. `null` means there is nothing to drag. */
const RESIZE_FIELDS: Record<PieceKind, { x: string | null; y: string | null }> = {
  block: { x: 'w', y: 'h' },
  ball: { x: 'r', y: 'r' },
  bird: { x: 'r', y: 'r' },
  stack: { x: 'w', y: 'h' },
  hut: { x: 'width', y: 'height' },
  tower: { x: 'width', y: 'legHeight' },
  platform: { x: 'span', y: 'height' },
  bridge: { x: 'span', y: 'height' },
  wall: { x: 'courseW', y: 'courseH' },
  prop: { x: 'w', y: 'h' },
  static: { x: 'w', y: 'h' },
};

/**
 * Which size field an edge drag changes, per kind. `null` means there is nothing to drag.
 * A rotated piece is *not* refused (M27): the drag is read in the piece's own frame, so its
 * "left edge" is the piece's own edge rather than the axis-aligned projection of a tilted shape.
 */
export function resizeFieldFor(piece: Piece, edge: ResizeEdge): string | null {
  const key = edge === 'left' || edge === 'right' ? RESIZE_FIELDS[piece.kind].x : RESIZE_FIELDS[piece.kind].y;
  return key ?? null;
}

/** Turn a world point into the piece's own frame: un-rotated about the anchor (M27). */
export function pieceLocalPoint(piece: Piece, point: { x: number; y: number }): { x: number; y: number } {
  const degrees = piece.angle ?? 0;
  if (!degrees) return point;
  const anchor = pieceAnchor(piece);
  const rad = (degrees * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = point.x - anchor.x;
  const dy = point.y - anchor.y;
  // Rotate by -angle, which undoes the turn `placeBodies` applied to the piece's bodies.
  return { x: anchor.x + dx * cos + dy * sin, y: anchor.y - dx * sin + dy * cos };
}

/** The piece's bounds in its own frame — its shape at 0°, before the turn about the anchor. */
export function pieceLocalFootprint(piece: Piece): Footprint {
  return pieceFootprint({ ...(piece as unknown as Record<string, unknown>), angle: 0 } as unknown as Piece);
}

/** Rotate a local point back into world space, about the piece's anchor. */
function pieceWorldPoint(piece: Piece, local: { x: number; y: number }): { x: number; y: number } {
  const degrees = piece.angle ?? 0;
  if (!degrees) return local;
  const anchor = pieceAnchor(piece);
  const rad = (degrees * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = local.x - anchor.x;
  const dy = local.y - anchor.y;
  return { x: anchor.x + dx * cos - dy * sin, y: anchor.y + dx * sin + dy * cos };
}

/**
 * The nearest **own** edge within reach of the press, or null. The press is read in the piece's
 * own frame, so a tilted bar's edges are the lines you can actually see and drag (M27).
 * Reach shrinks for a small piece, so pressing the middle of a narrow block selects it instead of
 * grabbing an edge 15 units away.
 */
export function grabEdge(piece: Piece, point: { x: number; y: number }, slop = 18): ResizeEdge | null {
  const fp = pieceLocalFootprint(piece);
  const local = pieceLocalPoint(piece, point);
  const reach = Math.max(6, Math.min(slop, 0.35 * Math.min(fp.right - fp.left, fp.bottom - fp.top)));
  const edges: Array<[ResizeEdge, number]> = [
    ['left', Math.abs(local.x - fp.left)],
    ['right', Math.abs(local.x - fp.right)],
    ['top', Math.abs(local.y - fp.top)],
    ['bottom', Math.abs(local.y - fp.bottom)],
  ];
  let best: ResizeEdge | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const [edge, distance] of edges) {
    if (distance <= reach) {
      bestDistance = distance;
      best = edge;
    }
  }
  return best;
}

/** Where the four resize handles sit in world space: the midpoints of the piece's own edges.
 * The editor paints these in resize mode so a drag target is visible, not guessed (M27). */
export function resizeHandles(piece: Piece): Array<{ x: number; y: number; edge: ResizeEdge }> {
  const fp = pieceLocalFootprint(piece);
  const middleY = (fp.top + fp.bottom) / 2;
  const middleX = (fp.left + fp.right) / 2;
  const corners: Array<[ResizeEdge, number, number]> = [
    ['left', fp.left, middleY],
    ['right', fp.right, middleY],
    ['top', middleX, fp.top],
    ['bottom', middleX, fp.bottom],
  ];
  return corners.map(([edge, x, y]) => ({ ...pieceWorldPoint(piece, { x, y }), edge }));
}

/**
 * Resize a piece by dragging `edge` to `point`, clamped to the field's own min/max.
 * The pointer is read in the piece's own frame (M27), so a turned piece grows along its own
 * axes: the opposite edge stays where it was *in the piece*, and the anchor shift is rotated
 * back into world space. A centre piece (block, ball, prop, static) keeps the opposite edge
 * fixed, so its anchor moves; a structure grows by how far the edge is dragged and its base
 * line stays put; a bird or ball takes the drag distance as its radius.
 */
export function resizePiece<T extends Piece>(piece: T, edge: ResizeEdge, point: { x: number; y: number }): T {
  const key = resizeFieldFor(piece, edge);
  if (!key) return piece;
  const field = PIECE_FIELDS[piece.kind].find((f) => f.key === key);
  if (!field) return piece;
  const clamp = (value: number): number => Math.min(field.max, Math.max(field.min, value));
  const fp = pieceLocalFootprint(piece);
  const anchor = pieceAnchor(piece);
  const local = pieceLocalPoint(piece, point);
  const horizontal = edge === 'left' || edge === 'right';
  const write = (patch: Record<string, unknown>, localAnchor?: { x: number; y: number }): T => {
    const next = { ...(piece as unknown as Record<string, unknown>), ...patch } as unknown as T;
    if (localAnchor) {
      const world = pieceWorldPoint(piece, localAnchor);
      (next as unknown as Record<string, unknown>).x = world.x;
      (next as unknown as Record<string, unknown>).y = world.y;
    }
    return next;
  };

  if (piece.kind === 'ball' || piece.kind === 'bird') {
    const radius = clamp(horizontal ? Math.abs(local.x - anchor.x) : Math.abs(local.y - anchor.y));
    return write({ r: radius });
  }
  if (CENTRE_KINDS.includes(piece.kind)) {
    // Absolute sizing: the dragged edge lands on the pointer, the opposite edge does not move.
    if (edge === 'right') {
      const w = clamp(local.x - fp.left);
      return write({ [key]: w }, { x: fp.left + w / 2, y: anchor.y });
    }
    if (edge === 'left') {
      const w = clamp(fp.right - local.x);
      return write({ [key]: w }, { x: fp.right - w / 2, y: anchor.y });
    }
    if (edge === 'top') {
      const h = clamp(fp.bottom - local.y);
      return write({ [key]: h }, { x: anchor.x, y: fp.bottom - h / 2 });
    }
    const h = clamp(local.y - fp.top);
    return write({ [key]: h }, { x: anchor.x, y: fp.top + h / 2 });
  }
  // Structures: grow by the drag distance. The local footprint is the shape's extent, the field is
  // the builder's parameter, so a course width or a leg height takes exactly how far the edge
  // moved — measured along the piece's own axes, which is what a turned structure shows.
  const delta = edge === 'right' ? local.x - fp.right
    : edge === 'left' ? fp.left - local.x
    : edge === 'top' ? fp.top - local.y
    : local.y - fp.bottom;
  const current = pieceParam(piece, key);
  const base = typeof current === 'number' ? current : 0;
  return write({ [key]: clamp(base + delta) });
}

/**
 * The signed amount an edge drag changes the field that edge controls, measured in the piece's own
 * frame. Same measure `resizePiece` uses, factored out so a multi-selection resize can apply *one*
 * amount to every selected piece (M28): pull an edge 30 units and each selected piece gains 30 on
 * that axis, clamped by its own field limits.
 */
export function edgeDelta(piece: Piece, edge: ResizeEdge, point: { x: number; y: number }): number {
  const key = resizeFieldFor(piece, edge);
  if (!key) return 0;
  const current = pieceParam(piece, key);
  const base = typeof current === 'number' ? current : 0;
  const fp = pieceLocalFootprint(piece);
  const anchor = pieceAnchor(piece);
  const local = pieceLocalPoint(piece, point);
  const horizontal = edge === 'left' || edge === 'right';
  if (piece.kind === 'ball' || piece.kind === 'bird') {
    return Math.abs(horizontal ? local.x - anchor.x : local.y - anchor.y) - base;
  }
  if (CENTRE_KINDS.includes(piece.kind)) {
    // Absolute sizing: the dragged edge lands on the pointer, so the change is new size minus old.
    const size = edge === 'right' ? local.x - fp.left
      : edge === 'left' ? fp.right - local.x
      : edge === 'top' ? fp.bottom - local.y
      : local.y - fp.top;
    return size - base;
  }
  // Structures: the field is the builder's parameter, so it takes exactly how far the edge moved.
  return edge === 'right' ? local.x - fp.right
    : edge === 'left' ? fp.left - local.x
    : edge === 'top' ? fp.top - local.y
    : local.y - fp.bottom;
}

/**
 * Add a signed amount to a size field, clamped to that field's own limits. The anchor stays where
 * it is, so the piece grows about its anchor. This is the per-piece half of a multi-selection
 * resize; the piece you actually dragged keeps `resizePiece`'s opposite-edge behaviour.
 */
export function resizeByDelta(piece: Piece, key: string, delta: number): Piece {
  if (delta === 0) return piece;
  const field = PIECE_FIELDS[piece.kind].find((f) => f.key === key);
  if (!field) return piece;
  const current = pieceParam(piece, key);
  if (typeof current !== 'number') return piece;
  const value = Math.min(field.max, Math.max(field.min, current + delta));
  if (value === current) return piece;
  return withParam(piece, key, value);
}

/**
 * Move every listed piece by the same world delta, each clamped inside the stage. A selection moves
 * as one block: structures carry their base line, centre pieces carry their centre (M28).
 */
export function translatePieces(draft: Draft, ids: string[], delta: { x: number; y: number }): Draft {
  if (delta.x === 0 && delta.y === 0) return draft;
  const wanted = new Set(ids);
  return {
    ...draft,
    pieces: draft.pieces.map((piece) => {
      if (!wanted.has(piece.id)) return piece;
      const anchor = pieceAnchor(piece);
      return movePiece(piece, clampToDraft(draft, { x: anchor.x + delta.x, y: anchor.y + delta.y }));
    }),
  };
}

/**
 * Copy the listed pieces so the group's average anchor lands on `point`, keeping each piece's offset
 * from that average. Copies get fresh ids from `idFor`, and the caller selects them (M28 duplicate).
 */
export function duplicatePieces(
  draft: Draft,
  ids: string[],
  point: { x: number; y: number },
  idFor: (index: number) => string,
): { draft: Draft; ids: string[] } {
  const originals = ids.map((id) => draft.pieces.find((p) => p.id === id)).filter((p): p is Piece => p !== undefined);
  if (originals.length === 0) return { draft, ids: [] };
  const meanX = originals.reduce((sum, p) => sum + pieceAnchor(p).x, 0) / originals.length;
  const meanY = originals.reduce((sum, p) => sum + pieceAnchor(p).y, 0) / originals.length;
  const offset = { x: point.x - meanX, y: point.y - meanY };
  const copies: Piece[] = [];
  const copyIds: string[] = [];
  originals.forEach((piece, index) => {
    const anchor = pieceAnchor(piece);
    const moved = movePiece(piece, clampToDraft(draft, { x: anchor.x + offset.x, y: anchor.y + offset.y }));
    const id = idFor(index);
    copies.push({ ...(moved as unknown as Record<string, unknown>), id } as unknown as Piece);
    copyIds.push(id);
  });
  return { draft: { ...draft, pieces: [...draft.pieces, ...copies] }, ids: copyIds };
}

/** A settled body, read out of the running game after gravity ran (docs/adr.md D46). */
export interface SettledBody {
  id: string;
  x: number;
  y: number;
  halfWidth?: number;
  halfHeight?: number;
  radius?: number;
}

/**
 * Attribute the loaded level's body ids to the pieces that produced them.
 * The loader numbers ids sequentially per kind in def order (`static-i`, `block-n`, `ball-n`,
 * `bird-n`), and `draftToLevelDef` appends a piece's bodies in piece order, so walking the pieces
 * and counting the same way reproduces the loader's ids exactly.
 */
export function pieceBodyMap(draft: Draft): Map<string, string> {
  const map = new Map<string, string>();
  let staticIndex = 0;
  let blockIndex = 0;
  let birdIndex = 0;
  for (const piece of draft.pieces) {
    const expanded = expandPiece(piece);
    for (const s of expanded.statics) map.set(`static-${staticIndex++}`, piece.id);
    for (const o of expanded.objects) {
      map.set(o.type === 'ball' ? `ball-${++blockIndex}` : `block-${++blockIndex}`, piece.id);
    }
    for (const t of expanded.targets) map.set(`bird-${++birdIndex}`, piece.id);
  }
  return map;
}

/**
 * Move each piece to where gravity left it, after a settle (M26).
 * A centre piece takes its body's settled centre; a structure or bird takes the lowest body's
 * bottom as its base line and the average x as its centre, so the whole shape moves together.
 * Sizes and angles stay authored — gravity changes where a piece sits, not what it is.
 */
export function settleDraft(draft: Draft, bodies: SettledBody[]): Draft {
  const owner = pieceBodyMap(draft);
  const byPiece = new Map<string, SettledBody[]>();
  for (const body of bodies) {
    const pieceId = owner.get(body.id);
    if (!pieceId) continue;
    byPiece.set(pieceId, [...(byPiece.get(pieceId) ?? []), body]);
  }
  const bottom = (b: SettledBody): number => b.y + (b.halfHeight ?? b.radius ?? 0);
  const mean = (list: SettledBody[]): number => list.reduce((sum, b) => sum + b.x, 0) / list.length;

  return {
    ...draft,
    pieces: draft.pieces.map((piece) => {
      const list = byPiece.get(piece.id);
      if (!list || list.length === 0) return piece;
      const anchor = pieceAnchor(piece);
      const next = { ...piece } as Piece & { x: number; y: number };
      next.x = mean(list);
      if (CENTRE_KINDS.includes(piece.kind)) {
        // A single body is the piece; a multi-body prop takes its bodies' average centre.
        const cy = list.reduce((sum, b) => sum + b.y, 0) / list.length;
        next.y = clampToDraft(draft, { x: next.x, y: cy }).y;
      } else {
        // Structures and birds carry their base line, so they rest on what gravity left.
        const perch = Math.max(...list.map(bottom));
        next.y = clampToDraft(draft, { x: next.x, y: perch }).y;
      }
      return next as Piece;
    }),
  };
}
