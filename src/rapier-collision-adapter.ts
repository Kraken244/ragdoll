import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type {
  PhysicsColliderIdentity,
  PhysicsCollisionEvent,
  PhysicsCollisionParticipant,
  PhysicsContactForce,
  PhysicsContactPoint,
  Vector3Tuple,
} from './physics-events';

export interface RapierCollisionEventInput {
  colliderA: number;
  colliderB: number;
  started: boolean;
}

export interface RapierContactForceEventInput {
  colliderA: number;
  colliderB: number;
  totalForce: Vector3Tuple;
  totalForceMagnitude: number;
  maxForce: number;
  maxForceDirection: Vector3Tuple;
}

interface ColliderRegistration {
  collider: RAPIER.Collider;
  body: RAPIER.RigidBody;
  identity: PhysicsColliderIdentity;
}

interface BodySnapshot {
  mass: number | null;
  linearVelocity: THREE.Vector3;
  angularVelocity: THREE.Vector3;
  worldCom: THREE.Vector3;
}

function tuple(value: { x: number; y: number; z: number }): Vector3Tuple {
  return [value.x, value.y, value.z];
}

function vector(value: Vector3Tuple): THREE.Vector3 {
  return new THREE.Vector3(value[0], value[1], value[2]);
}

function forceData(event: RapierContactForceEventInput): PhysicsContactForce {
  return {
    totalForce: event.totalForce,
    totalForceMagnitude: event.totalForceMagnitude,
    maxForce: event.maxForce,
    maxForceDirection: event.maxForceDirection,
  };
}

export class RapierCollisionAdapter {
  private readonly registrations = new Map<number, ColliderRegistration>();
  private readonly snapshots = new Map<number, BodySnapshot>();
  private readonly colliderIds = new Set<string>();
  private tick = 0;
  private eventSequence = 0;
  private capturedStep = false;
  private currentEvents: readonly PhysicsCollisionEvent[] = [];

  constructor(
    private readonly world: RAPIER.World,
    private readonly fixedStep: number,
  ) {
    if (!(fixedStep > 0)) throw new RangeError('Physics fixed step must be positive');
  }

  get latestEvents(): readonly PhysicsCollisionEvent[] {
    return this.currentEvents;
  }

  registerCollider(
    collider: RAPIER.Collider,
    body: RAPIER.RigidBody,
    identity: PhysicsColliderIdentity,
  ): void {
    if (this.registrations.has(collider.handle)) {
      throw new Error(`Collider handle ${collider.handle} is already registered`);
    }
    if (this.colliderIds.has(identity.colliderId)) {
      throw new Error(`Collider ID ${identity.colliderId} is already registered`);
    }
    this.registrations.set(collider.handle, { collider, body, identity });
    this.colliderIds.add(identity.colliderId);
  }

  capturePreStep(): void {
    if (this.capturedStep) throw new Error('Previous Rapier collision step was not collected');
    this.tick += 1;
    this.snapshots.clear();
    for (const [handle, registration] of this.registrations) {
      const { body, identity } = registration;
      const linearVelocity = body.linvel();
      const angularVelocity = body.angvel();
      const worldCom = body.worldCom();
      this.snapshots.set(handle, {
        mass: identity.motionType === 'dynamic' ? body.mass() : null,
        linearVelocity: new THREE.Vector3(linearVelocity.x, linearVelocity.y, linearVelocity.z),
        angularVelocity: new THREE.Vector3(angularVelocity.x, angularVelocity.y, angularVelocity.z),
        worldCom: new THREE.Vector3(worldCom.x, worldCom.y, worldCom.z),
      });
    }
    this.capturedStep = true;
  }

  collectEvents(
    collisionEvents: readonly RapierCollisionEventInput[],
    forceEvents: readonly RapierContactForceEventInput[],
  ): readonly PhysicsCollisionEvent[] {
    if (!this.capturedStep) throw new Error('Capture Rapier body state before collecting collision events');

    const output: PhysicsCollisionEvent[] = [];
    for (const event of collisionEvents) {
      const pair = this.resolvePair(event.colliderA, event.colliderB);
      if (!pair) continue;
      output.push(this.createEvent(
        event.started ? 'collision-started' : 'collision-stopped',
        pair,
        this.contactPoints(pair[0], pair[1]),
        null,
      ));
    }
    for (const event of forceEvents) {
      const pair = this.resolvePair(event.colliderA, event.colliderB);
      if (!pair) continue;
      output.push(this.createEvent(
        'contact-force',
        pair,
        this.contactPoints(pair[0], pair[1]),
        forceData(event),
      ));
    }

    this.currentEvents = output;
    this.capturedStep = false;
    return this.currentEvents;
  }

  private resolvePair(
    colliderA: number,
    colliderB: number,
  ): readonly [number, number] | null {
    const registrationA = this.registrations.get(colliderA);
    const registrationB = this.registrations.get(colliderB);
    if (!registrationA || !registrationB) return null;
    return registrationA.identity.colliderId < registrationB.identity.colliderId
      ? [colliderA, colliderB]
      : [colliderB, colliderA];
  }

  private createEvent(
    kind: PhysicsCollisionEvent['kind'],
    pair: readonly [number, number],
    contacts: readonly PhysicsContactPoint[],
    contactForce: PhysicsContactForce | null,
  ): PhysicsCollisionEvent {
    const participantA = this.participant(pair[0]);
    const participantB = this.participant(pair[1]);
    this.eventSequence += 1;
    return {
      eventId: `physics:${this.tick}:${this.eventSequence}`,
      simulationTick: this.tick,
      simulationTimeSeconds: this.tick * this.fixedStep,
      timestamp: Date.now(),
      kind,
      participants: [participantA, participantB],
      contacts,
      contactForce,
    };
  }

  private participant(handle: number): PhysicsCollisionParticipant {
    const registration = this.registrations.get(handle);
    const snapshot = this.snapshots.get(handle);
    if (!registration || !snapshot) throw new Error(`Missing registered collider ${handle}`);
    return {
      ...registration.identity,
      mass: snapshot.mass,
      linearVelocity: tuple(snapshot.linearVelocity),
      angularVelocity: tuple(snapshot.angularVelocity),
    };
  }

  private contactPoints(handleA: number, handleB: number): PhysicsContactPoint[] {
    const registrationA = this.registrations.get(handleA);
    const registrationB = this.registrations.get(handleB);
    const snapshotA = this.snapshots.get(handleA);
    const snapshotB = this.snapshots.get(handleB);
    if (!registrationA || !registrationB || !snapshotA || !snapshotB) return [];

    const contacts: PhysicsContactPoint[] = [];
    this.world.narrowPhase.contactPair(handleA, handleB, (manifold, flipped) => {
      const localNormal = flipped ? manifold.localNormal2() : manifold.localNormal1();
      const worldNormal = vector(tuple(localNormal))
        .applyQuaternion(new THREE.Quaternion(
          registrationA.collider.rotation().x,
          registrationA.collider.rotation().y,
          registrationA.collider.rotation().z,
          registrationA.collider.rotation().w,
        ))
        .normalize();

      for (let index = 0; index < manifold.numContacts(); index += 1) {
        const point1 = manifold.localContactPoint1(index);
        const point2 = manifold.localContactPoint2(index);
        if (!point1 || !point2) continue;
        const localPointA = flipped ? point2 : point1;
        const localPointB = flipped ? point1 : point2;
        const worldPointA = vector(tuple(localPointA))
          .applyQuaternion(this.rotation(registrationA.collider))
          .add(vector(tuple(registrationA.collider.translation())));
        const worldPointB = vector(tuple(localPointB))
          .applyQuaternion(this.rotation(registrationB.collider))
          .add(vector(tuple(registrationB.collider.translation())));
        const position = worldPointA.add(worldPointB).multiplyScalar(0.5);
        const velocityA = this.velocityAtPoint(snapshotA, position);
        const velocityB = this.velocityAtPoint(snapshotB, position);
        const relativeVelocity = velocityB.sub(velocityA);
        const normal = worldNormal.clone();
        contacts.push({
          position: tuple(position),
          normal: tuple(normal),
          impactImpulse: manifold.contactImpulse(index),
          relativeVelocity: tuple(relativeVelocity),
          relativeNormalVelocity: relativeVelocity.dot(normal),
        });
      }
    });
    return contacts;
  }

  private velocityAtPoint(snapshot: BodySnapshot, point: THREE.Vector3): THREE.Vector3 {
    const offset = point.clone().sub(snapshot.worldCom);
    return snapshot.angularVelocity.clone().cross(offset).add(snapshot.linearVelocity);
  }

  private rotation(collider: RAPIER.Collider): THREE.Quaternion {
    const rotation = collider.rotation();
    return new THREE.Quaternion(rotation.x, rotation.y, rotation.z, rotation.w);
  }
}
