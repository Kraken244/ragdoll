import type {
  PhysicsCollisionEvent,
  PhysicsSurfaceType,
  Vector3Tuple,
} from './physics-events';

export type CollisionEpisodeKind =
  | 'contact-started'
  | 'initial-impact'
  | 'sustained-contact'
  | 'rebound'
  | 'repeated-impact'
  | 'contact-ended';

export interface CollisionEpisodeEvent {
  eventId: string;
  sourceEventId: string;
  episodeId: string;
  kind: CollisionEpisodeKind;
  colliderPair: readonly [string, string];
  entityPair: readonly [string, string];
  bodyParts: readonly [string | null, string | null];
  surfaceTypes: readonly [PhysicsSurfaceType, PhysicsSurfaceType];
  impactPosition: Vector3Tuple | null;
  simulationTick: number;
  simulationTimeSeconds: number;
  timestamp: number;
  impactImpulse: number | null;
  relativeNormalVelocity: number | null;
}

interface PairState {
  episodeId: string;
  hasImpact: boolean;
  awaitingRepeatedImpact: boolean;
}

const REPEATED_IMPACT_NORMAL_SPEED_THRESHOLD = 0.75;

function pairKey(event: PhysicsCollisionEvent): string {
  const [a, b] = event.participants;
  return a.colliderId < b.colliderId
    ? `${a.colliderId}\u0000${b.colliderId}`
    : `${b.colliderId}\u0000${a.colliderId}`;
}

function eventOrder(kind: PhysicsCollisionEvent['kind']): number {
  if (kind === 'collision-started') return 0;
  if (kind === 'contact-force') return 1;
  return 2;
}

function contactSummary(event: PhysicsCollisionEvent): {
  impactImpulse: number | null;
  closingVelocity: number | null;
  separatingVelocity: number | null;
  relativeNormalVelocity: number | null;
  impactPosition: Vector3Tuple | null;
} {
  if (event.contacts.length === 0) {
    return {
      impactImpulse: null,
      closingVelocity: null,
      separatingVelocity: null,
      relativeNormalVelocity: null,
      impactPosition: null,
    };
  }

  const impactImpulse = event.contacts.reduce((total, contact) => total + contact.impactImpulse, 0);
  const strongestContact = event.contacts.reduce((strongest, contact) =>
    contact.impactImpulse > strongest.impactImpulse ? contact : strongest,
  );
  const strongestContactHasImpulse = strongestContact.impactImpulse > 0;
  const closingVelocity = strongestContactHasImpulse &&
    strongestContact.relativeNormalVelocity < 0
    ? strongestContact.relativeNormalVelocity
    : null;
  const separatingVelocity = strongestContactHasImpulse &&
    strongestContact.relativeNormalVelocity > 0
    ? strongestContact.relativeNormalVelocity
    : null;

  return {
    impactImpulse,
    closingVelocity,
    separatingVelocity,
    relativeNormalVelocity: strongestContact.relativeNormalVelocity,
    impactPosition: strongestContact.position,
  };
}

export class CollisionEpisodeTracker {
  private readonly activePairs = new Map<string, PairState>();
  private nextEpisodeId = 0;
  private currentEvents: readonly CollisionEpisodeEvent[] = [];

  get latestEvents(): readonly CollisionEpisodeEvent[] {
    return this.currentEvents;
  }

  clear(): void {
    this.activePairs.clear();
    this.currentEvents = [];
  }

  consume(events: readonly PhysicsCollisionEvent[]): readonly CollisionEpisodeEvent[] {
    const derivedEvents: CollisionEpisodeEvent[] = [];
    const orderedEvents = events
      .map((event, index) => ({ event, index }))
      .sort((a, b) =>
        a.event.simulationTick - b.event.simulationTick ||
        eventOrder(a.event.kind) - eventOrder(b.event.kind) ||
        a.index - b.index,
      )
      .map(({ event }) => event);

    for (const event of orderedEvents) {
      const key = pairKey(event);
      if (event.kind === 'collision-started') {
        const state = this.activePairs.get(key) ?? this.startEpisode(key);
        const summary = contactSummary(event);
        if (summary.closingVelocity !== null && Math.abs(summary.closingVelocity) > 0) {
          state.hasImpact = true;
          derivedEvents.push(this.derive(
            event,
            state,
            'initial-impact',
            summary.impactImpulse,
            summary.closingVelocity,
            summary.impactPosition,
          ));
        } else {
          derivedEvents.push(this.derive(
            event,
            state,
            'contact-started',
            null,
            null,
            summary.impactPosition,
          ));
        }
        continue;
      }

      if (event.kind === 'collision-stopped') {
        const state = this.activePairs.get(key);
        if (state) {
          derivedEvents.push(this.derive(event, state, 'contact-ended', null, null));
          this.activePairs.delete(key);
        }
        continue;
      }

      const state = this.activePairs.get(key) ?? this.startEpisode(key);
      const summary = contactSummary(event);
      if (!state.hasImpact && summary.closingVelocity !== null) {
        state.hasImpact = true;
        derivedEvents.push(this.derive(
          event,
          state,
          'initial-impact',
          summary.impactImpulse,
          summary.closingVelocity,
          summary.impactPosition,
        ));
      } else if (
        state.awaitingRepeatedImpact &&
        summary.closingVelocity !== null &&
        Math.abs(summary.closingVelocity) >= REPEATED_IMPACT_NORMAL_SPEED_THRESHOLD
      ) {
        state.awaitingRepeatedImpact = false;
        derivedEvents.push(this.derive(
          event,
          state,
          'repeated-impact',
          summary.impactImpulse,
          summary.closingVelocity,
          summary.impactPosition,
        ));
      } else if (
        state.hasImpact &&
        !state.awaitingRepeatedImpact &&
        summary.separatingVelocity !== null &&
        summary.separatingVelocity >= REPEATED_IMPACT_NORMAL_SPEED_THRESHOLD
      ) {
        state.awaitingRepeatedImpact = true;
        derivedEvents.push(this.derive(
          event,
          state,
          'rebound',
          summary.impactImpulse,
          summary.separatingVelocity,
          summary.impactPosition,
        ));
      } else {
        derivedEvents.push(this.derive(
          event,
          state,
          'sustained-contact',
          summary.impactImpulse,
          summary.relativeNormalVelocity,
          summary.impactPosition,
        ));
      }
    }

    this.currentEvents = derivedEvents;
    return this.currentEvents;
  }

  private startEpisode(key: string): PairState {
    this.nextEpisodeId += 1;
    const state = {
      episodeId: `collision-episode:${this.nextEpisodeId}`,
      hasImpact: false,
      awaitingRepeatedImpact: false,
    };
    this.activePairs.set(key, state);
    return state;
  }

  private derive(
    source: PhysicsCollisionEvent,
    state: PairState,
    kind: CollisionEpisodeKind,
    impactImpulse: number | null,
    relativeNormalVelocity: number | null,
    impactPosition: Vector3Tuple | null = null,
  ): CollisionEpisodeEvent {
    const [participantA, participantB] = source.participants;
    return {
      eventId: `${source.eventId}:${kind}`,
      sourceEventId: source.eventId,
      episodeId: state.episodeId,
      kind,
      colliderPair: [participantA.colliderId, participantB.colliderId],
      entityPair: [participantA.entityId, participantB.entityId],
      bodyParts: [participantA.bodyPart, participantB.bodyPart],
      surfaceTypes: [participantA.surfaceType, participantB.surfaceType],
      impactPosition,
      simulationTick: source.simulationTick,
      simulationTimeSeconds: source.simulationTimeSeconds,
      timestamp: source.timestamp,
      impactImpulse,
      relativeNormalVelocity,
    };
  }
}
