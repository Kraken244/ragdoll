# Legacy Development Notes

> **Archived internal prototypes.** These notes document earlier experimental builds using the original internal versioning scheme, before the current public release series. The features and controls described here are historical and may differ from the current PhysicWorld-based game. For current public releases, see the [CHANGELOG](CHANGELOG.md).

## Internal v0.4.0 — Environment Expansion

### Environment and controls

- Expanded the existing testing ground with uneven raised terrain, multiple sloped surfaces, elevated platforms, a railed bridge, varied stair configurations, additional physics boxes, and dynamic cylindrical barrels.
- R now toggles between Active and Ragdoll modes; recovery continues to use collision-safe placement. Removed Q from keyboard handling and all visible control hints.
- Moved the Sandbox and Physics QA & Debug panels into a shared left-side stack. Each panel can collapse independently, with compact summaries, scroll-safe layout, and narrower-screen sizing.
- Preserved the existing map, visual style, Physics Monitor, QA scenarios, debug tools, knee-motor experiment, and mannequin.

### Validation notes

- Character anatomy, ragdoll colliders, joints, damping, friction, restitution, and solver settings were not changed.
- New dynamic props use their own rigid bodies and colliders; existing environment objects remain in place.

## Internal v0.3.0 — Physics Monitor

### Physics observability

- Added fixed-step sampling for all 11 ragdoll bodies and 10 joints, including transforms, velocities, finite-difference accelerations, mass, center of mass, principal-inertia kinetic-energy estimates, world/local joint axes, anchors, separation, relative rotations, hinge angles, limits, and left-knee motor state.
- Added a bounded 20-second history and sustained-condition analysis for anchor separation, angular/linear speed, unexplained acceleration, joint-limit excursions, persistent angular jitter, and contact-free mechanical-energy increases.
- Enabled Rapier collision and contact-force events on ragdoll colliders. Contact pairs include self-collision classification, contact lifetime, world-space contact points when supplied by the manifold, signed contact distance, and solver impulse.
- Added an in-scene Debug Mode with Rapier collider wireframes, skeletal joint links, anchors, local joint-frame X/Y/Z axes, hinge-limit arcs, and body/joint selection.
- Added selectable repeatable QA scenarios: Neutral Pose, Free Fall, Side Impact, Front Impact, Arm Collision, Leg Collision, Joint Stress, Ground Sliding, Resting State, Knee Motor, and Jump → Ragdoll → Ground Impact → Recovery.
- Added JSON report download containing scenario configuration and events, sampled body/joint/contact history, and sustained anomaly findings.

### Controls and recovery

- R now activates Ragdoll; Q recovers to Active Mode. F is no longer bound.
- Recovery searches the floor and nearby clear locations, verifies the player's actual capsule against the scene, and remains in Ragdoll Mode if no safe location is found.
- The existing left-knee motor experiment and visual mannequin are preserved.

### Measurement notes

- Rapier 0.14.0 has no public revolute-joint angle getter. Hinge angles are computed from the joint reference-frame quaternions and validated against controlled X/Y/Z revolute rotations.
- Kinetic energy is computed from Rapier mass, linear velocity, angular velocity, principal inertia, and its local frame; it is an estimate based on rigid-body inertia properties.
- Rapier manifolds provide contact points and signed contact distances, not a universal penetration-depth value. Reports retain the distance as a separate field and do not relabel it as penetration depth.
- Joint motor parameters are tracked from the application's control calls because Rapier 0.14.0 does not expose a motor-configuration getter.
- Anomaly thresholds are initial diagnostic heuristics and should be interpreted with each scenario's recorded contact context; they do not modify physical parameters or solver settings.
