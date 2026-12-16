export type SegmentId =
  | 'torso'
  | 'neck'
  | 'head'
  | 'upperArmL'
  | 'forearmL'
  | 'upperArmR'
  | 'forearmR'
  | 'thighL'
  | 'shinL'
  | 'thighR'
  | 'shinR';

export type Vec3Tuple = [number, number, number];

export interface SegmentDef {
  id: SegmentId;
  shape: 'box' | 'ball';
  /** Full dimensions for a box segment, in metres. */
  size: Vec3Tuple;
  /** Radius for a ball segment, in metres. */
  radius: number;
  /** Centre of the segment in the canonical standing pose, relative to the ground point under the character. */
  canonicalCenter: Vec3Tuple;
  color: string;
  density: number;
}

export interface JointDef {
  name: string;
  a: SegmentId;
  b: SegmentId;
  kind: 'ball' | 'hinge';
  axis?: Vec3Tuple;
  limits?: [number, number];
  angularLimits?: {
    x: [number, number];
  };
  /** Anchor on body A, relative to A's centre. */
  anchorA: Vec3Tuple;
  /** Anchor on body B, relative to B's centre. */
  anchorB: Vec3Tuple;
}

export const SEGMENTS: SegmentDef[] = [
  {
    id: 'torso',
    shape: 'box',
    size: [0.42, 0.62, 0.24],
    radius: 0,
    canonicalCenter: [0, 1.18, 0],
    color: '#2a9d8f',
    density: 504,
  },
  {
    id: 'head',
    shape: 'ball',
    size: [0.3, 0.3, 0.3],
    radius: 0.15,
    canonicalCenter: [0, 1.64, 0],
    color: '#f2cc8f',
    density: 318,
  },
  {
    id: 'neck',
    shape: 'box',
    size: [0.1, 0.1, 0.09],
    radius: 0,
    canonicalCenter: [0, 1.53, 0],
    color: '#d9a066',
    density: 409,
  },
  {
    id: 'upperArmL',
    shape: 'box',
    size: [0.12, 0.34, 0.12],
    radius: 0,
    canonicalCenter: [-0.32, 1.2, 0],
    color: '#277da1',
    density: 409,
  },
  {
    id: 'forearmL',
    shape: 'box',
    size: [0.1, 0.3, 0.1],
    radius: 0,
    canonicalCenter: [-0.32, 0.86, 0],
    color: '#e8b07d',
    density: 467,
  },
  {
    id: 'upperArmR',
    shape: 'box',
    size: [0.12, 0.34, 0.12],
    radius: 0,
    canonicalCenter: [0.32, 1.2, 0],
    color: '#277da1',
    density: 409,
  },
  {
    id: 'forearmR',
    shape: 'box',
    size: [0.1, 0.3, 0.1],
    radius: 0,
    canonicalCenter: [0.32, 0.86, 0],
    color: '#e8b07d',
    density: 467,
  },
  {
    id: 'thighL',
    shape: 'box',
    size: [0.16, 0.42, 0.16],
    radius: 0,
    canonicalCenter: [-0.12, 0.68, 0],
    color: '#4361ee',
    density: 977,
  },
  {
    id: 'shinL',
    shape: 'box',
    size: [0.13, 0.4, 0.13],
    radius: 0,
    canonicalCenter: [-0.12, 0.26, 0],
    color: '#3a4a6b',
    density: 518,
  },
  {
    id: 'thighR',
    shape: 'box',
    size: [0.16, 0.42, 0.16],
    radius: 0,
    canonicalCenter: [0.12, 0.68, 0],
    color: '#4361ee',
    density: 977,
  },
  {
    id: 'shinR',
    shape: 'box',
    size: [0.13, 0.4, 0.13],
    radius: 0,
    canonicalCenter: [0.12, 0.26, 0],
    color: '#3a4a6b',
    density: 518,
  },
];

export const JOINTS: JointDef[] = [
  { name: 'neckYaw', a: 'torso', b: 'neck', kind: 'hinge', axis: [0, 1, 0], limits: [-Math.PI / 3, Math.PI / 3], anchorA: [0, 0.31, 0], anchorB: [0, -0.04, 0] },
  { name: 'neckPitch', a: 'neck', b: 'head', kind: 'hinge', axis: [1, 0, 0], limits: [-35 * Math.PI / 180, 25 * Math.PI / 180], anchorA: [0, 0.05, 0], anchorB: [0, -0.06, 0] },
  { name: 'shoulderL', a: 'torso', b: 'upperArmL', kind: 'ball', angularLimits: { x: [-Math.PI / 2, Math.PI / 2] }, anchorA: [-0.32, 0.2, 0], anchorB: [0, 0.17, 0] },
  { name: 'elbowL', a: 'upperArmL', b: 'forearmL', kind: 'hinge', axis: [1, 0, 0], limits: [-0.05, 2.2], anchorA: [0, -0.17, 0], anchorB: [0, 0.15, 0] },
  { name: 'shoulderR', a: 'torso', b: 'upperArmR', kind: 'ball', angularLimits: { x: [-Math.PI / 2, Math.PI / 2] }, anchorA: [0.32, 0.2, 0], anchorB: [0, 0.17, 0] },
  { name: 'elbowR', a: 'upperArmR', b: 'forearmR', kind: 'hinge', axis: [1, 0, 0], limits: [-0.05, 2.2], anchorA: [0, -0.17, 0], anchorB: [0, 0.15, 0] },
  { name: 'hipL', a: 'torso', b: 'thighL', kind: 'ball', angularLimits: { x: [-Math.PI / 2, Math.PI / 2] }, anchorA: [-0.12, -0.28, 0], anchorB: [0, 0.21, 0] },
  { name: 'kneeL', a: 'thighL', b: 'shinL', kind: 'hinge', axis: [1, 0, 0], limits: [-2.2, 0.05], anchorA: [0, -0.21, 0], anchorB: [0, 0.2, 0] },
  { name: 'hipR', a: 'torso', b: 'thighR', kind: 'ball', angularLimits: { x: [-Math.PI / 2, Math.PI / 2] }, anchorA: [0.12, -0.28, 0], anchorB: [0, 0.21, 0] },
  { name: 'kneeR', a: 'thighR', b: 'shinR', kind: 'hinge', axis: [1, 0, 0], limits: [-2.2, 0.05], anchorA: [0, -0.21, 0], anchorB: [0, 0.2, 0] },
];

export function getSegmentDef(id: SegmentId): SegmentDef {
  const def = SEGMENTS.find((segment) => segment.id === id);
  if (!def) throw new Error(`Unknown segment: ${id}`);
  return def;
}
