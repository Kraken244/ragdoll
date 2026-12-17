import type * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';

export type DiagnosticSeverity = 'NORMAL' | 'WARNING' | 'CRITICAL';

export interface BodyMetric {
  id: string;
  position: [number, number, number];
  rotation: [number, number, number, number];
  linearVelocity: [number, number, number];
  angularVelocity: [number, number, number];
  linearAcceleration: [number, number, number];
  angularAcceleration: [number, number, number];
  mass: number;
  localCenterOfMass: [number, number, number];
  worldCenterOfMass: [number, number, number];
  kineticEnergy: number;
  sleeping: boolean;
  enabled: boolean;
}

export interface JointMetric {
  id: string;
  type: string;
  bodyA: string;
  bodyB: string;
  localAxisA: [number, number, number];
  localAxisB: [number, number, number];
  worldAxisA: [number, number, number];
  worldAxisB: [number, number, number];
  localAnchorA: [number, number, number];
  localAnchorB: [number, number, number];
  anchorA: [number, number, number];
  anchorB: [number, number, number];
  anchorSeparation: number;
  relativeRotation: [number, number, number, number];
  angle: number | null;
  angularVelocity: number | null;
  limits: [number, number] | null;
  limitViolation: number;
  contactsEnabled: boolean;
  motor: {
    enabled: boolean;
    targetAngle: number | null;
    stiffness: number | null;
    damping: number | null;
    model: string | null;
  } | null;
}

export interface ContactMetric {
  colliderA: number;
  colliderB: number;
  bodyA: string | null;
  bodyB: string | null;
  selfCollision: boolean;
  active: boolean;
  durationSeconds: number;
  points: Array<{
    position: [number, number, number] | null;
    distance: number;
    impulse: number;
  }>;
  contactForce: number;
  collisionStarted: boolean;
  collisionStopped: boolean;
}

export interface DiagnosticAnomaly {
  id: string;
  timestamp: string;
  scenario: string;
  severity: Exclude<DiagnosticSeverity, 'NORMAL'>;
  type: string;
  bodyId: string | null;
  jointId: string | null;
  expectedValue: number | string | null;
  actualValue: number | string;
  threshold: number | string | null;
  durationSeconds: number;
  relatedBodies: string[];
  relatedContacts: Array<[number, number]>;
  history: Array<{
    tick: number;
    value: number;
  }>;
}

export interface PhysicsSample {
  tick: number;
  timestamp: string;
  elapsedSeconds: number;
  mode: 'active' | 'ragdoll';
  scenario: string;
  mechanicalEnergy: number;
  bodies: BodyMetric[];
  joints: JointMetric[];
  contacts: ContactMetric[];
  anomalies: DiagnosticAnomaly[];
}

export interface JointRuntimeInfo {
  definition: {
    name: string;
    a: string;
    b: string;
    kind: 'ball' | 'hinge';
    axis?: [number, number, number];
    limits?: [number, number];
    angularLimits?: {
      x: [number, number];
    };
  };
  joint: RAPIER.ImpulseJoint;
}

export interface KneeMotorRuntimeState {
  enabled: boolean;
  targetAngle: number | null;
  stiffness: number | null;
  damping: number | null;
  model: string | null;
}

export interface DebugSelection {
  kind: 'body' | 'joint';
  id: string;
  body?: RAPIER.RigidBody;
  joint?: RAPIER.ImpulseJoint;
}

export type Tuple3 = [number, number, number];

export function vectorTuple(value: THREE.Vector3): Tuple3 {
  return [value.x, value.y, value.z];
}
