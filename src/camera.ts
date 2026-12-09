import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';

export interface CameraHandle {
  yaw: number;
  pitch: number;
  distance: number;
  addLook: (dx: number, dy: number) => void;
  addZoom: (deltaY: number) => void;
  snapTo: (focus: THREE.Vector3, yaw?: number, pitch?: number, distance?: number) => void;
  update: (
    deltaTime: number,
    focus: THREE.Vector3,
    world: RAPIER.World,
    excludeBody?: RAPIER.RigidBody,
    filterPredicate?: (collider: RAPIER.Collider) => boolean,
  ) => void;
  getForward: (out: THREE.Vector3) => THREE.Vector3;
  getRight: (out: THREE.Vector3) => THREE.Vector3;
}

function shortestAngleDelta(from: number, to: number): number {
  let delta = (to - from) % (Math.PI * 2);
  if (delta > Math.PI) delta -= Math.PI * 2;
  if (delta < -Math.PI) delta += Math.PI * 2;
  return delta;
}

export function createCameraRig(camera: THREE.PerspectiveCamera): CameraHandle {
  let yaw = 0;
  let pitch = 0.32;
  let distance = 5.2;
  let smoothYaw = yaw;
  let smoothPitch = pitch;
  let smoothDistance = distance;
  const smoothedFocus = new THREE.Vector3(0, 1.5, 5);
  let hasFocus = false;

  const handle: CameraHandle = {
    get yaw() {
      return yaw;
    },
    set yaw(value: number) {
      yaw = value;
    },
    get pitch() {
      return pitch;
    },
    set pitch(value: number) {
      pitch = value;
    },
    get distance() {
      return distance;
    },
    set distance(value: number) {
      distance = value;
    },
    addLook(dx: number, dy: number) {
      yaw -= dx * 0.0024;
      pitch = THREE.MathUtils.clamp(pitch + dy * 0.0018, -0.12, 1.15);
    },
    addZoom(deltaY: number) {
      distance = THREE.MathUtils.clamp(distance + deltaY * 0.01, 2.5, 8);
    },
    snapTo(focus: THREE.Vector3, nextYaw = yaw, nextPitch = pitch, nextDistance = distance) {
      yaw = nextYaw;
      pitch = nextPitch;
      distance = nextDistance;
      smoothYaw = yaw;
      smoothPitch = pitch;
      smoothDistance = distance;
      smoothedFocus.copy(focus);
      hasFocus = true;
    },
    update(
      deltaTime: number,
      focus: THREE.Vector3,
      world: RAPIER.World,
      excludeBody?: RAPIER.RigidBody,
      filterPredicate?: (collider: RAPIER.Collider) => boolean,
    ) {
      if (!hasFocus) {
        smoothedFocus.copy(focus);
        hasFocus = true;
      } else {
        const focusFactor = 1 - Math.exp(-11 * Math.max(deltaTime, 0.0001));
        smoothedFocus.lerp(focus, focusFactor);
      }

      const smoothFactor = 1 - Math.exp(-18 * Math.max(deltaTime, 0.0001));
      smoothYaw += shortestAngleDelta(smoothYaw, yaw) * smoothFactor;
      smoothPitch = THREE.MathUtils.lerp(smoothPitch, pitch, smoothFactor);
      smoothDistance = THREE.MathUtils.lerp(smoothDistance, distance, smoothFactor);

      const horizontal = Math.cos(smoothPitch);
      const offsetDirection = new THREE.Vector3(
        Math.sin(smoothYaw) * horizontal,
        Math.sin(smoothPitch),
        Math.cos(smoothYaw) * horizontal,
      ).normalize();

      let effectiveDistance = smoothDistance;
      const ray = new RAPIER.Ray(smoothedFocus, offsetDirection);
      const maxDistance = Math.max(0.5, smoothDistance - 0.25);
      const hit = world.castRay(
        ray,
        maxDistance,
        true,
        undefined,
        undefined,
        undefined,
        excludeBody,
        filterPredicate ?? ((collider) => collider.handle !== -1),
      );
      if (hit) {
        effectiveDistance = Math.max(0.45, hit.timeOfImpact - 0.18);
      }

      camera.position.copy(smoothedFocus).addScaledVector(offsetDirection, effectiveDistance);
      camera.lookAt(smoothedFocus);
    },
    getForward(out: THREE.Vector3) {
      return out.set(-Math.sin(smoothYaw), 0, -Math.cos(smoothYaw));
    },
    getRight(out: THREE.Vector3) {
      return out.set(Math.cos(smoothYaw), 0, -Math.sin(smoothYaw));
    },
  };

  return handle;
}
