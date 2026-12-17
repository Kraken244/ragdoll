import type { DiagnosticAnomaly, PhysicsSample } from './physics-diagnostics-types';
import { RingBuffer } from './ring-buffer';

interface MotionObservation {
  angularVelocity: [number, number, number];
}

interface ActiveCondition {
  startedAt: number;
  severity: 'WARNING' | 'CRITICAL';
  history: RingBuffer<{ tick: number; value: number }>;
  lastTick: number;
  reportedSeverity?: 'WARNING' | 'CRITICAL';
}

const BODY_THRESHOLDS = {
  warningAngularSpeed: 18,
  criticalAngularSpeed: 35,
  warningLinearSpeed: 18,
  criticalLinearSpeed: 32,
  warningAcceleration: 160,
  criticalAcceleration: 320,
};

function magnitude(value: [number, number, number]): number {
  return Math.hypot(value[0], value[1], value[2]);
}

export class DiagnosticsAnalyzer {
  private readonly conditions = new Map<string, ActiveCondition>();
  private readonly findings = new RingBuffer<DiagnosticAnomaly>(1000);
  private readonly motionHistory = new Map<string, RingBuffer<MotionObservation>>();
  private previousMechanicalEnergy: number | null = null;
  private previousMode: PhysicsSample['mode'] | null = null;

  analyze(sample: PhysicsSample, fixedStep: number): DiagnosticAnomaly[] {
    const anomalies: DiagnosticAnomaly[] = [];
    if (this.previousMode !== sample.mode) {
      this.previousMechanicalEnergy = null;
      this.clearCondition('ragdoll:mechanical_energy_gain');
      this.previousMode = sample.mode;
    }
    const contactsByBody = new Set<string>();
    const relatedContactsByBody = new Map<string, Array<[number, number]>>();
    for (const contact of sample.contacts) {
      if (contact.active || contact.contactForce > 0) {
        for (const bodyId of [contact.bodyA, contact.bodyB]) {
          if (!bodyId) continue;
          contactsByBody.add(bodyId);
          const related = relatedContactsByBody.get(bodyId) ?? [];
          related.push([contact.colliderA, contact.colliderB]);
          relatedContactsByBody.set(bodyId, related);
        }
      }
    }

    for (const body of sample.bodies) {
      const angularSpeed = magnitude(body.angularVelocity);
      const observations = this.motionHistory.get(body.id) ?? new RingBuffer<MotionObservation>(36);
      observations.push({
        angularVelocity: body.angularVelocity,
      });
      this.motionHistory.set(body.id, observations);

      if (!contactsByBody.has(body.id)) {
        const reversals = this.countAngularReversals(observations.toArray());
        this.evaluate(
          `body:${body.id}:jitter`,
          reversals,
          7,
          13,
          0.35,
          sample,
          fixedStep,
          {
            type: 'persistent_jitter',
            bodyId: body.id,
            jointId: null,
            expectedValue: '<= 7 angular velocity reversals in a 0.6 s window',
            relatedBodies: [body.id],
            relatedContacts: [],
          },
          anomalies,
        );
      } else {
        this.clearCondition(`body:${body.id}:jitter`);
      }

      this.evaluate(
        `body:${body.id}:angular_speed`,
        angularSpeed,
        BODY_THRESHOLDS.warningAngularSpeed,
        BODY_THRESHOLDS.criticalAngularSpeed,
        0.2,
        sample,
        fixedStep,
        {
          type: 'sustained_angular_speed',
          bodyId: body.id,
          jointId: null,
          expectedValue: `<= ${BODY_THRESHOLDS.warningAngularSpeed} rad/s`,
          relatedBodies: [body.id],
          relatedContacts: relatedContactsByBody.get(body.id) ?? [],
        },
        anomalies,
      );

      const linearSpeed = magnitude(body.linearVelocity);
      this.evaluate(
        `body:${body.id}:linear_speed`,
        linearSpeed,
        BODY_THRESHOLDS.warningLinearSpeed,
        BODY_THRESHOLDS.criticalLinearSpeed,
        0.2,
        sample,
        fixedStep,
        {
          type: 'sustained_linear_speed',
          bodyId: body.id,
          jointId: null,
          expectedValue: `<= ${BODY_THRESHOLDS.warningLinearSpeed} m/s`,
          relatedBodies: [body.id],
          relatedContacts: relatedContactsByBody.get(body.id) ?? [],
        },
        anomalies,
      );

      const acceleration = magnitude(body.linearAcceleration);
      if (!contactsByBody.has(body.id)) {
        this.evaluate(
          `body:${body.id}:linear_acceleration`,
          acceleration,
          BODY_THRESHOLDS.warningAcceleration,
          BODY_THRESHOLDS.criticalAcceleration,
          0.05,
          sample,
          fixedStep,
          {
            type: 'unexplained_linear_acceleration',
            bodyId: body.id,
            jointId: null,
            expectedValue: `<= ${BODY_THRESHOLDS.warningAcceleration} m/s^2 without contact`,
            relatedBodies: [body.id],
            relatedContacts: [],
          },
          anomalies,
        );
      } else {
        this.clearCondition(`body:${body.id}:linear_acceleration`);
      }
    }

    for (const joint of sample.joints) {
      this.evaluate(
        `joint:${joint.id}:anchor_error`,
        joint.anchorSeparation,
        0.015,
        0.08,
        0.1,
        sample,
        fixedStep,
        {
          type: 'anchor_separation',
          bodyId: null,
          jointId: joint.id,
          expectedValue: '<= 0.015 m',
          relatedBodies: [joint.bodyA, joint.bodyB],
          relatedContacts: [],
        },
        anomalies,
      );
      if (joint.limits) {
        this.evaluate(
          `joint:${joint.id}:limit_violation`,
          joint.limitViolation,
          0.035,
          0.15,
          0.1,
          sample,
          fixedStep,
          {
            type: 'joint_limit_violation',
            bodyId: null,
            jointId: joint.id,
            expectedValue: `within [${joint.limits[0]}, ${joint.limits[1]}] rad`,
            relatedBodies: [joint.bodyA, joint.bodyB],
            relatedContacts: [],
          },
          anomalies,
        );
      }
    }

    const hasContact = sample.contacts.some((contact) => contact.active || contact.contactForce > 0);
    if (sample.mode === 'ragdoll' && !hasContact && this.previousMechanicalEnergy !== null) {
      const relativeIncrease =
        Math.max(0, sample.mechanicalEnergy - this.previousMechanicalEnergy) /
        Math.max(1, Math.abs(this.previousMechanicalEnergy));
      this.evaluate(
        'ragdoll:mechanical_energy_gain',
        relativeIncrease,
        0.12,
        0.3,
        0.1,
        sample,
        fixedStep,
        {
          type: 'unexplained_mechanical_energy_gain',
          bodyId: null,
          jointId: null,
          expectedValue: 'no sustained mechanical energy increase above 12% per fixed step without contact',
          relatedBodies: sample.bodies.map((body) => body.id),
          relatedContacts: [],
        },
        anomalies,
      );
    } else {
      this.clearCondition('ragdoll:mechanical_energy_gain');
    }
    this.previousMechanicalEnergy = sample.mechanicalEnergy;

    sample.anomalies = anomalies;
    return anomalies;
  }

  recentFindings(): DiagnosticAnomaly[] {
    return this.findings.toArray();
  }

  reset(): void {
    this.conditions.clear();
    this.motionHistory.clear();
    this.findings.clear();
    this.previousMechanicalEnergy = null;
    this.previousMode = null;
  }

  private countAngularReversals(observations: MotionObservation[]): number {
    if (observations.length < 8) return 0;
    let reversals = 0;
    const axis = [0, 1, 2] as const;
    for (const component of axis) {
      let previousSign = 0;
      for (const sample of observations) {
        const velocity = sample.angularVelocity[component];
        if (Math.abs(velocity) < 0.8) continue;
        const sign = Math.sign(velocity);
        if (previousSign !== 0 && sign !== previousSign) reversals += 1;
        previousSign = sign;
      }
    }
    return reversals;
  }

  private clearCondition(key: string): void {
    this.conditions.delete(key);
  }

  private evaluate(
    key: string,
    value: number,
    warningThreshold: number,
    criticalThreshold: number,
    persistenceSeconds: number,
    sample: PhysicsSample,
    fixedStep: number,
    info: {
      type: string;
      bodyId: string | null;
      jointId: string | null;
      expectedValue: string;
      relatedBodies: string[];
      relatedContacts: Array<[number, number]>;
    },
    output: DiagnosticAnomaly[],
  ): void {
    if (value <= warningThreshold) {
      this.conditions.delete(key);
      return;
    }
    const severity = value > criticalThreshold ? 'CRITICAL' : 'WARNING';
    const active = this.conditions.get(key) ?? {
      startedAt: sample.elapsedSeconds,
      severity,
      history: new RingBuffer<{ tick: number; value: number }>(120),
      lastTick: sample.tick,
    };
    active.severity = severity;
    active.lastTick = sample.tick;
    active.history.push({ tick: sample.tick, value });
    this.conditions.set(key, active);
    const durationSeconds = sample.elapsedSeconds - active.startedAt + fixedStep;
    if (durationSeconds < persistenceSeconds) return;
    const anomaly: DiagnosticAnomaly = {
      id: `${key}:${sample.tick}`,
      timestamp: sample.timestamp,
      scenario: sample.scenario,
      severity,
      type: info.type,
      bodyId: info.bodyId,
      jointId: info.jointId,
      expectedValue: info.expectedValue,
      actualValue: value,
      threshold: severity === 'CRITICAL' ? criticalThreshold : warningThreshold,
      durationSeconds,
      relatedBodies: info.relatedBodies,
      relatedContacts: info.relatedContacts,
      history: active.history.toArray(),
    };
    output.push(anomaly);
    if (active.reportedSeverity !== severity) {
      this.findings.push(anomaly);
      active.reportedSeverity = severity;
    }
  }
}
