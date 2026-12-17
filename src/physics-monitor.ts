import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { RagdollHandle } from './ragdoll';
import type {
  BodyMetric,
  ContactMetric,
  JointMetric,
  PhysicsSample,
} from './physics-diagnostics-types';
import { RingBuffer } from './ring-buffer';

export interface PhysicsMonitorOptions {
  historySeconds?: number;
  sampleRateHz?: number;
}

export interface ContactEventInput {
  colliderA: number;
  colliderB: number;
  force: number;
}

export interface CollisionEventInput {
  colliderA: number;
  colliderB: number;
  started: boolean;
}

function tuple3(value: { x: number; y: number; z: number }): [number, number, number] {
  return [value.x, value.y, value.z];
}

function tuple4(value: { x: number; y: number; z: number; w: number }): [number, number, number, number] {
  return [value.x, value.y, value.z, value.w];
}

function rapierQuaternion(rotation: RAPIER.Rotation): THREE.Quaternion {
  return new THREE.Quaternion(rotation.x, rotation.y, rotation.z, rotation.w);
}

function rapierVector(value: RAPIER.Vector): THREE.Vector3 {
  return new THREE.Vector3(value.x, value.y, value.z);
}

function pairKey(a: number, b: number): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

export class PhysicsMonitor {
  readonly history: RingBuffer<PhysicsSample>;
  private tick = 0;
  private elapsedSeconds = 0;
  private readonly sampleIntervalTicks: number;
  private readonly previousBodyMetrics = new Map<string, BodyMetric>();
  private readonly contactStarts = new Map<string, number>();
  private readonly colliderToBody = new Map<number, string>();

  constructor(
    private readonly world: RAPIER.World,
    private readonly ragdoll: RagdollHandle,
    private readonly fixedStep: number,
    options: PhysicsMonitorOptions = {},
  ) {
    const sampleRateHz = options.sampleRateHz ?? 60;
    const historySeconds = options.historySeconds ?? 20;
    if (!(fixedStep > 0) || !(sampleRateHz > 0) || !(historySeconds > 0)) {
      throw new RangeError('PhysicsMonitor timing values must be positive');
    }
    this.sampleIntervalTicks = Math.max(1, Math.round(1 / (fixedStep * sampleRateHz)));
    this.history = new RingBuffer(Math.ceil(historySeconds / fixedStep));
    for (const part of ragdoll.parts.values()) {
      this.colliderToBody.set(part.collider.handle, part.id);
    }
  }

  get currentTick(): number {
    return this.tick;
  }

  get elapsed(): number {
    return this.elapsedSeconds;
  }

  sample(
    mode: 'active' | 'ragdoll',
    scenario: string,
    contactEvents: readonly ContactEventInput[],
    collisionEvents: readonly CollisionEventInput[],
  ): PhysicsSample | null {
    this.tick += 1;
    this.elapsedSeconds += this.fixedStep;
    if (this.tick % this.sampleIntervalTicks !== 0) return null;

    const bodies = this.sampleBodies();
    const joints = this.sampleJoints();
    const contacts = this.sampleContacts(contactEvents, collisionEvents);
    const gravity = this.world.gravity;
    const mechanicalEnergy = bodies.reduce((total, body) => {
      const potentialEnergy =
        -body.mass *
        (gravity.x * body.worldCenterOfMass[0] +
          gravity.y * body.worldCenterOfMass[1] +
          gravity.z * body.worldCenterOfMass[2]);
      return total + body.kineticEnergy + potentialEnergy;
    }, 0);
    const sample: PhysicsSample = {
      tick: this.tick,
      timestamp: new Date().toISOString(),
      elapsedSeconds: this.elapsedSeconds,
      mode,
      scenario,
      mechanicalEnergy,
      bodies,
      joints,
      contacts,
      anomalies: [],
    };
    this.history.push(sample);
    return sample;
  }

  resetHistory(): void {
    this.tick = 0;
    this.elapsedSeconds = 0;
    this.history.clear();
    this.previousBodyMetrics.clear();
    this.contactStarts.clear();
  }

  bodyIdForCollider(handle: number): string | null {
    return this.colliderToBody.get(handle) ?? null;
  }

  private sampleBodies(): BodyMetric[] {
    const bodies: BodyMetric[] = [];
    for (const part of this.ragdoll.parts.values()) {
      const body = part.body;
      const translation = body.translation();
      const rotation = body.rotation();
      const linearVelocity = body.linvel();
      const angularVelocity = body.angvel();
      const localCom = body.localCom();
      const worldCom = body.worldCom();
      const bodyRotation = rapierQuaternion(rotation);
      const omegaLocal = rapierVector(angularVelocity).applyQuaternion(bodyRotation.clone().invert());
      const principalFrame = rapierQuaternion(body.principalInertiaLocalFrame());
      const omegaPrincipal = omegaLocal.applyQuaternion(principalFrame.clone().invert());
      const inertia = body.principalInertia();
      const kineticEnergy =
        0.5 * body.mass() * linearVelocity.x ** 2 +
        0.5 *
          (inertia.x * omegaPrincipal.x ** 2 +
            inertia.y * omegaPrincipal.y ** 2 +
            inertia.z * omegaPrincipal.z ** 2);

      const previous = this.previousBodyMetrics.get(part.id);
      const sampleDelta = this.fixedStep * this.sampleIntervalTicks;
      const linearAcceleration = previous
        ? linearVelocityToVector(linearVelocity)
            .sub(new THREE.Vector3(...previous.linearVelocity))
            .multiplyScalar(1 / sampleDelta)
        : new THREE.Vector3();
      const angularAcceleration = previous
        ? rapierVector(angularVelocity)
            .sub(new THREE.Vector3(...previous.angularVelocity))
            .multiplyScalar(1 / sampleDelta)
        : new THREE.Vector3();
      const metric: BodyMetric = {
        id: part.id,
        position: tuple3(translation),
        rotation: tuple4(rotation),
        linearVelocity: tuple3(linearVelocity),
        angularVelocity: tuple3(angularVelocity),
        linearAcceleration: tuple3(linearAcceleration),
        angularAcceleration: tuple3(angularAcceleration),
        mass: body.mass(),
        localCenterOfMass: tuple3(localCom),
        worldCenterOfMass: tuple3(worldCom),
        kineticEnergy,
        sleeping: body.isSleeping(),
        enabled: body.isEnabled(),
      };
      bodies.push(metric);
      this.previousBodyMetrics.set(part.id, metric);
    }
    return bodies;
  }

  private sampleJoints(): JointMetric[] {
    const metrics: JointMetric[] = [];
    const xAxis = new THREE.Vector3(1, 0, 0);
    for (const [id, runtime] of this.ragdoll.joints) {
      const { joint, definition } = runtime;
      const bodyA = joint.body1();
      const bodyB = joint.body2();
      const rotationA = rapierQuaternion(bodyA.rotation());
      const rotationB = rapierQuaternion(bodyB.rotation());
      const frameX1 = rapierQuaternion(joint.frameX1());
      const frameX2 = rapierQuaternion(joint.frameX2());
      const localAxisA = xAxis.clone().applyQuaternion(frameX1).normalize();
      const localAxisB = xAxis.clone().applyQuaternion(frameX2).normalize();
      const worldAxisA = localAxisA.clone().applyQuaternion(rotationA).normalize();
      const worldAxisB = localAxisB.clone().applyQuaternion(rotationB).normalize();

      const localAnchorA = rapierVector(joint.anchor1());
      const localAnchorB = rapierVector(joint.anchor2());
      const anchorA = localAnchorA.clone().applyQuaternion(rotationA).add(rapierVector(bodyA.translation()));
      const anchorB = localAnchorB.clone().applyQuaternion(rotationB).add(rapierVector(bodyB.translation()));
      const separation = anchorA.distanceTo(anchorB);

      const jointFrameWorldA = rotationA.multiply(frameX1);
      const jointFrameWorldB = rotationB.multiply(frameX2);
      const relativeRotation = jointFrameWorldA.clone().invert().multiply(jointFrameWorldB).normalize();
      let angle: number | null = null;
      let angularVelocity: number | null = null;
      let limits: [number, number] | null = null;
      let limitViolation = 0;
      if (definition.kind === 'hinge' || definition.angularLimits) {
        angle = THREE.MathUtils.euclideanModulo(
          2 * Math.atan2(relativeRotation.x, relativeRotation.w) + Math.PI,
          Math.PI * 2,
        ) - Math.PI;
        const omegaA = rapierVector(bodyA.angvel());
        const omegaB = rapierVector(bodyB.angvel());
        angularVelocity = omegaB.sub(omegaA).dot(worldAxisA);
        const angularRange = definition.limits ?? definition.angularLimits?.x;
        if (angularRange) {
          limits = angularRange;
          limitViolation = Math.max(angularRange[0] - angle, 0, angle - angularRange[1]);
        }
      }

      const motorState =
        id === 'kneeL' ? this.ragdoll.getLeftKneeMotorState() : null;
      metrics.push({
        id,
        type: definition.kind === 'ball'
          ? 'Ball/hinge (bounded X-axis)'
          : (RAPIER.JointType[joint.type()] ?? joint.type().toString()),
        bodyA: definition.a,
        bodyB: definition.b,
        localAxisA: tuple3(localAxisA),
        localAxisB: tuple3(localAxisB),
        worldAxisA: tuple3(worldAxisA),
        worldAxisB: tuple3(worldAxisB),
        localAnchorA: tuple3(localAnchorA),
        localAnchorB: tuple3(localAnchorB),
        anchorA: tuple3(anchorA),
        anchorB: tuple3(anchorB),
        anchorSeparation: separation,
        relativeRotation: tuple4(relativeRotation),
        angle,
        angularVelocity,
        limits,
        limitViolation,
        contactsEnabled: joint.contactsEnabled(),
        motor: motorState
          ? {
              enabled: motorState.enabled,
              targetAngle: motorState.targetAngle,
              stiffness: motorState.stiffness,
              damping: motorState.damping,
              model: motorState.model,
            }
          : null,
      });
    }
    return metrics;
  }

  private sampleContacts(
    forceEvents: readonly ContactEventInput[],
    collisionEvents: readonly CollisionEventInput[],
  ): ContactMetric[] {
    const forceByPair = new Map<string, number>();
    for (const event of forceEvents) {
      const key = pairKey(event.colliderA, event.colliderB);
      forceByPair.set(key, (forceByPair.get(key) ?? 0) + event.force);
    }
    const collisionByPair = new Map<string, { started: boolean; stopped: boolean }>();
    for (const event of collisionEvents) {
      const key = pairKey(event.colliderA, event.colliderB);
      const state = collisionByPair.get(key) ?? { started: false, stopped: false };
      if (event.started) state.started = true;
      else state.stopped = true;
      collisionByPair.set(key, state);
    }

    const activePairs = new Set<string>();
    const endedContactDurations = new Map<string, number>();
    const contacts: ContactMetric[] = [];
    for (const part of this.ragdoll.parts.values()) {
      this.world.narrowPhase.contactPairsWith(part.collider.handle, (otherHandle) => {
        const key = pairKey(part.collider.handle, otherHandle);
        if (activePairs.has(key)) return;
        activePairs.add(key);
        if (!this.contactStarts.has(key)) this.contactStarts.set(key, this.elapsedSeconds);

        const points: ContactMetric['points'] = [];
        this.world.narrowPhase.contactPair(part.collider.handle, otherHandle, (manifold, flipped) => {
          const colliderA = this.world.colliders.get(part.collider.handle);
          const colliderB = this.world.colliders.get(otherHandle);
          for (let index = 0; index < manifold.numContacts(); index += 1) {
            const point1 = manifold.localContactPoint1(index);
            const point2 = manifold.localContactPoint2(index);
            let point: THREE.Vector3 | null = null;
            if (point1 && point2 && colliderA && colliderB) {
              const localA = flipped ? point2 : point1;
              const localB = flipped ? point1 : point2;
              const worldA = rapierVector(localA)
                .applyQuaternion(rapierQuaternion(colliderA.rotation()))
                .add(rapierVector(colliderA.translation()));
              const worldB = rapierVector(localB)
                .applyQuaternion(rapierQuaternion(colliderB.rotation()))
                .add(rapierVector(colliderB.translation()));
              point = worldA.add(worldB).multiplyScalar(0.5);
            }
            const impulse = manifold.contactImpulse(index);
            points.push({
              position: point ? tuple3(point) : null,
              distance: manifold.contactDist(index),
              impulse,
            });
          }
        });
        const [colliderA, colliderB] = key.split(':').map(Number);
        const collision = collisionByPair.get(key);
        const bodyA = this.colliderToBody.get(colliderA) ?? null;
        const bodyB = this.colliderToBody.get(colliderB) ?? null;
        contacts.push({
          colliderA,
          colliderB,
          bodyA,
          bodyB,
          selfCollision: bodyA !== null && bodyB !== null,
          active: true,
          durationSeconds: this.elapsedSeconds - (this.contactStarts.get(key) ?? this.elapsedSeconds),
          points,
          contactForce: forceByPair.get(key) ?? 0,
          collisionStarted: collision?.started ?? false,
          collisionStopped: collision?.stopped ?? false,
        });
      });
    }
    for (const key of this.contactStarts.keys()) {
      if (!activePairs.has(key)) {
        endedContactDurations.set(
          key,
          this.elapsedSeconds - (this.contactStarts.get(key) ?? this.elapsedSeconds),
        );
        this.contactStarts.delete(key);
      }
    }
    for (const [key, state] of collisionByPair) {
      if (!activePairs.has(key)) {
        const [colliderA, colliderB] = key.split(':').map(Number);
        contacts.push({
          colliderA,
          colliderB,
          bodyA: this.colliderToBody.get(colliderA) ?? null,
          bodyB: this.colliderToBody.get(colliderB) ?? null,
          selfCollision:
            this.colliderToBody.has(colliderA) && this.colliderToBody.has(colliderB),
          active: false,
          durationSeconds: endedContactDurations.get(key) ?? 0,
          points: [],
          contactForce: forceByPair.get(key) ?? 0,
          collisionStarted: state.started,
          collisionStopped: state.stopped,
        });
      }
    }
    for (const [key, force] of forceByPair) {
      if (contacts.some((contact) => pairKey(contact.colliderA, contact.colliderB) === key)) continue;
      const [colliderA, colliderB] = key.split(':').map(Number);
      contacts.push({
        colliderA,
        colliderB,
        bodyA: this.colliderToBody.get(colliderA) ?? null,
        bodyB: this.colliderToBody.get(colliderB) ?? null,
        selfCollision:
          this.colliderToBody.has(colliderA) && this.colliderToBody.has(colliderB),
        active: activePairs.has(key),
        durationSeconds: this.contactStarts.has(key)
          ? this.elapsedSeconds - (this.contactStarts.get(key) ?? this.elapsedSeconds)
          : 0,
        points: [],
        contactForce: force,
        collisionStarted: false,
        collisionStopped: false,
      });
    }
    return contacts;
  }
}

function linearVelocityToVector(value: RAPIER.Vector): THREE.Vector3 {
  return new THREE.Vector3(value.x, value.y, value.z);
}
