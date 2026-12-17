export type PhysicsEntityId = string;
export type PhysicsColliderId = string;
export type PhysicsBodyPart = string;
export type PhysicsSurfaceType = 'Concrete' | 'Metal' | 'Wood' | 'Glass' | 'Fabric' | 'Unknown';
export type PhysicsMotionType = 'dynamic' | 'fixed' | 'kinematic';

export type Vector3Tuple = readonly [number, number, number];

export interface PhysicsColliderIdentity {
  entityId: PhysicsEntityId;
  colliderId: PhysicsColliderId;
  bodyPart: PhysicsBodyPart | null;
  surfaceType: PhysicsSurfaceType;
  motionType: PhysicsMotionType;
}

export interface PhysicsCollisionParticipant extends PhysicsColliderIdentity {
  mass: number | null;
  linearVelocity: Vector3Tuple;
  angularVelocity: Vector3Tuple;
}

export interface PhysicsContactPoint {
  position: Vector3Tuple;
  /** Unit normal directed from participant A toward participant B. */
  normal: Vector3Tuple;
  impactImpulse: number;
  /** Velocity of participant B relative to A at this contact point. */
  relativeVelocity: Vector3Tuple;
  /** Signed velocity along normal; negative values indicate approach. */
  relativeNormalVelocity: number;
}

export interface PhysicsContactForce {
  totalForce: Vector3Tuple;
  totalForceMagnitude: number;
  maxForce: number;
  maxForceDirection: Vector3Tuple;
}

export interface PhysicsCollisionEvent {
  eventId: string;
  simulationTick: number;
  simulationTimeSeconds: number;
  timestamp: number;
  kind: 'collision-started' | 'collision-stopped' | 'contact-force';
  participants: readonly [PhysicsCollisionParticipant, PhysicsCollisionParticipant];
  contacts: readonly PhysicsContactPoint[];
  contactForce: PhysicsContactForce | null;
}
