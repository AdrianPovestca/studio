export type PianoVelocityLayer = "full" | "soft" | "medium" | "hard";

export interface PianoSampleAsset {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  rootMidi: number;
  velocityMin: number;
  velocityMax: number;
  createdAt: string;
}

interface StoredPianoSample extends PianoSampleAsset {
  blob: Blob;
}

interface LoadedPianoSample {
  asset: PianoSampleAsset;
  buffer: AudioBuffer;
}

interface PianoVoice {
  token: string;
  source: AudioBufferSourceNode;
  gain: GainNode;
  level: number;
  released: boolean;
  stopping: boolean;
}

export interface PianoSampleImportResult {
  imported: number;
  skipped: string[];
}

export const PIANO_MIN_MIDI = 21; // A0
export const PIANO_MAX_MIDI = 108; // C8

export const PIANO_VELOCITY_RANGES: Record<
  PianoVelocityLayer,
  { label: string; min: number; max: number }
> = {
  full: { label: "Full", min: 1, max: 127 },
  soft: { label: "Soft", min: 1, max: 42 },
  medium: { label: "Medium", min: 43, max: 84 },
  hard: { label: "Hard", min: 85, max: 127 }
};

const NOTE_NAMES = [
  "C", "C#", "D", "D#", "E", "F",
  "F#", "G", "G#", "A", "A#", "B"
];

const DATABASE_NAME = "studio-piano-sampler";
const DATABASE_VERSION = 1;
const STORE_NAME = "piano-samples";
const MAX_FILE_SIZE = 80 * 1024 * 1024;
const SUPPORTED_EXTENSIONS = new Set(["wav", "wave"]);

export function midiToNoteName(midi: number): string {
  const safeMidi = Math.round(midi);
  const note = NOTE_NAMES[((safeMidi % 12) + 12) % 12];
  const octave = Math.floor(safeMidi / 12) - 1;

  return `${note}${octave}`;
}

export function parseNoteFromFilename(filename: string): number | null {
  // Exemple: Piano_C4.wav, Grand-A#3.wav, Sample_Ab2.wav.
  const match = filename.match(
    /(?:^|[_\-\s])([A-Ga-g])([#b]?)(-?\d+)(?=[_.\-\s]|$)/
  );

  if (!match) {
    return null;
  }

  const noteLetter = match[1].toUpperCase();
  const accidental = match[2];
  const octave = Number(match[3]);

  const semitones: Record<string, number> = {
    C: 0,
    D: 2,
    E: 4,
    F: 5,
    G: 7,
    A: 9,
    B: 11
  };

  let pitchClass = semitones[noteLetter];

  if (accidental === "#") {
    pitchClass += 1;
  }

  if (accidental === "b") {
    pitchClass -= 1;
  }

  const midi = (octave + 1) * 12 + pitchClass;

  return Number.isInteger(midi) &&
    midi >= PIANO_MIN_MIDI &&
    midi <= PIANO_MAX_MIDI
    ? midi
    : null;
}

function distanceToRange(
  value: number,
  min: number,
  max: number
): number {
  if (value < min) {
    return min - value;
  }

  if (value > max) {
    return value - max;
  }

  return 0;
}

class PianoEngine {
  private databasePromise: Promise<IDBDatabase> | null = null;

  private context: AudioContext | null = null;
  private masterGain: GainNode | null = null;

  private loadedSamples = new Map<string, LoadedPianoSample>();
  private roundRobinCounters = new Map<string, number>();
  private activeVoices = new Map<string, PianoVoice>();
  private pendingTokens = new Set<string>();

  private samplesLoaded = false;
  private samplesLoading: Promise<void> | null = null;

  private sustainEnabled = false;
  private releaseSeconds = 0.65;
  private volume = 0.82;

  private getContext(): AudioContext {
    if (!this.context) {
      const AudioContextConstructor = window.AudioContext;

      if (!AudioContextConstructor) {
        throw new Error(
          "Web Audio is not supported by this browser."
        );
      }

      const context = new AudioContextConstructor({
        latencyHint: "interactive"
      });

      const masterGain = context.createGain();
      const compressor = context.createDynamicsCompressor();

      masterGain.gain.value = this.volume;

      compressor.threshold.value = -8;
      compressor.knee.value = 3;
      compressor.ratio.value = 12;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.18;

      masterGain.connect(compressor);
      compressor.connect(context.destination);

      this.context = context;
      this.masterGain = masterGain;
    }

    return this.context;
  }

  private async ensureReady(): Promise<AudioContext> {
    const context = this.getContext();

    if (context.state !== "running") {
      await context.resume();
    }

    await this.ensureSavedSamplesLoaded();

    return context;
  }

  private openDatabase(): Promise<IDBDatabase> {
    if (this.databasePromise) {
      return this.databasePromise;
    }

    this.databasePromise = new Promise<IDBDatabase>(
      (resolve, reject) => {
        if (typeof indexedDB === "undefined") {
          reject(
            new Error(
              "This browser does not support local sample storage."
            )
          );

          return;
        }

        const request = indexedDB.open(
          DATABASE_NAME,
          DATABASE_VERSION
        );

        request.onupgradeneeded = () => {
          const database = request.result;

          if (!database.objectStoreNames.contains(STORE_NAME)) {
            database.createObjectStore(STORE_NAME, {
              keyPath: "id"
            });
          }
        };

        request.onsuccess = () => {
          const database = request.result;

          database.onversionchange = () => {
            database.close();
          };

          resolve(database);
        };

        request.onerror = () => {
          reject(
            request.error ||
              new Error(
                "Could not open the piano sample database."
              )
          );
        };

        request.onblocked = () => {
          reject(
            new Error(
              "The piano sample database is blocked by another browser tab."
            )
          );
        };
      }
    ).catch((error: unknown) => {
      this.databasePromise = null;
      throw error;
    });

    return this.databasePromise;
  }

  private async readStoredSamples(): Promise<StoredPianoSample[]> {
    const database = await this.openDatabase();

    return new Promise((resolve, reject) => {
      const transaction = database.transaction(
        STORE_NAME,
        "readonly"
      );

      const request = transaction
        .objectStore(STORE_NAME)
        .getAll();

      request.onsuccess = () => {
        resolve(request.result as StoredPianoSample[]);
      };

      request.onerror = () => {
        reject(
          request.error ||
            new Error("Could not read piano samples.")
        );
      };
    });
  }

  private async writeSamples(
    samples: StoredPianoSample[]
  ): Promise<void> {
    const database = await this.openDatabase();

    return new Promise((resolve, reject) => {
      const transaction = database.transaction(
        STORE_NAME,
        "readwrite"
      );

      const store = transaction.objectStore(STORE_NAME);

      for (const sample of samples) {
        store.put(sample);
      }

      transaction.oncomplete = () => {
        resolve();
      };

      transaction.onerror = () => {
        reject(
          transaction.error ||
            new Error("Could not save piano samples.")
        );
      };

      transaction.onabort = () => {
        reject(
          transaction.error ||
            new Error("Piano sample import was interrupted.")
        );
      };
    });
  }

  private async ensureSavedSamplesLoaded(): Promise<void> {
    if (this.samplesLoaded) {
      return;
    }

    if (!this.samplesLoading) {
      this.samplesLoading = this.loadSavedSamples()
        .then(() => {
          this.samplesLoaded = true;
        })
        .finally(() => {
          this.samplesLoading = null;
        });
    }

    await this.samplesLoading;
  }

  private async loadSavedSamples(): Promise<void> {
    const context = this.getContext();
    const storedSamples = await this.readStoredSamples();

    for (const stored of storedSamples) {
      if (this.loadedSamples.has(stored.id)) {
        continue;
      }

      try {
        const bytes = await stored.blob.arrayBuffer();

        const buffer = await context.decodeAudioData(
          bytes.slice(0)
        );

        const { blob: _blob, ...asset } = stored;

        this.loadedSamples.set(stored.id, {
          asset,
          buffer
        });
      } catch (error) {
        console.warn(
          `Could not decode saved piano sample: ${stored.name}`,
          error
        );
      }
    }
  }

  async getSamples(): Promise<PianoSampleAsset[]> {
    const stored = await this.readStoredSamples();

    return stored
      .map(({ blob: _blob, ...asset }) => asset)
      .sort(
        (a, b) =>
          a.rootMidi - b.rootMidi ||
          a.velocityMin - b.velocityMin ||
          a.name.localeCompare(b.name)
      );
  }

  async importFiles(
    files: File[],
    defaultRootMidi: number,
    velocityLayer: PianoVelocityLayer,
    autoDetectNote: boolean
  ): Promise<PianoSampleImportResult> {
    if (
      !Number.isInteger(defaultRootMidi) ||
      defaultRootMidi < PIANO_MIN_MIDI ||
      defaultRootMidi > PIANO_MAX_MIDI
    ) {
      throw new Error(
        "Choose a valid root note between A0 and C8."
      );
    }

    const range = PIANO_VELOCITY_RANGES[velocityLayer];

    if (!range) {
      throw new Error("Choose a valid velocity layer.");
    }

    const context = await this.ensureReady();

    const storedSamples: StoredPianoSample[] = [];
    const decodedSamples: LoadedPianoSample[] = [];
    const skipped: string[] = [];

    for (const file of files) {
      const extension = file.name
        .split(".")
        .pop()
        ?.toLowerCase();

      if (
        !extension ||
        !SUPPORTED_EXTENSIONS.has(extension)
      ) {
        skipped.push(`${file.name} (WAV only)`);
        continue;
      }

      if (
        file.size === 0 ||
        file.size > MAX_FILE_SIZE
      ) {
        skipped.push(
          `${file.name} (empty or larger than 80 MB)`
        );
        continue;
      }

      try {
        const bytes = await file.arrayBuffer();

        const buffer = await context.decodeAudioData(
          bytes.slice(0)
        );

        const detectedMidi = autoDetectNote
          ? parseNoteFromFilename(file.name)
          : null;

        const asset: PianoSampleAsset = {
          id: crypto.randomUUID(),
          name: file.name,
          mimeType: file.type || "audio/wav",
          size: file.size,
          rootMidi: detectedMidi ?? defaultRootMidi,
          velocityMin: range.min,
          velocityMax: range.max,
          createdAt: new Date().toISOString()
        };

        storedSamples.push({
          ...asset,
          blob: file
        });

        decodedSamples.push({
          asset,
          buffer
        });
      } catch (error) {
        console.warn(
          `Could not decode piano sample ${file.name}:`,
          error
        );

        skipped.push(`${file.name} (could not decode)`);
      }
    }

    if (storedSamples.length > 0) {
      await this.writeSamples(storedSamples);

      for (const sample of decodedSamples) {
        this.loadedSamples.set(sample.asset.id, sample);
      }

      this.samplesLoaded = true;
    }

    return {
      imported: storedSamples.length,
      skipped
    };
  }

  private chooseSample(
    midi: number,
    velocity: number
  ): LoadedPianoSample | null {
    const all = Array.from(this.loadedSamples.values());

    if (all.length === 0) {
      return null;
    }

    const safeVelocity = Math.max(
      1,
      Math.min(127, Math.round(velocity))
    );

    let candidates = all.filter(
      ({ asset }) =>
        safeVelocity >= asset.velocityMin &&
        safeVelocity <= asset.velocityMax
    );

    if (candidates.length === 0) {
      const closestRangeDistance = Math.min(
        ...all.map(({ asset }) =>
          distanceToRange(
            safeVelocity,
            asset.velocityMin,
            asset.velocityMax
          )
        )
      );

      candidates = all.filter(
        ({ asset }) =>
          distanceToRange(
            safeVelocity,
            asset.velocityMin,
            asset.velocityMax
          ) === closestRangeDistance
      );
    }

    const closestNoteDistance = Math.min(
      ...candidates.map(
        ({ asset }) => Math.abs(asset.rootMidi - midi)
      )
    );

    candidates = candidates
      .filter(
        ({ asset }) =>
          Math.abs(asset.rootMidi - midi) ===
          closestNoteDistance
      )
      .sort((a, b) =>
        a.asset.name.localeCompare(b.asset.name)
      );

    const first = candidates[0];

    const key = [
      first.asset.rootMidi,
      first.asset.velocityMin,
      first.asset.velocityMax
    ].join(":");

    const index = this.roundRobinCounters.get(key) || 0;

    this.roundRobinCounters.set(key, index + 1);

    return candidates[index % candidates.length];
  }

  async noteOn(
    midi: number,
    velocity = 100,
    token = `midi-${midi}`
  ): Promise<void> {
    if (
      !Number.isInteger(midi) ||
      midi < PIANO_MIN_MIDI ||
      midi > PIANO_MAX_MIDI
    ) {
      throw new Error(
        "The requested note is outside the piano range A0–C8."
      );
    }

    this.pendingTokens.add(token);

    try {
      const context = await this.ensureReady();

      // A key may be released before the samples finish loading.
      if (!this.pendingTokens.has(token)) {
        return;
      }

      this.pendingTokens.delete(token);

      const sample = this.chooseSample(midi, velocity);

      if (!sample || !this.masterGain) {
        throw new Error(
          "Import at least one piano WAV sample before playing."
        );
      }

      const source = context.createBufferSource();
      const gain = context.createGain();

      const normalizedVelocity =
        Math.max(1, Math.min(127, velocity)) / 127;

      const level =
        0.2 + Math.pow(normalizedVelocity, 1.25) * 0.8;

      const playbackRate = Math.pow(
        2,
        (midi - sample.asset.rootMidi) / 12
      );

      const now = context.currentTime;

      source.buffer = sample.buffer;

      source.playbackRate.setValueAtTime(
        playbackRate,
        now
      );

      gain.gain.setValueAtTime(0.0001, now);

      gain.gain.linearRampToValueAtTime(
        level,
        now + 0.008
      );

      source.connect(gain);
      gain.connect(this.masterGain);

      const voice: PianoVoice = {
        token,
        source,
        gain,
        level,
        released: false,
        stopping: false
      };

      source.onended = () => {
        source.disconnect();
        gain.disconnect();
        this.activeVoices.delete(token);
      };

      this.activeVoices.set(token, voice);

      source.start(now);
    } catch (error) {
      this.pendingTokens.delete(token);
      throw error;
    }
  }

  noteOff(token: string): void {
    this.pendingTokens.delete(token);

    const voice = this.activeVoices.get(token);

    if (!voice) {
      return;
    }

    if (this.sustainEnabled) {
      voice.released = true;
      return;
    }

    this.releaseVoice(voice);
  }

  private releaseVoice(voice: PianoVoice): void {
    if (voice.stopping || !this.context) {
      return;
    }

    voice.stopping = true;

    const now = this.context.currentTime;
    const end = now + this.releaseSeconds;
    const param = voice.gain.gain;

    param.cancelScheduledValues(now);

    param.setValueAtTime(
      Math.max(0.0001, param.value),
      now
    );

    param.linearRampToValueAtTime(0.0001, end);

    try {
      voice.source.stop(end + 0.03);
    } catch {
      // The sample may already have finished naturally.
    }
  }

  setSustain(enabled: boolean): void {
    this.sustainEnabled = enabled;

    if (!enabled) {
      for (const voice of this.activeVoices.values()) {
        if (voice.released) {
          this.releaseVoice(voice);
        }
      }
    }
  }

  setRelease(seconds: number): void {
    this.releaseSeconds = Math.max(
      0.08,
      Math.min(3, seconds)
    );
  }

  setVolume(value: number): void {
    this.volume = Math.max(0, Math.min(1, value));

    if (this.context && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(
        this.volume,
        this.context.currentTime,
        0.015
      );
    }
  }

  async previewSample(id: string): Promise<void> {
    const context = await this.ensureReady();
    const sample = this.loadedSamples.get(id);

    if (!sample || !this.masterGain) {
      throw new Error("This piano sample is not loaded.");
    }

    const source = context.createBufferSource();
    const gain = context.createGain();

    source.buffer = sample.buffer;
    gain.gain.value = 0.8;

    source.connect(gain);
    gain.connect(this.masterGain);

    source.onended = () => {
      source.disconnect();
      gain.disconnect();
    };

    source.start();
  }

  async removeSample(id: string): Promise<void> {
    const database = await this.openDatabase();

    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(
        STORE_NAME,
        "readwrite"
      );

      transaction.objectStore(STORE_NAME).delete(id);

      transaction.oncomplete = () => resolve();

      transaction.onerror = () => {
        reject(
          transaction.error ||
            new Error("Could not delete piano sample.")
        );
      };

      transaction.onabort = () => {
        reject(
          transaction.error ||
            new Error("Piano sample deletion was interrupted.")
        );
      };
    });

    this.loadedSamples.delete(id);
    this.roundRobinCounters.clear();
  }

  stopAll(): void {
    this.pendingTokens.clear();
    this.sustainEnabled = false;

    for (const voice of this.activeVoices.values()) {
      try {
        voice.source.onended = null;
        voice.source.stop();
        voice.source.disconnect();
        voice.gain.disconnect();
      } catch {
        // Ignore voices that already ended.
      }
    }

    this.activeVoices.clear();
  }
}

export const pianoEngine = new PianoEngine();