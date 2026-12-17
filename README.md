# Ragdoll v0.1.0 — First Public Build

Ragdoll v0.1.0 is the first public build of a browser-based 3D physics sandbox built with Vite, TypeScript, Three.js and Rapier 3D. Control a procedurally animated mannequin in a small obstacle playground, switch it into a dynamic ragdoll at any moment, and watch it fall, collide and recover while procedurally synthesized WebAudio sounds respond to impacts and landings.

> **Status:** The project is under active development.

## Screenshot

![Ragdoll Sandbox · v0.1.0 · First Public Build](screenshots/overview.webp)

*Ragdoll Sandbox · v0.1.0 · First Public Build*

## Features

- **Active mode** — a kinematic capsule driven by Rapier's character controller, paired with a procedurally posed segmented mannequin. The character walks, runs, jumps, climbs steps and slopes, and can push dynamic props.
- **Ragdoll mode** — 11 dynamic rigid bodies connected by limited joints. The current pose and per-segment linear/angular velocities are transferred into the ragdoll when switching, so it inherits the character's motion.
- **Recovery** — searches for clear ground near the ragdoll torso using downward raycasts and capsule overlap checks, falling back to the last safe grounded position. If no free space exists, recovery is rejected.
- **Push** — launches the ragdoll along the camera's forward direction with an upward component, switching from active mode first if needed.
- **Scene reset** — restores the character, ragdoll, dynamic props, audio state and camera.
- **Procedural audio** — collision and landing sounds are synthesized at runtime with WebAudio and positioned in 3D. No audio files are used.
- **Third-person camera** — smoothed orbit camera with pointer-lock mouse look, wheel zoom and collision-aware distance shortening.

## Controls

| Input | Action |
|---|---|
| Click scene | Capture the mouse (pointer lock) |
| Mouse | Orbit camera while the pointer is captured |
| Wheel | Zoom camera while the pointer is captured |
| W / A / S / D | Move relative to the camera |
| Shift (left or right) | Run |
| Space | Jump |
| R | Enter ragdoll mode / recover from ragdoll |
| H | Push the character |
| M | Mute / unmute sound |
| Esc | Release the mouse (handled by the browser) |

Collapsing the top-left panel keeps the scene interactive; the panel can be reopened from its header. The on-screen buttons mirror the main actions: **Ragdoll (R)** / **Recover (R)**, **Push (H)** and **Reset scene**.

## Gameplay notes

- In active mode the character moves with camera-relative input. Pressing **R** or **H**, or falling faster than 10.5 m/s while airborne, switches to ragdoll mode.
- Ragdoll joints are limited revolute impulse joints with self-collision enabled except between the torso and head. The mannequin is made of 11 segments: torso, neck, head, upper arms, forearms, thighs and shins.
- Recovery prefers clear ground around the torso; if none is found it checks the last safe grounded position. If both are blocked, the panel shows `Recovery blocked · no clear space`.
- Active-mode landings above a small vertical-speed threshold also trigger landing sounds directly from the character controller.

## Environment

The playground contains:

- a 44 × 44 m ground area with low boundary walls;
- low, tall and high platforms connected by ramps and stairs;
- raised platforms joined by a narrow bridge;
- uneven terrain, tilted ramps and scattered obstacles;
- dynamic props: stacked crates, loose boxes, a low board, a ball and two barrels.

## Physics and simulation

- Fixed 60 Hz simulation step with an accumulator and a capped frame delta.
- Gravity is `-9.81 m/s²` for Rapier dynamic bodies; the active character uses its own movement model with a stronger gravity value, jump impulse and separate walk/run speeds.
- The active character is a kinematic capsule moved by Rapier's character controller with autostep, ground snapping, slope limits, sliding and impulse transfer to dynamic bodies.
- The ragdoll uses dynamic Rapier bodies with segment-specific density, friction and small damping. Joints have anatomical limits; segments can collide with the world and with each other, except for the torso/head pair.
- Mode changes are disabled briefly after recovery to prevent immediate re-triggering during fall detection.

## Sound

Audio is entirely procedural and requires no asset pipeline:

1. `RapierCollisionAdapter` snapshots bodies before each physics step and collects collision and contact-force events, including contact points, impulses and normal velocities.
2. `CollisionEpisodeTracker` groups contacts into episodes: initial impact, rebound, repeated impact, sustained contact and contact end.
3. `AudioEventProcessor` converts episodes into sound requests with priority, intensity, pitch and body-part weighting. It also deduplicates ground-landing groups for the ragdoll.
4. `AudioVoiceManager` synthesizes each request with filtered noise and oscillator layers, applies 3D HRTF panning and limits playback to 16 concurrent voices, stealing lower-priority voices when necessary.
5. Active-mode player landings are emitted directly by `main.ts` when the character transitions from airborne to grounded with sufficient downward speed, using light, medium and heavy landing variants.

The shared WebAudio graph (`src/sound.ts`) routes the master gain through a dynamics-compressor limiter. Audio context is unlocked on the first pointer or key interaction; **M** toggles mute.

## Interface

The HUD consists of a single collapsible **Ragdoll Sandbox** panel in the top-left corner:

- a mode badge showing **Active Mode** or **Ragdoll Mode** (and recovery-blocked feedback when applicable);
- action buttons for mode toggle, push and reset;
- a short control hint.
- a top-right Settings gear for Master Volume and mute/unmute controls.

## Requirements

- Node.js 18 or newer
- A modern browser with WebGL 2, WebAudio and Pointer Lock support

## Development

```bash
npm install
npm run dev
```

Production build and local preview:

```bash
npm run build
npm run preview
```

The project uses Vite 6, TypeScript 5, Three.js 0.170 and `@dimforge/rapier3d-compat` 0.14 (version `0.4.0`).

## Project layout

- `index.html`, `src/style.css` — HUD markup and styling
- `src/main.ts` — scene setup, fixed-step loop, mode transitions, recovery, reset and audio/UI wiring
- `src/player.ts` — Rapier character controller, procedural animation and segment pose collection
- `src/ragdoll.ts` — dynamic bodies, limited impulse joints, pose transfer, push and canonical reset
- `src/segments.ts` — shared segment dimensions, densities and joint definitions
- `src/mannequin-visuals.ts` — shared mannequin materials and visual details
- `src/environment.ts` — static level geometry and dynamic props
- `src/camera.ts` — smoothed third-person camera with collision shortening
- `src/input.ts` — keyboard, pointer-lock mouse and wheel input
- `src/sound.ts` — shared WebAudio graph, unlock and mute controls
- `src/rapier-collision-adapter.ts` — Rapier event collection and contact metrics
- `src/collision-episode-tracker.ts` — collision episode grouping
- `src/audio-event-processor.ts` — sound request generation and deduplication
- `src/audio-voice-manager.ts` — procedural voice synthesis and 3D panning
- `src/physics-events.ts` — shared physics event types
