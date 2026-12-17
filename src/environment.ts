import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { Vec3Tuple } from './segments';
import type { PhysicsColliderIdentity, PhysicsMotionType } from './physics-events';

export interface EnvironmentHandle {
  sync: () => void;
  resetProps: () => void;
  groundColliderHandle: number;
  propColliderHandles: Set<number>;
  staticColliderHandles: Set<number>;
  collisionRegistrations: EnvironmentColliderRegistration[];
}

export interface EnvironmentColliderRegistration {
  collider: RAPIER.Collider;
  body: RAPIER.RigidBody;
  identity: PhysicsColliderIdentity;
}

interface DynamicProp {
  body: RAPIER.RigidBody;
  mesh: THREE.Mesh;
  initialPosition: THREE.Vector3;
  initialRotation: THREE.Quaternion;
}

const materialCache = new Map<string, THREE.MeshStandardMaterial>();

function material(color: string): THREE.MeshStandardMaterial {
  const cached = materialCache.get(color);
  if (cached) return cached;
  const created = new THREE.MeshStandardMaterial({
    color,
    roughness: 0.88,
    metalness: 0.02,
  });
  materialCache.set(color, created);
  return created;
}

function rapierRotation(rotation: THREE.Euler): RAPIER.Rotation {
  const quaternion = new THREE.Quaternion().setFromEuler(rotation);
  return { x: quaternion.x, y: quaternion.y, z: quaternion.z, w: quaternion.w };
}

export function createEnvironment(world: RAPIER.World, scene: THREE.Scene): EnvironmentHandle {
  const propColliderHandles = new Set<number>();
  const staticColliderHandles = new Set<number>();
  const collisionRegistrations: EnvironmentColliderRegistration[] = [];
  const props: DynamicProp[] = [];
  let staticColliderIndex = 0;
  let boxPropIndex = 0;
  let ballPropIndex = 0;
  let barrelPropIndex = 0;

  function registerCollisionCollider(
    collider: RAPIER.Collider,
    body: RAPIER.RigidBody,
    entityId: string,
    motionType: PhysicsMotionType,
  ): void {
    collisionRegistrations.push({
      collider,
      body,
      identity: {
        entityId,
        colliderId: `${entityId}/collider`,
        bodyPart: null,
        surfaceType: 'Unknown',
        motionType,
      },
    });
  }

  function addStaticBox(
    size: Vec3Tuple,
    position: Vec3Tuple,
    color: string,
    rotation: Vec3Tuple = [0, 0, 0],
  ): RAPIER.Collider {
    const euler = new THREE.Euler(rotation[0], rotation[1], rotation[2]);
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed()
        .setTranslation(position[0], position[1], position[2])
        .setRotation(rapierRotation(euler)),
    );
    const collider = world.createCollider(
      RAPIER.ColliderDesc.cuboid(size[0] / 2, size[1] / 2, size[2] / 2)
        .setFriction(0.85)
        .setRestitution(0)
        .setActiveEvents(
          RAPIER.ActiveEvents.COLLISION_EVENTS |
          RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS,
        ),
      body,
    );
    staticColliderHandles.add(collider.handle);
    const entityId = `environment:static:${staticColliderIndex.toString().padStart(3, '0')}`;
    staticColliderIndex += 1;
    registerCollisionCollider(collider, body, entityId, 'fixed');

    const mesh = new THREE.Mesh(new THREE.BoxGeometry(size[0], size[1], size[2]), material(color));
    mesh.position.set(position[0], position[1], position[2]);
    mesh.rotation.copy(euler);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    return collider;
  }

  function addSteps(
    topHeight: number,
    stepHeight: number,
    stepDepth: number,
    width: number,
    origin: THREE.Vector3,
    direction: 'south' | 'east',
    color: string,
  ): void {
    const count = Math.round(topHeight / stepHeight);
    for (let i = 0; i < count; i += 1) {
      const stepTop = topHeight - i * stepHeight;
      const centreAlong = (i + 0.5) * stepDepth;
      const position =
        direction === 'south'
          ? ([origin.x, stepTop / 2, origin.z + centreAlong] as Vec3Tuple)
          : ([origin.x + centreAlong, stepTop / 2, origin.z] as Vec3Tuple);
      const size =
        direction === 'south'
          ? ([width, stepTop, stepDepth] as Vec3Tuple)
          : ([stepDepth, stepTop, width] as Vec3Tuple);
      addStaticBox(size, position, color);
    }
  }

  function addDynamicBox(
    size: Vec3Tuple,
    position: Vec3Tuple,
    color: string,
    rotationY = 0,
  ): void {
    const euler = new THREE.Euler(0, rotationY, 0);
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(position[0], position[1], position[2])
        .setRotation(rapierRotation(euler))
        .setLinearDamping(0.05)
        .setAngularDamping(0.12),
    );
    const collider = world.createCollider(
      RAPIER.ColliderDesc.cuboid(size[0] / 2, size[1] / 2, size[2] / 2)
        .setFriction(0.7)
        .setRestitution(0.08)
        .setDensity(0.8)
        .setContactForceEventThreshold(1.5)
        .setActiveEvents(
          RAPIER.ActiveEvents.COLLISION_EVENTS |
          RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS,
        ),
      body,
    );
    propColliderHandles.add(collider.handle);
    const entityId = `environment:prop:box:${boxPropIndex.toString().padStart(3, '0')}`;
    boxPropIndex += 1;
    registerCollisionCollider(collider, body, entityId, 'dynamic');
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(size[0], size[1], size[2]), material(color));
    mesh.position.set(position[0], position[1], position[2]);
    mesh.rotation.copy(euler);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    props.push({
      body,
      mesh,
      initialPosition: new THREE.Vector3(position[0], position[1], position[2]),
      initialRotation: new THREE.Quaternion().setFromEuler(euler),
    });
  }

  function addDynamicBall(radius: number, position: Vec3Tuple, color: string): void {
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(position[0], position[1], position[2])
        .setLinearDamping(0.02)
        .setAngularDamping(0.08),
    );
    const collider = world.createCollider(
      RAPIER.ColliderDesc.ball(radius)
        .setFriction(0.65)
        .setRestitution(0.25)
        .setDensity(0.7)
        .setContactForceEventThreshold(1.5)
        .setActiveEvents(
          RAPIER.ActiveEvents.COLLISION_EVENTS |
          RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS,
        ),
      body,
    );
    propColliderHandles.add(collider.handle);
    const entityId = `environment:prop:ball:${ballPropIndex.toString().padStart(3, '0')}`;
    ballPropIndex += 1;
    registerCollisionCollider(collider, body, entityId, 'dynamic');
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 28, 20), material(color));
    mesh.position.set(position[0], position[1], position[2]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    props.push({
      body,
      mesh,
      initialPosition: new THREE.Vector3(position[0], position[1], position[2]),
      initialRotation: new THREE.Quaternion(),
    });
  }

  function addDynamicBarrel(radius: number, height: number, position: Vec3Tuple, color: string): void {
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(position[0], position[1], position[2])
        .setLinearDamping(0.05)
        .setAngularDamping(0.12),
    );
    const collider = world.createCollider(
      RAPIER.ColliderDesc.cylinder(height / 2, radius)
        .setFriction(0.7)
        .setRestitution(0.08)
        .setDensity(0.8)
        .setContactForceEventThreshold(1.5)
        .setActiveEvents(
          RAPIER.ActiveEvents.COLLISION_EVENTS |
          RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS,
        ),
      body,
    );
    propColliderHandles.add(collider.handle);
    const entityId = `environment:prop:barrel:${barrelPropIndex.toString().padStart(3, '0')}`;
    barrelPropIndex += 1;
    registerCollisionCollider(collider, body, entityId, 'dynamic');
    const mesh = new THREE.Mesh(
      new THREE.CylinderGeometry(radius, radius, height, 20),
      material(color),
    );
    mesh.position.set(position[0], position[1], position[2]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
    props.push({
      body,
      mesh,
      initialPosition: new THREE.Vector3(position[0], position[1], position[2]),
      initialRotation: new THREE.Quaternion(),
    });
  }

  // Ground and low boundary walls.
  const groundCollider = addStaticBox([44, 1, 44], [0, -0.5, 0], '#687786');
  addStaticBox([44, 1, 0.5], [0, 0.5, -20], '#8393a5');
  addStaticBox([44, 1, 0.5], [0, 0.5, 20], '#8393a5');
  addStaticBox([0.5, 1, 44], [-20, 0.5, 0], '#8393a5');
  addStaticBox([0.5, 1, 44], [20, 0.5, 0], '#8393a5');

  const grid = new THREE.GridHelper(44, 44, 0xd7e3ec, 0x77899a);
  grid.position.y = 0.012;
  grid.material.transparent = true;
  grid.material.opacity = 0.32;
  scene.add(grid);

  // Low platform with a south ramp and east stairs.
  addStaticBox([4, 1.5, 4], [-6, 0.75, -5], '#4f83a8');
  addStaticBox([3.2, 0.25, 4.2], [-6, 0.75, -1.05], '#6ba0c4', [0.36, 0, 0]);
  addSteps(1.5, 0.25, 0.38, 3, new THREE.Vector3(-4, 0, -5), 'east', '#598db1');

  // Tall platform with a west ramp and south stairs.
  addStaticBox([4.5, 3.5, 4.5], [7, 1.75, -10], '#7a6a9f');
  addStaticBox([9.4, 0.25, 3], [0.4, 1.75, -10], '#9786bb', [0, 0, 0.39]);
  addSteps(3.5, 0.25, 0.38, 3.4, new THREE.Vector3(7, 0, -7.75), 'south', '#8573ab');

  // High tower for fall experiments, reached by a long south ramp.
  addStaticBox([4, 5, 4], [-10, 2.5, -13], '#b0713c');
  addStaticBox([3, 0.25, 9.6], [-10, 2.5, -6.8], '#c48a50', [0.56, 0, 0]);

  // Scattered static obstacles.
  addStaticBox([1, 0.5, 1], [3, 0.25, 1], '#9aa5a1');
  addStaticBox([1, 1, 1], [-2, 0.5, -2], '#8a9a8e');
  addStaticBox([2, 0.8, 0.8], [4, 0.4, -4], '#a58a6a', [0, 0.35, 0]);
  addStaticBox([6, 1, 0.4], [0, 0.5, -5.5], '#75828f');
  addStaticBox([0.6, 2.2, 0.6], [-4, 1.1, 3], '#7d8a99');
  addStaticBox([3, 0.5, 1], [8, 0.25, 2], '#94a3ad');

  // Uneven ground and ramps for testing balance and rolling contacts.
  addStaticBox([5, 0.24, 3.2], [-14, 0.78, 2.5], '#75846f', [0, 0, 0.16]);
  addStaticBox([2.2, 0.2, 2], [-17, 0.1, 7], '#7e8d75');
  addStaticBox([1.8, 0.52, 1.8], [-14.8, 0.26, 7], '#879478');
  addStaticBox([2, 0.88, 2], [-12.5, 0.44, 7], '#788873');
  addStaticBox([4.5, 0.24, 4], [-14, 1.42, 12], '#778673', [0, 0, -0.14]);

  // Raised platforms joined by a narrow bridge.
  addStaticBox([1.2, 2.4, 1.2], [13, 1.2, -4], '#697c8a');
  addStaticBox([1.2, 2.4, 1.2], [13, 1.2, 4], '#697c8a');
  addStaticBox([2.4, 0.3, 9], [13, 2.55, 0], '#7e91a0');
  addStaticBox([0.14, 0.5, 8.6], [11.88, 2.92, 0], '#8798a5');
  addStaticBox([0.14, 0.5, 8.6], [14.12, 2.92, 0], '#8798a5');
  addStaticBox([4, 0.6, 3], [16, 0.3, 10], '#6688a0');
  addStaticBox([5, 0.22, 2.5], [12, 0.5, 10], '#7b9bb0', [0, 0, -0.12]);

  // Two stair layouts with different riser heights and tread depths.
  addSteps(1.8, 0.3, 0.3, 2.4, new THREE.Vector3(-17, 0, -12), 'east', '#71879a');
  addSteps(2, 0.4, 0.5, 2.4, new THREE.Vector3(16, 0, -14), 'south', '#7b7799');

  // Pushable physics props.
  addDynamicBox([0.65, 0.65, 0.65], [2.6, 0.35, 3.2], '#c96f4a', 0.2);
  addDynamicBox([0.65, 0.65, 0.65], [3.45, 0.35, 2.35], '#d98a55', -0.3);
  addDynamicBox([0.65, 0.65, 0.65], [2.9, 1.02, 2.8], '#c96f4a', 0.45);
  addDynamicBox([2.2, 0.18, 0.5], [1.2, 0.2, -1.2], '#a97c50', 0.35);
  addDynamicBall(0.45, [-1.7, 0.5, 4.3], '#5777a8');
  addDynamicBox([0.8, 0.8, 0.8], [9, 0.4, 12], '#b8764f', 0.18);
  addDynamicBox([0.8, 0.8, 0.8], [9.9, 0.4, 12.1], '#cc895e', -0.12);
  addDynamicBarrel(0.42, 1.05, [-7.5, 0.525, 12], '#a96e46');
  addDynamicBarrel(0.36, 0.9, [4.5, 0.45, -14], '#8f684f');

  return {
    groundColliderHandle: groundCollider.handle,
    propColliderHandles,
    staticColliderHandles,
    collisionRegistrations,
    sync() {
      for (const prop of props) {
        const translation = prop.body.translation();
        const rotation = prop.body.rotation();
        prop.mesh.position.set(translation.x, translation.y, translation.z);
        prop.mesh.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w);
      }
    },
    resetProps() {
      for (const prop of props) {
        prop.body.setTranslation(prop.initialPosition, true);
        prop.body.setRotation(prop.initialRotation, true);
        prop.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        prop.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
        prop.body.wakeUp();
      }
    },
  };
}
