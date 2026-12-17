import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { createEnvironment } from './environment';
import { createRagdoll } from './ragdoll';
import { createPlayer, type PlayerHandle } from './player';
import { createCameraRig } from './camera';
import { createInput } from './input';
import { createSound } from './sound';
import { RapierCollisionAdapter } from './rapier-collision-adapter';
import { CollisionEpisodeTracker } from './collision-episode-tracker';
import { AudioEventProcessor, type AudioLandingWeight } from './audio-event-processor';
import { AudioVoiceManager } from './audio-voice-manager';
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
world.numSolverIterations = 8;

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
let landingEventSequence = 0;
const rapierCollisionAdapter = new RapierCollisionAdapter(world, FIXED_STEP);
const collisionEpisodeTracker = new CollisionEpisodeTracker();
const audioEventProcessor = new AudioEventProcessor();
let audioVoiceManager: AudioVoiceManager | null = null;
const playerEntityId = 'character:player-0';
rapierCollisionAdapter.registerCollider(player.collider, player.body, {
  entityId: playerEntityId,
  colliderId: `${playerEntityId}/controller-capsule`,
  bodyPart: null,
  surfaceType: 'Unknown',
});
for (const part of ragdoll.parts.values()) {
  rapierCollisionAdapter.registerCollider(part.collider, part.body, {
    entityId: playerEntityId,
    colliderId: `${playerEntityId}/ragdoll/${part.id}`,
    bodyPart: part.id,
    surfaceType: 'Unknown',
  });
}
for (const registration of environment.collisionRegistrations) {
  rapierCollisionAdapter.registerCollider(
    registration.collider,
    registration.body,
    registration.identity,
  );
}

const modeLabel = document.querySelector<HTMLDivElement>('#mode');
const modeButton = document.querySelector<HTMLButtonElement>('#modeBtn');
const settingsButton = document.querySelector<HTMLButtonElement>('#settingsBtn');
const settingsCloseButton = document.querySelector<HTMLButtonElement>('#settingsCloseBtn');
const settingsDialog = document.querySelector<HTMLDialogElement>('#settingsDialog');
const volumeMuteButton = document.querySelector<HTMLButtonElement>('#volumeMuteBtn');
const masterVolume = document.querySelector<HTMLInputElement>('#masterVolume');
const masterVolumeValue = document.querySelector<HTMLOutputElement>('#masterVolumeValue');

function setMuted(nextMuted: boolean): void {
  muted = nextMuted;
  sound.setMuted(muted);
  if (volumeMuteButton) {
    volumeMuteButton.setAttribute('aria-pressed', String(muted));
    volumeMuteButton.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
  }
}

function openSettings(): void {
  if (!settingsDialog || settingsDialog.open) return;
  if (document.pointerLockElement) void document.exitPointerLock();
  input.setEnabled(false);
  settingsDialog.showModal();
  settingsCloseButton?.focus();
}

function closeSettings(): void {
  if (settingsDialog?.open) settingsDialog.close();
}

function updateVolumeDisplay(): void {
  const percent = Math.round(sound.getVolume() * 100);
  if (masterVolume) {
    masterVolume.value = String(percent);
  }
  if (masterVolumeValue) masterVolumeValue.value = `${percent}%`;
}

function updateModeUI(): void {
  if (modeLabel) {
    modeLabel.textContent = mode === 'active' ? 'Active Mode' : 'Ragdoll Mode';
    modeLabel.classList.toggle('ragdoll', mode === 'ragdoll');
  }
  if (modeButton) {
    modeButton.textContent = mode === 'active' ? 'Ragdoll (R)' : 'Recover (R)';
  }
  const hint = document.querySelector<HTMLParagraphElement>('.hint');
  if (hint) {
    hint.innerHTML = 'Click the scene to capture the mouse.<br />WASD move · Shift run · Space jump<br />R ragdoll / recover · H push · M mute · wheel zoom';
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
  ragdoll.setEnabled(true);
  ragdoll.applyPose(poses);
  player.setEnabled(false);
  mode = 'ragdoll';
  updateModeUI();
}

function findRecoveryPoint(): { position: THREE.Vector3; yaw: number } | null {
  const torsoPosition = ragdoll.getTorsoPosition(new THREE.Vector3());
  const recoveryYaw = ragdoll.getTorsoForwardYaw();
  const rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), recoveryYaw);
  const rotationValue = { x: rotation.x, y: rotation.y, z: rotation.z, w: rotation.w };
  const shape = player.collider.shape;
  const capsuleCenterOffset =
    player.body.translation().y - player.getGroundPosition(new THREE.Vector3()).y;
  const candidates: Array<[number, number]> = [[0, 0]];
  for (const radius of [0.45, 0.9, 1.35, 1.8]) {
    for (let index = 0; index < 8; index += 1) {
      const angle = (index / 8) * Math.PI * 2;
      candidates.push([Math.cos(angle) * radius, Math.sin(angle) * radius]);
    }
  }

  for (const [offsetX, offsetZ] of candidates) {
    const origin = new THREE.Vector3(
      torsoPosition.x + offsetX,
      Math.max(torsoPosition.y + 2, 8),
      torsoPosition.z + offsetZ,
    );
    const hit = world.castRayAndGetNormal(
      new RAPIER.Ray(origin, { x: 0, y: -1, z: 0 }),
      24,
      true,
      undefined,
      undefined,
      undefined,
      undefined,
      (collider) =>
        !ragdoll.colliderHandles.has(collider.handle) &&
        collider.handle !== player.collider.handle,
    );
    if (!hit || hit.normal.y <= 0.35) continue;

    const groundPosition = new THREE.Vector3(
      origin.x,
      origin.y - hit.timeOfImpact + 0.04,
      origin.z,
    );
    const capsuleCenter = {
      x: groundPosition.x,
      y: groundPosition.y + capsuleCenterOffset,
      z: groundPosition.z,
    };
    const occupied = world.intersectionWithShape(
      capsuleCenter,
      rotationValue,
      shape,
      undefined,
      undefined,
      player.collider,
      undefined,
      (collider) => !ragdoll.colliderHandles.has(collider.handle),
    );
    if (!occupied) return { position: groundPosition, yaw: recoveryYaw };
  }

  const fallbackOccupied = world.intersectionWithShape(
    {
      x: lastSafePosition.x,
      y: lastSafePosition.y + capsuleCenterOffset,
      z: lastSafePosition.z,
    },
    rotationValue,
    shape,
    undefined,
    undefined,
    player.collider,
    undefined,
    (collider) => !ragdoll.colliderHandles.has(collider.handle),
  );
  return fallbackOccupied ? null : { position: lastSafePosition.clone(), yaw: lastSafeYaw };
}

function recoverFromRagdoll(): boolean {
  if (mode !== 'ragdoll') return false;
  const recovery = findRecoveryPoint();
  if (!recovery) {
    if (modeLabel) modeLabel.textContent = 'Recovery blocked · no clear space';
    return false;
  }
  ragdoll.setEnabled(false);
  player.setEnabled(true);
  player.placeAt(recovery.position, recovery.yaw);
  mode = 'active';
  modeCooldown = 0.35;
  lastSafePosition.copy(recovery.position);
  lastSafeYaw = recovery.yaw;
  updateModeUI();
  cameraRig.snapTo(focusPoint(new THREE.Vector3()), cameraRig.yaw, cameraRig.pitch, cameraRig.distance);
  return true;
}

function pushCharacter(): void {
  const forward = cameraRig.getForward(new THREE.Vector3());
  const impulseVelocity = forward.multiplyScalar(6.5).add(new THREE.Vector3(0, 2.6, 0));
  if (mode === 'active') triggerRagdoll();
  ragdoll.push(impulseVelocity);
}

function resetScene(): void {
  collisionEpisodeTracker.clear();
  audioEventProcessor.clear();
  audioVoiceManager?.dispose();
  audioVoiceManager = null;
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
settingsButton?.addEventListener('click', openSettings);
settingsCloseButton?.addEventListener('click', closeSettings);
settingsDialog?.addEventListener('close', () => {
  input.setEnabled(true);
  settingsButton?.focus();
});
volumeMuteButton?.addEventListener('click', () => setMuted(!muted));
masterVolume?.addEventListener('input', () => {
  sound.setVolume(Number(masterVolume.value) / 100);
  updateVolumeDisplay();
});
updateVolumeDisplay();

window.addEventListener('pointerdown', () => sound.unlock());
window.addEventListener('keydown', (event) => {
  if (settingsDialog?.open) return;
  sound.unlock();
  if (event.repeat) return;
  if (event.code === 'KeyR') {
    if (mode === 'active') triggerRagdoll();
    else recoverFromRagdoll();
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
    const wasGrounded = mode === 'active' ? player.isGrounded() : false;
    const verticalBeforeStep = mode === 'active' ? player.getVerticalVelocity() : 0;
    modeCooldown = Math.max(0, modeCooldown - FIXED_STEP);

    if (mode === 'active') {
      player.update(FIXED_STEP, move, cameraRig.yaw);
    }

    rapierCollisionAdapter.capturePreStep();
    world.step(events);
    const collisionEvents: Array<{ colliderA: number; colliderB: number; started: boolean }> = [];
    const contactForceEvents: Array<{ colliderA: number; colliderB: number }> = [];
    events.drainContactForceEvents((event) => {
      contactForceEvents.push({
        colliderA: event.collider1(),
        colliderB: event.collider2(),
      });
    });
    events.drainCollisionEvents((handle1, handle2, started) => {
      collisionEvents.push({ colliderA: handle1, colliderB: handle2, started });
    });
    rapierCollisionAdapter.collectEvents(collisionEvents, contactForceEvents);
    const episodeEvents = collisionEpisodeTracker.consume(rapierCollisionAdapter.latestEvents);
    const context = sound.getContext();
    if (context) {
      if (!audioVoiceManager) {
        audioVoiceManager = new AudioVoiceManager(context, {
          maxVoices: 16,
          destination: sound.getMaster() ?? context.destination,
        });
      }
      const forward = new THREE.Vector3();
      camera.getWorldDirection(forward);
      audioVoiceManager.updateListener(
        [camera.position.x, camera.position.y, camera.position.z],
        [forward.x, forward.y, forward.z],
        [0, 1, 0],
      );
      for (const request of audioEventProcessor.process(episodeEvents)) {
        audioVoiceManager.play(request);
      }
    }

    environment.sync();

    if (mode === 'active') {
      player.syncVisual(FIXED_STEP);

      if (!wasGrounded && player.isGrounded() && verticalBeforeStep < -3.5 && audioVoiceManager) {
        const intensity = THREE.MathUtils.clamp(Math.abs(verticalBeforeStep) / 12, 0, 1);
        const landingWeight: AudioLandingWeight =
          intensity >= 0.68 ? 'heavy' : intensity >= 0.34 ? 'medium' : 'light';
        const position = player.getGroundPosition(new THREE.Vector3());
        landingEventSequence += 1;
        audioVoiceManager.play({
          eventId: `player-landing:${landingEventSequence}`,
          kind: 'landing',
          bodyPart: null,
          surfaceType: 'Unknown',
          position: [position.x, position.y, position.z],
          intensity,
          pitch: landingWeight === 'heavy' ? 0.72 : landingWeight === 'medium' ? 0.82 : 0.92,
          priority: 2 + intensity,
          landingWeight,
        });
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
