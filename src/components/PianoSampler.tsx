import { useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, PointerEvent } from "react";

import {
  FileAudio,
  Hand,
  LoaderCircle,
  Music2,
  Play,
  Trash2,
  Upload,
  Volume2
} from "lucide-react";

import {
  midiToNoteName,
  pianoEngine,
  PIANO_MAX_MIDI,
  PIANO_MIN_MIDI,
  PIANO_VELOCITY_RANGES
} from "../audio/PianoEngine";

import type {
  PianoSampleAsset,
  PianoVelocityLayer
} from "../audio/PianoEngine";

import {
  readProjectPianoSettings,
  saveProjectPianoSettings
} from "../audio/ProjectSession";

type Props = {
  projectId: string;
};

const WHITE_KEY_WIDTH = 25;
const BLACK_KEY_WIDTH = 16;

const VELOCITY_OPTIONS: Array<{
  value: PianoVelocityLayer;
  label: string;
}> = [
  { value: "full", label: "Full · 1–127" },
  { value: "soft", label: "Soft · 1–42" },
  { value: "medium", label: "Medium · 43–84" },
  { value: "hard", label: "Hard · 85–127" }
];

const COMPUTER_KEYS: Record<string, number> = {
  KeyA: 0,
  KeyW: 1,
  KeyS: 2,
  KeyE: 3,
  KeyD: 4,
  KeyF: 5,
  KeyT: 6,
  KeyG: 7,
  KeyY: 8,
  KeyH: 9,
  KeyU: 10,
  KeyJ: 11
};

type PianoKey = {
  midi: number;
  isBlack: boolean;
  left: number;
};

function createPianoKeys(): {
  keys: PianoKey[];
  whiteKeyCount: number;
} {
  const keys: PianoKey[] = [];
  let whiteKeyCount = 0;

  const blackPitchClasses = [1, 3, 6, 8, 10];

  for (
    let midi = PIANO_MIN_MIDI;
    midi <= PIANO_MAX_MIDI;
    midi += 1
  ) {
    const isBlack = blackPitchClasses.includes(midi % 12);

    if (isBlack) {
      keys.push({
        midi,
        isBlack: true,
        left:
          whiteKeyCount * WHITE_KEY_WIDTH -
          BLACK_KEY_WIDTH / 2
      });
    } else {
      keys.push({
        midi,
        isBlack: false,
        left: whiteKeyCount * WHITE_KEY_WIDTH
      });

      whiteKeyCount += 1;
    }
  }

  return { keys, whiteKeyCount };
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

function getVelocityLabel(sample: PianoSampleAsset): string {
  const found = Object.values(PIANO_VELOCITY_RANGES).find(
    (range) =>
      range.min === sample.velocityMin &&
      range.max === sample.velocityMax
  );

  return found?.label ??
    `${sample.velocityMin}–${sample.velocityMax}`;
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }

  return (
    target.isContentEditable ||
    ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName)
  );
}

export default function PianoSampler({ projectId }: Props) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeTokensRef = useRef<Map<string, number>>(
    new Map()
  );

  const pointerTokensRef = useRef<Map<number, string>>(
    new Map()
  );

  const [samples, setSamples] = useState<PianoSampleAsset[]>([]);
  const [loadingSamples, setLoadingSamples] = useState(true);
  const [importing, setImporting] = useState(false);

  const [initialSettings] = useState(() =>
    readProjectPianoSettings(projectId)
  );

  const [rootMidi, setRootMidi] = useState(
    initialSettings.rootMidi
  );

  const [velocityLayer, setVelocityLayer] =
    useState<PianoVelocityLayer>(
      initialSettings.velocityLayer
    );

  const [autoDetectNote, setAutoDetectNote] = useState(
    initialSettings.autoDetectNote
  );

  const [keyboardOctave, setKeyboardOctave] = useState(
    initialSettings.keyboardOctave
  );

  const [release, setRelease] = useState(
    initialSettings.release
  );

  const [volume, setVolume] = useState(
    initialSettings.volume
  );

  const [sustainEnabled, setSustainEnabled] = useState(false);

  const [pressedNotes, setPressedNotes] = useState<Set<number>>(
    new Set()
  );

  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const pianoLayout = useMemo(createPianoKeys, []);

  const noteOptions = useMemo(
    () =>
      Array.from(
        {
          length:
            PIANO_MAX_MIDI -
            PIANO_MIN_MIDI +
            1
        },
        (_, index) => PIANO_MIN_MIDI + index
      ),
    []
  );

  // Automatically save this project's piano settings.

  useEffect(() => {
    saveProjectPianoSettings(projectId, {
      rootMidi,
      velocityLayer,
      autoDetectNote,
      keyboardOctave,
      release,
      volume
    });
  }, [
    projectId,
    rootMidi,
    velocityLayer,
    autoDetectNote,
    keyboardOctave,
    release,
    volume
  ]);

  // Load saved piano samples.

  useEffect(() => {
    let mounted = true;

    pianoEngine
      .getSamples()
      .then((result) => {
        if (mounted) {
          setSamples(result);
        }
      })
      .catch((loadError: unknown) => {
        console.error(
          "Could not load piano samples:",
          loadError
        );

        if (mounted) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Could not load piano samples."
          );
        }
      })
      .finally(() => {
        if (mounted) {
          setLoadingSamples(false);
        }
      });

    return () => {
      mounted = false;
      pianoEngine.stopAll();
    };
  }, []);

  useEffect(() => {
    pianoEngine.setRelease(release);
  }, [release]);

  useEffect(() => {
    pianoEngine.setVolume(volume);
  }, [volume]);

  function refreshPressedNotes(): void {
    setPressedNotes(
      new Set(activeTokensRef.current.values())
    );
  }

  function startVoice(midi: number, token: string): void {
    if (activeTokensRef.current.has(token)) {
      return;
    }

    activeTokensRef.current.set(token, midi);
    refreshPressedNotes();
    setError("");

    void pianoEngine
      .noteOn(midi, 100, token)
      .catch((playError: unknown) => {
        activeTokensRef.current.delete(token);
        refreshPressedNotes();

        console.error(
          "Piano playback failed:",
          playError
        );

        setError(
          playError instanceof Error
            ? playError.message
            : "Could not play this piano note."
        );
      });
  }

  function stopVoice(token: string): void {
    activeTokensRef.current.delete(token);

    pianoEngine.noteOff(token);

    refreshPressedNotes();
  }

  function handlePointerDown(
    midi: number,
    event: PointerEvent<HTMLButtonElement>
  ): void {
    event.preventDefault();

    const token = `pointer:${event.pointerId}`;

    pointerTokensRef.current.set(
      event.pointerId,
      token
    );

    try {
      event.currentTarget.setPointerCapture(
        event.pointerId
      );
    } catch {
      // Pointer capture is optional.
    }

    startVoice(midi, token);
  }

  function handlePointerUp(
    event: PointerEvent<HTMLButtonElement>
  ): void {
    const token = pointerTokensRef.current.get(
      event.pointerId
    );

    if (!token) {
      return;
    }

    pointerTokensRef.current.delete(event.pointerId);

    stopVoice(token);
  }

  // Computer keyboard: A W S E D F T G Y H U J.
  // Space activates the sustain pedal.

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (isTypingTarget(event.target)) {
        return;
      }

      if (event.code === "Space") {
        event.preventDefault();

        if (!event.repeat) {
          setSustainEnabled(true);
          pianoEngine.setSustain(true);
        }

        return;
      }

      const semitone = COMPUTER_KEYS[event.code];

      if (semitone === undefined || event.repeat) {
        return;
      }

      event.preventDefault();

      const midi =
        (keyboardOctave + 1) * 12 + semitone;

      if (
        midi >= PIANO_MIN_MIDI &&
        midi <= PIANO_MAX_MIDI
      ) {
        startVoice(midi, `computer:${event.code}`);
      }
    }

    function handleKeyUp(event: KeyboardEvent): void {
      if (event.code === "Space") {
        setSustainEnabled(false);
        pianoEngine.setSustain(false);
        return;
      }

      if (COMPUTER_KEYS[event.code] !== undefined) {
        stopVoice(`computer:${event.code}`);
      }
    }

    function handleWindowBlur(): void {
      for (const token of activeTokensRef.current.keys()) {
        pianoEngine.noteOff(token);
      }

      activeTokensRef.current.clear();
      pointerTokensRef.current.clear();

      refreshPressedNotes();

      setSustainEnabled(false);
      pianoEngine.setSustain(false);
    }

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", handleWindowBlur);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", handleWindowBlur);
    };
  }, [keyboardOctave]);

  async function refreshSamples(): Promise<void> {
    setSamples(await pianoEngine.getSamples());
  }

  async function handleImport(
    event: ChangeEvent<HTMLInputElement>
  ): Promise<void> {
    const input = event.currentTarget;
    const files = Array.from(input.files ?? []);

    input.value = "";

    if (files.length === 0) {
      return;
    }

    setImporting(true);
    setMessage("");
    setError("");

    try {
      const result = await pianoEngine.importFiles(
        files,
        rootMidi,
        velocityLayer,
        autoDetectNote
      );

      await refreshSamples();

      if (result.imported > 0) {
        setMessage(
          `${result.imported} piano sample(s) imported. ` +
          (
            autoDetectNote
              ? "Notes were detected from filenames when possible."
              : `All files were mapped to ${midiToNoteName(rootMidi)}.`
          )
        );
      }

      if (result.skipped.length > 0) {
        setMessage((current) =>
          [
            current,
            `${result.skipped.length} file(s) skipped: ${result.skipped.join(", ")}`
          ]
            .filter(Boolean)
            .join(" ")
        );
      }

      if (
        result.imported === 0 &&
        result.skipped.length === 0
      ) {
        setMessage("No files were imported.");
      }
    } catch (importError) {
      console.error(
        "Piano sample import failed:",
        importError
      );

      setError(
        importError instanceof Error
          ? importError.message
          : "Could not import piano WAV files."
      );
    } finally {
      setImporting(false);
    }
  }

  async function previewSample(
    sample: PianoSampleAsset
  ): Promise<void> {
    setError("");

    try {
      await pianoEngine.previewSample(sample.id);
    } catch (previewError) {
      console.error(previewError);
      setError(`Could not preview ${sample.name}.`);
    }
  }

  async function deleteSample(
    sample: PianoSampleAsset
  ): Promise<void> {
    const confirmed = window.confirm(
      `Remove "${sample.name}" from the piano sample library?`
    );

    if (!confirmed) {
      return;
    }

    try {
      await pianoEngine.removeSample(sample.id);
      await refreshSamples();

      setMessage(
        `${sample.name} removed from the piano sample library.`
      );
    } catch (deleteError) {
      console.error(deleteError);
      setError("Could not remove this piano sample.");
    }
  }

  function toggleSustain(): void {
    const next = !sustainEnabled;

    setSustainEnabled(next);
    pianoEngine.setSustain(next);
  }

  return (
    <section className="piano-sampler">

      {/* HEADER */}

      <div className="piano-sampler-heading">
        <div className="piano-sampler-heading-main">
          <div className="piano-sampler-heading-icon">
            <Music2 size={18} />
          </div>

          <div>
            <div className="eyebrow">
              SAMPLED INSTRUMENT / LOCAL LIBRARY
            </div>

            <h3>Piano Sampler</h3>

            <p>
              Play your own piano recordings across an
              88-key keyboard. Samples stay in this browser.
            </p>
          </div>
        </div>

        <div className="piano-sampler-count">
          <FileAudio size={14} />
          <strong>{samples.length}</strong>
          <span>samples</span>
        </div>
      </div>

      {/* IMPORT AND SAMPLE SETTINGS */}

      <div className="piano-sampler-panel">

        <div className="piano-sampler-section-heading">
          <div>
            <Upload size={15} />
            <strong>Import piano WAVs</strong>
          </div>

          <span>MAX 80 MB / FILE</span>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          hidden
          multiple
          accept=".wav,.wave,audio/wav"
          onChange={handleImport}
        />

        <div className="piano-sampler-toolbar">

          <div className="piano-sampler-control">
            <label htmlFor="piano-root-note">
              DEFAULT ROOT NOTE
            </label>

            <select
              id="piano-root-note"
              value={rootMidi}
              onChange={(event) =>
                setRootMidi(Number(event.target.value))
              }
            >
              {noteOptions.map((midi) => (
                <option key={midi} value={midi}>
                  {midiToNoteName(midi)}
                </option>
              ))}
            </select>
          </div>

          <div className="piano-sampler-control">
            <label htmlFor="piano-velocity-layer">
              VELOCITY LAYER
            </label>

            <select
              id="piano-velocity-layer"
              value={velocityLayer}
              onChange={(event) =>
                setVelocityLayer(
                  event.target.value as PianoVelocityLayer
                )
              }
            >
              {VELOCITY_OPTIONS.map((option) => (
                <option
                  key={option.value}
                  value={option.value}
                >
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          <label className="piano-sampler-checkbox">
            <input
              type="checkbox"
              checked={autoDetectNote}
              onChange={(event) =>
                setAutoDetectNote(event.target.checked)
              }
            />

            Detect note from filename
          </label>

          <button
            type="button"
            className="piano-sampler-import"
            onClick={() => fileInputRef.current?.click()}
            disabled={importing}
          >
            {importing ? (
              <LoaderCircle
                size={14}
                className="loading-icon"
              />
            ) : (
              <Upload size={14} />
            )}

            {importing
              ? "Importing samples"
              : "Choose WAV files"}
          </button>
        </div>

        {/* PIANO CONTROLS */}

        <div className="piano-sampler-options">

          <div className="piano-sampler-option">
            <div className="piano-sampler-option-top">
              <span>MASTER VOLUME</span>
              <strong>{Math.round(volume * 100)}%</strong>
            </div>

            <input
              type="range"
              min="0"
              max="1"
              step="0.01"
              value={volume}
              onChange={(event) =>
                setVolume(Number(event.target.value))
              }
              aria-label="Piano master volume"
            />
          </div>

          <div className="piano-sampler-option">
            <div className="piano-sampler-option-top">
              <span>NOTE RELEASE</span>
              <strong>{release.toFixed(2)} s</strong>
            </div>

            <input
              type="range"
              min="0.08"
              max="3"
              step="0.05"
              value={release}
              onChange={(event) =>
                setRelease(Number(event.target.value))
              }
              aria-label="Piano note release"
            />
          </div>

          <div className="piano-sampler-option">
            <div className="piano-sampler-option-top">
              <span>SUSTAIN PEDAL</span>
            </div>

            <button
              type="button"
              className={`piano-sampler-sustain ${
                sustainEnabled ? "active" : ""
              }`}
              onClick={toggleSustain}
              aria-pressed={sustainEnabled}
            >
              <Hand size={12} />
              {sustainEnabled ? "On" : "Off"}
            </button>

            <div className="piano-keyboard-hints">
              Hold Space to sustain
            </div>
          </div>

        </div>

        {/* SAMPLE LIST */}

        <div className="piano-sampler-sample-list">

          {loadingSamples ? (
            <div className="piano-sampler-empty">
              <LoaderCircle
                size={14}
                className="loading-icon"
              />
              {" "}Loading saved piano samples...
            </div>
          ) : samples.length === 0 ? (
            <div className="piano-sampler-empty">
              No piano WAVs installed yet. Import one sample
              or a folder of note-labelled WAV files.
              Use filenames such as{" "}
              <strong>Piano_C4.wav</strong> or{" "}
              <strong>Grand_A#3.wav</strong> for automatic
              note detection.
            </div>
          ) : (
            samples.map((sample) => (
              <div
                className="piano-sample-row"
                key={sample.id}
              >
                <div className="piano-sample-icon">
                  <FileAudio size={14} />
                </div>

                <div className="piano-sample-info">
                  <strong title={sample.name}>
                    {sample.name}
                  </strong>

                  <span>
                    {midiToNoteName(sample.rootMidi)}
                    {" · "}
                    {getVelocityLabel(sample)}
                    {" · "}
                    {formatFileSize(sample.size)}
                  </span>
                </div>

                <div className="piano-sample-actions">
                  <button
                    type="button"
                    className="piano-sample-action"
                    onClick={() => void previewSample(sample)}
                    title="Preview sample"
                    aria-label={`Preview ${sample.name}`}
                  >
                    <Play size={13} />
                  </button>

                  <button
                    type="button"
                    className="piano-sample-action danger"
                    onClick={() => void deleteSample(sample)}
                    title="Remove sample"
                    aria-label={`Remove ${sample.name}`}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            ))
          )}

        </div>

        <div className="piano-sampler-storage">
          <FileAudio size={13} />

          <span>
            Audio files and note mappings are stored locally
            in IndexedDB. Nothing is uploaded to a server.
          </span>
        </div>

      </div>

      {/* 88-KEY PIANO */}

      <div className="piano-sampler-panel">

        <div className="piano-keyboard-top">

          <div
            className="piano-sampler-section-heading"
            style={{ margin: 0 }}
          >
            <div>
              <Volume2 size={15} />
              <strong>88-key keyboard</strong>
            </div>

            <span>A0 – C8</span>
          </div>

          <div className="piano-keyboard-hints">
            <span>
              Computer keys:
              <strong>A W S E D F T G Y H U J</strong>
            </span>

            <span>
              <button
                type="button"
                className="piano-sample-action"
                onClick={() =>
                  setKeyboardOctave((value) =>
                    Math.max(1, value - 1)
                  )
                }
                aria-label="Lower computer keyboard octave"
              >
                −
              </button>

              C{keyboardOctave}

              <button
                type="button"
                className="piano-sample-action"
                onClick={() =>
                  setKeyboardOctave((value) =>
                    Math.min(7, value + 1)
                  )
                }
                aria-label="Raise computer keyboard octave"
              >
                +
              </button>
            </span>
          </div>

        </div>

        <div className="piano-keyboard-viewport">

          <div
            className="piano-keyboard-inner"
            style={{
              width: `${
                pianoLayout.whiteKeyCount * WHITE_KEY_WIDTH
              }px`
            }}
          >

            {/* WHITE KEYS */}

            {pianoLayout.keys
              .filter((key) => !key.isBlack)
              .map((key) => (
                <button
                  type="button"
                  key={key.midi}
                  className={`piano-white-key ${
                    pressedNotes.has(key.midi)
                      ? "pressed"
                      : ""
                  }`}
                  style={{
                    left: `${key.left}px`,
                    width: `${WHITE_KEY_WIDTH}px`
                  }}
                  onPointerDown={(event) =>
                    handlePointerDown(key.midi, event)
                  }
                  onPointerUp={handlePointerUp}
                  onPointerCancel={handlePointerUp}
                  onLostPointerCapture={handlePointerUp}
                  aria-label={midiToNoteName(key.midi)}
                  aria-pressed={pressedNotes.has(key.midi)}
                >
                  {key.midi % 12 === 0 && (
                    <span className="piano-key-label">
                      {midiToNoteName(key.midi)}
                    </span>
                  )}
                </button>
              ))}

            {/* BLACK KEYS */}

            {pianoLayout.keys
              .filter((key) => key.isBlack)
              .map((key) => (
                <button
                  type="button"
                  key={key.midi}
                  className={`piano-black-key ${
                    pressedNotes.has(key.midi)
                      ? "pressed"
                      : ""
                  }`}
                  style={{
                    left: `${key.left}px`,
                    width: `${BLACK_KEY_WIDTH}px`
                  }}
                  onPointerDown={(event) =>
                    handlePointerDown(key.midi, event)
                  }
                  onPointerUp={handlePointerUp}
                  onPointerCancel={handlePointerUp}
                  onLostPointerCapture={handlePointerUp}
                  aria-label={midiToNoteName(key.midi)}
                  aria-pressed={pressedNotes.has(key.midi)}
                >
                  <span className="piano-key-label">
                    {midiToNoteName(key.midi)}
                  </span>
                </button>
              ))}

          </div>

        </div>

        <div className="piano-sampler-footer">
          <Music2 size={13} />

          Hold a key to play and release it to shape the
          note tail. Multiple notes can play together.
          The nearest imported sample is pitch-shifted
          to each key.
        </div>

      </div>

      {/* FEEDBACK */}

      {(message || error) && (
        <div className="piano-sampler-messages">
          {message && (
            <div className="piano-sampler-message">
              {message}
            </div>
          )}

          {error && (
            <div className="piano-sampler-error">
              {error}
            </div>
          )}
        </div>
      )}

    </section>
  );
}