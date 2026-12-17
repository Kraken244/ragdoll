import * as THREE from 'three';
import type { RagdollHandle } from './ragdoll';
import type { DiagnosticAnomaly, PhysicsSample } from './physics-diagnostics-types';
import type { SegmentId } from './segments';

export type QaScenarioId =
  | 'neutral-pose'
  | 'free-fall'
  | 'side-impact'
  | 'front-impact'
  | 'arm-collision'
  | 'leg-collision'
  | 'joint-stress'
  | 'ground-sliding'
  | 'resting-state'
  | 'knee-motor'
  | 'jump-ragdoll-recovery';

export interface QaRunEvent {
  tick: number;
  timestamp: string;
  type: string;
  bodyId?: string;
  jointId?: string;
  details?: Record<string, unknown>;
}

export interface QaRunResult {
  testId: string;
  scenario: QaScenarioId;
  status: 'RUNNING' | 'PASS' | 'WARNING' | 'FAIL';
  startedAt: string;
  completedAt?: string;
  startedTick?: number;
  endedTick?: number;
  configuration: Record<string, unknown>;
  events: QaRunEvent[];
  summary?: string;
}

export interface QaScenarioActions {
  reset: () => void;
  enterRagdoll: () => void;
  recover: () => boolean;
  setKneeMotor: (enabled: boolean, target: number, stiffness: number, damping: number) => void;
  setMode: (mode: 'active' | 'ragdoll') => void;
}

export interface QaSimulationConfiguration {
  fixedStep: number;
  gravity: [number, number, number];
  solverIterations: number;
  internalPgsIterations: number;
}

const SCENARIOS: Record<QaScenarioId, { durationSteps: number; label: string }> = {
  'neutral-pose': { durationSteps: 180, label: 'Neutral Pose' },
  'free-fall': { durationSteps: 420, label: 'Free Fall' },
  'side-impact': { durationSteps: 300, label: 'Side Impact' },
  'front-impact': { durationSteps: 300, label: 'Front Impact' },
  'arm-collision': { durationSteps: 300, label: 'Arm Collision' },
  'leg-collision': { durationSteps: 300, label: 'Leg Collision' },
  'joint-stress': { durationSteps: 300, label: 'Joint Stress' },
  'ground-sliding': { durationSteps: 360, label: 'Ground Sliding' },
  'resting-state': { durationSteps: 600, label: 'Resting State' },
  'knee-motor': { durationSteps: 360, label: 'Knee Motor' },
  'jump-ragdoll-recovery': { durationSteps: 480, label: 'Jump → Ragdoll → Impact → Recovery' },
};

export class PhysicsQaRunner {
  private result: QaRunResult | null = null;
  private scenarioStep = 0;
  private jumpStage: 'jumping' | 'ragdoll' | 'recovery' | null = null;
  private selectedJointId = 'kneeL';
  private sawImpact = false;
  private previousMotor: ReturnType<RagdollHandle['getLeftKneeMotorState']>;

  constructor(
    private readonly ragdoll: RagdollHandle,
    private readonly groundColliderHandle: number,
    private readonly simulationConfiguration: QaSimulationConfiguration,
  ) {
    this.previousMotor = ragdoll.getLeftKneeMotorState();
  }

  get active(): boolean {
    return this.result?.status === 'RUNNING';
  }

  get scenario(): string {
    return this.result?.status === 'RUNNING' ? this.result.scenario : 'manual';
  }

  get currentResult(): QaRunResult | null {
    return this.result;
  }

  setSelectedJoint(id: string): void {
    if (!this.ragdoll.joints.has(id)) throw new Error(`Unknown joint for QA stress: ${id}`);
    this.selectedJointId = id;
  }

  start(scenario: QaScenarioId, actions: QaScenarioActions): QaRunResult {
    if (this.active) throw new Error('A physics QA scenario is already running');
    const now = new Date();
    const testId = `${scenario}-${now.toISOString().replace(/[:.]/g, '-')}`;
    this.result = {
      testId,
      scenario,
      status: 'RUNNING',
      startedAt: now.toISOString(),
      configuration: {
        ...this.simulationConfiguration,
        kneeMotor: scenario === 'knee-motor' ? { enabled: true, targetDegrees: -60, stiffness: 4, damping: 2 } : null,
        selectedJoint: scenario === 'joint-stress' ? this.selectedJointId : null,
      },
      events: [],
    };
    this.previousMotor = this.ragdoll.getLeftKneeMotorState();
    this.scenarioStep = 0;
    this.jumpStage = scenario === 'jump-ragdoll-recovery' ? 'jumping' : null;
    this.sawImpact = false;

    actions.reset();
    actions.setKneeMotor(
      scenario === 'knee-motor',
      scenario === 'knee-motor'
        ? THREE.MathUtils.degToRad(-60)
        : this.previousMotor.targetAngle ?? THREE.MathUtils.degToRad(-60),
      this.previousMotor.stiffness ?? 4,
      this.previousMotor.damping ?? 2,
    );
    if (scenario !== 'jump-ragdoll-recovery') {
      actions.enterRagdoll();
      this.result.startedTick = 0;
      this.record('scenario_started', 0, { name: SCENARIOS[scenario].label });
      this.result.configuration.appliedActions = this.applyScenarioSetup(scenario);
    } else {
      this.record('jump_started', 0);
      this.result.configuration.appliedActions = [
        { type: 'character_jump', inputSteps: 4 },
        { type: 'activate_ragdoll_after_steps', steps: 25 },
        { type: 'recover_on_ground_impact', minimumContactForce: 3 },
      ];
    }
    this.result.configuration.initialState = this.captureInitialState();
    return this.result;
  }

  moveInput(defaultInput: { forward: number; right: number; sprint: boolean; jump: boolean }): {
    forward: number;
    right: number;
    sprint: boolean;
    jump: boolean;
  } {
    if (this.active && this.jumpStage === 'jumping') {
      return { forward: 0, right: 0, sprint: false, jump: this.scenarioStep < 4 };
    }
    return defaultInput;
  }

  beforeStep(actions: QaScenarioActions, tick: number): void {
    if (!this.active || !this.result) return;
    if (this.result.startedTick === undefined) this.result.startedTick = tick;
    if (this.jumpStage === 'jumping' && this.scenarioStep >= 25) {
      actions.enterRagdoll();
      this.jumpStage = 'ragdoll';
      this.record('ragdoll_activated', tick, { trigger: 'scripted_jump' });
    }
  }

  afterStep(
    sample: PhysicsSample,
    actions: QaScenarioActions,
    observedAnomalies: readonly DiagnosticAnomaly[],
  ): void {
    if (!this.active || !this.result) return;
    this.scenarioStep += 1;
    if (this.jumpStage === 'ragdoll' && !this.sawImpact) {
      const impact = sample.contacts.find(
        (contact) =>
          !contact.selfCollision &&
          contact.contactForce > 3 &&
          (contact.colliderA === this.groundColliderHandle ||
            contact.colliderB === this.groundColliderHandle),
      );
      if (impact) {
        this.sawImpact = true;
        this.record('ground_impact', sample.tick, {
          force: impact.contactForce,
          colliders: [impact.colliderA, impact.colliderB],
        });
        this.jumpStage = 'recovery';
        const recovered = actions.recover();
        if (recovered) {
          actions.setMode('active');
          this.record('recovery_completed', sample.tick);
          this.finish('PASS', sample.tick, 'Jump, ragdoll impact and recovery completed.', actions);
        } else {
          this.record('recovery_blocked', sample.tick);
          this.finish('WARNING', sample.tick, 'Impact detected, but no collision-free recovery position was available.', actions);
        }
        return;
      }
    }
    if (this.scenarioStep >= SCENARIOS[this.result.scenario].durationSteps) {
      if (this.result.scenario === 'jump-ragdoll-recovery') {
        this.finish(
          this.sawImpact ? 'WARNING' : 'FAIL',
          sample.tick,
          this.sawImpact ? 'Impact occurred, but the scripted recovery phase did not complete.' : 'No qualifying ground impact was observed.',
          actions,
        );
      } else {
        const worst = observedAnomalies.reduce<'PASS' | 'WARNING' | 'FAIL'>((status, anomaly) => {
          if (anomaly.severity === 'CRITICAL') return 'FAIL';
          if (anomaly.severity === 'WARNING' && status === 'PASS') return 'WARNING';
          return status;
        }, 'PASS');
        this.finish(worst, sample.tick, `${SCENARIOS[this.result.scenario].label} finished after ${this.scenarioStep} fixed steps.`, actions);
      }
    }
  }

  stop(tick: number, actions: QaScenarioActions): void {
    if (this.active) this.finish('WARNING', tick, 'Scenario stopped by user.', actions);
  }

  private captureInitialState(): Record<string, unknown> {
    return {
      bodies: [...this.ragdoll.parts.values()].map((part) => {
        const position = part.body.translation();
        const rotation = part.body.rotation();
        const linearVelocity = part.body.linvel();
        const angularVelocity = part.body.angvel();
        return {
          id: part.id,
          enabled: part.body.isEnabled(),
          position: [position.x, position.y, position.z],
          rotation: [rotation.x, rotation.y, rotation.z, rotation.w],
          linearVelocity: [linearVelocity.x, linearVelocity.y, linearVelocity.z],
          angularVelocity: [angularVelocity.x, angularVelocity.y, angularVelocity.z],
        };
      }),
      joints: [...this.ragdoll.joints].map(([id, runtime]) => ({
        id,
        bodyA: runtime.definition.a,
        bodyB: runtime.definition.b,
        kind: runtime.definition.kind,
        axis: runtime.definition.axis ?? null,
        limits: runtime.definition.limits ?? null,
        anchorA: [
          runtime.joint.anchor1().x,
          runtime.joint.anchor1().y,
          runtime.joint.anchor1().z,
        ],
        anchorB: [
          runtime.joint.anchor2().x,
          runtime.joint.anchor2().y,
          runtime.joint.anchor2().z,
        ],
      })),
    };
  }

  private applyScenarioSetup(scenario: QaScenarioId): Array<Record<string, unknown>> {
    const torso = this.ragdoll.parts.get('torso');
    if (!torso) throw new Error('Ragdoll torso is missing');
    const appliedActions: Array<Record<string, unknown>> = [];
    const applyBodyVelocity = (id: string, velocity: THREE.Vector3): void => {
      const part = this.ragdoll.parts.get(id as SegmentId);
      if (!part) throw new Error(`Ragdoll body ${id} is missing`);
      part.body.setLinvel({ x: velocity.x, y: velocity.y, z: velocity.z }, true);
      appliedActions.push({ type: 'set_linear_velocity', bodyId: id, velocity: velocity.toArray() });
    };
    const setAllVerticalOffset = (offset: number): void => {
      for (const part of this.ragdoll.parts.values()) {
        const position = part.body.translation();
        part.body.setTranslation({ x: position.x, y: position.y + offset, z: position.z }, true);
        part.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        part.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      }
    };
    const applyImpulseTo = (id: string, velocity: THREE.Vector3): void => {
      const part = this.ragdoll.parts.get(id as SegmentId);
      if (!part) throw new Error(`Ragdoll body ${id} is missing`);
      const impulse = velocity.multiplyScalar(part.body.mass());
      part.body.applyImpulse({ x: impulse.x, y: impulse.y, z: impulse.z }, true);
      appliedActions.push({ type: 'apply_impulse', bodyId: id, impulse: impulse.toArray() });
    };

    switch (scenario) {
      case 'neutral-pose':
      case 'resting-state':
        break;
      case 'free-fall':
        setAllVerticalOffset(4);
        appliedActions.push({ type: 'translate_all_bodies', offset: [0, 4, 0] });
        break;
      case 'side-impact':
        applyImpulseTo('torso', new THREE.Vector3(3.5, 0.4, 0));
        break;
      case 'front-impact':
        applyImpulseTo('torso', new THREE.Vector3(0, 0.3, 4));
        break;
      case 'arm-collision':
        applyImpulseTo('upperArmL', new THREE.Vector3(3, 0, 0));
        applyImpulseTo('upperArmR', new THREE.Vector3(-3, 0, 0));
        break;
      case 'leg-collision':
        applyImpulseTo('thighL', new THREE.Vector3(2.5, 0, 0));
        applyImpulseTo('thighR', new THREE.Vector3(-2.5, 0, 0));
        break;
      case 'joint-stress': {
        const runtime = this.ragdoll.joints.get(this.selectedJointId);
        if (!runtime) throw new Error(`Selected joint ${this.selectedJointId} is missing`);
        const child = this.ragdoll.parts.get(runtime.definition.b as SegmentId);
        if (!child) throw new Error(`Body ${runtime.definition.b} is missing`);
        const frame = runtime.joint.frameX1();
        const localAxis = new THREE.Vector3(1, 0, 0).applyQuaternion(
          new THREE.Quaternion(frame.x, frame.y, frame.z, frame.w),
        );
        const bodyRotation = runtime.joint.body1().rotation();
        const worldAxis = localAxis.applyQuaternion(
          new THREE.Quaternion(bodyRotation.x, bodyRotation.y, bodyRotation.z, bodyRotation.w),
        ).multiplyScalar(2.5);
        child.body.applyTorqueImpulse({ x: worldAxis.x, y: worldAxis.y, z: worldAxis.z }, true);
        appliedActions.push({
          type: 'apply_torque_impulse',
          bodyId: child.id,
          jointId: this.selectedJointId,
          impulse: worldAxis.toArray(),
        });
        break;
      }
      case 'ground-sliding':
        for (const part of this.ragdoll.parts.values()) {
          applyBodyVelocity(part.id, new THREE.Vector3(2.5, 0, 0));
        }
        break;
      case 'knee-motor':
      case 'jump-ragdoll-recovery':
        break;
    }
    void torso;
    return appliedActions;
  }

  private record(type: string, tick: number, details?: Record<string, unknown>): void {
    if (!this.result) return;
    this.result.events.push({
      tick,
      timestamp: new Date().toISOString(),
      type,
      ...(details ? { details } : {}),
    });
  }

  private finish(
    status: QaRunResult['status'],
    tick: number,
    summary: string,
    actions: QaScenarioActions,
  ): void {
    if (!this.result) return;
    this.result.status = status;
    this.result.completedAt = new Date().toISOString();
    this.result.endedTick = tick;
    this.result.summary = summary;
    this.record('scenario_finished', tick, { status, summary });
    this.jumpStage = null;
    actions.setKneeMotor(
      this.previousMotor.enabled,
      this.previousMotor.targetAngle ?? THREE.MathUtils.degToRad(-60),
      this.previousMotor.stiffness ?? 4,
      this.previousMotor.damping ?? 2,
    );
  }
}
