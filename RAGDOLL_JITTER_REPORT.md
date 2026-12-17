# Ragdoll ground jitter report

## Root cause

Rapier 0.14 enables contacts between bodies connected by an impulse joint by
default. Adjacent ragdoll colliders overlap slightly around the shoulders and
hips, so those contacts push the same bodies apart while the spherical joints
constrain their anchors together. The competing constraints keep injecting
motion after the ragdoll lands.

## Fix

Disable contacts on each direct joint-connected body pair. This removes
conflicting self-contacts while preserving collisions with the ground, props,
and non-adjacent ragdoll parts. No damping or movement speeds were changed.

## Verification

A 10-part Rapier simulation used the ragdoll's segment dimensions, joint
anchors, masses, collider friction/restitution, damping, gravity, and 60 Hz
timestep. With the default four solver iterations, contacts enabled produced a
peak combined body speed of 23.53285 after the first five seconds, a mean of
2.45703 over seconds 5-20, and a final mean of 1.91244. Disabling contacts only
on joint-connected pairs reduced those values to 0.33228, 0.06428, and 0.01502,
respectively.

The repository has no configured test script; the controlled Rapier simulation
was used to verify this physics change. `npm run build` succeeds.
