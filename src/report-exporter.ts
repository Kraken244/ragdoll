import type { DiagnosticAnomaly, PhysicsSample } from './physics-diagnostics-types';
import type { QaRunResult } from './physics-qa';

export interface DiagnosticReport {
  schemaVersion: 1;
  product: string;
  testId: string;
  timestamp: string;
  scenario: string;
  status: string;
  configuration: Record<string, unknown>;
  events: QaRunResult['events'];
  measurements: PhysicsSample[];
  anomalies: DiagnosticAnomaly[];
}

export function buildDiagnosticReport(
  result: QaRunResult,
  history: readonly PhysicsSample[],
  anomalies: readonly DiagnosticAnomaly[],
  configuration: Record<string, unknown>,
): DiagnosticReport {
  const startTick = result.startedTick ?? 0;
  const endTick = result.endedTick ?? Number.MAX_SAFE_INTEGER;
  const measurements = history.filter((sample) => sample.tick >= startTick && sample.tick <= endTick);
  const relatedAnomalies = anomalies.filter(
    (anomaly) => anomaly.scenario === result.scenario && anomaly.timestamp >= result.startedAt,
  );
  return {
    schemaVersion: 1,
    product: 'Ragdoll Physics Monitor v0.3.0',
    testId: result.testId,
    timestamp: new Date().toISOString(),
    scenario: result.scenario,
    status: result.status,
    configuration,
    events: result.events,
    measurements,
    anomalies: relatedAnomalies,
  };
}

export function downloadDiagnosticReport(report: DiagnosticReport): void {
  const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `ragdoll-physics-${report.testId}.json`;
  anchor.click();
  URL.revokeObjectURL(url);
}
