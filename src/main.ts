import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { createEnvironment } from './environment';
import { createRagdoll } from './ragdoll';
import { createPlayer, type PlayerHandle } from './player';
import { createCameraRig } from './camera';
import { createInput } from './input';
import { createSound } from './sound';
import './style.css';

const container = document.querySelector<HTMLDivElement>('#scene');
if (!container) throw new Error('Missing #scene container');

await RAPIER.init();

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#9db8c9');
scene.fog = new THREE.Fog('#9db8c9', 28, 75);

const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 220);

const hemisphere = new THREE.HemisphereLight('#ffffff', '#5d6d7e', 1.45);
scene.add(hemisphere);

const sun = new THREE.DirectionalLight('#ffffff', 2.5);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -16;
sun.shadow.camera.right = 16;
sun.shadow.camera.top = 16;
sun.shadow.camera.bottom = -16;
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 45;
sun.shadow.bias = -0.0004;
scene.add(sun);
scene.add(sun.target);

const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
const events = new RAPIER.EventQueue(true);
const FIXED_STEP = 1 / 60;
world.timestep = FIXED_STEP;

const environment = createEnvironment(world, scene);
const SPAWN = new THREE.Vector3(0, 0, 5);
const player: PlayerHandle = createPlayer(world, scene, SPAWN);
const ragdoll = createRagdoll(world, scene, SPAWN);
ragdoll.setEnabled(false);
player.placeAt(SPAWN, 0);

const input = createInput(renderer.domElement);
const sound = createSound();
let muted = false;
const cameraRig = createCameraRig(camera);
const initialFocus = player.getCapsulePosition(new THREE.Vector3()).add(new THREE.Vector3(0, 0.65, 0));
cameraRig.snapTo(initialFocus, 0, 0.32, 5.2);

type Mode = 'active' | 'ragdoll';
let mode: Mode = 'active';
let modeCooldown = 0;
let lastSafePosition = SPAWN.clone();
let lastSafeYaw = 0;

const modeLabel = document.querySelector<HTMLDivElement>('#mode');
const modeButton = document.querySelector<HTMLButtonElement>('#modeBtn');
const muteButton = document.querySelector<HTMLButtonElement>('#muteBtn');

function setMuted(nextMuted: boolean): void {
  muted = nextMuted;
  sound.setMuted(muted);
  if (muteButton) muteButton.textContent = muted ? 'Sound: off (M)' : 'Sound: on (M)';
}

function updateModeUI(): void {
  if (modeLabel) {
    modeLabel.textContent = mode === 'active' ? 'Active Mode' : 'Ragdoll Mode';
    modeLabel.classList.toggle('ragdoll', mode === 'ragdoll');
  }
  if (modeButton) {
    modeButton.textContent = mode === 'active' ? 'Ragdoll (F)' : 'Recover (R)';
  }
}

function focusPoint(out: THREE.Vector3): THREE.Vector3 {
  if (mode === 'active') {
    player.getCapsulePosition(out);
    out.y += 0.65;
  } else {
    ragdoll.getTorsoPosition(out);
    out.y += 0.25;
  }
  return out;
}

function triggerRagdoll(): void {
  if (mode !== 'active') return;
  const poses = player.collectSegmentPoses();
  const velocity = player.getVelocity();
  velocity.y = player.getVerticalVelocity();
  ragdoll.setEnabled(true);
  ragdoll.applyPose(poses, velocity, player.getYawRate());
  player.setEnabled(false);
  mode = 'ragdoll';
  updateModeUI();
}

function findRecoveryPoint(): { position: THREE.Vector3; yaw: number } {
  const torsoPosition = ragdoll.getTorsoPosition(new THREE.Vector3());
  const origin = torsoPosition.clone().add(new THREE.Vector3(0, 0.75, 0));
  const ray = new RAPIER.Ray(origin, { x: 0, y: -1, z: 0 });
  const hit = world.castRayAndGetNormal(
    ray,
    9,
    true,
    undefined,
    undefined,
    undefined,
    undefined,
    (collider) => !ragdoll.colliderHandles.has(collider.handle),
  );

  if (hit && hit.normal.y > 0.35) {
    const groundY = origin.y - hit.timeOfImpact;
    return {
      position: new THREE.Vector3(torsoPosition.x, groundY + 0.03, torsoPosition.z),
      yaw: ragdoll.getTorsoForwardYaw(),
    };
  }

  return { position: lastSafePosition.clone(), yaw: lastSafeYaw };
}

function recoverFromRagdoll(): void {
  if (mode !== 'ragdoll') return;
  const recovery = findRecoveryPoint();
  ragdoll.setEnabled(false);
  player.setEnabled(true);
  player.placeAt(recovery.position, recovery.yaw);
  mode = 'active';
  modeCooldown = 0.35;
  lastSafePosition.copy(recovery.position);
  lastSafeYaw = recovery.yaw;
  updateModeUI();
  cameraRig.snapTo(focusPoint(new THREE.Vector3()), cameraRig.yaw, cameraRig.pitch, cameraRig.distance);
}

function pushCharacter(): void {
  const forward = cameraRig.getForward(new THREE.Vector3());
  const impulseVelocity = forward.multiplyScalar(6.5).add(new THREE.Vector3(0, 2.6, 0));
  if (mode === 'active') triggerRagdoll();
  ragdoll.push(impulseVelocity);
}

function resetScene(): void {
  mode = 'active';
  modeCooldown = 0;
  ragdoll.setEnabled(false);
  player.setEnabled(true);
  player.placeAt(SPAWN, 0);
  ragdoll.resetToCanonical(SPAWN, 0);
  environment.resetProps();
  lastSafePosition.copy(SPAWN);
  lastSafeYaw = 0;
  cameraRig.snapTo(focusPoint(new THREE.Vector3()), 0, 0.32, 5.2);
  updateModeUI();
}

modeButton?.addEventListener('click', () => {
  if (mode === 'active') triggerRagdoll();
  else recoverFromRagdoll();
});
document.querySelector<HTMLButtonElement>('#pushBtn')?.addEventListener('click', pushCharacter);
document.querySelector<HTMLButtonElement>('#resetBtn')?.addEventListener('click', resetScene);
muteButton?.addEventListener('click', () => setMuted(!muted));

window.addEventListener('pointerdown', () => sound.unlock());
window.addEventListener('keydown', (event) => {
  sound.unlock();
  if (event.repeat) return;
  if (event.code === 'KeyF') {
    if (mode === 'active') triggerRagdoll();
    else recoverFromRagdoll();
  } else if (event.code === 'KeyR') {
    recoverFromRagdoll();
  } else if (event.code === 'KeyH') {
    pushCharacter();
  } else if (event.code === 'KeyM') {
    setMuted(!muted);
  }
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

updateModeUI();

const clock = new THREE.Clock();
let accumulator = 0;
const focus = new THREE.Vector3();

renderer.setAnimationLoop(() => {
  const deltaTime = Math.min(clock.getDelta(), 0.05);

  const look = input.consumeLook();
  if (look.x !== 0 || look.y !== 0) cameraRig.addLook(look.x, look.y);
  const zoom = input.consumeZoom();
  if (zoom !== 0) cameraRig.addZoom(zoom);

  const move = {
    forward: (input.isDown('KeyW') ? 1 : 0) - (input.isDown('KeyS') ? 1 : 0),
    right: (input.isDown('KeyD') ? 1 : 0) - (input.isDown('KeyA') ? 1 : 0),
    sprint: input.isDown('ShiftLeft') || input.isDown('ShiftRight'),
    jump: input.isDown('Space'),
  };

  accumulator += deltaTime;
  while (accumulator >= FIXED_STEP) {
    modeCooldown = Math.max(0, modeCooldown - FIXED_STEP);
    const wasGrounded = mode === 'active' ? player.isGrounded() : false;
    const verticalBeforeStep = mode === 'active' ? player.getVerticalVelocity() : 0;
    let strongestRagdollForce = 0;
    let strongestPropForce = 0;

    if (mode === 'active') {
      player.update(FIXED_STEP, move, cameraRig.yaw);
    }

    world.step(events);
    events.drainContactForceEvents((event) => {
      const force = event.totalForceMagnitude();
      const handle1 = event.collider1();
      const handle2 = event.collider2();
      const firstIsRagdoll = ragdoll.colliderHandles.has(handle1);
      const secondIsRagdoll = ragdoll.colliderHandles.has(handle2);
      const firstIsProp = environment.propColliderHandles.has(handle1);
      const secondIsProp = environment.propColliderHandles.has(handle2);

      if ((firstIsRagdoll || secondIsRagdoll) && !(firstIsRagdoll && secondIsRagdoll)) {
        strongestRagdollForce = Math.max(strongestRagdollForce, force);
      }
      if ((firstIsProp || secondIsProp) && !(firstIsRagdoll && secondIsRagdoll)) {
        strongestPropForce = Math.max(strongestPropForce, force);
      }
    });

    if (strongestRagdollForce > 8) {
      const intensity = THREE.MathUtils.clamp(strongestRagdollForce / 180, 0, 1);
      sound.thud(intensity);
      if (strongestRagdollForce > 55) sound.pain(intensity);
    }
    if (strongestPropForce > 8) {
      sound.impact(THREE.MathUtils.clamp(strongestPropForce / 140, 0, 1));
    }

    environment.sync();

    if (mode === 'active') {
      player.syncVisual();

      if (!wasGrounded && player.isGrounded() && verticalBeforeStep < -3.5) {
        sound.thud(THREE.MathUtils.clamp(Math.abs(verticalBeforeStep) / 12, 0, 1));
      }

      if (player.isGrounded()) {
        player.getGroundPosition(lastSafePosition);
        lastSafeYaw = player.getYaw();
      }

      const fallingTooFast = player.getVerticalVelocity() < -10.5 && !player.isGrounded();
      if (modeCooldown <= 0 && fallingTooFast) {
        triggerRagdoll();
        ragdoll.sync();
      }
    } else {
      ragdoll.sync();
    }

    accumulator -= FIXED_STEP;
  }

  focusPoint(focus);
  cameraRig.update(
    deltaTime,
    focus,
    world,
    mode === 'active' ? player.body : undefined,
    mode === 'ragdoll' ? (collider) => !ragdoll.colliderHandles.has(collider.handle) : undefined,
  );

  sun.position.copy(focus).add(new THREE.Vector3(8, 14, 7));
  sun.target.position.copy(focus);
  sun.target.updateMatrixWorld();

  renderer.render(scene, camera);
});
