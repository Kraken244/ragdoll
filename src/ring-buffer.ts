export class RingBuffer<T> {
  private readonly values: Array<T | undefined>;
  private nextIndex = 0;
  private length = 0;

  constructor(readonly capacity: number) {
    if (!Number.isInteger(capacity) || capacity < 1) {
      throw new RangeError('RingBuffer capacity must be a positive integer');
    }
    this.values = new Array<T | undefined>(capacity);
  }

  push(value: T): void {
    this.values[this.nextIndex] = value;
    this.nextIndex = (this.nextIndex + 1) % this.capacity;
    this.length = Math.min(this.length + 1, this.capacity);
  }

  toArray(): T[] {
    const start = (this.nextIndex - this.length + this.capacity) % this.capacity;
    const result: T[] = [];
    for (let index = 0; index < this.length; index += 1) {
      const value = this.values[(start + index) % this.capacity];
      if (value !== undefined) result.push(value);
    }
    return result;
  }

  clear(): void {
    this.values.fill(undefined);
    this.nextIndex = 0;
    this.length = 0;
  }

  get size(): number {
    return this.length;
  }
}
