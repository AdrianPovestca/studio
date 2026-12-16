import { useEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent, PointerEvent as ReactPointerEvent } from "react";

import {
  AudioWaveform,
  ChevronDown,
  ChevronUp,
  Copy,
  Drum,
  GripHorizontal,
  Music2,
  Piano,
  Play,
  Plus,
  SlidersHorizontal,
  Trash2,
  Volume2
} from "lucide-react";

import { pianoEngine } from "../audio/PianoEngine";
import AudioLab from "./AudioLab";

import "./EditorDock.css";

type Track = {
  id: string;
  name: string;
  color: string;
  muted: boolean;
  solo: boolean;
  volume: number;
  pan: number;
};

type PianoRollNote = {
  id: string;
  midi: number;
  startStep: number;
  lengthSteps: number;
  velocity: number;
};

type DockTab = "piano" | "beat" | "mixer";

type Props = {
  projectId: string;
  bpm: number;
  onBpmChange: (projectId: string, bpm: number) => void;
  tracks: Track[];
  selectedTrackId: string;
  onTrackChange: (trackId: string, patch: Partial<Track>) => void;
  masterVolume: number;
  onMasterVolumeChange: (value: number) => void;
};

const MIN_DOCK_HEIGHT = 220;
const DEFAULT_DOCK_HEIGHT = 320;

const STEPS_PER_BAR = 16;
const BAR_COUNT = 4;
const TOTAL_STEPS = STEPS_PER_BAR * BAR_COUNT;

const MIN_MIDI = 48; // C3
const MAX_MIDI = 83; // B5
const NOTE_COUNT = MAX_MIDI - MIN_MIDI + 1;

const STEP_WIDTH = 27;
const ROW_HEIGHT = 19;
const KEY_WIDTH = 48;
const RULER_HEIGHT = 27;

const NOTE_NAMES = [
  "C",
  "C#",
  "D",
  "D#",
  "E",
  "F",
  "F#",
  "G",
  "G#",
  "A",
  "A#",
  "B"
];

const NOTE_LENGTH_OPTIONS = [
  { value: 1, label: "1/16" },
  { value: 2, label: "1/8" },
  { value: 4, label: "1/4" },
  { value: 8, label: "1/2" },
  { value: 16, label: "1 bar" }
];

function createId(): string {
  return crypto.randomUUID();
}

function noteName(midi: number): string {
  const pitch = NOTE_NAMES[((midi % 12) + 12) % 12];
  const octave = Math.floor(midi / 12) - 1;

  return `${pitch}${octave}`;
}

function storageKey(projectId: string, trackId: string): string {
  return `studio-midi-roll-${projectId}-${trackId}`;
}

function readNotes(projectId: string, trackId: string): PianoRollNote[] {
  try {
    const raw = localStorage.getItem(storageKey(projectId, trackId));

    if (!raw) {
      return [];
    }

    const parsed = JSON.parse(raw) as unknown;

    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed.filter((item): item is PianoRollNote => {
      if (!item || typeof item !== "object") {
        return false;
      }

      const note = item as Record<string, unknown>;

      return (
        typeof note.id === "string" &&
        typeof note.midi === "number" &&
        Number.isInteger(note.midi) &&
        note.midi >= MIN_MIDI &&
        note.midi <= MAX_MIDI &&
        typeof note.startStep === "number" &&
        Number.isInteger(note.startStep) &&
        note.startStep >= 0 &&
        note.startStep < TOTAL_STEPS &&
        typeof note.lengthSteps === "number" &&
        Number.isInteger(note.lengthSteps) &&
        note.lengthSteps >= 1 &&
        note.lengthSteps <= TOTAL_STEPS &&
        typeof note.velocity === "number" &&
        Number.isFinite(note.velocity) &&
        note.velocity >= 1 &&
        note.velocity <= 127
      );
    });
  } catch (error) {
    console.error("Could not load MIDI notes:", error);
    return [];
  }
}

function isBlackKey(midi: number): boolean {
  return [1, 3, 6, 8, 10].includes(midi % 12);
}

function PianoRoll({
  projectId,
  trackId
}: {
  projectId: string;
  trackId: string;
}) {
  const [notes, setNotes] = useState<PianoRollNote[]>(() =>
    readNotes(projectId, trackId)
  );

  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(
    null
  );

  const [cursorStep, setCursorStep] = useState(0);

  const [noteLength, setNoteLength] = useState(4);

  const [message, setMessage] = useState("");

  const [saveStatus, setSaveStatus] = useState("Saved");

  const scrollRef = useRef<HTMLDivElement>(null);

  const previewTimersRef = useRef<Map<string, number>>(new Map());

  const selectedNote = useMemo(
    () => notes.find((note) => note.id === selectedNoteId) ?? null,
    [notes, selectedNoteId]
  );

  useEffect(() => {
    try {
      localStorage.setItem(
        storageKey(projectId, trackId),
        JSON.stringify(notes)
      );

      setSaveStatus("Saved");
    } catch (error) {
      console.error("Could not save MIDI notes:", error);
      setSaveStatus("Save failed");
    }
  }, [notes, projectId, trackId]);

  useEffect(() => {
    return () => {
      for (const timer of previewTimersRef.current.values()) {
        window.clearTimeout(timer);
      }

      previewTimersRef.current.clear();
      pianoEngine.stopAll();
    };
  }, []);

  function addNote(
    midi: number,
    startStep: number,
    length = noteLength
  ): void {
    if (
      midi < MIN_MIDI ||
      midi > MAX_MIDI ||
      startStep < 0 ||
      startStep >= TOTAL_STEPS
    ) {
      return;
    }

    const safeLength = Math.min(
      Math.max(1, length),
      TOTAL_STEPS - startStep
    );

    const note: PianoRollNote = {
      id: createId(),
      midi,
      startStep,
      lengthSteps: safeLength,
      velocity: 96
    };

    setNotes((current) => [...current, note]);
    setSelectedNoteId(note.id);
    setCursorStep(startStep);
  }

  function handleGridClick(event: MouseEvent<HTMLDivElement>): void {
    const rect = event.currentTarget.getBoundingClientRect();

    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;

    const step = Math.floor(x / STEP_WIDTH);
    const row = Math.floor(y / ROW_HEIGHT);
    const midi = MAX_MIDI - row;

    if (
      step < 0 ||
      step >= TOTAL_STEPS ||
      row < 0 ||
      row >= NOTE_COUNT
    ) {
      return;
    }

    setCursorStep(step);
    addNote(midi, step);
  }

  function updateSelectedNote(
    patch: Partial<Omit<PianoRollNote, "id">>
  ): void {
    if (!selectedNoteId) {
      return;
    }

    setNotes((current) =>
      current.map((note) =>
        note.id === selectedNoteId
          ? {
              ...note,
              ...patch,
              lengthSteps:
                patch.lengthSteps !== undefined
                  ? Math.max(
                      1,
                      Math.min(
                        patch.lengthSteps,
                        TOTAL_STEPS - note.startStep
                      )
                    )
                  : note.lengthSteps
            }
          : note
      )
    );
  }

  function deleteSelectedNote(): void {
    if (!selectedNoteId) {
      return;
    }

    setNotes((current) =>
      current.filter((note) => note.id !== selectedNoteId)
    );

    setSelectedNoteId(null);
  }

  function duplicateSelectedNote(): void {
    if (!selectedNote) {
      return;
    }

    const nextStart = Math.min(
      TOTAL_STEPS - selectedNote.lengthSteps,
      selectedNote.startStep + selectedNote.lengthSteps
    );

    const duplicate: PianoRollNote = {
      ...selectedNote,
      id: createId(),
      startStep: nextStart
    };

    setNotes((current) => [...current, duplicate]);
    setSelectedNoteId(duplicate.id);
  }

  async function previewNote(note: PianoRollNote): Promise<void> {
    const token = `piano-roll-${note.id}-${createId()}`;

    setMessage("");

    try {
      await pianoEngine.noteOn(note.midi, note.velocity, token);

      const timer = window.setTimeout(() => {
        pianoEngine.noteOff(token);
        previewTimersRef.current.delete(token);
      }, 320);

      previewTimersRef.current.set(token, timer);
    } catch (error) {
      console.error("Piano Roll preview failed:", error);

      setMessage(
        error instanceof Error
          ? error.message
          : "Could not preview this note. Import piano WAV samples in Beat Lab first."
      );
    }
  }

  function clearNotes(): void {
    if (notes.length === 0) {
      return;
    }

    const confirmed = window.confirm(
      "Remove all MIDI notes from this track?"
    );

    if (!confirmed) {
      return;
    }

    setNotes([]);
    setSelectedNoteId(null);
    setCursorStep(0);
  }

  return (
    <section className="ed-piano-roll">
      <div className="ed-piano-toolbar">
        <div className="ed-piano-toolbar-left">
          <div className="ed-piano-title">
            <Piano size={16} />
            <div>
              <strong>Piano Roll</strong>
              <span>{notes.length} notes · 4 bars · 1/16 grid</span>
            </div>
          </div>

          <div className="ed-piano-divider" />

          <label className="ed-piano-control">
            <span>NOTE LENGTH</span>
            <select
              value={noteLength}
              onChange={(event) =>
                setNoteLength(Number(event.target.value))
              }
            >
              {NOTE_LENGTH_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>

          <span className="ed-piano-save-status">
            {saveStatus}
          </span>
        </div>

        <div className="ed-piano-actions">
          <button
            type="button"
            className="ed-small-button"
            onClick={() => addNote(60, cursorStep)}
            title="Add a C4 note at the current position"
          >
            <Plus size={14} />
            Add C4
          </button>

          <button
            type="button"
            className="ed-icon-button"
            onClick={duplicateSelectedNote}
            disabled={!selectedNote}
            title="Duplicate selected note"
            aria-label="Duplicate selected note"
          >
            <Copy size={14} />
          </button>

          <button
            type="button"
            className="ed-icon-button danger"
            onClick={deleteSelectedNote}
            disabled={!selectedNote}
            title="Delete selected note"
            aria-label="Delete selected note"
          >
            <Trash2 size={14} />
          </button>

          <button
            type="button"
            className="ed-icon-button danger"
            onClick={clearNotes}
            disabled={notes.length === 0}
            title="Clear all notes"
            aria-label="Clear all notes"
          >
            <Plus size={14} className="ed-clear-icon" />
          </button>
        </div>
      </div>

      <div className="ed-piano-edit-controls">
        {selectedNote ? (
          <>
            <span className="ed-selected-note">
              SELECTED: <strong>{noteName(selectedNote.midi)}</strong>
            </span>

            <label>
              LENGTH
              <select
                value={selectedNote.lengthSteps}
                onChange={(event) =>
                  updateSelectedNote({
                    lengthSteps: Number(event.target.value)
                  })
                }
              >
                {NOTE_LENGTH_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="ed-velocity-control">
              VELOCITY
              <input
                type="range"
                min="1"
                max="127"
                value={selectedNote.velocity}
                onChange={(event) =>
                  updateSelectedNote({
                    velocity: Number(event.target.value)
                  })
                }
              />
              <strong>{selectedNote.velocity}</strong>
            </label>

            <button
              type="button"
              className="ed-small-button"
              onClick={() => void previewNote(selectedNote)}
            >
              <Play size={13} />
              Preview note
            </button>
          </>
        ) : (
          <span className="ed-grid-instruction">
            Click an empty cell to create a note. Select a note to edit its length and velocity.
          </span>
        )}
      </div>

      <div className="ed-piano-grid-scroll" ref={scrollRef}>
        <div
          className="ed-piano-board"
          style={{
            width: `${KEY_WIDTH + TOTAL_STEPS * STEP_WIDTH}px`,
            height: `${RULER_HEIGHT + NOTE_COUNT * ROW_HEIGHT}px`
          }}
        >
          <div className="ed-piano-corner">
            <span>KEY</span>
          </div>

          <div
            className="ed-piano-ruler"
            style={{
              left: `${KEY_WIDTH}px`,
              width: `${TOTAL_STEPS * STEP_WIDTH}px`
            }}
          >
            {Array.from({ length: BAR_COUNT }, (_, index) => (
              <div
                key={index}
                className="ed-piano-bar-label"
                style={{
                  left: `${index * STEPS_PER_BAR * STEP_WIDTH}px`,
                  width: `${STEPS_PER_BAR * STEP_WIDTH}px`
                }}
              >
                {index + 1}
              </div>
            ))}
          </div>

          <div
            className="ed-piano-key-column"
            style={{
              top: `${RULER_HEIGHT}px`,
              width: `${KEY_WIDTH}px`
            }}
          >
            {Array.from({ length: NOTE_COUNT }, (_, row) => {
              const midi = MAX_MIDI - row;

              return (
                <div
                  key={midi}
                  className={`ed-piano-key-label ${
                    isBlackKey(midi) ? "black" : "white"
                  } ${midi % 12 === 0 ? "octave" : ""}`}
                  style={{
                    height: `${ROW_HEIGHT}px`
                  }}
                >
                  {noteName(midi)}
                </div>
              );
            })}
          </div>

          <div
            className="ed-piano-grid-body"
            style={{
              left: `${KEY_WIDTH}px`,
              top: `${RULER_HEIGHT}px`,
              width: `${TOTAL_STEPS * STEP_WIDTH}px`,
              height: `${NOTE_COUNT * ROW_HEIGHT}px`,
              backgroundSize: `${STEP_WIDTH}px ${ROW_HEIGHT}px`
            }}
            onClick={handleGridClick}
          >
            {notes.map((note) => {
              const top = (MAX_MIDI - note.midi) * ROW_HEIGHT;

              return (
                <button
                  key={note.id}
                  type="button"
                  className={`ed-midi-note ${
                    selectedNoteId === note.id ? "selected" : ""
                  }`}
                  style={{
                    left: `${note.startStep * STEP_WIDTH + 1}px`,
                    top: `${top + 2}px`,
                    width: `${Math.max(
                      10,
                      note.lengthSteps * STEP_WIDTH - 2
                    )}px`,
                    height: `${ROW_HEIGHT - 4}px`,
                    opacity: 0.55 + (note.velocity / 127) * 0.45
                  }}
                  onClick={(event) => {
                    event.stopPropagation();
                    setSelectedNoteId(note.id);
                    setCursorStep(note.startStep);
                    void previewNote(note);
                  }}
                  title={`${noteName(note.midi)} · Step ${
                    note.startStep + 1
                  } · Velocity ${note.velocity}`}
                  aria-label={`Select ${noteName(note.midi)} MIDI note`}
                >
                  <span>{noteName(note.midi)}</span>
                </button>
              );
            })}

            <div
              className="ed-piano-cursor"
              style={{
                left: `${cursorStep * STEP_WIDTH}px`
              }}
            />
          </div>
        </div>
      </div>

      {message && (
        <div className="ed-piano-message">
          {message}
        </div>
      )}

      <div className="ed-piano-footer">
        <span>TRACK MIDI DATA</span>
        <span>Saved locally per project and track</span>
        <span>Note audition uses the installed Piano Sampler</span>
      </div>
    </section>
  );
}

function MixerPanel({
  tracks,
  selectedTrackId,
  onTrackChange,
  masterVolume,
  onMasterVolumeChange
}: Pick<
  Props,
  | "tracks"
  | "selectedTrackId"
  | "onTrackChange"
  | "masterVolume"
  | "onMasterVolumeChange"
>) {
  return (
    <section className="ed-mixer">
      <div className="ed-mixer-master">
        <div className="ed-mixer-master-title">
          <Volume2 size={17} />
          <div>
            <strong>Master Output</strong>
            <span>Project master level</span>
          </div>
        </div>

        <strong className="ed-mixer-value">
          {masterVolume}%
        </strong>

        <input
          type="range"
          min="0"
          max="100"
          value={masterVolume}
          onChange={(event) =>
            onMasterVolumeChange(Number(event.target.value))
          }
          aria-label="Master output volume"
        />
      </div>

      <div className="ed-mixer-track-list">
        {tracks.map((track) => (
          <div
            key={track.id}
            className={`ed-mixer-channel ${
              selectedTrackId === track.id ? "selected" : ""
            }`}
            onClick={() => {
              // Selecting a channel is handled by its controls in Arrangement.
              // This surface only highlights the selected channel.
            }}
          >
            <div className="ed-mixer-channel-heading">
              <span
                className="ed-mixer-color"
                style={{ background: track.color }}
              />

              <strong title={track.name}>
                {track.name}
              </strong>

              <span className="ed-mixer-channel-value">
                {track.volume}%
              </span>
            </div>

            <div className="ed-mixer-channel-buttons">
              <button
                type="button"
                className={track.muted ? "active" : ""}
                onClick={() =>
                  onTrackChange(track.id, {
                    muted: !track.muted
                  })
                }
                title="Mute track"
                aria-pressed={track.muted}
              >
                M
              </button>

              <button
                type="button"
                className={track.solo ? "solo-active" : ""}
                onClick={() =>
                  onTrackChange(track.id, {
                    solo: !track.solo
                  })
                }
                title="Solo track"
                aria-pressed={track.solo}
              >
                S
              </button>

              <label className="ed-mixer-range">
                <span>VOL</span>
                <input
                  type="range"
                  min="0"
                  max="100"
                  value={track.volume}
                  onChange={(event) =>
                    onTrackChange(track.id, {
                      volume: Number(event.target.value)
                    })
                  }
                  aria-label={`${track.name} volume`}
                />
              </label>

              <label className="ed-mixer-range pan">
                <span>PAN</span>
                <input
                  type="range"
                  min="-100"
                  max="100"
                  value={track.pan}
                  onChange={(event) =>
                    onTrackChange(track.id, {
                      pan: Number(event.target.value)
                    })
                  }
                  aria-label={`${track.name} pan`}
                />
              </label>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export default function EditorDock({
  projectId,
  bpm,
  onBpmChange,
  tracks,
  selectedTrackId,
  onTrackChange,
  masterVolume,
  onMasterVolumeChange
}: Props) {
  const [activeTab, setActiveTab] = useState<DockTab>("piano");

  const [height, setHeight] = useState(DEFAULT_DOCK_HEIGHT);

  const [collapsed, setCollapsed] = useState(false);

  const resizeStartRef = useRef<{
    y: number;
    height: number;
  } | null>(null);

  function handleResizeStart(
    event: ReactPointerEvent<HTMLDivElement>
  ): void {
    if (collapsed) {
      return;
    }

    resizeStartRef.current = {
      y: event.clientY,
      height
    };

    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  function handleResizeMove(
    event: ReactPointerEvent<HTMLDivElement>
  ): void {
    const start = resizeStartRef.current;

    if (!start) {
      return;
    }

    const maxHeight = Math.min(
      650,
      Math.floor(window.innerHeight * 0.68)
    );

    const nextHeight = Math.max(
      MIN_DOCK_HEIGHT,
      Math.min(
        maxHeight,
        start.height + start.y - event.clientY
      )
    );

    setHeight(nextHeight);
  }

  function handleResizeEnd(): void {
    resizeStartRef.current = null;
  }

  const tabs = [
    {
      id: "piano" as const,
      label: "Piano Roll",
      icon: Piano
    },
    {
      id: "beat" as const,
      label: "Beat Lab",
      icon: Drum
    },
    {
      id: "mixer" as const,
      label: "Mixer",
      icon: SlidersHorizontal
    }
  ];

  return (
    <section
      className={`pw-editor-dock ${
        collapsed ? "collapsed" : ""
      }`}
      style={{
        height: collapsed ? "43px" : `${height}px`
      }}
    >
      {!collapsed && (
        <div
          className="ed-resize-handle"
          onPointerDown={handleResizeStart}
          onPointerMove={handleResizeMove}
          onPointerUp={handleResizeEnd}
          onPointerCancel={handleResizeEnd}
          onDoubleClick={() => setHeight(DEFAULT_DOCK_HEIGHT)}
          title="Drag to resize editor dock. Double-click to reset."
        >
          <GripHorizontal size={17} />
        </div>
      )}

      <header className="ed-dock-header">
        <div className="ed-dock-heading">
          <AudioWaveform size={15} />
          <strong>EDITOR</strong>
          <span>Project workspace</span>
        </div>

        <nav className="ed-dock-tabs" aria-label="Editor panels">
          {tabs.map((tab) => {
            const Icon = tab.icon;

            return (
              <button
                key={tab.id}
                type="button"
                className={activeTab === tab.id ? "active" : ""}
                onClick={() => {
                  setActiveTab(tab.id);
                  setCollapsed(false);
                }}
              >
                <Icon size={14} />
                {tab.label}
              </button>
            );
          })}
        </nav>

        <button
          type="button"
          className="ed-dock-collapse"
          onClick={() => setCollapsed((current) => !current)}
          title={collapsed ? "Expand editor dock" : "Collapse editor dock"}
          aria-label={collapsed ? "Expand editor dock" : "Collapse editor dock"}
        >
          {collapsed ? (
            <ChevronUp size={16} />
          ) : (
            <ChevronDown size={16} />
          )}
        </button>
      </header>

      {!collapsed && (
        <div className="ed-dock-content">
          {activeTab === "piano" && (
            <PianoRoll
              key={`${projectId}-${selectedTrackId}`}
              projectId={projectId}
              trackId={selectedTrackId}
            />
          )}

          {activeTab === "beat" && (
            <div className="ed-beat-panel">
              <AudioLab
                projectId={projectId}
                initialBpm={bpm}
                onBpmChange={onBpmChange}
              />
            </div>
          )}

          {activeTab === "mixer" && (
            <MixerPanel
              tracks={tracks}
              selectedTrackId={selectedTrackId}
              onTrackChange={onTrackChange}
              masterVolume={masterVolume}
              onMasterVolumeChange={onMasterVolumeChange}
            />
          )}
        </div>
      )}
    </section>
  );
}