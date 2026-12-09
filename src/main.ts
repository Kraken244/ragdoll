import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { createEnvironment } from './environment';
import { createRagdoll } from './ragdoll';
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
scene.fog = new THREE.Fog('#9db8c9', 25, 70);

const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 200);
camera.position.set(5, 4, 10);
camera.lookAt(0, 1.5, 3);

const hemisphere = new THREE.HemisphereLight('#ffffff', '#5d6d7e', 1.5);
scene.add(hemisphere);

const sun = new THREE.DirectionalLight('#ffffff', 2.4);
sun.position.set(8, 14, 7);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -18;
sun.shadow.camera.right = 18;
sun.shadow.camera.top = 18;
sun.shadow.camera.bottom = -18;
sun.shadow.camera.far = 50;
sun.shadow.bias = -0.0004;
scene.add(sun);
scene.add(sun.target);

const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
world.timestep = 1 / 60;

const environment = createEnvironment(world, scene);
const spawn = new THREE.Vector3(0, 2.2, 4);
const ragdoll = createRagdoll(world, scene, spawn);

const modeLabel = document.querySelector<HTMLDivElement>('#mode');
if (modeLabel) modeLabel.textContent = 'Passive Ragdoll';

document.querySelector<HTMLButtonElement>('#resetBtn')?.addEventListener('click', () => {
  ragdoll.resetToCanonical(spawn, 0);
  environment.resetProps();
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

const clock = new THREE.Clock();
let accumulator = 0;

renderer.setAnimationLoop(() => {
  const delta = Math.min(clock.getDelta(), 0.05);
  accumulator += delta;
  while (accumulator >= 1 / 60) {
    world.step();
    accumulator -= 1 / 60;
  }
  ragdoll.sync();
  environment.sync();
  renderer.render(scene, camera);
});
