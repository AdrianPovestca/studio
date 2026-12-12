import PianoSampler from "./PianoSampler";
import { useEffect, useRef, useState } from "react";
import type { ChangeEvent } from "react";

import {
  Play,
  Square,
  Drum,
  Volume2,
  Piano,
  AudioWaveform,
  Upload,
  Trash2,
  FileAudio,
  LoaderCircle,
  HardDrive,
  RotateCcw
} from "lucide-react";

import {
  audioEngine,
  createInitialPattern
} from "../audio/AudioEngine";

import type {
  DrumLane,
  DrumPattern
} from "../audio/AudioEngine";

import {
  VELOCITY_RANGES
} from "../audio/SampleEngine";

import type {
  AudioSampleAsset,
  VelocityRangeId
} from "../audio/SampleEngine";

import {
  readProjectAudioSession,
  saveProjectAudioSession
} from "../audio/ProjectSession";

type Props = {
  projectId: string;
  initialBpm: number;
  onBpmChange: (projectId: string, bpm: number) => void;
};

const lanes: {
  id: DrumLane;
  label: string;
}[] = [
  { id: "kick", label: "KICK" },
  { id: "snare", label: "SNARE" },
  { id: "hat", label: "HI-HAT" }
];

const notes = [
  "C3",
  "D3",
  "E3",
  "G3",
  "A3",
  "C4",
  "D4",
  "E4"
];

const velocityOptions: {
  value: VelocityRangeId;
  label: string;
}[] = [
  { value: "full", label: "Full · 1–127" },
  { value: "soft", label: "Soft · 1–42" },
  { value: "medium", label: "Medium · 43–84" },
  { value: "hard", label: "Hard · 85–127" }
];

function getVelocityLabel(sample: AudioSampleAsset): string {
  const match = Object.entries(VELOCITY_RANGES).find(
    ([, range]) =>
      range.min === sample.velocityMin &&
      range.max === sample.velocityMax
  );

  return match
    ? match[1].label
    : `${sample.velocityMin}–${sample.velocityMax}`;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }

  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }

  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function AudioLab({
  projectId,
  initialBpm,
  onBpmChange
}: Props) {
  const [initialSession] = useState(() =>
    readProjectAudioSession(
      projectId,
      initialBpm,
      createInitialPattern()
    )
  );

  const [bpm, setBpm] = useState(initialSession.bpm);

  const [pattern, setPattern] = useState<DrumPattern>(
    initialSession.pattern
  );

  const [rangeByLane, setRangeByLane] = useState<
    Record<DrumLane, VelocityRangeId>
  >(initialSession.rangeByLane);

  const [playing, setPlaying] = useState(false);

  const [currentStep, setCurrentStep] = useState(-1);

  const [audioReady, setAudioReady] = useState(false);

  const [samples, setSamples] = useState<AudioSampleAsset[]>([]);

  const [loadingSamples, setLoadingSamples] = useState(true);

  const [importingLane, setImportingLane] =
    useState<DrumLane | null>(null);

  const [message, setMessage] = useState("");

  const [error, setError] = useState("");

  const fileInputRef = useRef<HTMLInputElement>(null);

  const pendingLaneRef = useRef<DrumLane>("kick");

  // Load saved sample metadata when the component opens.

  useEffect(() => {
    let mounted = true;

    audioEngine
      .getSamples()
      .then((result) => {
        if (mounted) {
          setSamples(result);
        }
      })
      .catch((loadError) => {
        console.error("Sample library error:", loadError);

        if (mounted) {
          setError("Could not load the local sample library.");
        }
      })
      .finally(() => {
        if (mounted) {
          setLoadingSamples(false);
        }
      });

    return () => {
      mounted = false;
      audioEngine.stopBeat();
    };
  }, []);

  // Apply the restored project tempo.

  useEffect(() => {
    audioEngine.setBpm(bpm);
  }, [bpm]);

  // Keep the audio engine synchronized with the pattern.

  useEffect(() => {
    audioEngine.setPattern(pattern);
  }, [pattern]);

  // Automatically save this project's audio session.

  useEffect(() => {
    saveProjectAudioSession(projectId, {
      bpm,
      pattern,
      rangeByLane
    });
  }, [projectId, bpm, pattern, rangeByLane]);

  // Keep the project card and workspace tempo synchronized.

  useEffect(() => {
    onBpmChange(projectId, bpm);
  }, [projectId, bpm, onBpmChange]);

  function toggleStep(
    lane: DrumLane,
    index: number
  ): void {
    setPattern((current) => ({
      ...current,

      [lane]: current[lane].map((active, i) =>
        i === index ? !active : active
      )
    }));
  }

  async function startPlayback(): Promise<void> {
    setError("");
    setMessage("");

    try {
      await audioEngine.startBeat(
        bpm,
        pattern,
        setCurrentStep
      );

      setPlaying(true);
      setAudioReady(true);
    } catch (playError) {
      console.error("Audio engine failed:", playError);

      setError(
        "Audio engine could not start. Check browser audio permissions."
      );
    }
  }

  function stopPlayback(): void {
    audioEngine.stopBeat();

    setPlaying(false);
    setCurrentStep(-1);
  }

  function changeTempo(value: number): void {
    if (!Number.isFinite(value)) {
      return;
    }

    const next = Math.max(
      40,
      Math.min(240, value)
    );

    setBpm(next);
    audioEngine.setBpm(next);
  }

  async function playDrum(lane: DrumLane): Promise<void> {
    setError("");

    try {
      await audioEngine.triggerDrum(lane);
      setAudioReady(true);
    } catch (playError) {
      console.error(playError);
      setError("Could not play this drum sound.");
    }
  }

  async function playNote(note: string): Promise<void> {
    setError("");

    try {
      await audioEngine.playNote(note);
      setAudioReady(true);
    } catch (playError) {
      console.error(playError);
      setError("Could not play this note.");
    }
  }

  function resetPattern(): void {
    stopPlayback();
    setPattern(createInitialPattern());
  }

  function chooseSamples(lane: DrumLane): void {
    pendingLaneRef.current = lane;
    fileInputRef.current?.click();
  }

  async function refreshSamples(): Promise<void> {
    const result = await audioEngine.getSamples();
    setSamples(result);
  }

  async function handleSampleImport(
    event: ChangeEvent<HTMLInputElement>
  ): Promise<void> {
    const input = event.currentTarget;

    const files = Array.from(input.files || []);

    const lane = pendingLaneRef.current;

    // Allow selecting the same files again later.

    input.value = "";

    if (files.length === 0) {
      return;
    }

    setImportingLane(lane);
    setError("");
    setMessage("");

    try {
      const result = await audioEngine.importSamples(
        lane,
        files,
        rangeByLane[lane]
      );

      await refreshSamples();

      if (result.imported > 0) {
        setMessage(
          `${result.imported} sample(s) imported into ${lane.toUpperCase()}. Round-robin is enabled for matching velocity layers.`
        );
      }

      if (result.skipped.length > 0) {
        setMessage((current) =>
          [
            current,
            `${result.skipped.length} file(s) could not be decoded or were unsupported: ${result.skipped.join(", ")}`
          ]
            .filter(Boolean)
            .join(" ")
        );
      }

      if (result.imported === 0 && result.skipped.length === 0) {
        setMessage("No files were imported.");
      }

      setAudioReady(true);
    } catch (importError) {
      console.error("Sample import failed:", importError);

      setError(
        importError instanceof Error
          ? importError.message
          : "Could not import audio files."
      );
    } finally {
      setImportingLane(null);
    }
  }

  async function previewSample(
    sample: AudioSampleAsset
  ): Promise<void> {
    setError("");

    try {
      await audioEngine.previewSample(sample.id);
      setAudioReady(true);
    } catch (previewError) {
      console.error(previewError);
      setError(`Could not preview ${sample.name}.`);
    }
  }

  async function deleteSample(
    sample: AudioSampleAsset
  ): Promise<void> {
    const confirmed = window.confirm(
      `Remove "${sample.name}" from the ${sample.lane.toUpperCase()} sample bank?`
    );

    if (!confirmed) {
      return;
    }

    try {
      await audioEngine.removeSample(sample.id);
      await refreshSamples();

      setMessage(`${sample.name} removed from the sample bank.`);
    } catch (deleteError) {
      console.error(deleteError);
      setError("Could not remove this sample.");
    }
  }

  const totalSamples = samples.length;

  return (
    <section className="audio-lab">

      {/* HEADER */}

      <div className="audio-lab-heading">
        <div>
          <div className="eyebrow">
            AUDIO ENGINE / SAMPLE BANK
          </div>

          <h2>Sound Lab</h2>

          <p>
            Build rhythms using real samples and virtual instruments.
          </p>
        </div>

        <div className="engine-status">
          <span
            className={`engine-dot ${audioReady ? "ready" : ""}`}
          />

          {audioReady ? "Audio initialized" : "Audio idle"}
        </div>
      </div>

      {/* TRANSPORT */}

      <div className="audio-transport">

        <button
          className="transport-play"
          onClick={playing ? stopPlayback : startPlayback}
        >
          {playing ? (
            <Square size={16} />
          ) : (
            <Play size={16} />
          )}

          {playing ? "Stop beat" : "Play beat"}
        </button>

        <div className="tempo-control">
          <label htmlFor="studio-bpm">TEMPO</label>

          <input
            id="studio-bpm"
            type="number"
            min="40"
            max="240"
            value={bpm}
            onChange={(event) =>
              changeTempo(Number(event.target.value))
            }
          />

          <span>BPM</span>
        </div>

        <button
          className="transport-reset"
          onClick={resetPattern}
        >
          <RotateCcw size={13} />
          Reset pattern
        </button>

      </div>

      {/* FEEDBACK */}

      {error && (
        <div className="audio-error">
          {error}
        </div>
      )}

      {message && (
        <div className="audio-message">
          {message}
        </div>
      )}

      {/* DRUM SEQUENCER */}

      <div className="sequencer-panel">

        <div className="sequencer-heading">
          <div>
            <Drum size={17} />
            <strong>Drum sequencer</strong>
          </div>

          <span>16 STEPS · 4/4</span>
        </div>

        <div className="sequencer-grid">

          <div className="step-header">
            <span>TRACK</span>

            {Array.from({ length: 16 }, (_, i) => (
              <span
                key={i}
                className={
                  i % 4 === 0
                    ? "beat-number major-beat"
                    : "beat-number"
                }
              >
                {i + 1}
              </span>
            ))}
          </div>

          {lanes.map((lane) => (
            <div className="sequencer-row" key={lane.id}>

              <div className="lane-label">
                <span className={`lane-indicator ${lane.id}`} />

                {lane.label}
              </div>

              {pattern[lane.id].map((active, index) => (
                <button
                  key={index}
                  className={[
                    "step-button",
                    active ? `active-step ${lane.id}` : "",
                    index === currentStep ? "current-step" : "",
                    index % 4 === 0 ? "measure-start" : ""
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  onClick={() => toggleStep(lane.id, index)}
                  aria-label={`${lane.label} step ${index + 1}`}
                  aria-pressed={active}
                />
              ))}

            </div>
          ))}

        </div>

        <div className="sequencer-footer">
          <span>
            Click any step to activate or deactivate it.
          </span>

          <span>Pattern length: 1 bar</span>
        </div>

      </div>

      {/* SAMPLE BANK */}

      <section className="sample-bank-panel">

        <div className="sample-bank-heading">

          <div>
            <div className="eyebrow">
              LOCAL AUDIO LIBRARY
            </div>

            <h3>Drum sample bank</h3>

            <p>
              Import your own WAV files and assign them to drum lanes.
            </p>
          </div>

          <div className="sample-bank-count">
            <HardDrive size={15} />

            <strong>{totalSamples}</strong>

            <span>samples</span>
          </div>

        </div>

        <input
          ref={fileInputRef}
          type="file"
          hidden
          multiple
          accept=".wav,.wave,.aif,.aiff,.mp3,.ogg,.m4a"
          onChange={handleSampleImport}
        />

        {lanes.map((lane) => {

          const laneSamples = samples.filter(
            (sample) => sample.lane === lane.id
          );

          return (
            <div
              className="sample-lane-card"
              key={lane.id}
            >

              <div className="sample-lane-heading">

                <div className="sample-lane-title">
                  <span
                    className={`lane-indicator ${lane.id}`}
                  />

                  <div>
                    <strong>{lane.label}</strong>

                    <span>
                      {laneSamples.length} sample(s) installed
                    </span>
                  </div>
                </div>

                <div className="sample-lane-controls">

                  <select
                    className="velocity-select"
                    value={rangeByLane[lane.id]}
                    onChange={(event) =>
                      setRangeByLane((current) => ({
                        ...current,

                        [lane.id]: event.target.value as VelocityRangeId
                      }))
                    }
                    aria-label={`${lane.label} velocity layer`}
                  >
                    {velocityOptions.map((option) => (
                      <option
                        key={option.value}
                        value={option.value}
                      >
                        {option.label}
                      </option>
                    ))}
                  </select>

                  <button
                    className="sample-import-button"
                    onClick={() => chooseSamples(lane.id)}
                    disabled={importingLane !== null}
                  >
                    {importingLane === lane.id ? (
                      <LoaderCircle
                        size={14}
                        className="loading-icon"
                      />
                    ) : (
                      <Upload size={14} />
                    )}

                    {importingLane === lane.id
                      ? "Importing"
                      : "Add samples"}
                  </button>

                </div>

              </div>

              <div className="sample-file-list">

                {laneSamples.length === 0 ? (

                  <div className="sample-empty">
                    No samples installed. Synthesized fallback is active.
                  </div>

                ) : (

                  laneSamples.map((sample) => (
                    <div
                      className="sample-file-row"
                      key={sample.id}
                    >

                      <div className="sample-file-icon">
                        <FileAudio size={15} />
                      </div>

                      <div className="sample-file-info">
                        <strong title={sample.name}>
                          {sample.name}
                        </strong>

                        <span>
                          {formatFileSize(sample.size)}
                          {" · "}
                          {getVelocityLabel(sample)}
                        </span>
                      </div>

                      <button
                        className="sample-action-button"
                        onClick={() => previewSample(sample)}
                        title="Preview sample"
                        aria-label={`Preview ${sample.name}`}
                      >
                        <Play size={14} />
                      </button>

                      <button
                        className="sample-action-button danger-hover"
                        onClick={() => deleteSample(sample)}
                        title="Remove sample"
                        aria-label={`Remove ${sample.name}`}
                      >
                        <Trash2 size={14} />
                      </button>

                    </div>
                  ))

                )}

              </div>

              {laneSamples.length > 1 && (
                <div className="sample-lane-footer">
                  <RotateCcw size={12} />

                  Multiple samples in the same velocity layer
                  rotate automatically.
                </div>
              )}

            </div>
          );

        })}

        {loadingSamples && (
          <div className="sample-loading">
            <LoaderCircle
              size={15}
              className="loading-icon"
            />

            Loading saved samples...
          </div>
        )}

        <div className="sample-bank-footer">
          <HardDrive size={14} />

          Sample files are stored locally in this browser.
          They are not uploaded to a server.
        </div>

      </section>

      {/* AUDITION */}

      <div className="sound-test-grid">

        <div className="sound-test-card">

          <div className="sound-test-heading">
            <Volume2 size={17} />

            <div>
              <strong>Drum audition</strong>
              <span>
                Test your installed samples or fallback sounds.
              </span>
            </div>
          </div>

          <div className="drum-test-buttons">
            {lanes.map((lane) => (
              <button
                key={lane.id}
                className="sound-test-button"
                onClick={() => playDrum(lane.id)}
              >
                <Play size={13} />

                {lane.label}
              </button>
            ))}
          </div>

        </div>

        <div className="sound-test-card">

          <div className="sound-test-heading">
            <Piano size={17} />

            <div>
              <strong>Virtual keys</strong>

              <span>
                Test the built-in synthesizer.
              </span>
            </div>
          </div>

          <div className="piano-test-buttons">
            {notes.map((note) => (
              <button
                key={note}
                className="piano-key"
                onClick={() => playNote(note)}
              >
                {note}
              </button>
            ))}
          </div>

        </div>

      </div>

      {/* PIANO SAMPLER */}

      <PianoSampler projectId={projectId} />

      {/* FOOTER */}

      <div className="audio-lab-footer">
        <AudioWaveform size={15} />

        <span>
          Sample playback · Velocity layers · Round-robin ·
          Local storage
        </span>
      </div>

    </section>
  );
}