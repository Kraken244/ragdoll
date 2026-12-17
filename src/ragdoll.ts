import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { JOINTS, SEGMENTS, type SegmentDef, type SegmentId } from './segments';
import { addMannequinDetails, getMannequinColor } from './mannequin-visuals';
import type { JointRuntimeInfo, KneeMotorRuntimeState } from './physics-diagnostics-types';

export interface SegmentPose {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  linearVelocity: THREE.Vector3;
  angularVelocity: THREE.Vector3;
}

export interface RagdollPart {
  id: SegmentId;
  def: SegmentDef;
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  mesh: THREE.Mesh;
}

export interface KneeMotorControl {
  enabled: boolean;
  targetAngle: number;
  stiffness: number;
  damping: number;
}

export interface RagdollHandle {
  parts: Map<SegmentId, RagdollPart>;
  joints: Map<string, JointRuntimeInfo>;
  colliderHandles: Set<number>;
  readonly leftKneeJoint: RAPIER.RevoluteImpulseJoint;
  setEnabled: (enabled: boolean) => void;
  isEnabled: () => boolean;
  sync: () => void;
  resetToCanonical: (groundPosition: THREE.Vector3, yaw: number) => void;
  applyPose: (poses: Map<SegmentId, SegmentPose>) => void;
  setLeftKneeMotorControl: (control: KneeMotorControl) => void;
  getLeftKneeMotorState: () => KneeMotorRuntimeState;
  push: (deltaVelocity: THREE.Vector3) => void;
  getTorsoPosition: (out: THREE.Vector3) => THREE.Vector3;
  getTorsoVelocity: () => THREE.Vector3;
  getTorsoForwardYaw: () => number;
}

const SELF_COLLISION_EXCLUSIONS: ReadonlyArray<readonly [SegmentId, SegmentId]> = [
  ['torso', 'head'],
];

function tupleToRapier(values: [number, number, number]): RAPIER.Vector {
  return { x: values[0], y: values[1], z: values[2] };
}

function createMesh(def: SegmentDef): THREE.Mesh {
  const material = new THREE.MeshStandardMaterial({
    color: getMannequinColor(def.id),
    roughness: 0.68,
    metalness: 0.03,
  });
  const geometry =
    def.shape === 'ball'
      ? new THREE.SphereGeometry(def.radius, 24, 18)
      : new THREE.BoxGeometry(def.size[0], def.size[1], def.size[2]);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export function createRagdoll(
  world: RAPIER.World,
  scene: THREE.Scene,
  groundPosition: THREE.Vector3,
): RagdollHandle {
  const parts = new Map<SegmentId, RagdollPart>();
  const joints = new Map<string, JointRuntimeInfo>();
  const colliderHandles = new Set<number>();
  let leftKneeJoint: RAPIER.RevoluteImpulseJoint | null = null;
  let leftKneeLimits: [number, number] | null = null;
  let leftKneeDef: (typeof JOINTS)[number] | null = null;
  let kneeMotorState: KneeMotorRuntimeState = {
    enabled: false,
    targetAngle: null,
    stiffness: null,
    damping: null,
    model: null,
  };
  let enabled = true;

  for (const def of SEGMENTS) {
    const centre = groundPosition.clone().add(
      new THREE.Vector3(def.canonicalCenter[0], def.canonicalCenter[1], def.canonicalCenter[2]),
    );
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(centre.x, centre.y, centre.z)
        .setLinearDamping(0.01)
        .setAngularDamping(0.22),
    );

    const colliderDesc =
      def.shape === 'ball'
        ? RAPIER.ColliderDesc.ball(def.radius)
        : RAPIER.ColliderDesc.cuboid(def.size[0] / 2, def.size[1] / 2, def.size[2] / 2);
    const collider = world.createCollider(
      colliderDesc
        .setFriction(0.55)
        .setRestitution(0.02)
        .setDensity(def.density)
        .setContactForceEventThreshold(1.2)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS | RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS),
      body,
    );
    colliderHandles.add(collider.handle);

    const mesh = createMesh(def);
    mesh.position.copy(centre);
    scene.add(mesh);
    parts.set(def.id, { id: def.id, def, body, collider, mesh });
  }

  const collisionGroupByPart = new Map(
    SEGMENTS.map((definition, index) => [definition.id, 1 << index]),
  );
  for (const part of parts.values()) {
    const membership = collisionGroupByPart.get(part.id);
    if (membership === undefined) throw new Error(`Missing collision group for ${part.id}`);
    let filter = 0xffff;
    for (const [partA, partB] of SELF_COLLISION_EXCLUSIONS) {
      if (partA === part.id) filter &= ~(collisionGroupByPart.get(partB) ?? 0);
      if (partB === part.id) filter &= ~(collisionGroupByPart.get(partA) ?? 0);
    }
    part.collider.setCollisionGroups((membership << 16) | filter);
  }

  const visualMeshes = new Map<SegmentId, THREE.Mesh>();
  for (const part of parts.values()) visualMeshes.set(part.id, part.mesh);
  addMannequinDetails(visualMeshes);

  for (const joint of JOINTS) {
    const partA = parts.get(joint.a);
    const partB = parts.get(joint.b);
    if (!partA || !partB) throw new Error(`Missing ragdoll part for joint ${joint.name}`);
    let data: RAPIER.JointData;
    if (joint.kind === 'hinge') {
      if (!joint.axis || !joint.limits) throw new Error(`Missing hinge configuration for joint ${joint.name}`);
      data = RAPIER.JointData.revolute(
        tupleToRapier(joint.anchorA),
        tupleToRapier(joint.anchorB),
        tupleToRapier(joint.axis),
      );
    } else if (!joint.angularLimits) {
      throw new Error(`Missing angular limits for ball joint ${joint.name}`);
    } else {
      const constraint = world.createImpulseJoint(
        RAPIER.JointData.revolute(
          tupleToRapier(joint.anchorA),
          tupleToRapier(joint.anchorB),
          { x: 1, y: 0, z: 0 },
        ),
        partA.body,
        partB.body,
        true,
      ) as RAPIER.RevoluteImpulseJoint;
      constraint.setLimits(joint.angularLimits.x[0], joint.angularLimits.x[1]);
      constraint.setContactsEnabled(false);
      joints.set(joint.name, {
        definition: joint,
        joint: constraint,
      });
      continue;
    }
    const constraint = world.createImpulseJoint(data, partA.body, partB.body, true);
    joints.set(joint.name, {
      definition: joint,
      joint: constraint,
    });
    if (joint.kind === 'hinge' && joint.limits) {
      const hinge = constraint as RAPIER.RevoluteImpulseJoint;
      hinge.setLimits(joint.limits[0], joint.limits[1]);
      if (joint.name === 'kneeL') {
        leftKneeJoint = hinge;
        leftKneeLimits = joint.limits;
        leftKneeDef = joint;
      }
    }
    constraint.setContactsEnabled(false);
  }

  const kneeSetup = (() => {
    const def = leftKneeDef;
    if (!leftKneeJoint || !leftKneeLimits || !def || !def.axis) {
      throw new Error('Missing left knee revolute joint configuration');
    }
    const partA = parts.get(def.a);
    const partB = parts.get(def.b);
    if (!partA || !partB) throw new Error('Missing left knee rigid bodies');
    return {
      joint: leftKneeJoint,
      limits: leftKneeLimits,
      def,
      axis: def.axis,
      partA,
      partB,
    };
  })();
  let kneeJoint = kneeSetup.joint;
  const kneeLimits = kneeSetup.limits;
  let leftKneeMotorActive = false;

  function restorePassiveLeftKneeJoint(): void {
    world.removeImpulseJoint(kneeJoint, true);
    const passiveJoint = world.createImpulseJoint(
      RAPIER.JointData.revolute(
        tupleToRapier(kneeSetup.def.anchorA),
        tupleToRapier(kneeSetup.def.anchorB),
        tupleToRapier(kneeSetup.axis),
      ),
      kneeSetup.partA.body,
      kneeSetup.partB.body,
      true,
    ) as RAPIER.RevoluteImpulseJoint;
    passiveJoint.setLimits(kneeLimits[0], kneeLimits[1]);
    passiveJoint.setContactsEnabled(false);
    kneeJoint = passiveJoint;
    joints.set('kneeL', {
      definition: kneeSetup.def,
      joint: passiveJoint,
    });
    leftKneeMotorActive = false;
    kneeMotorState = {
      ...kneeMotorState,
      enabled: false,
    };
  }

  const handle: RagdollHandle = {
    parts,
    joints,
    colliderHandles,
    get leftKneeJoint() {
      return kneeJoint;
    },
    setEnabled(nextEnabled: boolean) {
      enabled = nextEnabled;
      for (const part of parts.values()) {
        part.body.setEnabled(nextEnabled);
        part.collider.setEnabled(nextEnabled);
        part.mesh.visible = nextEnabled;
        if (nextEnabled) part.body.wakeUp();
      }
    },
    isEnabled() {
      return enabled;
    },
    sync() {
      for (const part of parts.values()) {
        const translation = part.body.translation();
        const rotation = part.body.rotation();
        part.mesh.position.set(translation.x, translation.y, translation.z);
        part.mesh.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w);
      }
    },
    resetToCanonical(nextGroundPosition: THREE.Vector3, yaw: number) {
      const yawQuaternion = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
      for (const part of parts.values()) {
        const offset = new THREE.Vector3(
          part.def.canonicalCenter[0],
          part.def.canonicalCenter[1],
          part.def.canonicalCenter[2],
        ).applyQuaternion(yawQuaternion);
        const position = nextGroundPosition.clone().add(offset);
        part.body.setTranslation(position, true);
        part.body.setRotation(yawQuaternion, true);
        part.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        part.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
        part.body.wakeUp();
        part.mesh.position.copy(position);
        part.mesh.quaternion.copy(yawQuaternion);
      }
    },
    applyPose(poses: Map<SegmentId, SegmentPose>) {
      const lift = new THREE.Vector3(0, 0.015, 0);
      for (const part of parts.values()) {
        const pose = poses.get(part.id);
        if (!pose) continue;
        part.body.setTranslation(pose.position.clone().add(lift), true);
        part.body.setRotation(pose.quaternion, true);
        part.body.setLinvel(pose.linearVelocity, true);
        part.body.setAngvel(pose.angularVelocity, true);
        part.body.wakeUp();
      }
      handle.sync();
    },
    setLeftKneeMotorControl(control: KneeMotorControl) {
      if (
        !Number.isFinite(control.targetAngle) ||
        !Number.isFinite(control.stiffness) ||
        !Number.isFinite(control.damping) ||
        control.stiffness < 0 ||
        control.damping < 0
      ) {
        throw new RangeError('Knee motor target must be finite; stiffness and damping must be finite and non-negative');
      }

      const targetAngle = THREE.MathUtils.clamp(control.targetAngle, kneeLimits[0], kneeLimits[1]);
      if (control.enabled) {
        if (control.stiffness === 0 && control.damping === 0) {
          if (leftKneeMotorActive) restorePassiveLeftKneeJoint();
          return;
        }
        kneeJoint.configureMotorModel(RAPIER.MotorModel.ForceBased);
        kneeJoint.configureMotorPosition(targetAngle, control.stiffness, control.damping);
        leftKneeMotorActive = true;
        kneeMotorState = {
          enabled: true,
          targetAngle,
          stiffness: control.stiffness,
          damping: control.damping,
          model: 'ForceBased',
        };
      } else if (leftKneeMotorActive) {
        restorePassiveLeftKneeJoint();
      }
    },
    getLeftKneeMotorState() {
      return { ...kneeMotorState };
    },
    push(deltaVelocity: THREE.Vector3) {
      for (const part of parts.values()) {
        const factor = part.id === 'torso' ? 1.15 : 0.9;
        const impulse = deltaVelocity.clone().multiplyScalar(part.body.mass() * factor);
        part.body.applyImpulse(impulse, true);
      }
    },
    getTorsoPosition(out: THREE.Vector3) {
      const torso = parts.get('torso');
      if (!torso) return out.set(0, 1, 0);
      const translation = torso.body.translation();
      return out.set(translation.x, translation.y, translation.z);
    },
    getTorsoVelocity() {
      const torso = parts.get('torso');
      if (!torso) return new THREE.Vector3();
      const velocity = torso.body.linvel();
      return new THREE.Vector3(velocity.x, velocity.y, velocity.z);
    },
    getTorsoForwardYaw() {
      const torso = parts.get('torso');
      if (!torso) return 0;
      const rotation = torso.body.rotation();
      const quaternion = new THREE.Quaternion(rotation.x, rotation.y, rotation.z, rotation.w);
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(quaternion);
      if (Math.hypot(forward.x, forward.z) < 0.05) return 0;
      return Math.atan2(-forward.x, -forward.z);
    },
  };

  return handle;
}
