import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { EnvironmentHandle } from './environment';
import type { InputHandle } from './input';
import type { PlayerHandle } from './player';
import type { RagdollHandle } from './ragdoll';
import type { CollisionEventInput, ContactEventInput, PhysicsMonitor } from './physics-monitor';
import { DiagnosticsAnalyzer } from './diagnostics-analyzer';
import { DebugRenderer } from './debug-renderer';
import type { DiagnosticSeverity, PhysicsSample } from './physics-diagnostics-types';
import type { QaScenarioId } from './physics-qa';
import { PhysicsQaRunner, type QaScenarioActions } from './physics-qa';
import type { SegmentId } from './segments';
import { buildDiagnosticReport, downloadDiagnosticReport } from './report-exporter';
import { PhysicsMonitor as Monitor } from './physics-monitor';
import './physics-debug.css';

export interface PhysicsDiagnosticsOptions {
  world: RAPIER.World;
  scene: THREE.Scene;
  camera: THREE.Camera;
  canvas: HTMLCanvasElement;
  fixedStep: number;
  ragdoll: RagdollHandle;
  player: PlayerHandle;
  environment: EnvironmentHandle;
  input: InputHandle;
  getMode: () => 'active' | 'ragdoll';
  resetScene: () => void;
  enterRagdoll: () => void;
  recover: () => boolean;
  setMode: (mode: 'active' | 'ragdoll') => void;
}

export interface PhysicsDiagnosticsHandle {
  moveInput: <T extends { forward: number; right: number; sprint: boolean; jump: boolean }>(move: T) => T;
  beforeStep: () => void;
  afterStep: (
    contactEvents: readonly ContactEventInput[],
    collisionEvents: readonly CollisionEventInput[],
  ) => void;
  updateRender: () => void;
  dispose: () => void;
}

const SCENARIOS: Array<[QaScenarioId, string]> = [
  ['neutral-pose', 'Neutral Pose'],
  ['free-fall', 'Free Fall'],
  ['side-impact', 'Side Impact'],
  ['front-impact', 'Front Impact'],
  ['arm-collision', 'Arm Collision'],
  ['leg-collision', 'Leg Collision'],
  ['joint-stress', 'Joint Stress'],
  ['ground-sliding', 'Ground Sliding'],
  ['resting-state', 'Resting State'],
  ['knee-motor', 'Knee Motor'],
  ['jump-ragdoll-recovery', 'Jump → Ragdoll → Impact → Recovery'],
];

function vectorText(value: readonly number[], digits = 2): string {
  return `[${value.map((component) => component.toFixed(digits)).join(', ')}]`;
}

export function createPhysicsDiagnostics(options: PhysicsDiagnosticsOptions): PhysicsDiagnosticsHandle {
  const monitor: PhysicsMonitor = new Monitor(
    options.world,
    options.ragdoll,
    options.fixedStep,
    { historySeconds: 20, sampleRateHz: 60 },
  );
  const analyzer = new DiagnosticsAnalyzer();
  const qa = new PhysicsQaRunner(options.ragdoll, options.environment.groundColliderHandle, {
    fixedStep: options.fixedStep,
    gravity: [options.world.gravity.x, options.world.gravity.y, options.world.gravity.z],
    solverIterations: options.world.numSolverIterations,
    internalPgsIterations: options.world.numInternalPgsIterations,
  });
  const renderer = new DebugRenderer(options.world, options.scene, options.camera, options.ragdoll);
  let latestSample: PhysicsSample | null = null;
  let step = 0;

  const panel = document.createElement('section');
  panel.id = 'physics-debug-panel';
  panel.innerHTML = `
    <details class="debug-panel">
      <summary class="debug-panel-summary">Physics QA &amp; Debug</summary>
      <div class="debug-panel-content">
        <div class="debug-row">
          <label><input id="physicsDebugEnabled" type="checkbox"> Debug Mode</label>
          <select id="physicsQaScenario" aria-label="Physics QA scenario"></select>
          <button id="physicsQaRun" type="button">Run</button>
        </div>
        <div class="debug-row">
          <label for="physicsStressJoint">Joint stress target</label>
          <select id="physicsStressJoint" aria-label="Joint stress target"></select>
          <button id="physicsReportExport" type="button">Export JSON</button>
        </div>
        <div id="physicsQaStatus" class="debug-status" data-severity="NORMAL">Ready · diagnostics are observational</div>
        <details open>
          <summary>Selected body / joint</summary>
          <pre id="physicsSelection">Click a body or joint marker in Debug Mode.</pre>
        </details>
        <details>
          <summary>Latest metrics and anomalies</summary>
          <pre id="physicsMetrics">Waiting for the first fixed physics step.</pre>
        </details>
        <p>Click a bone or joint anchor to inspect it. X/Y/Z axes use red/green/blue.</p>
      </div>
    </details>
  `;
  const panelStack = document.querySelector<HTMLDivElement>('#panelStack');
  if (!panelStack) throw new Error('Missing #panelStack for physics diagnostics');
  panelStack.appendChild(panel);

  const debugToggle = panel.querySelector<HTMLInputElement>('#physicsDebugEnabled');
  const scenarioSelect = panel.querySelector<HTMLSelectElement>('#physicsQaScenario');
  const runButton = panel.querySelector<HTMLButtonElement>('#physicsQaRun');
  const jointSelect = panel.querySelector<HTMLSelectElement>('#physicsStressJoint');
  const exportButton = panel.querySelector<HTMLButtonElement>('#physicsReportExport');
  const statusElement = panel.querySelector<HTMLDivElement>('#physicsQaStatus');
  const selectionElement = panel.querySelector<HTMLPreElement>('#physicsSelection');
  const metricsElement = panel.querySelector<HTMLPreElement>('#physicsMetrics');
  if (!debugToggle || !scenarioSelect || !runButton || !jointSelect || !exportButton ||
      !statusElement || !selectionElement || !metricsElement) {
    throw new Error('Physics diagnostics panel is missing required controls');
  }
  const debugToggleControl = debugToggle;
  const scenarioSelectControl = scenarioSelect;
  const runButtonControl = runButton;
  const jointSelectControl = jointSelect;
  const exportButtonControl = exportButton;
  const statusOutput = statusElement;
  const selectionOutput = selectionElement;
  const metricsOutput = metricsElement;

  for (const [id, label] of SCENARIOS) {
    const option = document.createElement('option');
    option.value = id;
    option.textContent = label;
    scenarioSelect.appendChild(option);
  }
  for (const id of options.ragdoll.joints.keys()) {
    const option = document.createElement('option');
    option.value = id;
    option.textContent = id;
    jointSelect.appendChild(option);
  }
  jointSelectControl.value = 'kneeL';
  qa.setSelectedJoint('kneeL');

  const actions: QaScenarioActions = {
    reset: options.resetScene,
    enterRagdoll: options.enterRagdoll,
    recover: options.recover,
    setKneeMotor: (enabled, target, stiffness, damping) => {
      options.ragdoll.setLeftKneeMotorControl({ enabled, targetAngle: target, stiffness, damping });
    },
    setMode: options.setMode,
  };

  debugToggleControl.addEventListener('change', () => {
    renderer.setEnabled(debugToggleControl.checked);
    options.input.setPointerLockEnabled(!debugToggleControl.checked);
    if (debugToggleControl.checked && document.pointerLockElement === options.canvas) {
      document.exitPointerLock();
    }
    if (!debugToggleControl.checked) selectionOutput.textContent = 'Click a body or joint marker in Debug Mode.';
  });
  options.canvas.addEventListener('click', onCanvasClick);
  jointSelectControl.addEventListener('change', () => qa.setSelectedJoint(jointSelectControl.value));
  runButtonControl.addEventListener('click', () => {
    if (qa.active) {
      qa.stop(monitor.currentTick, actions);
      updateStatus();
      return;
    }
    analyzer.reset();
    monitor.resetHistory();
    latestSample = null;
    const scenario = scenarioSelectControl.value as QaScenarioId;
    qa.start(scenario, actions);
    updateStatus();
  });
  exportButtonControl.addEventListener('click', () => {
    const result = qa.currentResult ?? {
      testId: `manual-${new Date().toISOString().replace(/[:.]/g, '-')}`,
      scenario: 'neutral-pose' as const,
      status: 'PASS' as const,
      startedAt: monitor.history.toArray()[0]?.timestamp ?? new Date().toISOString(),
      startedTick: monitor.history.toArray()[0]?.tick ?? 0,
      endedTick: monitor.currentTick,
      configuration: { capture: 'manual session', fixedStep: options.fixedStep },
      events: [],
      summary: 'Manual diagnostic recording.',
    };
    const report = buildDiagnosticReport(
      result,
      monitor.history.toArray(),
      analyzer.recentFindings(),
      {
        fixedStep: options.fixedStep,
        gravity: [options.world.gravity.x, options.world.gravity.y, options.world.gravity.z],
        solverIterations: options.world.numSolverIterations,
        internalPgsIterations: options.world.numInternalPgsIterations,
        bodies: [...options.ragdoll.parts.values()].map((part) => ({
          id: part.id,
          mass: part.body.mass(),
          density: part.def.density,
          shape: part.def.shape,
          dimensions: part.def.shape === 'ball' ? [part.def.radius] : part.def.size,
          linearDamping: part.body.linearDamping(),
          angularDamping: part.body.angularDamping(),
          friction: part.collider.friction(),
          restitution: part.collider.restitution(),
        })),
      },
    );
    downloadDiagnosticReport(report);
  });

  function onCanvasClick(event: MouseEvent): void {
    if (!renderer.isEnabled) return;
    const rect = options.canvas.getBoundingClientRect();
    const selection = renderer.selectAt(event.clientX, event.clientY, rect);
    if (!selection) {
      selectionOutput.textContent = 'No body or joint selected.';
      return;
    }
    updateSelection();
  }

  function moveInput<T extends { forward: number; right: number; sprint: boolean; jump: boolean }>(move: T): T {
    return { ...move, ...qa.moveInput(move) };
  }

  function beforeStep(): void {
    step += 1;
    qa.beforeStep(actions, monitor.currentTick + 1);
  }

  function afterStep(
    contactEvents: readonly ContactEventInput[],
    collisionEvents: readonly CollisionEventInput[],
  ): void {
    const sample = monitor.sample(options.getMode(), qa.scenario, contactEvents, collisionEvents);
    if (!sample) return;
    latestSample = sample;
    analyzer.analyze(sample, options.fixedStep);
    if (qa.active) {
      for (const contact of sample.contacts) {
        if (contact.selfCollision && contact.collisionStarted) {
          qa.currentResult?.events.push({
            tick: sample.tick,
            timestamp: sample.timestamp,
            type: 'self_collision',
            bodyId: contact.bodyA ?? undefined,
            details: { bodyA: contact.bodyA, bodyB: contact.bodyB, pair: [contact.colliderA, contact.colliderB] },
          });
        }
        if (contact.contactForce > 0) {
          qa.currentResult?.events.push({
            tick: sample.tick,
            timestamp: sample.timestamp,
            type: 'contact_force',
            details: {
              pair: [contact.colliderA, contact.colliderB],
              bodyA: contact.bodyA,
              bodyB: contact.bodyB,
              force: contact.contactForce,
              selfCollision: contact.selfCollision,
            },
          });
        }
      }
      qa.afterStep(sample, actions, analyzer.recentFindings());
    }
    renderReadouts(sample);
    updateStatus();
  }

  function updateRender(): void {
    if (renderer.isEnabled) {
      renderer.update();
      updateSelection();
    }
  }

  function updateSelection(): void {
    const selection = renderer.selected;
    if (!selection) return;
    if (selection.kind === 'body') {
      const metric = latestSample?.bodies.find((body) => body.id === selection.id);
      const part = options.ragdoll.parts.get(selection.id as SegmentId);
      if (!metric || !part) return;
      selectionOutput.textContent = [
        `${selection.id} · RigidBody`,
        `Collider: ${part.def.shape} ${part.def.shape === 'ball' ? `r=${part.def.radius} m` : `${part.def.size.join(' × ')} m`}`,
        `Position: ${vectorText(metric.position)} m`,
        `Rotation (x,y,z,w): ${vectorText(metric.rotation, 4)}`,
        `COM local/world: ${vectorText(metric.localCenterOfMass)} / ${vectorText(metric.worldCenterOfMass)} m`,
        `Mass: ${metric.mass.toFixed(3)} kg · Kinetic energy: ${metric.kineticEnergy.toFixed(3)} J`,
        `State: ${metric.enabled ? 'enabled' : 'disabled'} · sleeping: ${metric.sleeping}`,
        `Linear v/a: ${vectorText(metric.linearVelocity)} m/s · ${vectorText(metric.linearAcceleration)} m/s²`,
        `Angular ω/α: ${vectorText(metric.angularVelocity)} rad/s · ${vectorText(metric.angularAcceleration)} rad/s²`,
      ].join('\n');
      return;
    }
    const metric = latestSample?.joints.find((joint) => joint.id === selection.id);
    const runtime = options.ragdoll.joints.get(selection.id);
    if (!metric || !runtime) return;
    selectionOutput.textContent = [
      `${metric.id} · ${metric.type}`,
      `Bodies: ${metric.bodyA} ↔ ${metric.bodyB}`,
      `Local axes A/B: ${vectorText(metric.localAxisA)} / ${vectorText(metric.localAxisB)}`,
      `World axes A/B: ${vectorText(metric.worldAxisA)} / ${vectorText(metric.worldAxisB)}`,
      `Local anchors A/B: ${vectorText(metric.localAnchorA)} / ${vectorText(metric.localAnchorB)} m`,
      `World anchors A/B: ${vectorText(metric.anchorA)} / ${vectorText(metric.anchorB)} m`,
      `Anchor separation: ${metric.anchorSeparation.toFixed(5)} m`,
      `Relative rotation (x,y,z,w): ${vectorText(metric.relativeRotation, 4)}`,
      `Angle / angular velocity: ${metric.angle === null ? '3 rotational DOF' : `${THREE.MathUtils.radToDeg(metric.angle).toFixed(2)}°`} / ${metric.angularVelocity === null ? 'n/a' : `${THREE.MathUtils.radToDeg(metric.angularVelocity).toFixed(2)}°/s`}`,
      `Limits: ${metric.limits ? `${THREE.MathUtils.radToDeg(metric.limits[0]).toFixed(1)}° … ${THREE.MathUtils.radToDeg(metric.limits[1]).toFixed(1)}°` : 'none'} · Violation: ${THREE.MathUtils.radToDeg(metric.limitViolation).toFixed(3)}°`,
      `Contacts enabled: ${metric.contactsEnabled}`,
      `Motor: ${metric.motor ? JSON.stringify(metric.motor) : 'none'}`,
      `Joint frames: A ${JSON.stringify(runtime.joint.frameX1())} · B ${JSON.stringify(runtime.joint.frameX2())}`,
    ].join('\n');
  }

  function renderReadouts(sample: PhysicsSample): void {
    const activeSeverity: DiagnosticSeverity =
      sample.anomalies.some((anomaly) => anomaly.severity === 'CRITICAL')
        ? 'CRITICAL'
        : sample.anomalies.length > 0
          ? 'WARNING'
          : 'NORMAL';
    const anomalyLines = sample.anomalies.slice(-5).map(
      (anomaly) =>
        `${anomaly.severity} ${anomaly.type} ${anomaly.bodyId ?? anomaly.jointId ?? ''}: ${Number(anomaly.actualValue).toFixed(4)} (threshold ${anomaly.threshold})`,
    );
    metricsOutput.textContent = [
      `Tick ${sample.tick} · ${sample.elapsedSeconds.toFixed(2)} s · mode=${sample.mode} · scenario=${sample.scenario}`,
      `Bodies: ${sample.bodies.length} · joints: ${sample.joints.length} · current contact pairs: ${sample.contacts.length}`,
      `Self-collision pairs: ${sample.contacts.filter((contact) => contact.selfCollision).length}`,
      `Max anchor error: ${Math.max(...sample.joints.map((joint) => joint.anchorSeparation)).toFixed(5)} m`,
      `Max |ω|: ${Math.max(...sample.bodies.map((body) => Math.hypot(...body.angularVelocity))).toFixed(2)} rad/s`,
      `Max kinetic energy: ${Math.max(...sample.bodies.map((body) => body.kineticEnergy)).toFixed(2)} J`,
      `System mechanical energy estimate: ${sample.mechanicalEnergy.toFixed(2)} J`,
      `Severity: ${activeSeverity}`,
      ...(anomalyLines.length ? anomalyLines : ['No sustained anomalies in this sample.']),
    ].join('\n');
  }

  function updateStatus(): void {
    const result = qa.currentResult;
    if (result?.status === 'RUNNING') {
      runButtonControl.textContent = 'Stop';
      statusOutput.dataset.severity = 'NORMAL';
      statusOutput.textContent = `RUNNING · ${SCENARIOS.find(([id]) => id === result.scenario)?.[1] ?? result.scenario} · ${qa.currentResult?.events.length ?? 0} events`;
    } else {
      runButtonControl.textContent = 'Run';
      const severity =
        result?.status === 'FAIL' ? 'CRITICAL' :
          result?.status === 'WARNING' ? 'WARNING' : 'NORMAL';
      statusOutput.dataset.severity = severity;
      statusOutput.textContent = result
        ? `${result.status} · ${result.summary ?? result.scenario}`
        : 'Ready · diagnostics are observational';
    }
  }

  function dispose(): void {
    options.canvas.removeEventListener('click', onCanvasClick);
    panel.remove();
    renderer.dispose();
  }

  return {
    moveInput,
    beforeStep,
    afterStep,
    updateRender,
    dispose,
  };
}
