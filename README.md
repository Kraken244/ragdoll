# Ragdoll Sandbox

A small browser physics sandbox built with Vite, TypeScript, Three.js and Rapier 3D.

The character starts in Active Mode: a kinematic capsule controlled by the player, with a procedurally posed segmented model. Pressing **F**, falling from a great height, or pushing the character transfers the same pose and velocity into a dynamic Rapier ragdoll connected by spherical joints. Pressing **R** recovers the character near the ragdoll torso, or at the last safe grounded position if no reliable support is found.

## Controls

| Input | Action |
|---|---|
| Click scene | Capture mouse |
| Mouse | Camera yaw / pitch |
| Wheel | Camera distance |
| WASD | Move relative to camera |
| Shift | Run |
| Space | Jump |
| F | Toggle Ragdoll / Recovery |
| R | Recover from Ragdoll |
| H | Push character |
| M | Mute / unmute sound |
| Esc | Release mouse |

Buttons in the top-left panel mirror the main actions.

## Development

```bash
npm install
npm run dev
```

Production build:

```bash
npm run build
npm run preview
```

## Sounds

Impact, landing and character reaction sounds are generated procedurally with WebAudio in `src/sound.ts`. No audio files or recordings from other games are used.

## Project layout

- `src/main.ts` — scene setup, fixed-step loop, mode transitions and UI wiring
- `src/player.ts` — Rapier character controller and active procedural model
- `src/ragdoll.ts` — dynamic bodies, spherical joints and pose transfer
- `src/environment.ts` — platforms, ramps, stairs and pushable props
- `src/camera.ts` — smoothed third-person camera with collision shortening
- `src/segments.ts` — shared segment dimensions and joint anchors
- `src/input.ts` — keyboard and pointer-lock mouse input
- `src/sound.ts` — procedural impact and pain sounds
