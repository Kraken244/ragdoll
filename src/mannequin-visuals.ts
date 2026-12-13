import * as THREE from 'three';
import type { SegmentId } from './segments';

const materials = new Map<string, THREE.MeshStandardMaterial>();

function material(color: string): THREE.MeshStandardMaterial {
  let value = materials.get(color);
  if (!value) {
    value = new THREE.MeshStandardMaterial({ color, roughness: 0.72, metalness: 0.02 });
    materials.set(color, value);
  }
  return value;
}

export function getMannequinColor(id: SegmentId): string {
  if (id === 'torso') return '#718096';
  if (id === 'head') return '#d9e0e7';
  if (id === 'neck') return '#aab6c2';
  if (id.startsWith('upperArm') || id.startsWith('thigh')) return '#91a0af';
  return '#c6d0d9';
}

function addBox(
  parent: THREE.Object3D,
  size: [number, number, number],
  position: [number, number, number],
  color: string,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material(color));
  mesh.position.set(...position);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function addSphere(
  parent: THREE.Object3D,
  radius: number,
  position: [number, number, number],
  color: string,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 12, 8), material(color));
  mesh.position.set(...position);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function addSideDetails(
  meshes: ReadonlyMap<SegmentId, THREE.Mesh>,
  side: 'L' | 'R',
): void {
  const accent = side === 'L' ? '#32a6b5' : '#d78a4c';
  const upperArm = meshes.get(side === 'L' ? 'upperArmL' : 'upperArmR');
  const forearm = meshes.get(side === 'L' ? 'forearmL' : 'forearmR');
  const thigh = meshes.get(side === 'L' ? 'thighL' : 'thighR');
  const shin = meshes.get(side === 'L' ? 'shinL' : 'shinR');

  if (upperArm) addBox(upperArm, [0.07, 0.07, 0.006], [0, 0.04, -0.063], accent);
  if (forearm) addBox(forearm, [0.085, 0.025, 0.006], [0, -0.105, -0.052], accent);
  if (thigh) addBox(thigh, [0.075, 0.055, 0.006], [0, 0.045, -0.083], accent);
  if (shin) addBox(shin, [0.08, 0.02, 0.006], [0, -0.12, -0.068], accent);

  if (forearm) {
    const hand = new THREE.Group();
    hand.position.set(0, -0.15, 0);
    forearm.add(hand);
    addBox(hand, [0.075, 0.085, 0.06], [0, -0.04, -0.01], '#d9e0e7');
    for (const x of [-0.025, -0.008, 0.009, 0.026]) {
      addBox(hand, [0.012, 0.04, 0.023], [x, -0.095, -0.012], '#e8edf1');
    }
    addBox(hand, [0.035, 0.014, 0.022], [side === 'L' ? -0.047 : 0.047, -0.045, -0.012], '#e8edf1');
  }

  if (shin) {
    const foot = new THREE.Group();
    foot.position.set(0, -0.18, 0);
    shin.add(foot);
    addBox(foot, [0.16, 0.07, 0.27], [0, -0.025, -0.075], '#c6d0d9');
    addBox(foot, [0.065, 0.006, 0.09], [0, 0.012, -0.07], accent);
    for (const x of [-0.052, -0.018, 0.018, 0.052]) {
      addBox(foot, [0.025, 0.02, 0.045], [x, -0.02, -0.19], '#e0e6eb');
    }
  }
}

export function addMannequinDetails(meshes: ReadonlyMap<SegmentId, THREE.Mesh>): void {
  const head = meshes.get('head');
  if (head) {
    addSphere(head, 0.014, [-0.045, 0.035, -0.137], '#263746');
    addSphere(head, 0.014, [0.045, 0.035, -0.137], '#263746');
    addBox(head, [0.052, 0.006, 0.005], [0, -0.038, -0.146], '#596673');
  }

  const torso = meshes.get('torso');
  if (torso) {
    addBox(torso, [0.15, 0.105, 0.006], [0, 0.105, -0.123], '#4a9eae');
    addBox(torso, [0.12, 0.065, 0.006], [0, 0.11, 0.123], '#3c4b5a');
    addSphere(torso, 0.03, [0, 0.31, 0], '#e0b15a');
    addSphere(torso, 0.05, [-0.32, 0.2, 0], '#e0b15a');
    addSphere(torso, 0.05, [0.32, 0.2, 0], '#e0b15a');
    addSphere(torso, 0.055, [-0.12, -0.28, 0], '#e0b15a');
    addSphere(torso, 0.055, [0.12, -0.28, 0], '#e0b15a');
  }

  const neck = meshes.get('neck');
  if (neck) addSphere(neck, 0.027, [0, 0.05, 0], '#e0b15a');

  for (const side of ['L', 'R'] as const) {
    const forearm = meshes.get(side === 'L' ? 'forearmL' : 'forearmR');
    const shin = meshes.get(side === 'L' ? 'shinL' : 'shinR');
    if (forearm) addSphere(forearm, 0.04, [0, 0.15, 0], '#e0b15a');
    if (shin) addSphere(shin, 0.05, [0, 0.2, 0], '#e0b15a');
    addSideDetails(meshes, side);
  }
}
