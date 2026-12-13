import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { RagdollHandle } from './ragdoll';
import type { DebugSelection } from './physics-diagnostics-types';

interface JointOverlay {
  id: string;
  line: THREE.Line;
  anchorA: THREE.Mesh;
  anchorB: THREE.Mesh;
  axesA: THREE.ArrowHelper[];
  axesB: THREE.ArrowHelper[];
  arc: THREE.Line;
}

const AXIS_COLORS = [0xff4d4d, 0x5be37d, 0x4d8dff];

function quaternion(rotation: RAPIER.Rotation): THREE.Quaternion {
  return new THREE.Quaternion(rotation.x, rotation.y, rotation.z, rotation.w);
}

function vector(value: RAPIER.Vector): THREE.Vector3 {
  return new THREE.Vector3(value.x, value.y, value.z);
}

function createMarker(color: number, radius: number): THREE.Mesh {
  return new THREE.Mesh(
    new THREE.SphereGeometry(radius, 12, 8),
    new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.9 }),
  );
}

export class DebugRenderer {
  readonly root = new THREE.Group();
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private readonly axesRoot = new THREE.Group();
  private readonly colliderLines = new THREE.LineSegments(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.88 }),
  );
  private readonly boneLines: THREE.LineSegments;
  private readonly overlays = new Map<string, JointOverlay>();
  private readonly jointPickers = new Map<THREE.Object3D, string>();
  private selection: DebugSelection | null = null;
  private enabled = false;

  constructor(
    private readonly world: RAPIER.World,
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.Camera,
    private readonly ragdoll: RagdollHandle,
  ) {
    this.root.name = 'physics-debug-root';
    this.root.visible = false;
    this.root.add(this.colliderLines, this.axesRoot);
    this.boneLines = new THREE.LineSegments(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: 0xf6d365, depthTest: false }),
    );
    this.root.add(this.boneLines);

    for (const [id, runtime] of ragdoll.joints) {
      const line = new THREE.Line(
        new THREE.BufferGeometry(),
        new THREE.LineBasicMaterial({ color: 0xffffff, depthTest: false }),
      );
      const anchorA = createMarker(0x54d6df, 0.035);
      const anchorB = createMarker(0xffc857, 0.035);
      const axesA = this.createAxes();
      const axesB = this.createAxes();
      const arc = new THREE.Line(
        new THREE.BufferGeometry(),
        new THREE.LineBasicMaterial({ color: 0xffdd66, depthTest: false }),
      );
      this.root.add(line, anchorA, anchorB, ...axesA, ...axesB, arc);
      this.overlays.set(id, { id, line, anchorA, anchorB, axesA, axesB, arc });
      this.jointPickers.set(anchorA, id);
      this.jointPickers.set(anchorB, id);
      void runtime;
    }

    scene.add(this.root);
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  get selected(): DebugSelection | null {
    return this.selection;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.root.visible = enabled;
    if (!enabled) this.selection = null;
  }

  selectAt(clientX: number, clientY: number, rect: DOMRect): DebugSelection | null {
    if (!this.enabled) return null;
    this.pointer.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const pickers = [...this.jointPickers.keys()];
    const jointHit = this.raycaster.intersectObjects(pickers, false)[0];
    if (jointHit) {
      const id = this.jointPickers.get(jointHit.object);
      if (id) {
        const runtime = this.ragdoll.joints.get(id);
        this.selection = runtime ? { kind: 'joint', id, joint: runtime.joint } : null;
        return this.selection;
      }
    }

    const meshes = [...this.ragdoll.parts.values()].map((part) => part.mesh);
    const bodyHit = this.raycaster.intersectObjects(meshes, false)[0];
    if (bodyHit) {
      const part = [...this.ragdoll.parts.values()].find((item) => item.mesh === bodyHit.object);
      if (part) {
        this.selection = { kind: 'body', id: part.id, body: part.body };
        return this.selection;
      }
    }
    this.selection = null;
    return null;
  }

  update(): void {
    if (!this.enabled) return;
    const debugBuffers = this.world.debugRender();
    this.setAttribute(this.colliderLines.geometry, 'position', debugBuffers.vertices, 3);
    this.setAttribute(this.colliderLines.geometry, 'color', debugBuffers.colors, 4);
    this.colliderLines.geometry.computeBoundingSphere();

    const positions: number[] = [];
    for (const runtime of this.ragdoll.joints.values()) {
      const bodyA = runtime.joint.body1();
      const bodyB = runtime.joint.body2();
      const anchorA = vector(runtime.joint.anchor1())
        .applyQuaternion(quaternion(bodyA.rotation()))
        .add(vector(bodyA.translation()));
      const anchorB = vector(runtime.joint.anchor2())
        .applyQuaternion(quaternion(bodyB.rotation()))
        .add(vector(bodyB.translation()));
      positions.push(anchorA.x, anchorA.y, anchorA.z, anchorB.x, anchorB.y, anchorB.z);
      const overlay = this.overlays.get(runtime.definition.name);
      if (!overlay) continue;
      overlay.line.geometry.setFromPoints([anchorA, anchorB]);
      overlay.anchorA.position.copy(anchorA);
      overlay.anchorB.position.copy(anchorB);
      const frameA = quaternion(bodyA.rotation()).multiply(quaternion(runtime.joint.frameX1()));
      const frameB = quaternion(bodyB.rotation()).multiply(quaternion(runtime.joint.frameX2()));
      const selectedJoint = this.selection?.kind === 'joint' && this.selection.id === overlay.id;
      (overlay.line.material as THREE.LineBasicMaterial).color.set(selectedJoint ? 0xfff06a : 0xffffff);
      this.updateAxes(overlay.axesA, anchorA, frameA, selectedJoint);
      this.updateAxes(overlay.axesB, anchorB, frameB, selectedJoint);
      this.updateLimitArc(
        overlay.arc,
        anchorA,
        frameA,
        runtime.definition.limits,
        selectedJoint,
      );
    }
    this.setAttribute(this.boneLines.geometry, 'position', new Float32Array(positions), 3);
    this.boneLines.geometry.computeBoundingSphere();
  }

  dispose(): void {
    this.scene.remove(this.root);
    this.colliderLines.geometry.dispose();
    (this.colliderLines.material as THREE.Material).dispose();
    this.boneLines.geometry.dispose();
    (this.boneLines.material as THREE.Material).dispose();
    for (const overlay of this.overlays.values()) {
      overlay.line.geometry.dispose();
      (overlay.line.material as THREE.Material).dispose();
      overlay.arc.geometry.dispose();
      (overlay.arc.material as THREE.Material).dispose();
      for (const mesh of [overlay.anchorA, overlay.anchorB]) {
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
      }
      for (const arrow of [...overlay.axesA, ...overlay.axesB]) {
        arrow.line.geometry.dispose();
        (arrow.line.material as THREE.Material).dispose();
        arrow.cone.geometry.dispose();
        (arrow.cone.material as THREE.Material).dispose();
      }
    }
  }

  private createAxes(): THREE.ArrowHelper[] {
    const origin = new THREE.Vector3();
    return [
      new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), origin, 0.22, AXIS_COLORS[0], 0.05, 0.035),
      new THREE.ArrowHelper(new THREE.Vector3(0, 1, 0), origin, 0.22, AXIS_COLORS[1], 0.05, 0.035),
      new THREE.ArrowHelper(new THREE.Vector3(0, 0, 1), origin, 0.22, AXIS_COLORS[2], 0.05, 0.035),
    ];
  }

  private updateAxes(
    arrows: THREE.ArrowHelper[],
    origin: THREE.Vector3,
    orientation: THREE.Quaternion,
    visible: boolean,
  ): void {
    const basis = [
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(0, 0, 1),
    ];
    arrows.forEach((arrow, index) => {
      arrow.position.copy(origin);
      arrow.setDirection(basis[index].clone().applyQuaternion(orientation).normalize());
      arrow.visible = visible;
    });
  }

  private updateLimitArc(
    line: THREE.Line,
    origin: THREE.Vector3,
    frame: THREE.Quaternion,
    limits: [number, number] | undefined,
    visible: boolean,
  ): void {
    line.visible = Boolean(limits && visible);
    if (!limits) return;
    const points: THREE.Vector3[] = [];
    const start = limits[0];
    const end = limits[1];
    const steps = 48;
    for (let index = 0; index <= steps; index += 1) {
      const angle = start + ((end - start) * index) / steps;
      const local = new THREE.Vector3(
        0,
        Math.cos(angle) * 0.19,
        Math.sin(angle) * 0.19,
      );
      points.push(origin.clone().add(local.applyQuaternion(frame)));
    }
    line.geometry.setFromPoints(points);
  }

  private setAttribute(
    geometry: THREE.BufferGeometry,
    name: string,
    values: Float32Array,
    itemSize: number,
  ): void {
    const attribute = geometry.getAttribute(name) as THREE.BufferAttribute | undefined;
    if (!attribute || attribute.array.length !== values.length) {
      geometry.setAttribute(name, new THREE.BufferAttribute(values, itemSize));
      return;
    }
    (attribute.array as Float32Array).set(values);
    attribute.needsUpdate = true;
  }
}
