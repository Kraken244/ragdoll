import type { AudioVoiceRequest } from './audio-event-processor';
import type { Vector3Tuple } from './physics-events';

export interface AudioVoiceManagerOptions {
  maxVoices?: number;
  destination?: AudioNode;
}

interface ActiveVoice {
  eventId: string;
  priority: number;
  source: AudioBufferSourceNode;
  secondarySource: AudioBufferSourceNode | null;
  secondaryGain: GainNode | null;
  secondaryFilter: BiquadFilterNode | null;
  gain: GainNode;
  panner: PannerNode;
  filter: BiquadFilterNode;
  toneGain: GainNode | null;
  oscillator: OscillatorNode | null;
}

export class AudioVoiceManager {
  private readonly voices = new Map<string, ActiveVoice>();
  private readonly handledEventIds = new Set<string>();
  private readonly maxVoices: number;
  private readonly destination: AudioNode;
  private readonly noiseBuffer: AudioBuffer;
  private readonly brownNoiseBuffer: AudioBuffer;

  constructor(
    private readonly context: AudioContext,
    options: AudioVoiceManagerOptions = {},
  ) {
    this.maxVoices = options.maxVoices ?? 16;
    this.destination = options.destination ?? context.destination;
    if (!Number.isInteger(this.maxVoices) || this.maxVoices < 1) {
      throw new RangeError('Maximum voice count must be a positive integer');
    }
    const sampleCount = Math.ceil(context.sampleRate * 0.3);
    this.noiseBuffer = context.createBuffer(1, sampleCount, context.sampleRate);
    const samples = this.noiseBuffer.getChannelData(0);
    for (let index = 0; index < samples.length; index += 1) {
      samples[index] = Math.random() * 2 - 1;
    }
    const brownSampleCount = Math.ceil(context.sampleRate * 0.7);
    this.brownNoiseBuffer = context.createBuffer(1, brownSampleCount, context.sampleRate);
    const brownSamples = this.brownNoiseBuffer.getChannelData(0);
    let brown = 0;
    for (let index = 0; index < brownSamples.length; index += 1) {
      const white = Math.random() * 2 - 1;
      brown = (brown + 0.018 * white) / 1.018;
      brownSamples[index] = brown * 3.5;
    }
  }

  get activeVoiceCount(): number {
    return this.voices.size;
  }

  updateListener(position: Vector3Tuple, forward: Vector3Tuple, up: Vector3Tuple): void {
    const listener = this.context.listener;
    const now = this.context.currentTime;
    this.setParam(listener.positionX, position[0], now);
    this.setParam(listener.positionY, position[1], now);
    this.setParam(listener.positionZ, position[2], now);
    this.setParam(listener.forwardX, forward[0], now);
    this.setParam(listener.forwardY, forward[1], now);
    this.setParam(listener.forwardZ, forward[2], now);
    this.setParam(listener.upX, up[0], now);
    this.setParam(listener.upY, up[1], now);
    this.setParam(listener.upZ, up[2], now);
  }

  play(request: AudioVoiceRequest): boolean {
    if (this.handledEventIds.has(request.eventId)) return false;
    this.rememberEvent(request.eventId);
    if (this.context.state === 'closed') return false;

    if (this.voices.size >= this.maxVoices) {
      const lowest = [...this.voices.values()].reduce((candidate, voice) =>
        voice.priority < candidate.priority ? voice : candidate,
      );
      if (lowest.priority >= request.priority) return false;
      this.stopVoice(lowest.eventId);
    }

    const source = this.context.createBufferSource();
    source.buffer = this.noiseBuffer;
    source.playbackRate.value = Math.max(0.5, Math.min(2, request.pitch));

    const panner = this.context.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 1;
    panner.maxDistance = 50;
    panner.rolloffFactor = 1;
    this.setPannerPosition(panner, request.position);

    const intensity = Math.max(0, Math.min(1, request.intensity));
    if (request.kind === 'landing') {
      this.playLanding(request, panner, intensity);
      return true;
    }

    const filter = this.context.createBiquadFilter();
    const bodyWeight = request.bodyPart?.startsWith('head') ||
      request.bodyPart?.startsWith('torso') ||
      request.bodyPart?.startsWith('neck')
      ? 1
      : 0;
    const surfaceFrequency = request.surfaceType === 'Metal'
      ? 1100
      : request.surfaceType === 'Wood'
        ? 520
        : request.surfaceType === 'Glass'
          ? 1500
          : request.surfaceType === 'Fabric'
            ? 260
            : 1200;
    filter.type = request.surfaceType === 'Metal' || request.surfaceType === 'Glass'
      ? 'bandpass'
      : 'lowpass';
    filter.frequency.value = surfaceFrequency + intensity * (500 + bodyWeight * 180);
    filter.Q.value = request.surfaceType === 'Metal' ? 1.8 : 0.9;

    const gain = this.context.createGain();
    const now = this.context.currentTime;
    const duration = request.kind === 'rebound' ? 0.18 : 0.24;
    gain.gain.setValueAtTime(Math.max(0.0001, intensity * 0.65), now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    source.connect(filter).connect(gain).connect(panner);

    let oscillator: OscillatorNode | null = null;
    let toneGain: GainNode | null = null;
    if (intensity >= 0.18) {
      oscillator = this.context.createOscillator();
      oscillator.type = request.kind === 'rebound' ? 'triangle' : 'sine';
      const toneStart = 75 + bodyWeight * 28 + intensity * 45;
      oscillator.frequency.setValueAtTime(toneStart, now);
      oscillator.frequency.exponentialRampToValueAtTime(Math.max(35, toneStart * 0.62), now + duration);
      toneGain = this.context.createGain();
      toneGain.gain.setValueAtTime(Math.max(0.0001, intensity * 0.2), now);
      toneGain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      oscillator.connect(toneGain).connect(panner);
      oscillator.start(now);
      oscillator.stop(now + duration);
    }
    panner.connect(this.destination);

    const voice: ActiveVoice = {
      eventId: request.eventId,
      priority: request.priority,
      source,
      secondarySource: null,
      secondaryGain: null,
      secondaryFilter: null,
      gain,
      panner,
      filter,
      toneGain,
      oscillator,
    };
    this.voices.set(request.eventId, voice);
    source.addEventListener('ended', () => this.releaseVoice(request.eventId), { once: true });
    source.start(now);
    source.stop(now + duration);
    return true;
  }

  private playLanding(
    request: AudioVoiceRequest,
    panner: PannerNode,
    intensity: number,
  ): void {
    const now = this.context.currentTime;
    const weight = request.landingWeight ?? 'medium';
    const duration = weight === 'heavy'
      ? 0.46
      : weight === 'medium'
        ? 0.34
        : 0.24;

    const source = this.context.createBufferSource();
    source.buffer = this.brownNoiseBuffer;
    source.playbackRate.value = weight === 'heavy'
      ? 0.72
      : weight === 'medium'
        ? 0.82
        : 0.92;

    const filter = this.context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(
      weight === 'heavy' ? 150 + intensity * 80 : 180 + intensity * 120,
      now,
    );
    filter.frequency.exponentialRampToValueAtTime(
      weight === 'heavy' ? 58 : 72,
      now + duration,
    );
    filter.Q.value = 0.55;

    const gain = this.context.createGain();
    const peak = weight === 'heavy'
      ? 0.16 + intensity * 0.22
      : weight === 'medium'
        ? 0.10 + intensity * 0.16
        : 0.065 + intensity * 0.10;
    gain.gain.setValueAtTime(Math.max(0.0001, peak), now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    source.connect(filter).connect(gain).connect(panner);

    const oscillator = this.context.createOscillator();
    oscillator.type = 'sine';
    const bodyStart = weight === 'heavy'
      ? 58
      : weight === 'medium'
        ? 68
        : 78;
    oscillator.frequency.setValueAtTime(bodyStart + intensity * 8, now);
    oscillator.frequency.exponentialRampToValueAtTime(
      Math.max(34, bodyStart * 0.68),
      now + duration,
    );
    const toneGain = this.context.createGain();
    toneGain.gain.setValueAtTime(
      weight === 'heavy'
        ? 0.16 + intensity * 0.12
        : weight === 'medium'
          ? 0.10 + intensity * 0.08
          : 0.055 + intensity * 0.05,
      now,
    );
    toneGain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    oscillator.connect(toneGain).connect(panner);

    const secondarySource = this.context.createBufferSource();
    secondarySource.buffer = this.brownNoiseBuffer;
    secondarySource.playbackRate.value = weight === 'heavy' ? 1.08 : 1.18;
    const secondaryFilter = this.context.createBiquadFilter();
    secondaryFilter.type = 'bandpass';
    secondaryFilter.frequency.value = weight === 'heavy' ? 220 : 280;
    secondaryFilter.Q.value = 0.45;
    const secondaryGain = this.context.createGain();
    const secondaryDuration = weight === 'heavy' ? 0.16 : weight === 'medium' ? 0.12 : 0.08;
    secondaryGain.gain.setValueAtTime(
      weight === 'heavy'
        ? 0.025 + intensity * 0.055
        : 0.018 + intensity * 0.035,
      now + 0.012,
    );
    secondaryGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.012 + secondaryDuration);
    secondarySource.connect(secondaryFilter).connect(secondaryGain).connect(panner);
    panner.connect(this.destination);

    const voice: ActiveVoice = {
      eventId: request.eventId,
      priority: request.priority,
      source,
      secondarySource,
      secondaryGain,
      secondaryFilter,
      gain,
      panner,
      filter,
      toneGain,
      oscillator,
    };
    this.voices.set(request.eventId, voice);
    source.addEventListener('ended', () => this.releaseVoice(request.eventId), { once: true });
    source.start(now);
    source.stop(now + duration);
    oscillator.start(now);
    oscillator.stop(now + duration);
    secondarySource.start(now + 0.012);
    secondarySource.stop(now + 0.012 + secondaryDuration);
  }

  dispose(): void {
    for (const eventId of this.voices.keys()) this.stopVoice(eventId);
    this.voices.clear();
    this.handledEventIds.clear();
  }

  private rememberEvent(eventId: string): void {
    this.handledEventIds.add(eventId);
    if (this.handledEventIds.size <= 4096) return;
    const oldestEventId = this.handledEventIds.values().next().value;
    if (oldestEventId !== undefined) this.handledEventIds.delete(oldestEventId);
  }

  private stopVoice(eventId: string): void {
    const voice = this.voices.get(eventId);
    if (!voice) return;
    const now = this.context.currentTime;
    voice.gain.gain.cancelScheduledValues(now);
    voice.gain.gain.setTargetAtTime(0, now, 0.004);
    try {
      voice.source.stop(now + 0.02);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'InvalidStateError')) throw error;
    }
    if (voice.oscillator) {
      try {
        voice.oscillator.stop(now + 0.02);
      } catch (error) {
        if (!(error instanceof DOMException && error.name === 'InvalidStateError')) throw error;
      }
    }
    if (voice.secondarySource) {
      try {
        voice.secondarySource.stop(now + 0.02);
      } catch (error) {
        if (!(error instanceof DOMException && error.name === 'InvalidStateError')) throw error;
      }
    }
    this.releaseVoice(eventId);
  }

  private releaseVoice(eventId: string): void {
    const voice = this.voices.get(eventId);
    if (!voice) return;
    this.voices.delete(eventId);
    voice.source.disconnect();
    voice.secondarySource?.disconnect();
    voice.secondaryFilter?.disconnect();
    voice.secondaryGain?.disconnect();
    voice.oscillator?.disconnect();
    voice.filter.disconnect();
    voice.panner.disconnect();
    voice.gain.disconnect();
    voice.toneGain?.disconnect();
  }

  private setPannerPosition(panner: PannerNode, position: Vector3Tuple): void {
    const now = this.context.currentTime;
    this.setParam(panner.positionX, position[0], now);
    this.setParam(panner.positionY, position[1], now);
    this.setParam(panner.positionZ, position[2], now);
  }

  private setParam(param: AudioParam, value: number, time: number): void {
    param.setValueAtTime(value, time);
  }
}
