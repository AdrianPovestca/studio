
import * as Tone from "tone";

import {
  sampleEngine,
  type DrumLane,
  type VelocityRangeId,
  type SampleImportResult,
  type AudioSampleAsset
} from "./SampleEngine";

import {
  getMasterLimiter,
  setMasterVolume as setMasterOutputVolume
} from "./AudioMaster";

export type { DrumLane } from "./SampleEngine";

export type DrumPattern = Record<DrumLane, boolean[]>;

export type TransportState =
  | "started"
  | "paused"
  | "stopped";

export interface TransportPosition {
  bar: number;
  beat: number;
  sixteenth: number;
}

export type ScheduledEventId = number;

export interface ArrangementTrackSettings {
  id: string;
  muted: boolean;
  solo: boolean;
  volume: number;
  pan: number;
}

export interface ArrangementAudioClip {
  id: string;
  trackId: string;
  startBar: number;
  lengthBars: number;
  buffer?: AudioBuffer;
  pattern?: DrumPattern;
}

interface ArrangementDrumVoices {
  kick: Tone.MembraneSynth;
  snare: Tone.NoiseSynth;
  hat: Tone.NoiseSynth;
  hatFilter: Tone.Filter;
}

function clampBpm(value: number): number {
  return Math.max(40, Math.min(240, Math.round(value)));
}

function clampBar(value: number): number {
  return Math.max(0, Math.floor(value));
}

export function createInitialPattern(): DrumPattern {
  return {
    kick: Array.from({ length: 16 }, (_, i) =>
      [0, 8].includes(i)
    ),

    snare: Array.from({ length: 16 }, (_, i) =>
      [4, 12].includes(i)
    ),

    hat: Array.from({ length: 16 }, (_, i) =>
      i % 2 === 0
    )
  };
}

class AudioEngine {
  private initialized = false;

  private initializationPromise: Promise<void> | null = null;

  private kick: Tone.MembraneSynth | null = null;

  private snare: Tone.NoiseSynth | null = null;

  private hat: Tone.NoiseSynth | null = null;

  private hatFilter: Tone.Filter | null = null;

  private synth: Tone.PolySynth<Tone.Synth> | null = null;

  private limiter: Tone.Limiter | null = null;

  private bpm = 120;

  private pattern: DrumPattern = createInitialPattern();

  // Beat Lab scheduler

  private beatScheduleId: number | null = null;

  private beatRunId = 0;

  private beatCurrentStep = 0;

  private beatOnStep: ((step: number) => void) | null = null;

  private beatOwnsTransport = false;

  // Arrangement scheduler

  private arrangementRunId = 0;

  private arrangementEventIds: number[] = [];

  private arrangementPlayers: Tone.Player[] = [];

  private arrangementTrackOutputs = new Map<
    string,
    Tone.Gain
  >();

  private arrangementTrackPanners = new Map<
    string,
    Tone.Panner
  >();

  private arrangementDrumVoices = new Map<
    string,
    ArrangementDrumVoices
  >();

  private arrangementOnEnded: (() => void) | null = null;

  private arrangementBufferCache = new Map<
    string,
    AudioBuffer
  >();

  private get transport() {
    return Tone.getTransport();
  }

  // --------------------------------------------------
  // INITIALIZATION
  // --------------------------------------------------

  async initialize(): Promise<void> {
    await Tone.start();

    if (this.initialized) {
      return;
    }

    if (!this.initializationPromise) {
      this.initializationPromise = this.initializeInternal();
    }

    try {
      await this.initializationPromise;
    } finally {
      this.initializationPromise = null;
    }
  }

  private async initializeInternal(): Promise<void> {
    this.limiter = getMasterLimiter();

    // KICK

    this.kick = new Tone.MembraneSynth({
      pitchDecay: 0.035,
      octaves: 7,

      envelope: {
        attack: 0.001,
        decay: 0.2,
        sustain: 0,
        release: 0.01
      }
    });

    this.kick.volume.value = -8;
    this.kick.connect(this.limiter);

    // SNARE

    this.snare = new Tone.NoiseSynth({
      noise: {
        type: "white"
      },

      envelope: {
        attack: 0.001,
        decay: 0.14,
        sustain: 0,
        release: 0.01
      }
    });

    this.snare.volume.value = -15;
    this.snare.connect(this.limiter);

    // HI-HAT

    this.hat = new Tone.NoiseSynth({
      noise: {
        type: "white"
      },

      envelope: {
        attack: 0.001,
        decay: 0.04,
        sustain: 0,
        release: 0.005
      }
    });

    this.hat.volume.value = -23;

    this.hatFilter = new Tone.Filter(
      8000,
      "highpass",
      -24
    );

    this.hat.connect(this.hatFilter);
    this.hatFilter.connect(this.limiter);

    // POLYPHONIC SYNTH

    this.synth = new Tone.PolySynth(Tone.Synth, {
      oscillator: {
        type: "triangle"
      },

      envelope: {
        attack: 0.02,
        decay: 0.15,
        sustain: 0.35,
        release: 0.8
      }
    });

    this.synth.volume.value = -12;
    this.synth.connect(this.limiter);

    // SAMPLE ENGINE USES SHARED MASTER

    sampleEngine.setOutput(this.limiter);

    // SHARED TRANSPORT

    this.transport.bpm.value = this.bpm;
    this.transport.timeSignature = 4;

    this.initialized = true;

    // LOAD SAVED DRUM SAMPLES

    try {
      const result = await sampleEngine.loadSavedSamples();

      if (result.failed > 0) {
        console.warn(
          `${result.failed} saved sample(s) could not be decoded.`
        );
      }
    } catch (error) {
      console.warn(
        "Could not load saved sample bank:",
        error
      );
    }
  }

  // --------------------------------------------------
  // ARRANGEMENT AUDIO DECODING
  // --------------------------------------------------

  async decodeArrangementAsset(
    assetId: string,
    blob: Blob
  ): Promise<AudioBuffer> {
    await this.initialize();

    const cached =
      this.arrangementBufferCache.get(assetId);

    if (cached) {
      return cached;
    }

    const arrayBuffer = await blob.arrayBuffer();

    const audioBuffer =
      await Tone.getContext().decodeAudioData(arrayBuffer);

    this.arrangementBufferCache.set(
      assetId,
      audioBuffer
    );

    return audioBuffer;
  }

  clearArrangementAssetCache(
    assetId?: string
  ): void {
    if (assetId) {
      this.arrangementBufferCache.delete(assetId);
      return;
    }

    this.arrangementBufferCache.clear();
  }

  // --------------------------------------------------
  // BPM
  // --------------------------------------------------

  setBpm(value: number): void {
    this.bpm = clampBpm(value);

    if (this.initialized) {
      this.transport.bpm.value = this.bpm;
    }
  }

  getBpm(): number {
    return this.bpm;
  }

  // --------------------------------------------------
  // TRANSPORT
  // --------------------------------------------------

  getTransportState(): TransportState {
    const state = this.transport.state;

    if (
      state === "started" ||
      state === "paused"
    ) {
      return state;
    }

    return "stopped";
  }

  getTransportPosition(): TransportPosition {
    const parts = String(this.transport.position)
      .split(":")
      .map((part: string) => Number(part));

    const [
      bar = 0,
      beat = 0,
      sixteenth = 0
    ] = parts;

    return {
      bar: Number.isFinite(bar) ? bar : 0,
      beat: Number.isFinite(beat) ? beat : 0,
      sixteenth: Number.isFinite(sixteenth)
        ? sixteenth
        : 0
    };
  }

  getCurrentBar(): number {
    return this.getTransportPosition().bar;
  }

  async startTransport(): Promise<void> {
    await this.initialize();

    this.beatOwnsTransport = false;

    if (this.transport.state !== "started") {
      this.transport.start();
    }
  }

  pauseTransport(): void {
    if (this.transport.state === "started") {
      this.transport.pause();
    }
  }

  stopTransport(resetPosition = true): void {
    this.stopArrangement(false);
    this.clearBeatSchedule();

    this.beatOnStep = null;
    this.beatOwnsTransport = false;

    if (this.transport.state !== "stopped") {
      this.transport.stop();
    }

    if (resetPosition) {
      this.transport.position = "0:0:0";
    }
  }

  seekToBar(bar: number): void {
    this.transport.position = `${clampBar(bar)}:0:0`;
  }

  // --------------------------------------------------
  // LOOP
  // --------------------------------------------------

  setLoop(
    startBar: number,
    endBar: number,
    enabled: boolean
  ): void {
    const safeStart = clampBar(startBar);

    const safeEnd = Math.max(
      safeStart + 1,
      clampBar(endBar)
    );

    this.transport.loopStart = `${safeStart}:0:0`;
    this.transport.loopEnd = `${safeEnd}:0:0`;
    this.transport.loop = enabled;
  }

  setLoopEnabled(enabled: boolean): void {
    this.transport.loop = enabled;
  }

  isLoopEnabled(): boolean {
    return this.transport.loop;
  }

  // --------------------------------------------------
  // SCHEDULING API
  // --------------------------------------------------

  scheduleAtBar(
    bar: number,
    callback: (time: number) => void
  ): ScheduledEventId {
    return this.transport.schedule(
      (time: number) => callback(time),
      `${clampBar(bar)}:0:0`
    );
  }

  scheduleRepeat(
    callback: (time: number) => void,
    interval: string,
    startPosition = "0:0:0"
  ): ScheduledEventId {
    return this.transport.scheduleRepeat(
      (time: number) => callback(time),
      interval,
      startPosition
    );
  }

  clearScheduledEvent(
    eventId: ScheduledEventId
  ): void {
    this.transport.clear(eventId);
  }

  // --------------------------------------------------
  // BEAT LAB PATTERN
  // --------------------------------------------------

  setPattern(pattern: DrumPattern): void {
    this.pattern = {
      kick: [...pattern.kick],
      snare: [...pattern.snare],
      hat: [...pattern.hat]
    };
  }

  getPattern(): DrumPattern {
    return {
      kick: [...this.pattern.kick],
      snare: [...this.pattern.snare],
      hat: [...this.pattern.hat]
    };
  }

  private isValidPattern(
    pattern: DrumPattern | undefined
  ): pattern is DrumPattern {
    if (!pattern) {
      return false;
    }

    const lanes: DrumLane[] = [
      "kick",
      "snare",
      "hat"
    ];

    return lanes.every(
      (lane) =>
        Array.isArray(pattern[lane]) &&
        pattern[lane].length === 16 &&
        pattern[lane].every(
          (step) => typeof step === "boolean"
        )
    );
  }

  private clearBeatSchedule(): void {
    this.beatRunId++;

    if (this.beatScheduleId !== null) {
      this.transport.clear(this.beatScheduleId);
      this.beatScheduleId = null;
    }

    this.beatCurrentStep = 0;
  }

  async startBeat(
    bpm: number,
    pattern: DrumPattern,
    onStep?: (step: number) => void
  ): Promise<void> {
    await this.initialize();

    this.stopArrangement(false);
    this.clearBeatSchedule();

    this.setBpm(bpm);
    this.setPattern(pattern);

    this.beatOnStep = onStep ?? null;
    this.beatCurrentStep = 0;
    this.beatOwnsTransport = true;

    if (this.transport.state !== "stopped") {
      this.transport.stop();
    }

    this.transport.position = "0:0:0";

    const currentRunId = this.beatRunId;

    this.beatScheduleId =
      this.transport.scheduleRepeat(
        (time: number) => {
          if (currentRunId !== this.beatRunId) {
            return;
          }

          const step = this.beatCurrentStep;

          // KICK

          if (this.pattern.kick[step]) {
            const velocity =
              step % 4 === 0 ? 112 : 100;

            const played = sampleEngine.playLane(
              "kick",
              velocity,
              time
            );

            if (!played) {
              this.kick?.triggerAttackRelease(
                "C1",
                "8n",
                time,
                0.85
              );
            }
          }

          // SNARE

          if (this.pattern.snare[step]) {
            const played = sampleEngine.playLane(
              "snare",
              102,
              time
            );

            if (!played) {
              this.snare?.triggerAttackRelease(
                "8n",
                time,
                0.8
              );
            }
          }

          // HI-HAT

          if (this.pattern.hat[step]) {
            const velocity =
              step % 4 === 0 ? 76 : 60;

            const played = sampleEngine.playLane(
              "hat",
              velocity,
              time
            );

            if (!played) {
              this.hat?.triggerAttackRelease(
                "32n",
                time,
                0.55
              );
            }
          }

          // VISUAL SYNCHRONIZATION

          Tone.Draw.schedule(() => {
            if (currentRunId === this.beatRunId) {
              this.beatOnStep?.(step);
            }
          }, time);

          this.beatCurrentStep =
            (step + 1) % 16;
        },
        "16n"
      );

    this.transport.start();
  }

  stopBeat(): void {
    if (!this.initialized) {
      return;
    }

    const shouldStopTransport =
      this.beatOwnsTransport;

    this.clearBeatSchedule();

    this.beatOnStep?.(0);
    this.beatOnStep = null;
    this.beatOwnsTransport = false;

    if (shouldStopTransport) {
      if (this.transport.state !== "stopped") {
        this.transport.stop();
      }

      this.transport.position = "0:0:0";
    }
  }

  // --------------------------------------------------
  // MASTER MIXER
  // --------------------------------------------------

  setMasterVolume(value: number): void {
    setMasterOutputVolume(value);
  }

  // --------------------------------------------------
  // ARRANGEMENT TRACK MIXER
  // --------------------------------------------------

  private shouldPlayTrack(
    settings: ArrangementTrackSettings,
    hasSolo: boolean
  ): boolean {
    if (settings.muted) {
      return false;
    }

    if (hasSolo && !settings.solo) {
      return false;
    }

    return settings.volume > 0;
  }

  setArrangementTrackSettings(
    tracks: ArrangementTrackSettings[]
  ): void {
    const hasSolo = tracks.some(
      (track) => track.solo
    );

    for (const track of tracks) {
      const output =
        this.arrangementTrackOutputs.get(track.id);

      if (!output) {
        continue;
      }

      const audible = this.shouldPlayTrack(
        track,
        hasSolo
      );

      const volume = Math.max(
        0,
        Math.min(100, track.volume)
      );

      output.gain.rampTo(
        audible ? volume / 100 : 0,
        0.02
      );

      const panner = this.arrangementTrackPanners.get(track.id);

      if (panner) {
        const pan = Math.max(
          -100,
          Math.min(
            100,
            Number.isFinite(track.pan) ? track.pan : 0
          )
        );

        panner.pan.rampTo(pan / 100, 0.02);
      }
    }
  }

  // --------------------------------------------------
  // ARRANGEMENT DRUM VOICES
  // --------------------------------------------------

  private createArrangementDrumVoices(
    output: Tone.Gain
  ): ArrangementDrumVoices {
    const kick = new Tone.MembraneSynth({
      pitchDecay: 0.035,
      octaves: 7,
      envelope: {
        attack: 0.001,
        decay: 0.2,
        sustain: 0,
        release: 0.01
      }
    });

    kick.volume.value = -8;
    kick.connect(output);

    const snare = new Tone.NoiseSynth({
      noise: {
        type: "white"
      },
      envelope: {
        attack: 0.001,
        decay: 0.14,
        sustain: 0,
        release: 0.01
      }
    });

    snare.volume.value = -15;
    snare.connect(output);

    const hat = new Tone.NoiseSynth({
      noise: {
        type: "white"
      },
      envelope: {
        attack: 0.001,
        decay: 0.04,
        sustain: 0,
        release: 0.005
      }
    });

    hat.volume.value = -23;

    const hatFilter = new Tone.Filter(
      8000,
      "highpass",
      -24
    );

    hat.connect(hatFilter);
    hatFilter.connect(output);

    return {
      kick,
      snare,
      hat,
      hatFilter
    };
  }

  private playArrangementLane(
    lane: DrumLane,
    velocity: number,
    time: number,
    output: Tone.Gain,
    voices: ArrangementDrumVoices
  ): void {
    const played = sampleEngine.playLane(
      lane,
      velocity,
      time,
      output
    );

    if (played) {
      return;
    }

    if (lane === "kick") {
      voices.kick.triggerAttackRelease(
        "C1",
        "8n",
        time,
        0.85
      );
    }

    if (lane === "snare") {
      voices.snare.triggerAttackRelease(
        "8n",
        time,
        0.8
      );
    }

    if (lane === "hat") {
      voices.hat.triggerAttackRelease(
        "32n",
        time,
        0.55
      );
    }
  }

  private playArrangementPatternStep(
    pattern: DrumPattern,
    step: number,
    time: number,
    output: Tone.Gain,
    voices: ArrangementDrumVoices
  ): void {
    if (pattern.kick[step]) {
      const velocity =
        step % 4 === 0 ? 112 : 100;

      this.playArrangementLane(
        "kick",
        velocity,
        time,
        output,
        voices
      );
    }

    if (pattern.snare[step]) {
      this.playArrangementLane(
        "snare",
        102,
        time,
        output,
        voices
      );
    }

    if (pattern.hat[step]) {
      const velocity =
        step % 4 === 0 ? 76 : 60;

      this.playArrangementLane(
        "hat",
        velocity,
        time,
        output,
        voices
      );
    }
  }

  // --------------------------------------------------
  // ARRANGEMENT PLAYBACK
  // --------------------------------------------------

  async startArrangement(
    clips: ArrangementAudioClip[],
    tracks: ArrangementTrackSettings[],
    bpm: number,
    onEnded?: () => void
  ): Promise<void> {
    await this.initialize();

    this.stopBeat();
    this.stopArrangement(true);

    this.setBpm(bpm);

    if (!this.limiter) {
      throw new Error(
        "The master audio output is not initialized."
      );
    }

    const trackMap = new Map(
      tracks.map((track) => [track.id, track])
    );

    const playableClips = clips.filter((clip) => {
      const hasAudio =
        Boolean(clip.buffer) &&
        (clip.buffer?.duration ?? 0) > 0;

      const hasPattern =
        this.isValidPattern(clip.pattern);

      return (
        trackMap.has(clip.trackId) &&
        Number.isFinite(clip.startBar) &&
        Number.isFinite(clip.lengthBars) &&
        clip.startBar >= 1 &&
        clip.lengthBars >= 1 / 16 &&
        (hasAudio || hasPattern)
      );
    });

    if (playableClips.length === 0) {
      throw new Error(
        "There are no playable audio or pattern clips in this arrangement."
      );
    }

    this.arrangementOnEnded = onEnded ?? null;

    const currentRunId = this.arrangementRunId;

    const secondsPerBar = 240 / this.bpm;
    const secondsPerSixteenth = secondsPerBar / 16;

    const hasSolo = tracks.some(
      (track) => track.solo
    );

    const activeTrackIds = new Set(
      playableClips.map(
        (clip) => clip.trackId
      )
    );

    // CREATE ONE OUTPUT PER TRACK

    for (const trackId of activeTrackIds) {
      const settings = trackMap.get(trackId);

      if (!settings) {
        continue;
      }

      const audible = this.shouldPlayTrack(
        settings,
        hasSolo
      );

      const initialGain = audible
        ? Math.max(
            0,
            Math.min(100, settings.volume)
          ) / 100
        : 0;

      const output = new Tone.Gain(initialGain);

      const initialPan = Math.max(
        -100,
        Math.min(
          100,
          Number.isFinite(settings.pan)
            ? settings.pan
            : 0
        )
      );

      const panner = new Tone.Panner(
        initialPan / 100
      );

      output.connect(panner);
      panner.connect(this.limiter);

      this.arrangementTrackOutputs.set(
        trackId,
        output
      );

      this.arrangementTrackPanners.set(
        trackId,
        panner
      );

      const hasPattern = playableClips.some(
        (clip) =>
          clip.trackId === trackId &&
          this.isValidPattern(clip.pattern)
      );

      if (hasPattern) {
        this.arrangementDrumVoices.set(
          trackId,
          this.createArrangementDrumVoices(output)
        );
      }
    }

    let finalTimeSeconds = 0;

    try {
      for (const clip of playableClips) {
        if (currentRunId !== this.arrangementRunId) {
          return;
        }

        const output =
          this.arrangementTrackOutputs.get(
            clip.trackId
          );

        if (!output) {
          continue;
        }

        // Positions are stored as 1-based bar values.
        // A fractional bar is a valid position between beats.

        const startBar = Math.max(
          1,
          clip.startBar
        );

        const lengthBars = Math.max(
          1 / 16,
          clip.lengthBars
        );

        const startTimeSeconds =
          (startBar - 1) * secondsPerBar;

        const clipEndSeconds =
          (startBar - 1 + lengthBars) *
          secondsPerBar;

        finalTimeSeconds = Math.max(
          finalTimeSeconds,
          clipEndSeconds
        );

        // --------------------------------------------
        // AUDIO CLIP
        // --------------------------------------------

        if (clip.buffer) {
          const duration = Math.min(
            clip.buffer.duration,
            lengthBars * secondsPerBar
          );

          if (duration > 0) {
            const player = new Tone.Player(
              clip.buffer
            );

            player.fadeOut = 0.005;
            player.connect(output);

            player.sync();

            // Numeric transport time is expressed in seconds.
            // This preserves fractional bar positions.

            player.start(
              startTimeSeconds,
              0,
              duration
            );

            this.arrangementPlayers.push(player);
          }
        }

        // --------------------------------------------
        // PATTERN CLIP
        // --------------------------------------------

        if (this.isValidPattern(clip.pattern)) {
          const pattern = clip.pattern;

          const voices =
            this.arrangementDrumVoices.get(
              clip.trackId
            );

          if (!voices) {
            continue;
          }

          // One pattern step is one sixteenth note.
          // Only steps whose start falls inside the clip are scheduled.

          const totalSteps = Math.max(
            1,
            Math.ceil(
              lengthBars * 16 - 0.0000001
            )
          );

          for (
            let stepIndex = 0;
            stepIndex < totalSteps;
            stepIndex++
          ) {
            const stepInBar = stepIndex % 16;

            const positionSeconds =
              startTimeSeconds +
              stepIndex * secondsPerSixteenth;

            const eventId = this.transport.schedule(
              (time: number) => {
                if (
                  currentRunId !== this.arrangementRunId
                ) {
                  return;
                }

                this.playArrangementPatternStep(
                  pattern,
                  stepInBar,
                  time,
                  output,
                  voices
                );
              },
              positionSeconds
            );

            this.arrangementEventIds.push(eventId);
          }
        }
      }

      // ----------------------------------------------
      // ARRANGEMENT END EVENT
      // ----------------------------------------------

      const endEventId = this.transport.schedule(
        (time: number) => {
          if (
            currentRunId !== this.arrangementRunId
          ) {
            return;
          }

          Tone.Draw.schedule(() => {
            if (
              currentRunId !== this.arrangementRunId
            ) {
              return;
            }

            const callback =
              this.arrangementOnEnded;

            this.stopArrangement(true);

            callback?.();
          }, time);
        },
        finalTimeSeconds
      );

      this.arrangementEventIds.push(endEventId);

      this.beatOwnsTransport = false;

      this.transport.stop();
      this.transport.position = "0:0:0";
      this.transport.start();
    } catch (error) {
      this.stopArrangement(true);
      throw error;
    }
  }

  setArrangementBpm(value: number): void {
    this.setBpm(value);
  }

  // --------------------------------------------------
  // STOP ARRANGEMENT
  // --------------------------------------------------

  stopArrangement(resetPosition = true): void {
    this.arrangementRunId++;

    for (const eventId of this.arrangementEventIds) {
      try {
        this.transport.clear(eventId);
      } catch (error) {
        console.warn(
          "Could not clear arrangement event:",
          error
        );
      }
    }

    this.arrangementEventIds = [];

    if (
      this.initialized &&
      this.transport.state !== "stopped"
    ) {
      this.transport.stop();
    }

    // STOP AND DISPOSE AUDIO PLAYERS

    for (const player of this.arrangementPlayers) {
      try {
        player.unsync();
        player.dispose();
      } catch {
        // Ignore already disposed players.
      }
    }

    this.arrangementPlayers = [];

    // DISPOSE ARRANGEMENT DRUM VOICES

    for (const voices of this.arrangementDrumVoices.values()) {
      try {
        voices.kick.dispose();
        voices.snare.dispose();
        voices.hat.dispose();
        voices.hatFilter.dispose();
      } catch {
        // Ignore already disposed voices.
      }
    }

    this.arrangementDrumVoices.clear();

    // DISPOSE TRACK OUTPUTS

    for (const output of this.arrangementTrackOutputs.values()) {
      try {
        output.dispose();
      } catch {
        // Ignore already disposed outputs.
      }
    }

    this.arrangementTrackOutputs.clear();

    // DISPOSE TRACK PANNERS

    for (const panner of this.arrangementTrackPanners.values()) {
      try {
        panner.dispose();
      } catch {
        // Ignore already disposed panners.
      }
    }

    this.arrangementTrackPanners.clear();

    this.arrangementOnEnded = null;

    if (resetPosition && this.initialized) {
      this.transport.position = "0:0:0";
    }
  }

  // --------------------------------------------------
  // DRUM AUDITION
  // --------------------------------------------------

  async triggerDrum(
    lane: DrumLane
  ): Promise<void> {
    await this.initialize();

    const time = Tone.now();

    const velocityMap: Record<DrumLane, number> = {
      kick: 110,
      snare: 100,
      hat: 76
    };

    const played = sampleEngine.playLane(
      lane,
      velocityMap[lane],
      time
    );

    if (played) {
      return;
    }

    if (lane === "kick") {
      this.kick?.triggerAttackRelease(
        "C1",
        "8n",
        time,
        0.85
      );
    }

    if (lane === "snare") {
      this.snare?.triggerAttackRelease(
        "8n",
        time,
        0.8
      );
    }

    if (lane === "hat") {
      this.hat?.triggerAttackRelease(
        "32n",
        time,
        0.55
      );
    }
  }

  // --------------------------------------------------
  // SYNTH
  // --------------------------------------------------

  async playNote(note: string): Promise<void> {
    await this.initialize();

    this.synth?.triggerAttackRelease(
      note,
      "8n",
      Tone.now(),
      0.7
    );
  }

  // --------------------------------------------------
  // SAMPLE MANAGEMENT
  // --------------------------------------------------

  async importSamples(
    lane: DrumLane,
    files: File[],
    range: VelocityRangeId
  ): Promise<SampleImportResult> {
    await this.initialize();

    return sampleEngine.importFiles(
      lane,
      files,
      range
    );
  }

  async getSamples(): Promise<AudioSampleAsset[]> {
    return sampleEngine.listSamples();
  }

  async previewSample(id: string): Promise<void> {
    await this.initialize();

    const played = sampleEngine.playSample(
      id,
      110
    );

    if (!played) {
      throw new Error(
        "Sample is not loaded or could not be played."
      );
    }
  }

  async removeSample(id: string): Promise<void> {
    await sampleEngine.removeSample(id);
  }
}

export const audioEngine = new AudioEngine();
