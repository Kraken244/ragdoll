export type PhysicsEntityId = string;
export type PhysicsColliderId = string;
export type PhysicsBodyPart = string;
export type PhysicsSurfaceType = 'Concrete' | 'Metal' | 'Wood' | 'Glass' | 'Fabric' | 'Unknown';

export type Vector3Tuple = readonly [number, number, number];

export interface PhysicsColliderIdentity {
  entityId: PhysicsEntityId;
  colliderId: PhysicsColliderId;
  bodyPart: PhysicsBodyPart | null;
  surfaceType: PhysicsSurfaceType;
}

export interface PhysicsContactPoint {
  position: Vector3Tuple;
  impactImpulse: number;
  /** Signed velocity along normal; negative values indicate approach. */
  relativeNormalVelocity: number;
}

export interface PhysicsCollisionEvent {
  eventId: string;
  simulationTick: number;
  simulationTimeSeconds: number;
  timestamp: number;
  kind: 'collision-started' | 'collision-stopped' | 'contact-force';
  participants: readonly [PhysicsColliderIdentity, PhysicsColliderIdentity];
  contacts: readonly PhysicsContactPoint[];
}
