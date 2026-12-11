import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { getSegmentDef, type SegmentId } from './segments';
import type { SegmentPose } from './ragdoll';

export interface PlayerMoveInput {
  forward: number;
  right: number;
  sprint: boolean;
  jump: boolean;
}

export interface PlayerHandle {
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  group: THREE.Group;
  update: (deltaTime: number, move: PlayerMoveInput, cameraYaw: number) => void;
  syncVisual: (deltaTime: number) => void;
  setEnabled: (enabled: boolean) => void;
  placeAt: (groundPosition: THREE.Vector3, yaw: number) => void;
  getGroundPosition: (out: THREE.Vector3) => THREE.Vector3;
  getCapsulePosition: (out: THREE.Vector3) => THREE.Vector3;
  getVelocity: () => THREE.Vector3;
  getVerticalVelocity: () => number;
  getYaw: () => number;
  getYawRate: () => number;
  isGrounded: () => boolean;
  collectSegmentPoses: () => Map<SegmentId, SegmentPose>;
}

const CAPSULE_RADIUS = 0.3;
const CAPSULE_HALF_HEIGHT = 0.55;
const CAPSULE_CENTER_HEIGHT = CAPSULE_RADIUS + CAPSULE_HALF_HEIGHT;
const GRAVITY = -20;
const JUMP_VELOCITY = 7.2;
const WALK_SPEED = 3.8;
const RUN_SPEED = 7.0;

function dampAngle(current: number, target: number, lambda: number, dt: number): number {
  let delta = (target - current) % (Math.PI * 2);
  if (delta > Math.PI) delta -= Math.PI * 2;
  if (delta < -Math.PI) delta += Math.PI * 2;
  return current + delta * (1 - Math.exp(-lambda * dt));
}

function segmentMesh(id: SegmentId, jointColor = '#334155'): THREE.Mesh {
  const def = getSegmentDef(id);
  const material = new THREE.MeshStandardMaterial({
    color: jointColor === '#334155' && def.shape === 'ball' ? def.color : def.color,
    roughness: 0.65,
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

function jointSphere(radius: number): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(radius, 16, 12),
    new THREE.MeshStandardMaterial({ color: '#263241', roughness: 0.55 }),
  );
  mesh.castShadow = true;
  return mesh;
}

export function createPlayer(
  world: RAPIER.World,
  scene: THREE.Scene,
  spawnGround: THREE.Vector3,
): PlayerHandle {
  const capsuleBody = world.createRigidBody(
    RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(
      spawnGround.x,
      spawnGround.y + CAPSULE_CENTER_HEIGHT,
      spawnGround.z,
    ),
  );
  const capsuleCollider = world.createCollider(
    RAPIER.ColliderDesc.capsule(CAPSULE_HALF_HEIGHT, CAPSULE_RADIUS)
      .setFriction(0.15)
      .setRestitution(0)
      .setDensity(1)
      .setContactForceEventThreshold(1.5),
    capsuleBody,
  );

  const controller = world.createCharacterController(0.02);
  controller.setUp({ x: 0, y: 1, z: 0 });
  controller.enableAutostep(0.28, 0.25, false);
  controller.enableSnapToGround(0.6);
  controller.setMaxSlopeClimbAngle(THREE.MathUtils.degToRad(55));
  controller.setMinSlopeSlideAngle(THREE.MathUtils.degToRad(62));
  controller.setSlideEnabled(true);
  controller.setApplyImpulsesToDynamicBodies(true);
  controller.setCharacterMass(12);

  const group = new THREE.Group();
  group.position.copy(spawnGround);
  scene.add(group);

  const meshes = new Map<SegmentId, THREE.Mesh>();
  const previousSegmentPoses = new Map<SegmentId, SegmentPose>();
  const segmentVelocities = new Map<
    SegmentId,
    { linear: THREE.Vector3; angular: THREE.Vector3 }
  >();

  const torsoPivot = new THREE.Group();
  torsoPivot.position.set(0, 0.87, 0);
  group.add(torsoPivot);

  const torsoMesh = segmentMesh('torso');
  torsoMesh.position.set(0, 0.31, 0);
  torsoPivot.add(torsoMesh);
  meshes.set('torso', torsoMesh);

  const neckYawPivot = new THREE.Group();
  neckYawPivot.position.set(0, 0.62, 0);
  torsoPivot.add(neckYawPivot);

  const neckMesh = segmentMesh('neck');
  neckMesh.position.set(0, 0.04, 0);
  neckYawPivot.add(neckMesh);
  meshes.set('neck', neckMesh);

  const neckPitchPivot = new THREE.Group();
  neckPitchPivot.position.set(0, 0.04, 0);
  neckYawPivot.add(neckPitchPivot);

  const headMesh = segmentMesh('head');
  headMesh.position.set(0, 0.11, 0);
  neckPitchPivot.add(headMesh);
  meshes.set('head', headMesh);

  function buildArm(side: 'L' | 'R'): { shoulder: THREE.Group; elbow: THREE.Group } {
    const sign = side === 'L' ? -1 : 1;
    const upperId: SegmentId = side === 'L' ? 'upperArmL' : 'upperArmR';
    const foreId: SegmentId = side === 'L' ? 'forearmL' : 'forearmR';

    const shoulder = new THREE.Group();
    shoulder.position.set(sign * 0.32, 0.51, 0);
    torsoPivot.add(shoulder);
    shoulder.add(jointSphere(0.085));

    const upperMesh = segmentMesh(upperId);
    upperMesh.position.set(0, -0.17, 0);
    shoulder.add(upperMesh);
    meshes.set(upperId, upperMesh);

    const elbow = new THREE.Group();
    elbow.position.set(0, -0.34, 0);
    shoulder.add(elbow);
    elbow.add(jointSphere(0.065));

    const foreMesh = segmentMesh(foreId);
    foreMesh.position.set(0, -0.15, 0);
    elbow.add(foreMesh);
    meshes.set(foreId, foreMesh);

    return { shoulder, elbow };
  }

  function buildLeg(side: 'L' | 'R'): { hip: THREE.Group; knee: THREE.Group } {
    const sign = side === 'L' ? -1 : 1;
    const thighId: SegmentId = side === 'L' ? 'thighL' : 'thighR';
    const shinId: SegmentId = side === 'L' ? 'shinL' : 'shinR';

    const hip = new THREE.Group();
    hip.position.set(sign * 0.12, 0.03, 0);
    torsoPivot.add(hip);
    hip.add(jointSphere(0.095));

    const thighMesh = segmentMesh(thighId);
    thighMesh.position.set(0, -0.21, 0);
    hip.add(thighMesh);
    meshes.set(thighId, thighMesh);

    const knee = new THREE.Group();
    knee.position.set(0, -0.42, 0);
    hip.add(knee);
    knee.add(jointSphere(0.08));

    const shinMesh = segmentMesh(shinId);
    shinMesh.position.set(0, -0.2, 0);
    knee.add(shinMesh);
    meshes.set(shinId, shinMesh);

    return { hip, knee };
  }

  const armL = buildArm('L');
  const armR = buildArm('R');
  const legL = buildLeg('L');
  const legR = buildLeg('R');

  const pivots = [torsoPivot, neckYawPivot, neckPitchPivot, armL.shoulder, armL.elbow, armR.shoulder, armR.elbow, legL.hip, legL.knee, legR.hip, legR.knee];

  let enabled = true;
  let yaw = 0;
  let yawRate = 0;
  let grounded = false;
  let verticalVelocity = -1;
  let horizontalVelocity = new THREE.Vector3();
  let actualVelocity = new THREE.Vector3();
  let walkPhase = 0;

  function resetPoseRotations(): void {
    for (const pivot of pivots) pivot.rotation.set(0, 0, 0);
    torsoPivot.position.y = 0.87;
    walkPhase = 0;
  }

  function syncVisualInternal(): void {
    const translation = capsuleBody.translation();
    group.position.set(translation.x, translation.y - CAPSULE_CENTER_HEIGHT, translation.z);
    group.rotation.set(0, yaw, 0);
    group.updateMatrixWorld(true);
  }

  function updateSegmentVelocities(deltaTime: number): void {
    group.updateMatrixWorld(true);
    for (const [id, mesh] of meshes) {
      const current = {
        position: new THREE.Vector3(),
        quaternion: new THREE.Quaternion(),
      };
      mesh.getWorldPosition(current.position);
      mesh.getWorldQuaternion(current.quaternion);

      const previous = previousSegmentPoses.get(id);
      const velocity = segmentVelocities.get(id) ?? {
        linear: new THREE.Vector3(),
        angular: new THREE.Vector3(),
      };
      if (previous && deltaTime > 0) {
        velocity.linear.copy(current.position).sub(previous.position).multiplyScalar(1 / deltaTime);
        const rotationDelta = current.quaternion.clone().multiply(previous.quaternion.clone().invert()).normalize();
        if (rotationDelta.w < 0) {
          rotationDelta.set(-rotationDelta.x, -rotationDelta.y, -rotationDelta.z, -rotationDelta.w);
        }
        const sinHalfAngle = Math.hypot(rotationDelta.x, rotationDelta.y, rotationDelta.z);
        if (sinHalfAngle > 1e-6) {
          velocity.angular
            .set(rotationDelta.x, rotationDelta.y, rotationDelta.z)
            .multiplyScalar((2 * Math.atan2(sinHalfAngle, rotationDelta.w)) / (sinHalfAngle * deltaTime));
        } else {
          velocity.angular.set(0, 0, 0);
        }
      } else {
        velocity.linear.set(0, 0, 0);
        velocity.angular.set(0, 0, 0);
      }

      previousSegmentPoses.set(id, {
        position: current.position.clone(),
        quaternion: current.quaternion.clone(),
        linearVelocity: new THREE.Vector3(),
        angularVelocity: new THREE.Vector3(),
      });
      segmentVelocities.set(id, velocity);
    }
  }

  function resetSegmentVelocities(): void {
    updateSegmentVelocities(0);
  }

  function applyProceduralPose(deltaTime: number): void {
    const horizontalSpeed = Math.hypot(actualVelocity.x, actualVelocity.z);
    const speedAmount = THREE.MathUtils.clamp(horizontalSpeed / 4, 0, 1);

    if (horizontalSpeed > 0.15 && grounded) {
      walkPhase += deltaTime * (4.2 + horizontalSpeed * 1.35);
    }

    const swing = Math.sin(walkPhase);
    const legSwing = 0.62 * speedAmount;
    const armSwing = 0.5 * speedAmount;

    let hipL = swing * legSwing;
    let hipR = -swing * legSwing;
    let kneeL = -(0.08 + 0.5 * speedAmount * Math.max(0, -swing));
    let kneeR = -(0.08 + 0.5 * speedAmount * Math.max(0, swing));
    let shoulderL = -swing * armSwing;
    let shoulderR = swing * armSwing;
    let shoulderLZ = THREE.MathUtils.lerp(0, -0.06, speedAmount);
    let shoulderRZ = THREE.MathUtils.lerp(0, 0.06, speedAmount);
    let elbowL = 0.28 + 0.18 * speedAmount;
    let elbowR = 0.28 + 0.18 * speedAmount;
    let torsoLean = -0.03 - 0.09 * speedAmount;

    if (!grounded) {
      hipL = 0.35;
      hipR = -0.18;
      kneeL = -0.55;
      kneeR = -0.32;
      shoulderL = -0.25;
      shoulderR = 0.3;
      shoulderLZ = -0.38;
      shoulderRZ = 0.38;
      elbowL = 0.55;
      elbowR = 0.45;
      torsoLean = verticalVelocity < 0 ? 0.08 : -0.05;
    }

    const lambda = grounded ? 11 : 7;
    legL.hip.rotation.x = THREE.MathUtils.damp(legL.hip.rotation.x, hipL, lambda, deltaTime);
    legR.hip.rotation.x = THREE.MathUtils.damp(legR.hip.rotation.x, hipR, lambda, deltaTime);
    legL.knee.rotation.x = THREE.MathUtils.damp(legL.knee.rotation.x, kneeL, lambda, deltaTime);
    legR.knee.rotation.x = THREE.MathUtils.damp(legR.knee.rotation.x, kneeR, lambda, deltaTime);
    armL.shoulder.rotation.x = THREE.MathUtils.damp(armL.shoulder.rotation.x, shoulderL, lambda, deltaTime);
    armR.shoulder.rotation.x = THREE.MathUtils.damp(armR.shoulder.rotation.x, shoulderR, lambda, deltaTime);
    armL.shoulder.rotation.z = THREE.MathUtils.damp(armL.shoulder.rotation.z, shoulderLZ, lambda, deltaTime);
    armR.shoulder.rotation.z = THREE.MathUtils.damp(armR.shoulder.rotation.z, shoulderRZ, lambda, deltaTime);
    armL.elbow.rotation.x = THREE.MathUtils.damp(armL.elbow.rotation.x, elbowL, lambda, deltaTime);
    armR.elbow.rotation.x = THREE.MathUtils.damp(armR.elbow.rotation.x, elbowR, lambda, deltaTime);
    torsoPivot.rotation.x = THREE.MathUtils.damp(torsoPivot.rotation.x, torsoLean, lambda, deltaTime);
    neckYawPivot.rotation.y = THREE.MathUtils.damp(neckYawPivot.rotation.y, 0, lambda, deltaTime);
    neckPitchPivot.rotation.x = THREE.MathUtils.damp(neckPitchPivot.rotation.x, -torsoLean * 0.7, lambda, deltaTime);

    const bob = grounded ? Math.abs(Math.sin(walkPhase)) * 0.025 * speedAmount : 0;
    torsoPivot.position.y = THREE.MathUtils.damp(torsoPivot.position.y, 0.87 + bob, 12, deltaTime);
  }

  const handle: PlayerHandle = {
    body: capsuleBody,
    collider: capsuleCollider,
    group,
    update(deltaTime: number, move: PlayerMoveInput, cameraYaw: number) {
      if (!enabled) return;

      const forward = new THREE.Vector3(-Math.sin(cameraYaw), 0, -Math.cos(cameraYaw));
      const right = new THREE.Vector3(Math.cos(cameraYaw), 0, -Math.sin(cameraYaw));
      const wishDirection = forward.multiplyScalar(move.forward).addScaledVector(right, move.right);
      const hasWish = wishDirection.lengthSq() > 0.0001;
      if (hasWish) wishDirection.normalize();

      const targetSpeed = move.sprint ? RUN_SPEED : WALK_SPEED;
      const targetHorizontal = wishDirection.multiplyScalar(hasWish ? targetSpeed : 0);
      const horizontalLambda = grounded ? 14 : 3.5;
      horizontalVelocity.lerp(targetHorizontal, 1 - Math.exp(-horizontalLambda * deltaTime));

      if (grounded && move.jump) {
        verticalVelocity = JUMP_VELOCITY;
        grounded = false;
      } else {
        verticalVelocity += GRAVITY * deltaTime;
      }
      if (grounded && verticalVelocity < -1) verticalVelocity = -1;

      const current = capsuleBody.translation();
      const desired = {
        x: horizontalVelocity.x * deltaTime,
        y: verticalVelocity * deltaTime,
        z: horizontalVelocity.z * deltaTime,
      };

      controller.computeColliderMovement(capsuleCollider, desired, undefined, undefined, (collider) => {
        // The capsule can still be present in queries while disabled; never collide with ourselves.
        return collider.handle !== capsuleCollider.handle;
      });
      const movement = controller.computedMovement();
      grounded = controller.computedGrounded();

      capsuleBody.setNextKinematicTranslation({
        x: current.x + movement.x,
        y: current.y + movement.y,
        z: current.z + movement.z,
      });

      const measuredVelocity = new THREE.Vector3(
        movement.x / deltaTime,
        movement.y / deltaTime,
        movement.z / deltaTime,
      );
      actualVelocity.lerp(measuredVelocity, 0.65);

      if (grounded && verticalVelocity < 0) {
        verticalVelocity = -1;
      }

      if (hasWish) {
        const targetYaw = Math.atan2(-wishDirection.x, -wishDirection.z);
        const previousYaw = yaw;
        yaw = dampAngle(yaw, targetYaw, 13, deltaTime);
        let appliedDelta = (yaw - previousYaw) % (Math.PI * 2);
        if (appliedDelta > Math.PI) appliedDelta -= Math.PI * 2;
        if (appliedDelta < -Math.PI) appliedDelta += Math.PI * 2;
        yawRate = THREE.MathUtils.lerp(yawRate, appliedDelta / deltaTime, 0.7);
      } else {
        yawRate = THREE.MathUtils.lerp(yawRate, 0, 0.7);
      }

      applyProceduralPose(deltaTime);
    },
    syncVisual(deltaTime: number) {
      if (!enabled) return;
      syncVisualInternal();
      updateSegmentVelocities(deltaTime);
    },
    setEnabled(nextEnabled: boolean) {
      enabled = nextEnabled;
      capsuleBody.setEnabled(nextEnabled);
      capsuleCollider.setEnabled(nextEnabled);
      group.visible = nextEnabled;
      if (!nextEnabled) {
        horizontalVelocity.set(0, 0, 0);
        actualVelocity.set(0, 0, 0);
        yawRate = 0;
      }
    },
    placeAt(groundPosition: THREE.Vector3, nextYaw: number) {
      yaw = nextYaw;
      yawRate = 0;
      verticalVelocity = -1;
      grounded = false;
      horizontalVelocity.set(0, 0, 0);
      actualVelocity.set(0, 0, 0);
      resetPoseRotations();
      const centre = {
        x: groundPosition.x,
        y: groundPosition.y + CAPSULE_CENTER_HEIGHT,
        z: groundPosition.z,
      };
      capsuleBody.setTranslation(centre, true);
      capsuleBody.setNextKinematicTranslation(centre);
      syncVisualInternal();
      resetSegmentVelocities();
    },
    getGroundPosition(out: THREE.Vector3) {
      const translation = capsuleBody.translation();
      return out.set(translation.x, translation.y - CAPSULE_CENTER_HEIGHT, translation.z);
    },
    getCapsulePosition(out: THREE.Vector3) {
      const translation = capsuleBody.translation();
      return out.set(translation.x, translation.y, translation.z);
    },
    getVelocity() {
      return actualVelocity.clone();
    },
    getVerticalVelocity() {
      return verticalVelocity;
    },
    getYaw() {
      return yaw;
    },
    getYawRate() {
      return yawRate;
    },
    isGrounded() {
      return grounded;
    },
    collectSegmentPoses() {
      group.updateMatrixWorld(true);
      const poses = new Map<SegmentId, SegmentPose>();
      for (const [id, mesh] of meshes.entries()) {
        const position = new THREE.Vector3();
        const quaternion = new THREE.Quaternion();
        mesh.getWorldPosition(position);
        mesh.getWorldQuaternion(quaternion);
        const velocity = segmentVelocities.get(id);
        poses.set(id, {
          position,
          quaternion,
          linearVelocity: velocity?.linear.clone() ?? new THREE.Vector3(),
          angularVelocity: velocity?.angular.clone() ?? new THREE.Vector3(),
        });
      }
      return poses;
    },
  };

  handle.placeAt(spawnGround, 0);
  return handle;
}
