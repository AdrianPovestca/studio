import { useEffect, useMemo, useState } from "react";
import type { DragEvent } from "react";

import {
  ArrowLeft,
  AudioWaveform,
  FileAudio,
  GripVertical,
  Headphones,
  Library,
  Music2,
  Play,
  Plus,
  Search,
  Trash2,
  X
} from "lucide-react";

import AudioLab from "./AudioLab";
import "./ProjectWorkspace.css";

type Project = {
  id: string;
  name: string;
  bpm: number;
  key: string;
  genre: string;
  updatedAt: string;
};

type SoundAsset = {
  id: string;
  name: string;
  type: string;
  size: number;
  category: string;
  favorite: boolean;
  createdAt: string;
};

type Track = {
  id: string;
  name: string;
  color: string;
};

type ArrangementClip = {
  id: string;
  trackId: string;
  assetId: string | null;
  name: string;
  startBar: number;
  lengthBars: number;
};

type Arrangement = {
  tracks: Track[];
  clips: ArrangementClip[];
  selectedTrackId: string;
};

type Props = {
  project: Project;
  assets: SoundAsset[];
  onBack: () => void;
  onPreviewAsset: (asset: SoundAsset) => Promise<void>;
  onOpenLibrary: () => void;
  onBpmChange: (projectId: string, bpm: number) => void;
};

const BAR_COUNT = 32;
const BAR_WIDTH = 64;
const TRACK_HEADER_WIDTH = 220;

const ASSET_MIME = "application/x-studio-asset";
const CLIP_MIME = "application/x-studio-clip";

const TRACK_COLORS = [
  "#929b9f",
  "#788b8e",
  "#9c9387",
  "#858b9b",
  "#9a8e9b",
  "#81958e",
  "#9b817d",
  "#8580a0"
];

function createId(): string {
  return crypto.randomUUID();
}

function createDefaultArrangement(): Arrangement {
  const tracks: Track[] = [
    {
      id: createId(),
      name: "Drums",
      color: TRACK_COLORS[0]
    },
    {
      id: createId(),
      name: "Bass",
      color: TRACK_COLORS[1]
    },
    {
      id: createId(),
      name: "Melody",
      color: TRACK_COLORS[2]
    }
  ];

  return {
    tracks,
    clips: [],
    selectedTrackId: tracks[0].id
  };
}

function readArrangement(projectId: string): Arrangement {
  const storageKey = `studio-arrangement-${projectId}`;

  try {
    const saved = localStorage.getItem(storageKey);

    if (saved) {
      const parsed = JSON.parse(saved) as Arrangement;

      if (
        Array.isArray(parsed.tracks) &&
        Array.isArray(parsed.clips) &&
        parsed.tracks.length > 0
      ) {
        const selectedTrackExists = parsed.tracks.some(
          (track) => track.id === parsed.selectedTrackId
        );

        return {
          tracks: parsed.tracks,
          clips: parsed.clips,
          selectedTrackId: selectedTrackExists
            ? parsed.selectedTrackId
            : parsed.tracks[0].id
        };
      }
    }
  } catch (error) {
    console.error("Could not load project arrangement:", error);
  }

  return createDefaultArrangement();
}

function formatSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }

  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }

  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function ProjectWorkspace({
  project,
  assets,
  onBack,
  onPreviewAsset,
  onOpenLibrary,
  onBpmChange
}: Props) {
  const [view, setView] = useState<"arrange" | "beat">("arrange");

  const [arrangement, setArrangement] = useState<Arrangement>(
    () => readArrangement(project.id)
  );

  const [search, setSearch] = useState("");

  const [clipLength, setClipLength] = useState("1");

  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);

  const [message, setMessage] = useState("");

  const filteredAssets = useMemo(() => {
    const query = search.trim().toLowerCase();

    if (!query) {
      return assets;
    }

    return assets.filter(
      (asset) =>
        asset.name.toLowerCase().includes(query) ||
        asset.category.toLowerCase().includes(query)
    );
  }, [assets, search]);

  useEffect(() => {
    const storageKey = `studio-arrangement-${project.id}`;

    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify(arrangement)
      );
    } catch (error) {
      console.error("Could not save project arrangement:", error);
      setMessage("Could not save this arrangement locally.");
    }
  }, [arrangement, project.id]);

  function updateTrack(
    trackId: string,
    patch: Partial<Track>
  ): void {
    setArrangement((current) => ({
      ...current,
      tracks: current.tracks.map((track) =>
        track.id === trackId
          ? { ...track, ...patch }
          : track
      )
    }));
  }

  function addTrack(): void {
    const trackNumber = arrangement.tracks.length + 1;

    const track: Track = {
      id: createId(),
      name: `Audio ${trackNumber}`,
      color:
        TRACK_COLORS[
          arrangement.tracks.length % TRACK_COLORS.length
        ]
    };

    setArrangement((current) => ({
      ...current,
      tracks: [...current.tracks, track],
      selectedTrackId: track.id
    }));

    setMessage(`${track.name} added.`);
  }

  function deleteTrack(trackId: string): void {
    if (arrangement.tracks.length <= 1) {
      setMessage("A project must have at least one track.");
      return;
    }

    const track = arrangement.tracks.find(
      (item) => item.id === trackId
    );

    if (!track) {
      return;
    }

    const confirmed = window.confirm(
      `Delete "${track.name}" and all its clips?`
    );

    if (!confirmed) {
      return;
    }

    setArrangement((current) => {
      const tracks = current.tracks.filter(
        (item) => item.id !== trackId
      );

      const clips = current.clips.filter(
        (clip) => clip.trackId !== trackId
      );

      const selectedTrackId =
        current.selectedTrackId === trackId
          ? tracks[0].id
          : current.selectedTrackId;

      return {
        tracks,
        clips,
        selectedTrackId
      };
    });

    setSelectedClipId(null);
    setMessage("Track deleted.");
  }

  function addEmptyClip(): void {
    const track = arrangement.tracks.find(
      (item) => item.id === arrangement.selectedTrackId
    );

    if (!track) {
      setMessage("Select a track first.");
      return;
    }

    const length = Number(clipLength);

    const clip: ArrangementClip = {
      id: createId(),
      trackId: track.id,
      assetId: null,
      name: "New pattern",
      startBar: 1,
      lengthBars: length
    };

    setArrangement((current) => ({
      ...current,
      clips: [...current.clips, clip]
    }));

    setSelectedClipId(clip.id);
    setMessage("New pattern clip created.");
  }

  function addAssetToTrack(
    asset: SoundAsset,
    trackId: string,
    startBar: number
  ): void {
    const clip: ArrangementClip = {
      id: createId(),
      trackId,
      assetId: asset.id,
      name: asset.name,
      startBar,
      lengthBars: 1
    };

    setArrangement((current) => ({
      ...current,
      clips: [...current.clips, clip]
    }));

    setSelectedClipId(clip.id);
    setMessage(`${asset.name} added to the arrangement.`);
  }

  function deleteClip(clipId: string): void {
    setArrangement((current) => ({
      ...current,
      clips: current.clips.filter(
        (clip) => clip.id !== clipId
      )
    }));

    setSelectedClipId(null);
    setMessage("Clip deleted.");
  }

  function getBarFromDrop(
    event: DragEvent<HTMLDivElement>
  ): number {
    const rectangle = event.currentTarget.getBoundingClientRect();

    const position = event.clientX - rectangle.left;

    return Math.max(
      1,
      Math.min(
        BAR_COUNT,
        Math.floor(position / BAR_WIDTH) + 1
      )
    );
  }

  function handleAssetDragStart(
    event: DragEvent<HTMLDivElement>,
    asset: SoundAsset
  ): void {
    event.dataTransfer.setData(ASSET_MIME, asset.id);
    event.dataTransfer.effectAllowed = "copy";
  }

  function handleClipDragStart(
    event: DragEvent<HTMLDivElement>,
    clip: ArrangementClip
  ): void {
    event.dataTransfer.setData(CLIP_MIME, clip.id);
    event.dataTransfer.effectAllowed = "move";
  }

  function handleTrackDrop(
    event: DragEvent<HTMLDivElement>,
    trackId: string
  ): void {
    event.preventDefault();

    const startBar = getBarFromDrop(event);

    const clipId = event.dataTransfer.getData(CLIP_MIME);

    if (clipId) {
      setArrangement((current) => ({
        ...current,
        clips: current.clips.map((clip) =>
          clip.id === clipId
            ? {
                ...clip,
                trackId,
                startBar: Math.min(
                  startBar,
                  BAR_COUNT - clip.lengthBars + 1
                )
              }
            : clip
        )
      }));

      setSelectedClipId(clipId);
      return;
    }

    const assetId = event.dataTransfer.getData(ASSET_MIME);

    if (assetId) {
      const asset = assets.find(
        (item) => item.id === assetId
      );

      if (asset) {
        addAssetToTrack(asset, trackId, startBar);
      }
    }
  }

  function previewClip(clip: ArrangementClip): void {
    if (!clip.assetId) {
      setMessage(
        "This is an empty pattern clip. Pattern playback will be connected to Beat Lab in the next stage."
      );

      return;
    }

    const asset = assets.find(
      (item) => item.id === clip.assetId
    );

    if (!asset) {
      setMessage(
        "This sound is no longer in your local library."
      );

      return;
    }

    void onPreviewAsset(asset);
  }

  return (
    <section className="project-workspace">
      <header className="pw-header">
        <div className="pw-project-heading">
          <button
            className="pw-back-button"
            onClick={onBack}
          >
            <ArrowLeft size={15} />
            Projects
          </button>

          <div className="pw-project-title">
            <div className="eyebrow">
              STUDIO / PROJECT WORKSPACE
            </div>

            <h1>{project.name}</h1>

            <p>
              {project.genre} · {project.key}
            </p>
          </div>
        </div>

        <div className="pw-project-meta">
          <div>
            <span>TEMPO</span>

            <strong>
              {project.bpm} <small>BPM</small>
            </strong>
          </div>

          <div>
            <span>KEY</span>
            <strong>{project.key}</strong>
          </div>

          <div>
            <span>TRACKS</span>
            <strong>{arrangement.tracks.length}</strong>
          </div>
        </div>
      </header>

      <nav className="pw-tabs">
        <button
          className={view === "arrange" ? "active" : ""}
          onClick={() => setView("arrange")}
        >
          <AudioWaveform size={16} />
          Arrange
        </button>

        <button
          className={view === "beat" ? "active" : ""}
          onClick={() => setView("beat")}
        >
          <Music2 size={16} />
          Beat Lab
        </button>
      </nav>

      {view === "arrange" && (
        <div className="pw-arrange-view">
          <div className="pw-arrange-toolbar">
            <div>
              <div className="eyebrow">
                ARRANGEMENT EDITOR
              </div>

              <h2>Build your track</h2>
            </div>

            <div className="pw-toolbar-actions">
              <label className="pw-clip-length">
                CLIP LENGTH

                <select
                  value={clipLength}
                  onChange={(event) =>
                    setClipLength(event.target.value)
                  }
                >
                  <option value="1">1 bar</option>
                  <option value="2">2 bars</option>
                  <option value="4">4 bars</option>
                  <option value="8">8 bars</option>
                </select>
              </label>

              <button
                className="pw-toolbar-button"
                onClick={addTrack}
              >
                <Plus size={15} />
                Add track
              </button>

              <button
                className="pw-toolbar-button primary"
                onClick={addEmptyClip}
              >
                <Plus size={15} />
                Add pattern
              </button>
            </div>
          </div>

          {message && (
            <div className="pw-message">
              <span>{message}</span>

              <button
                onClick={() => setMessage("")}
                aria-label="Dismiss message"
              >
                <X size={14} />
              </button>
            </div>
          )}

          <div className="pw-editor-layout">
            <div className="pw-arrangement-panel">
              <div className="pw-arrangement-topline">
                <div>
                  <span className="pw-live-dot" />
                  ARRANGEMENT
                </div>

                <span>
                  {BAR_COUNT} BARS · 4/4
                </span>
              </div>

              <div className="pw-arrangement-scroll">
                <div
                  className="pw-arrangement-board"
                  style={{
                    width: `${
                      TRACK_HEADER_WIDTH +
                      BAR_COUNT * BAR_WIDTH
                    }px`
                  }}
                >
                  <div className="pw-ruler-row">
                    <div className="pw-ruler-label">
                      TRACKS
                    </div>

                    <div className="pw-ruler-bars">
                      {Array.from(
                        { length: BAR_COUNT },
                        (_, index) => (
                          <div
                            className="pw-bar-number"
                            key={index}
                          >
                            {index + 1}
                          </div>
                        )
                      )}
                    </div>
                  </div>

                  {arrangement.tracks.map((track) => {
                    const trackClips = arrangement.clips.filter(
                      (clip) => clip.trackId === track.id
                    );

                    return (
                      <div
                        className={`pw-track-row ${
                          arrangement.selectedTrackId === track.id
                            ? "selected"
                            : ""
                        }`}
                        key={track.id}
                      >
                        <div
                          className="pw-track-controls"
                          onClick={() =>
                            setArrangement((current) => ({
                              ...current,
                              selectedTrackId: track.id
                            }))
                          }
                        >
                          <span
                            className="pw-track-color"
                            style={{
                              background: track.color
                            }}
                          />

                          <input
                            value={track.name}
                            onChange={(event) =>
                              updateTrack(track.id, {
                                name: event.target.value
                              })
                            }
                            aria-label="Track name"
                            maxLength={30}
                          />

                          <button
                            className="pw-track-delete"
                            onClick={(event) => {
                              event.stopPropagation();
                              deleteTrack(track.id);
                            }}
                            title="Delete track"
                            aria-label={`Delete ${track.name}`}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>

                        <div
                          className="pw-track-lane"
                          onClick={() =>
                            setArrangement((current) => ({
                              ...current,
                              selectedTrackId: track.id
                            }))
                          }
                          onDragOver={(event) =>
                            event.preventDefault()
                          }
                          onDrop={(event) =>
                            handleTrackDrop(event, track.id)
                          }
                        >
                          <div className="pw-lane-grid" />

                          {trackClips.map((clip) => (
                            <div
                              className={`pw-clip ${
                                selectedClipId === clip.id
                                  ? "selected"
                                  : ""
                              } ${
                                clip.assetId
                                  ? "audio-clip"
                                  : "pattern-clip"
                              }`}
                              key={clip.id}
                              draggable
                              onDragStart={(event) =>
                                handleClipDragStart(event, clip)
                              }
                              onClick={() => {
                                setSelectedClipId(clip.id);

                                setArrangement((current) => ({
                                  ...current,
                                  selectedTrackId: track.id
                                }));
                              }}
                              style={{
                                left: `${
                                  (clip.startBar - 1) *
                                    BAR_WIDTH +
                                  4
                                }px`,
                                width: `${
                                  clip.lengthBars * BAR_WIDTH -
                                  8
                                }px`,
                                borderLeftColor: track.color
                              }}
                              title={`${clip.name} · Bar ${clip.startBar}`}
                            >
                              <GripVertical size={12} />

                              <span>{clip.name}</span>

                              <div className="pw-clip-actions">
                                <button
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    previewClip(clip);
                                  }}
                                  title="Preview clip"
                                  aria-label="Preview clip"
                                >
                                  <Play size={11} />
                                </button>

                                <button
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    deleteClip(clip.id);
                                  }}
                                  title="Delete clip"
                                  aria-label="Delete clip"
                                >
                                  <X size={12} />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="pw-arrangement-footer">
                <span>
                  Drag sounds from the library onto a track.
                </span>

                <span>
                  Drag clips horizontally or between tracks to move them.
                </span>
              </div>
            </div>

            <aside className="pw-sound-browser">
              <div className="pw-sound-browser-heading">
                <div className="pw-sound-browser-icon">
                  <Library size={17} />
                </div>

                <div>
                  <strong>Sound Library</strong>
                  <span>
                    {assets.length} imported sounds
                  </span>
                </div>
              </div>

              <div className="pw-sound-search">
                <Search size={14} />

                <input
                  value={search}
                  onChange={(event) =>
                    setSearch(event.target.value)
                  }
                  placeholder="Search sounds..."
                />
              </div>

              <div className="pw-sound-list">
                {filteredAssets.length > 0 ? (
                  filteredAssets.map((asset) => (
                    <div
                      className="pw-sound-item"
                      key={asset.id}
                      draggable
                      onDragStart={(event) =>
                        handleAssetDragStart(event, asset)
                      }
                    >
                      <div className="pw-sound-drag">
                        <GripVertical size={14} />
                      </div>

                      <div className="pw-sound-file-icon">
                        <FileAudio size={15} />
                      </div>

                      <div className="pw-sound-info">
                        <strong title={asset.name}>
                          {asset.name}
                        </strong>

                        <span>
                          {asset.category} · {formatSize(asset.size)}
                        </span>
                      </div>

                      <button
                        className="pw-sound-preview"
                        onClick={() =>
                          void onPreviewAsset(asset)
                        }
                        title="Preview sound"
                        aria-label={`Preview ${asset.name}`}
                      >
                        <Play size={13} />
                      </button>
                    </div>
                  ))
                ) : (
                  <div className="pw-sound-empty">
                    <FileAudio size={23} />

                    <strong>
                      {search
                        ? "No sounds found"
                        : "Your library is empty"}
                    </strong>

                    <span>
                      Import audio files to start building your arrangement.
                    </span>
                  </div>
                )}
              </div>

              <button
                className="pw-import-button"
                onClick={onOpenLibrary}
              >
                <Plus size={15} />
                Import sounds
              </button>

              <div className="pw-library-note">
                Sounds are stored locally in this browser.
              </div>
            </aside>
          </div>
        </div>
      )}

      {view === "beat" && (
        <div className="pw-beat-view">
          <div className="pw-beat-heading">
            <div>
              <div className="eyebrow">
                PATTERN CREATION
              </div>

              <h2>Beat Lab</h2>

              <p>
                Create and test drum patterns with the existing Studio audio engine.
              </p>
            </div>

            <Headphones size={25} />
          </div>

          <AudioLab
            projectId={project.id}
            initialBpm={project.bpm}
            onBpmChange={onBpmChange}
          />
        </div>
      )}
    </section>
  );
}