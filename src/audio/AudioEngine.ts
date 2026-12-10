
import * as Tone from "tone";

import {
  sampleEngine,
  type DrumLane,
  type VelocityRangeId,
  type SampleImportResult,
  type AudioSampleAsset
} from "./SampleEngine";

export type { DrumLane } from "./SampleEngine";

export type DrumPattern = Record<DrumLane, boolean[]>;

export function createInitialPattern(): DrumPattern {
  return {
    kick: Array.from(
      { length: 16 },
      (_, i) => [0, 8].includes(i)
    ),

    snare: Array.from(
      { length: 16 },
      (_, i) => [4, 12].includes(i)
    ),

    hat: Array.from(
      { length: 16 },
      (_, i) => i % 2 === 0
    )
  };
}

class AudioEngine {
  private initialized = false;

  private kick: Tone.MembraneSynth | null = null;
  private snare: Tone.NoiseSynth | null = null;
  private hat: Tone.NoiseSynth | null = null;

  private hatFilter: Tone.Filter | null = null;

  private synth: Tone.PolySynth<Tone.Synth> | null = null;

  private limiter: Tone.Limiter | null = null;

  private scheduleId: number | null = null;

  private currentStep = 0;

  private bpm = 120;

  private pattern: DrumPattern = createInitialPattern();

  private onStep: ((step: number) => void) | null = null;

  async initialize(): Promise<void> {
    await Tone.start();

    if (this.initialized) {
      return;
    }

    // MASTER OUTPUT

    this.limiter = new Tone.Limiter(-1).toDestination();

    // KICK FALLBACK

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

    // SNARE FALLBACK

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

    // HI-HAT FALLBACK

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

    // SAMPLE ENGINE USES THE SAME MASTER OUTPUT

    sampleEngine.setOutput(this.limiter);

    Tone.getTransport().bpm.value = this.bpm;

    this.initialized = true;

    // Load previously imported drum samples.
    // Failure to load a sample must not disable the synth fallback.

    try {
      const result = await sampleEngine.loadSavedSamples();

      if (result.failed > 0) {
        console.warn(
          `${result.failed} saved sample(s) could not be decoded.`
        );
      }
    } catch (error) {
      console.warn("Could not load saved sample bank:", error);
    }
  }

  setBpm(value: number): void {
    this.bpm = Math.max(
      40,
      Math.min(240, value)
    );

    if (this.initialized) {
      Tone.getTransport().bpm.value = this.bpm;
    }
  }

  setPattern(pattern: DrumPattern): void {
    this.pattern = {
      kick: [...pattern.kick],
      snare: [...pattern.snare],
      hat: [...pattern.hat]
    };
  }

  async startBeat(
    bpm: number,
    pattern: DrumPattern,
    onStep?: (step: number) => void
  ): Promise<void> {
    await this.initialize();

    this.setBpm(bpm);
    this.setPattern(pattern);

    this.onStep = onStep ?? null;
    this.currentStep = 0;

    const transport = Tone.getTransport();

    transport.stop();
    transport.position = "0:0:0";

    if (this.scheduleId === null) {
      this.scheduleId = transport.scheduleRepeat(
        (time) => {
          const step = this.currentStep;

          // KICK

          if (this.pattern.kick[step]) {
            const velocity = step % 4 === 0 ? 112 : 100;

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
            const velocity = 102;

            const played = sampleEngine.playLane(
              "snare",
              velocity,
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

          // VISUAL TRANSPORT SYNCHRONIZATION

          Tone.Draw.schedule(() => {
            this.onStep?.(step);
          }, time);

          this.currentStep = (step + 1) % 16;
        },
        "16n"
      );
    }

    transport.start();
  }

  stopBeat(): void {
    if (!this.initialized) {
      return;
    }

    const transport = Tone.getTransport();

    transport.stop();
    transport.position = "0:0:0";

    Tone.Draw.cancel();

    this.currentStep = 0;

    this.onStep?.(0);
    this.onStep = null;
  }

  async triggerDrum(lane: DrumLane): Promise<void> {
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

    // Synthesized fallback when no sample is installed.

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

  async playNote(note: string): Promise<void> {
    await this.initialize();

    this.synth?.triggerAttackRelease(
      note,
      "8n",
      Tone.now(),
      0.7
    );
  }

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

    const played = sampleEngine.playSample(id, 110);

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
