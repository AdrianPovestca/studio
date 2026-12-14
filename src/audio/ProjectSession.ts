import type { DrumLane, DrumPattern } from "./AudioEngine";
import type { VelocityRangeId } from "./SampleEngine";
import type { PianoVelocityLayer } from "./PianoEngine";

export type ProjectAudioSession = {
  bpm: number;
  pattern: DrumPattern;
  rangeByLane: Record<DrumLane, VelocityRangeId>;
};

export type ProjectPianoSettings = {
  rootMidi: number;
  velocityLayer: PianoVelocityLayer;
  autoDetectNote: boolean;
  keyboardOctave: number;
  release: number;
  volume: number;
};

export type ProjectMixerSettings = {
  masterVolume: number;
};

const DEFAULT_RANGES: Record<DrumLane, VelocityRangeId> = {
  kick: "full",
  snare: "full",
  hat: "full",
};

const DEFAULT_PIANO_SETTINGS: ProjectPianoSettings = {
  rootMidi: 60,
  velocityLayer: "full",
  autoDetectNote: true,
  keyboardOctave: 3,
  release: 0.65,
  volume: 0.82,
};

const DEFAULT_MIXER_SETTINGS: ProjectMixerSettings = {
  masterVolume: 100,
};

const RANGE_IDS: VelocityRangeId[] = [
  "full",
  "soft",
  "medium",
  "hard",
];

function audioStorageKey(projectId: string): string {
  return `studio-project-audio:${projectId}`;
}

function pianoStorageKey(projectId: string): string {
  return `studio-project-piano:${projectId}`;
}

function mixerStorageKey(projectId: string): string {
  return `studio-project-mixer:${projectId}`;
}

function isDrumPattern(value: unknown): value is DrumPattern {
  if (!value || typeof value !== "object") {
    return false;
  }

  const pattern = value as Record<string, unknown>;
  const lanes: DrumLane[] = ["kick", "snare", "hat"];

  return lanes.every((lane) => {
    const steps = pattern[lane];

    return (
      Array.isArray(steps) &&
      steps.length === 16 &&
      steps.every((step) => typeof step === "boolean")
    );
  });
}

function isRangeByLane(
  value: unknown,
): value is Record<DrumLane, VelocityRangeId> {
  if (!value || typeof value !== "object") {
    return false;
  }

  const ranges = value as Record<string, unknown>;

  return (
    RANGE_IDS.includes(ranges.kick as VelocityRangeId) &&
    RANGE_IDS.includes(ranges.snare as VelocityRangeId) &&
    RANGE_IDS.includes(ranges.hat as VelocityRangeId)
  );
}

export function readProjectAudioSession(
  projectId: string,
  fallbackBpm: number,
  defaultPattern: DrumPattern,
): ProjectAudioSession {
  const fallback: ProjectAudioSession = {
    bpm: fallbackBpm,
    pattern: defaultPattern,
    rangeByLane: { ...DEFAULT_RANGES },
  };

  try {
    const raw = localStorage.getItem(audioStorageKey(projectId));

    if (!raw) {
      return fallback;
    }

    const saved = JSON.parse(raw) as Partial<ProjectAudioSession>;

    const bpm =
      typeof saved.bpm === "number" &&
      Number.isFinite(saved.bpm) &&
      saved.bpm >= 40 &&
      saved.bpm <= 240
        ? saved.bpm
        : fallback.bpm;

    const pattern = isDrumPattern(saved.pattern)
      ? saved.pattern
      : fallback.pattern;

    const rangeByLane = isRangeByLane(saved.rangeByLane)
      ? saved.rangeByLane
      : fallback.rangeByLane;

    return {
      bpm,
      pattern,
      rangeByLane,
    };
  } catch (error) {
    console.error("Could not read project audio session:", error);
    return fallback;
  }
}

export function saveProjectAudioSession(
  projectId: string,
  session: ProjectAudioSession,
): void {
  try {
    localStorage.setItem(
      audioStorageKey(projectId),
      JSON.stringify(session),
    );
  } catch (error) {
    console.error("Could not save project audio session:", error);
  }
}

export function readProjectPianoSettings(
  projectId: string,
): ProjectPianoSettings {
  try {
    const raw = localStorage.getItem(pianoStorageKey(projectId));

    if (!raw) {
      return { ...DEFAULT_PIANO_SETTINGS };
    }

    const saved = JSON.parse(raw) as Partial<ProjectPianoSettings>;

    return {
      rootMidi:
        typeof saved.rootMidi === "number" &&
        Number.isInteger(saved.rootMidi) &&
        saved.rootMidi >= 21 &&
        saved.rootMidi <= 108
          ? saved.rootMidi
          : DEFAULT_PIANO_SETTINGS.rootMidi,

      velocityLayer: RANGE_IDS.includes(
        saved.velocityLayer as VelocityRangeId,
      )
        ? (saved.velocityLayer as PianoVelocityLayer)
        : DEFAULT_PIANO_SETTINGS.velocityLayer,

      autoDetectNote:
        typeof saved.autoDetectNote === "boolean"
          ? saved.autoDetectNote
          : DEFAULT_PIANO_SETTINGS.autoDetectNote,

      keyboardOctave:
        typeof saved.keyboardOctave === "number" &&
        Number.isInteger(saved.keyboardOctave) &&
        saved.keyboardOctave >= 1 &&
        saved.keyboardOctave <= 7
          ? saved.keyboardOctave
          : DEFAULT_PIANO_SETTINGS.keyboardOctave,

      release:
        typeof saved.release === "number" &&
        Number.isFinite(saved.release) &&
        saved.release >= 0.08 &&
        saved.release <= 3
          ? saved.release
          : DEFAULT_PIANO_SETTINGS.release,

      volume:
        typeof saved.volume === "number" &&
        Number.isFinite(saved.volume) &&
        saved.volume >= 0 &&
        saved.volume <= 1
          ? saved.volume
          : DEFAULT_PIANO_SETTINGS.volume,
    };
  } catch (error) {
    console.error("Could not read project piano settings:", error);
    return { ...DEFAULT_PIANO_SETTINGS };
  }
}

export function saveProjectPianoSettings(
  projectId: string,
  settings: ProjectPianoSettings,
): void {
  try {
    localStorage.setItem(
      pianoStorageKey(projectId),
      JSON.stringify(settings),
    );
  } catch (error) {
    console.error("Could not save project piano settings:", error);
  }
}

export function readProjectMixerSettings(
  projectId: string,
): ProjectMixerSettings {
  try {
    const raw = localStorage.getItem(mixerStorageKey(projectId));

    if (!raw) {
      return { ...DEFAULT_MIXER_SETTINGS };
    }

    const saved = JSON.parse(raw) as Partial<ProjectMixerSettings>;
    const masterVolume = saved.masterVolume;

    return {
      masterVolume:
        typeof masterVolume === "number" &&
        Number.isFinite(masterVolume) &&
        masterVolume >= 0 &&
        masterVolume <= 100
          ? masterVolume
          : DEFAULT_MIXER_SETTINGS.masterVolume,
    };
  } catch (error) {
    console.error("Could not read project mixer settings:", error);
    return { ...DEFAULT_MIXER_SETTINGS };
  }
}

export function saveProjectMixerSettings(
  projectId: string,
  settings: ProjectMixerSettings,
): void {
  const masterVolume = Math.max(
    0,
    Math.min(
      100,
      Number.isFinite(settings.masterVolume)
        ? settings.masterVolume
        : DEFAULT_MIXER_SETTINGS.masterVolume,
    ),
  );

  try {
    localStorage.setItem(
      mixerStorageKey(projectId),
      JSON.stringify({ masterVolume }),
    );
  } catch (error) {
    console.error("Could not save project mixer settings:", error);
  }
}