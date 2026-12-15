import * as Tone from "tone";

import {
  getStudioAudioBlob,
  initializeStudioLibrary,
  listDrumSampleMappings,
  registerDrumSample,
  removeDrumSampleMapping
} from "./StudioLibrary";

import type {
  StudioDrumSampleMapping
} from "./StudioLibrary";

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

interface LoadedAudioSample {
  asset: AudioSampleAsset;
  assetId: string;
  buffer: AudioBuffer;
}

export interface SampleImportResult {
  imported: number;
  skipped: string[];
}

const MAX_FILE_SIZE = 60 * 1024 * 1024;

const SUPPORTED_EXTENSIONS = new Set([
  "wav",
  "wave",
  "aif",
  "aiff",
  "mp3",
  "ogg",
  "m4a"
]);

class SampleEngine {
  private output: Tone.Limiter | null = null;

  private loadedSamples = new Map<
    string,
    LoadedAudioSample
  >();

  private buffersByAssetId = new Map<
    string,
    AudioBuffer
  >();

  private roundRobinCounters = new Map<string, number>();

  private loadingPromise: Promise<{
    loaded: number;
    failed: number;
  }> | null = null;

  setOutput(output: Tone.Limiter): void {
    this.output = output;
  }

  private toPublicAsset(
    mapping: StudioDrumSampleMapping
  ): AudioSampleAsset {
    return {
      id: mapping.id,
      lane: mapping.lane,
      name: mapping.name,
      mimeType: mapping.mimeType,
      size: mapping.size,
      velocityMin: mapping.velocityMin,
      velocityMax: mapping.velocityMax,
      createdAt: mapping.createdAt
    };
  }

  async listSamples(): Promise<AudioSampleAsset[]> {
    await initializeStudioLibrary();

    const mappings = await listDrumSampleMappings();

    return mappings
      .map((mapping) => this.toPublicAsset(mapping))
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

    if (this.loadingPromise) {
      return this.loadingPromise;
    }

    this.loadingPromise = this.loadSavedSamplesInternal();

    try {
      return await this.loadingPromise;
    } finally {
      this.loadingPromise = null;
    }
  }

  private async loadSavedSamplesInternal(): Promise<{
    loaded: number;
    failed: number;
  }> {
    await initializeStudioLibrary();

    const mappings = await listDrumSampleMappings();

    let loaded = 0;
    let failed = 0;

    for (const mapping of mappings) {
      if (this.loadedSamples.has(mapping.id)) {
        continue;
      }

      try {
        let buffer = this.buffersByAssetId.get(
          mapping.assetId
        );

        if (!buffer) {
          const blob = await getStudioAudioBlob(
            mapping.assetId
          );

          if (!blob) {
            throw new Error(
              `Audio asset not found: ${mapping.assetId}`
            );
          }

          const bytes = await blob.arrayBuffer();

          buffer = await Tone.getContext().decodeAudioData(
            bytes
          );

          this.buffersByAssetId.set(
            mapping.assetId,
            buffer
          );
        }

        const asset = this.toPublicAsset(mapping);

        this.loadedSamples.set(mapping.id, {
          asset,
          assetId: mapping.assetId,
          buffer
        });

        loaded++;
      } catch (error) {
        console.warn(
          `Could not load drum sample "${mapping.name}":`,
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

    if (
      lane !== "kick" &&
      lane !== "snare" &&
      lane !== "hat"
    ) {
      throw new Error("Invalid drum lane.");
    }

    const range = VELOCITY_RANGES[rangeId];

    if (!range) {
      throw new Error("Invalid velocity range.");
    }

    await initializeStudioLibrary();

    const skipped: string[] = [];
    let imported = 0;

    for (const file of files) {
      const extension = file.name
        .split(".")
        .pop()
        ?.toLowerCase();

      if (
        !extension ||
        !SUPPORTED_EXTENSIONS.has(extension)
      ) {
        skipped.push(`${file.name} (unsupported format)`);
        continue;
      }

      if (
        file.size === 0 ||
        file.size > MAX_FILE_SIZE
      ) {
        skipped.push(
          `${file.name} (empty or larger than 60 MB)`
        );
        continue;
      }

      try {
        const bytes = await file.arrayBuffer();

        const buffer = await Tone.getContext().decodeAudioData(
          bytes
        );

        const createdAt = new Date().toISOString();

        const result = await registerDrumSample(file, {
          lane,
          name: file.name,
          mimeType: file.type || "audio/wav",
          velocityMin: range.min,
          velocityMax: range.max,
          createdAt
        });

        if (!result.created) {
          skipped.push(
            `${file.name} (already installed in this lane and velocity layer)`
          );
          continue;
        }

        const asset = this.toPublicAsset(
          result.mapping
        );

        this.buffersByAssetId.set(
          result.mapping.assetId,
          buffer
        );

        this.loadedSamples.set(asset.id, {
          asset,
          assetId: result.mapping.assetId,
          buffer
        });

        imported++;
      } catch (error) {
        console.warn(
          `Could not import drum sample "${file.name}":`,
          error
        );

        skipped.push(
          `${file.name} (could not decode or save)`
        );
      }
    }

    return {
      imported,
      skipped
    };
  }

  private selectSample(
    lane: DrumLane,
    velocity: number
  ): LoadedAudioSample | null {
    const laneSamples = Array.from(
      this.loadedSamples.values()
    ).filter(
      (sample) => sample.asset.lane === lane
    );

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
    time: number,
    trackOutput?: Tone.Gain
  ): boolean {
    const destination = trackOutput ?? this.output;

    if (!destination) {
      return false;
    }

    try {
      const player = new Tone.Player(buffer);

      player.volume.value = this.velocityToDb(velocity);
      player.fadeOut = 0.005;
      player.connect(destination);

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
    time: number,
    trackOutput?: Tone.Gain
  ): boolean {
    const selected = this.selectSample(
      lane,
      velocity
    );

    if (!selected) {
      return false;
    }

    return this.playBuffer(
      selected.buffer,
      velocity,
      time,
      trackOutput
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
    const sample = this.loadedSamples.get(id);

    await removeDrumSampleMapping(id);

    this.loadedSamples.delete(id);
    this.roundRobinCounters.clear();

    if (sample) {
      const remainingMappings =
        await listDrumSampleMappings();

      const stillUsed = remainingMappings.some(
        (mapping) =>
          mapping.assetId === sample.assetId
      );

      if (!stillUsed) {
        this.buffersByAssetId.delete(
          sample.assetId
        );
      }
    }
  }
}

export const sampleEngine = new SampleEngine();