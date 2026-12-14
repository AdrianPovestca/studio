import * as Tone from "tone";

let masterLimiter: Tone.Limiter | null = null;
let masterVolume = 100;

function clampMasterVolume(value: number): number {
  if (!Number.isFinite(value)) {
    return masterVolume;
  }

  return Math.max(0, Math.min(100, Math.round(value)));
}

export function getMasterLimiter(): Tone.Limiter {
  if (!masterLimiter) {
    masterLimiter = new Tone.Limiter(-1).toDestination();
  }

  return masterLimiter;
}

/**
 * Controls Tone.js' shared destination volume. Because every Studio
 * instrument and playback path ultimately reaches this destination,
 * this acts as the global master fader without creating parallel buses.
 */
export function setMasterVolume(value: number): void {
  masterVolume = clampMasterVolume(value);

  const decibels = masterVolume === 0
    ? -60
    : 20 * Math.log10(masterVolume / 100);

  Tone.getDestination().volume.rampTo(decibels, 0.025);
}

export function getMasterVolume(): number {
  return masterVolume;
}