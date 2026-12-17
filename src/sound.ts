export interface SoundHandle {
  unlock: () => void;
  setMuted: (muted: boolean) => void;
  setVolume: (volume: number) => void;
  getVolume: () => number;
  getContext: () => AudioContext | null;
  getMaster: () => GainNode | null;
}

/**
 * Shared WebAudio graph: master gain, output limiter, and unlock/mute controls.
 * Collision sounds are synthesized by AudioVoiceManager.
 */
export function createSound(): SoundHandle {
  let context: AudioContext | null = null;
  let master: GainNode | null = null;
  let muted = false;
  let volume = 0.75;

  function applyMasterGain(): void {
    if (master && context) {
      master.gain.setTargetAtTime(muted ? 0 : volume, context.currentTime, 0.02);
    }
  }

  function ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!context) {
      const AudioContextConstructor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioContextConstructor) return null;
      context = new AudioContextConstructor();
      master = context.createGain();
      master.gain.value = muted ? 0 : volume;
      const outputLimiter = context.createDynamicsCompressor();
      outputLimiter.threshold.value = -2;
      outputLimiter.knee.value = 0;
      outputLimiter.ratio.value = 20;
      outputLimiter.attack.value = 0.003;
      outputLimiter.release.value = 0.12;
      master.connect(outputLimiter).connect(context.destination);
    }
    if (context.state === 'suspended') void context.resume();
    return context;
  }

  return {
    unlock() {
      ensureContext();
    },
    setMuted(nextMuted: boolean) {
      muted = nextMuted;
      applyMasterGain();
    },
    setVolume(nextVolume: number) {
      if (!Number.isFinite(nextVolume)) return;
      volume = Math.min(1, Math.max(0, nextVolume));
      applyMasterGain();
    },
    getVolume() {
      return volume;
    },
    getContext() {
      return context;
    },
    getMaster() {
      return master;
    },
  };
}
