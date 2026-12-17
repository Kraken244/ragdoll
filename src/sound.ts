export interface SoundHandle {
  unlock: () => void;
  setMuted: (muted: boolean) => void;
  getContext: () => AudioContext | null;
  getMaster: () => GainNode | null;
  thud: (intensity: number) => void;
  impact: (intensity: number) => void;
  pain: (intensity: number) => void;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/**
 * Procedural WebAudio sounds generated in code. No audio files or third-party
 * samples are used, so there are no licensing or asset-copying concerns.
 */
export function createSound(): SoundHandle {
  let context: AudioContext | null = null;
  let master: GainNode | null = null;
  let noiseBuffer: AudioBuffer | null = null;
  let muted = false;
  const lastPlayed = new Map<string, number>();

  function ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!context) {
      const AudioContextConstructor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioContextConstructor) return null;
      context = new AudioContextConstructor();
      master = context.createGain();
      master.gain.value = muted ? 0 : 0.85;
      const outputLimiter = context.createDynamicsCompressor();
      outputLimiter.threshold.value = -2;
      outputLimiter.knee.value = 0;
      outputLimiter.ratio.value = 20;
      outputLimiter.attack.value = 0.003;
      outputLimiter.release.value = 0.12;
      master.connect(outputLimiter).connect(context.destination);

      const length = Math.floor(context.sampleRate * 0.35);
      noiseBuffer = context.createBuffer(1, length, context.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
    }
    if (context.state === 'suspended') void context.resume();
    return context;
  }

  function throttled(name: string, cooldownMs: number): boolean {
    const now = performance.now();
    const previous = lastPlayed.get(name) ?? -Infinity;
    if (now - previous < cooldownMs) return true;
    lastPlayed.set(name, now);
    return false;
  }

  function playNoise(
    duration: number,
    filterType: BiquadFilterType,
    frequency: number,
    gainValue: number,
    playbackRate = 1,
  ): void {
    if (!context || !master || !noiseBuffer) return;
    const start = context.currentTime;
    const source = context.createBufferSource();
    source.buffer = noiseBuffer;
    source.playbackRate.value = playbackRate;

    const filter = context.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = frequency;
    filter.Q.value = 0.9;

    const gain = context.createGain();
    gain.gain.setValueAtTime(gainValue, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + duration);

    source.connect(filter).connect(gain).connect(master);
    source.start(start);
    source.stop(start + duration + 0.02);
  }

  function playTone(
    type: OscillatorType,
    fromFrequency: number,
    toFrequency: number,
    duration: number,
    gainValue: number,
    filterFrequency?: number,
  ): void {
    if (!context || !master) return;
    const start = context.currentTime;
    const oscillator = context.createOscillator();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(fromFrequency, start);
    oscillator.frequency.exponentialRampToValueAtTime(Math.max(20, toFrequency), start + duration);

    const gain = context.createGain();
    gain.gain.setValueAtTime(gainValue, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + duration);

    if (filterFrequency) {
      const filter = context.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = filterFrequency;
      filter.Q.value = 1.4;
      oscillator.connect(filter).connect(gain).connect(master);
    } else {
      oscillator.connect(gain).connect(master);
    }
    oscillator.start(start);
    oscillator.stop(start + duration + 0.02);
  }

  return {
    unlock() {
      ensureContext();
    },
    setMuted(nextMuted: boolean) {
      muted = nextMuted;
      if (master && context) {
        master.gain.setTargetAtTime(muted ? 0 : 0.85, context.currentTime, 0.02);
      }
    },
    getContext() {
      return context;
    },
    getMaster() {
      return master;
    },
    thud(intensityValue: number) {
      const intensity = clamp01(intensityValue);
      if (intensity < 0.05 || throttled('thud', 90)) return;
      if (!ensureContext() || muted) return;
      playNoise(0.14 + intensity * 0.12, 'lowpass', 170 + intensity * 650, 0.5 * intensity, 0.8 + Math.random() * 0.25);
      playTone('sine', 95, 42, 0.13, 0.32 * intensity);
    },
    impact(intensityValue: number) {
      const intensity = clamp01(intensityValue);
      if (intensity < 0.05 || throttled('impact', 80)) return;
      if (!ensureContext() || muted) return;
      playNoise(0.08 + intensity * 0.06, 'bandpass', 650 + intensity * 1200 + Math.random() * 250, 0.38 * intensity, 1 + Math.random() * 0.7);
    },
    pain(intensityValue: number) {
      const intensity = clamp01(intensityValue);
      if (intensity < 0.12 || throttled('pain', 380)) return;
      if (!ensureContext() || muted) return;
      const startFrequency = 155 + Math.random() * 95 + intensity * 70;
      playTone('triangle', startFrequency, 62 + Math.random() * 25, 0.2 + intensity * 0.08, 0.2 + intensity * 0.16, 620);
      playNoise(0.16, 'lowpass', 750, 0.1 + intensity * 0.1, 0.7 + Math.random() * 0.2);
    },
  };
}
