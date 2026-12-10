
import * as Tone from "tone";

export type DrumLane = "kick" | "snare" | "hat";

export type VelocityRangeId =
  | "full"
  | "soft"
  | "medium"
  | "hard";

export const VELOCITY_RANGES: Record<
  VelocityRangeId,
  { label: string; min: number; max: number }
> = {
  full: { label: "Full", min: 1, max: 127 },
  soft: { label: "Soft", min: 1, max: 42 },
  medium: { label: "Medium", min: 43, max: 84 },
  hard: { label: "Hard", min: 85, max: 127 }
};

export interface AudioSampleAsset {
  id: string;
  lane: DrumLane;
  name: string;
  mimeType: string;
  size: number;
  velocityMin: number;
  velocityMax: number;
  createdAt: string;
}

interface StoredAudioSample extends AudioSampleAsset {
  blob: Blob;
}

interface LoadedAudioSample {
  asset: AudioSampleAsset;
  buffer: AudioBuffer;
}

export interface SampleImportResult {
  imported: number;
  skipped: string[];
}

const DATABASE_NAME = "studio-sample-bank";
const DATABASE_VERSION = 1;
const STORE_NAME = "drum-samples";
const MAX_FILE_SIZE = 60 * 1024 * 1024;

const SUPPORTED_EXTENSIONS = [
  "wav",
  "wave",
  "aif",
  "aiff",
  "mp3",
  "ogg",
  "m4a"
];

class SampleEngine {
  private databasePromise: Promise<IDBDatabase> | null = null;

  private output: Tone.Limiter | null = null;

  private loadedSamples = new Map<string, LoadedAudioSample>();

  private roundRobinCounters = new Map<string, number>();

  setOutput(output: Tone.Limiter): void {
    this.output = output;
  }

  private openDatabase(): Promise<IDBDatabase> {
    if (this.databasePromise) {
      return this.databasePromise;
    }

    this.databasePromise = new Promise((resolve, reject) => {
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
        resolve(request.result);
      };

      request.onerror = () => {
        this.databasePromise = null;

        reject(
          request.error ||
            new Error("Could not open sample database.")
        );
      };
    });

    return this.databasePromise;
  }

  private async readStoredSamples(): Promise<StoredAudioSample[]> {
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
        resolve(request.result as StoredAudioSample[]);
      };

      request.onerror = () => {
        reject(
          request.error ||
            new Error("Could not read samples.")
        );
      };
    });
  }

  private async writeSamples(
    samples: StoredAudioSample[]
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
            new Error("Could not save samples.")
        );
      };

      transaction.onabort = () => {
        reject(
          transaction.error ||
            new Error("Sample import was interrupted.")
        );
      };
    });
  }

  async listSamples(): Promise<AudioSampleAsset[]> {
    const stored = await this.readStoredSamples();

    return stored
      .map(({ blob: _blob, ...metadata }) => metadata)
      .sort((a, b) => {
        if (a.lane !== b.lane) {
          return a.lane.localeCompare(b.lane);
        }

        return a.createdAt.localeCompare(b.createdAt);
      });
  }

  async loadSavedSamples(): Promise<{
    loaded: number;
    failed: number;
  }> {
    if (!this.output) {
      throw new Error("Sample output is not initialized.");
    }

    const storedSamples = await this.readStoredSamples();

    let loaded = 0;
    let failed = 0;

    for (const stored of storedSamples) {
      if (this.loadedSamples.has(stored.id)) {
        continue;
      }

      try {
        const arrayBuffer = await stored.blob.arrayBuffer();

        const buffer = await Tone.getContext().decodeAudioData(
          arrayBuffer
        );

        const { blob: _blob, ...asset } = stored;

        this.loadedSamples.set(stored.id, {
          asset,
          buffer
        });

        loaded++;
      } catch (error) {
        console.warn(
          `Could not decode sample: ${stored.name}`,
          error
        );

        failed++;
      }
    }

    return { loaded, failed };
  }

  async importFiles(
    lane: DrumLane,
    files: File[],
    rangeId: VelocityRangeId
  ): Promise<SampleImportResult> {
    if (!this.output) {
      throw new Error("Audio engine is not initialized.");
    }

    const range = VELOCITY_RANGES[rangeId];

    if (!range) {
      throw new Error("Invalid velocity range.");
    }

    const storedSamples: StoredAudioSample[] = [];

    const decodedSamples: LoadedAudioSample[] = [];

    const skipped: string[] = [];

    for (const file of files) {
      const extension = file.name
        .split(".")
        .pop()
        ?.toLowerCase();

      if (
        !extension ||
        !SUPPORTED_EXTENSIONS.includes(extension)
      ) {
        skipped.push(file.name);
        continue;
      }

      if (file.size === 0 || file.size > MAX_FILE_SIZE) {
        skipped.push(file.name);
        continue;
      }

      try {
        const arrayBuffer = await file.arrayBuffer();

        const buffer = await Tone.getContext().decodeAudioData(
          arrayBuffer
        );

        const asset: AudioSampleAsset = {
          id: crypto.randomUUID(),
          lane,
          name: file.name,
          mimeType: file.type || "audio/wav",
          size: file.size,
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
          `Could not decode ${file.name}`,
          error
        );

        skipped.push(file.name);
      }
    }

    if (storedSamples.length > 0) {
      await this.writeSamples(storedSamples);

      for (const sample of decodedSamples) {
        this.loadedSamples.set(sample.asset.id, sample);
      }
    }

    return {
      imported: storedSamples.length,
      skipped
    };
  }

  private selectSample(
    lane: DrumLane,
    velocity: number
  ): LoadedAudioSample | null {
    const laneSamples = Array.from(
      this.loadedSamples.values()
    ).filter((sample) => sample.asset.lane === lane);

    if (laneSamples.length === 0) {
      return null;
    }

    const safeVelocity = Math.max(
      1,
      Math.min(127, Math.round(velocity))
    );

    const matchingSamples = laneSamples.filter(
      (sample) =>
        safeVelocity >= sample.asset.velocityMin &&
        safeVelocity <= sample.asset.velocityMax
    );

    let candidates = matchingSamples;

    // If no exact velocity layer exists, choose the closest layer.

    if (candidates.length === 0) {
      let smallestDistance = Infinity;

      for (const sample of laneSamples) {
        const midpoint =
          (sample.asset.velocityMin +
            sample.asset.velocityMax) /
          2;

        const distance = Math.abs(
          midpoint - safeVelocity
        );

        if (distance < smallestDistance) {
          smallestDistance = distance;
        }
      }

      candidates = laneSamples.filter((sample) => {
        const midpoint =
          (sample.asset.velocityMin +
            sample.asset.velocityMax) /
          2;

        return (
          Math.abs(midpoint - safeVelocity) ===
          smallestDistance
        );
      });
    }

    // Prefer the most specific matching velocity layer.

    const smallestRange = Math.min(
      ...candidates.map(
        (sample) =>
          sample.asset.velocityMax -
          sample.asset.velocityMin
      )
    );

    candidates = candidates
      .filter(
        (sample) =>
          sample.asset.velocityMax -
            sample.asset.velocityMin ===
          smallestRange
      )
      .sort((a, b) =>
        a.asset.name.localeCompare(b.asset.name)
      );

    // Round-robin variation within the selected layer.

    const first = candidates[0];

    const roundRobinKey = [
      lane,
      first.asset.velocityMin,
      first.asset.velocityMax
    ].join(":");

    const counter =
      this.roundRobinCounters.get(roundRobinKey) || 0;

    const selected =
      candidates[counter % candidates.length];

    this.roundRobinCounters.set(
      roundRobinKey,
      counter + 1
    );

    return selected;
  }

  private velocityToDb(velocity: number): number {
    const normalized =
      Math.max(1, Math.min(127, velocity)) / 127;

    const amplitude = 0.25 + normalized * 0.75;

    return 20 * Math.log10(amplitude);
  }

  private playBuffer(
    buffer: AudioBuffer,
    velocity: number,
    time: number
  ): boolean {
    if (!this.output) {
      return false;
    }

    try {
      const player = new Tone.Player(buffer);

      player.volume.value = this.velocityToDb(velocity);

      player.fadeOut = 0.005;

      player.connect(this.output);

      player.onstop = () => {
        player.dispose();
      };

      player.start(time);

      return true;
    } catch (error) {
      console.error("Sample playback failed:", error);
      return false;
    }
  }

  playLane(
    lane: DrumLane,
    velocity: number,
    time: number
  ): boolean {
    const selected = this.selectSample(lane, velocity);

    if (!selected) {
      return false;
    }

    return this.playBuffer(
      selected.buffer,
      velocity,
      time
    );
  }

  playSample(
    id: string,
    velocity = 110
  ): boolean {
    const sample = this.loadedSamples.get(id);

    if (!sample) {
      return false;
    }

    return this.playBuffer(
      sample.buffer,
      velocity,
      Tone.now()
    );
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
            new Error("Could not delete sample.")
        );
      };

      transaction.onabort = () => {
        reject(
          transaction.error ||
            new Error("Sample deletion was interrupted.")
        );
      };
    });

    this.loadedSamples.delete(id);
    this.roundRobinCounters.clear();
  }
}

export const sampleEngine = new SampleEngine();
