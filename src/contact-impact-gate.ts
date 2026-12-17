interface ContactForce {
  colliderA: number;
  colliderB: number;
  force: number;
}

interface CollisionEvent {
  colliderA: number;
  colliderB: number;
  started: boolean;
}

type PairMatch = 'exactly-one' | 'at-least-one';

function pairKey(colliderA: number, colliderB: number): string {
  return colliderA < colliderB
    ? `${colliderA}:${colliderB}`
    : `${colliderB}:${colliderA}`;
}

export class ContactImpactGate {
  private readonly soundedPairs = new Set<string>();

  clear(): void {
    this.soundedPairs.clear();
  }

  consume(
    contactEvents: readonly ContactForce[],
    collisionEvents: readonly CollisionEvent[],
    trackedColliders: ReadonlySet<number>,
    threshold: number,
    pairMatch: PairMatch = 'exactly-one',
  ): number {
    let strongestNewImpact = 0;
    for (const event of contactEvents) {
      const colliderAIsTracked = trackedColliders.has(event.colliderA);
      const colliderBIsTracked = trackedColliders.has(event.colliderB);
      const matchesPair = pairMatch === 'exactly-one'
        ? colliderAIsTracked !== colliderBIsTracked
        : colliderAIsTracked || colliderBIsTracked;
      if (!matchesPair || event.force <= threshold) continue;

      const key = pairKey(event.colliderA, event.colliderB);
      if (this.soundedPairs.has(key)) continue;
      this.soundedPairs.add(key);
      strongestNewImpact = Math.max(strongestNewImpact, event.force);
    }

    for (const event of collisionEvents) {
      if (!event.started) this.soundedPairs.delete(pairKey(event.colliderA, event.colliderB));
    }
    return strongestNewImpact;
  }
}
