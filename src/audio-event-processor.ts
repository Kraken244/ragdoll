import type { CollisionEpisodeEvent } from './collision-episode-tracker';
import type { PhysicsSurfaceType, Vector3Tuple } from './physics-events';

export type AudioImpactKind = 'landing' | 'impact' | 'rebound';
export type AudioLandingWeight = 'light' | 'medium' | 'heavy';

export interface AudioVoiceRequest {
  eventId: string;
  kind: AudioImpactKind;
  bodyPart: string | null;
  surfaceType: PhysicsSurfaceType;
  position: Vector3Tuple;
  intensity: number;
  pitch: number;
  priority: number;
  landingWeight?: AudioLandingWeight;
}

export interface AudioEventProcessorOptions {
  referenceNormalSpeed?: number;
  maxRememberedEvents?: number;
}

const BODY_PART_PRIORITY: Readonly<Record<string, number>> = {
  head: 3,
  torso: 2,
  neck: 2,
};

export class AudioEventProcessor {
  private readonly processedEventIds = new Set<string>();
  private readonly activeGroundContacts = new Map<string, Set<string>>();
  private readonly soundedLandingGroups = new Set<string>();
  private readonly maxRememberedEvents: number;
  private readonly referenceNormalSpeed: number;

  constructor(options: AudioEventProcessorOptions = {}) {
    this.referenceNormalSpeed = options.referenceNormalSpeed ?? 12;
    this.maxRememberedEvents = options.maxRememberedEvents ?? 4096;
    if (!(this.referenceNormalSpeed > 0) || !Number.isFinite(this.referenceNormalSpeed)) {
      throw new RangeError('Reference normal speed must be finite and positive');
    }
    if (!Number.isInteger(this.maxRememberedEvents) || this.maxRememberedEvents < 1) {
      throw new RangeError('Remembered event capacity must be a positive integer');
    }
  }

  process(events: readonly CollisionEpisodeEvent[]): AudioVoiceRequest[] {
    const requests: AudioVoiceRequest[] = [];
    for (const event of events) {
      if (this.processedEventIds.has(event.eventId)) continue;
      this.remember(event.eventId);

      const landingGroup = this.landingGroup(event);
      if (landingGroup) {
        if (event.kind === 'contact-started') {
          this.trackGroundContact(landingGroup, event.episodeId, true);
          continue;
        }
        if (event.kind === 'contact-ended') {
          this.trackGroundContact(landingGroup, event.episodeId, false);
          continue;
        }
      }

      if (
        event.kind !== 'initial-impact' &&
        event.kind !== 'repeated-impact' &&
        event.kind !== 'rebound'
      ) {
        continue;
      }
      if (event.impactPosition === null || event.relativeNormalVelocity === null) continue;

      const bodyPart = event.bodyParts[0] ?? event.bodyParts[1];
      const surfaceIndex = event.bodyParts[0] === null && event.bodyParts[1] !== null
        ? 0
        : event.bodyParts[1] === null && event.bodyParts[0] !== null
          ? 1
          : event.surfaceTypes[0] !== 'Unknown'
            ? 0
            : 1;
      const surfaceType = event.surfaceTypes[surfaceIndex];
      const intensity = Math.min(
        1,
        Math.abs(event.relativeNormalVelocity) / this.referenceNormalSpeed,
      );
      if (intensity === 0) continue;
      const impactWeight = Math.log1p(Math.max(0, event.impactImpulse ?? 0));
      const partPriority = bodyPart ? BODY_PART_PRIORITY[bodyPart] ?? 0 : 0;
      const kindPriority = event.kind === 'rebound' ? 1 : 2;
      if (landingGroup !== null) {
        if (event.kind !== 'initial-impact' || this.soundedLandingGroups.has(landingGroup)) {
          continue;
        }
        this.trackGroundContact(landingGroup, event.episodeId, true);
      }
      const isLanding = landingGroup !== null;
      const landingWeight: AudioLandingWeight =
        intensity >= 0.68 ? 'heavy' : intensity >= 0.34 ? 'medium' : 'light';

      requests.push({
        eventId: event.eventId,
        kind: isLanding
          ? 'landing'
          : event.kind === 'rebound'
            ? 'rebound'
            : 'impact',
        bodyPart,
        surfaceType,
        position: event.impactPosition,
        intensity,
        pitch: isLanding
          ? (landingWeight === 'heavy' ? 0.72 : landingWeight === 'medium' ? 0.82 : 0.92)
          : 0.9 + intensity * 0.2,
        priority: kindPriority + partPriority + impactWeight,
        landingWeight: isLanding ? landingWeight : undefined,
      });
      if (isLanding) this.soundedLandingGroups.add(landingGroup);
    }
    return requests;
  }

  clear(): void {
    this.processedEventIds.clear();
    this.activeGroundContacts.clear();
    this.soundedLandingGroups.clear();
  }

  private landingGroup(event: CollisionEpisodeEvent): string | null {
    const characterIndex = event.entityPair.findIndex(
      (entityId) => entityId === 'character:player-0',
    );
    const surfaceIndex = event.entityPair.findIndex(
      (entityId) => entityId === 'environment:ground' ||
        entityId.startsWith('environment:static:'),
    );
    if (characterIndex < 0 || surfaceIndex < 0) return null;
    return `${event.entityPair[characterIndex]}:static-ground`;
  }

  private trackGroundContact(group: string, episodeId: string, active: boolean): void {
    const episodes = this.activeGroundContacts.get(group) ?? new Set<string>();
    if (active) {
      episodes.add(episodeId);
      this.activeGroundContacts.set(group, episodes);
      return;
    }

    episodes.delete(episodeId);
    if (episodes.size > 0) return;
    this.activeGroundContacts.delete(group);
    this.soundedLandingGroups.delete(group);
  }

  private remember(eventId: string): void {
    this.processedEventIds.add(eventId);
    if (this.processedEventIds.size <= this.maxRememberedEvents) return;
    const oldestEventId = this.processedEventIds.values().next().value;
    if (oldestEventId !== undefined) this.processedEventIds.delete(oldestEventId);
  }
}
