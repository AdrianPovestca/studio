
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState
} from "react";

import type {
  DragEvent,
  PointerEvent as ReactPointerEvent
} from "react";

import {
  ArrowLeft,
  AudioWaveform,
  Check,
  Copy,
  FileAudio,
  GripVertical,
  Headphones,
  Library,
  Music2,
  Pause,
  Play,
  Plus,
  Search,
  SkipBack,
  SlidersHorizontal,
  Square,
  Volume2,
  Trash2,
  X,
  ZoomIn,
  ZoomOut
} from "lucide-react";

import {
  audioEngine,
  createInitialPattern
} from "../audio/AudioEngine";

import type {
  ArrangementAudioClip,
  ArrangementTrackSettings,
  DrumPattern
} from "../audio/AudioEngine";

import {
  readProjectAudioSession,
  readProjectMixerSettings,
  saveProjectMixerSettings
} from "../audio/ProjectSession";

import AudioLab from "./AudioLab";
import EditorDock from "./EditorDock";

import "./ProjectWorkspace.css";
import "./ProjectWorkspace.mixer.css";
import "./ProjectWorkspace.layout.css";
import "./ProjectWorkspace.timeline.css";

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
  muted: boolean;
  solo: boolean;
  volume: number;
  pan: number;
};

type ArrangementClip = {
  id: string;
  trackId: string;
  assetId: string | null;
  name: string;
  startBar: number;
  lengthBars: number;
  pattern?: DrumPattern;
};

type Arrangement = {
  tracks: Track[];
  clips: ArrangementClip[];
  selectedTrackId: string;
  timelineBars: number;
};

type PlaybackState = "stopped" | "playing" | "paused";

type SnapGrid =
  | "1/16"
  | "1/8"
  | "1/4"
  | "1/2"
  | "1 bar"
  | "Off";

type ActiveClipDrag = {
  pointerId: number;
  startX: number;
  startScrollLeft: number;
  originalStartBar: number;
  started: boolean;
};

type Props = {
  project: Project;
  assets: SoundAsset[];
  onBack: () => void;
  onPreviewAsset: (asset: SoundAsset) => Promise<void>;
  onOpenLibrary: () => void;
  onBpmChange: (projectId: string, bpm: number) => void;
};

type WaveformMap = Record<string, number[]>;

const DB_NAME = "studio-local-library";
const STORE_NAME = "audio-assets";

const INITIAL_TIMELINE_BARS = 64;
const BARS_PER_EXTENSION = 16;
const TIMELINE_END_PADDING = 4;

const TRACK_HEADER_WIDTH = 250;
const DEFAULT_BAR_WIDTH = 104;

const MIN_CLIP_LENGTH_BARS = 1 / 16;
const MIN_CLIP_WIDTH_PX = 24;

const ASSET_MIME = "application/x-studio-asset";

const SNAP_GRID_STEPS: Record<SnapGrid, number> = {
  "1/16": 1 / 16,
  "1/8": 1 / 8,
  "1/4": 1 / 4,
  "1/2": 1 / 2,
  "1 bar": 1,
  Off: 0
};

const TRACK_COLORS = [
  "#84999a",
  "#a18e7c",
  "#8b91a5",
  "#9a879e",
  "#819c91",
  "#a08b89",
  "#8b9baa",
  "#9b9a7f"
];

const LIBRARY_CATEGORIES = [
  "All",
  "Drums",
  "Bass",
  "Keys",
  "Synths",
  "Guitars",
  "Vocals",
  "Loops",
  "FX",
  "Unsorted"
];

// --------------------------------------------------
// HELPERS
// --------------------------------------------------

function createId(): string {
  return crypto.randomUUID();
}

function roundTimelineBars(requiredBars: number): number {
  const safeBars = Math.max(
    INITIAL_TIMELINE_BARS,
    Number.isFinite(requiredBars)
      ? Math.ceil(requiredBars)
      : INITIAL_TIMELINE_BARS
  );

  return (
    Math.ceil(safeBars / BARS_PER_EXTENSION) *
    BARS_PER_EXTENSION
  );
}

function getExpandedTimelineBars(
  currentBars: number,
  startBar: number,
  lengthBars: number
): number {
  const lastOccupiedBar =
    startBar + lengthBars - 1;

  const requiredBars =
    Math.ceil(
      lastOccupiedBar + TIMELINE_END_PADDING
    );

  return Math.max(
    currentBars,
    roundTimelineBars(requiredBars)
  );
}

function snapBarPosition(
  barPosition: number,
  gridStep: number
): number {
  if (!Number.isFinite(barPosition)) {
    return 1;
  }

  if (gridStep <= 0) {
    return Number(barPosition.toFixed(5));
  }

  const snapped =
    1 +
    Math.round((barPosition - 1) / gridStep) *
      gridStep;

  return Number(snapped.toFixed(5));
}

function clampBarPosition(
  barPosition: number,
  minimum = 1
): number {
  return Number(
    Math.max(minimum, barPosition).toFixed(5)
  );
}

function isDrumPattern(value: unknown): value is DrumPattern {
  if (!value || typeof value !== "object") {
    return false;
  }

  const pattern = value as Record<string, unknown>;

  const lanes: Array<keyof DrumPattern> = [
    "kick",
    "snare",
    "hat"
  ];

  return lanes.every((lane) => {
    const steps = pattern[lane];

    return (
      Array.isArray(steps) &&
      steps.length === 16 &&
      steps.every(
        (step) => typeof step === "boolean"
      )
    );
  });
}

function clonePattern(pattern: DrumPattern): DrumPattern {
  return {
    kick: [...pattern.kick],
    snare: [...pattern.snare],
    hat: [...pattern.hat]
  };
}

function createDefaultArrangement(): Arrangement {
  const tracks: Track[] = [
    {
      id: createId(),
      name: "Drums",
      color: TRACK_COLORS[0],
      muted: false,
      solo: false,
      volume: 85,
      pan: 0
    },
    {
      id: createId(),
      name: "Bass",
      color: TRACK_COLORS[1],
      muted: false,
      solo: false,
      volume: 85,
      pan: 0
    },
    {
      id: createId(),
      name: "Melody",
      color: TRACK_COLORS[2],
      muted: false,
      solo: false,
      volume: 85,
      pan: 0
    },
    {
      id: createId(),
      name: "Synth",
      color: TRACK_COLORS[3],
      muted: false,
      solo: false,
      volume: 85,
      pan: 0
    }
  ];

  return {
    tracks,
    clips: [],
    selectedTrackId: tracks[0].id,
    timelineBars: INITIAL_TIMELINE_BARS
  };
}

function readArrangement(projectId: string): Arrangement {
  const storageKey = `studio-arrangement-${projectId}`;

  try {
    const saved = localStorage.getItem(storageKey);

    if (saved) {
      const parsed = JSON.parse(saved) as Partial<Arrangement>;

      if (
        Array.isArray(parsed.tracks) &&
        Array.isArray(parsed.clips) &&
        parsed.tracks.length > 0
      ) {
        const tracks: Track[] = parsed.tracks.map(
          (track, index) => ({
            ...track,
            color:
              track.color ||
              TRACK_COLORS[index % TRACK_COLORS.length],
            muted: track.muted ?? false,
            solo: track.solo ?? false,
            volume:
              typeof track.volume === "number" &&
              Number.isFinite(track.volume)
                ? Math.max(
                    0,
                    Math.min(100, track.volume)
                  )
                : 85,
            pan:
              typeof track.pan === "number" &&
              Number.isFinite(track.pan)
                ? Math.max(
                    -100,
                    Math.min(100, track.pan)
                  )
                : 0
          })
        );

        const clips: ArrangementClip[] = parsed.clips
          .filter(
            (clip) =>
              tracks.some(
                (track) => track.id === clip.trackId
              ) &&
              Number.isFinite(clip.startBar) &&
              Number.isFinite(clip.lengthBars) &&
              clip.startBar >= 1 &&
              clip.lengthBars >= MIN_CLIP_LENGTH_BARS
          )
          .map((clip) => ({
            ...clip,
            pattern: isDrumPattern(clip.pattern)
              ? clonePattern(clip.pattern)
              : undefined
          }));

        const selectedExists = tracks.some(
          (track) => track.id === parsed.selectedTrackId
        );

        const lastClipEnd = clips.reduce(
          (maximum, clip) =>
            Math.max(
              maximum,
              clip.startBar + clip.lengthBars - 1
            ),
          INITIAL_TIMELINE_BARS
        );

        const savedTimelineBars =
          typeof parsed.timelineBars === "number" &&
          Number.isFinite(parsed.timelineBars)
            ? parsed.timelineBars
            : INITIAL_TIMELINE_BARS;

        const timelineBars = Math.max(
          roundTimelineBars(savedTimelineBars),
          roundTimelineBars(
            lastClipEnd + TIMELINE_END_PADDING
          )
        );

        return {
          tracks,
          clips,
          selectedTrackId: selectedExists
            ? parsed.selectedTrackId!
            : tracks[0].id,
          timelineBars
        };
      }
    }
  } catch (error) {
    console.error(
      "Could not load arrangement:",
      error
    );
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

function getStoredAudioBlob(id: string): Promise<Blob | null> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);

    request.onerror = () => {
      reject(
        request.error ||
          new Error("Could not open the audio library.")
      );
    };

    request.onsuccess = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.close();
        resolve(null);
        return;
      }

      const transaction = db.transaction(
        STORE_NAME,
        "readonly"
      );

      const getRequest = transaction
        .objectStore(STORE_NAME)
        .get(id);

      getRequest.onsuccess = () => {
        const result = getRequest.result as
          | { blob?: Blob }
          | undefined;

        db.close();
        resolve(result?.blob || null);
      };

      getRequest.onerror = () => {
        db.close();

        reject(
          getRequest.error ||
            new Error("Could not read the audio file.")
        );
      };
    };
  });
}

function getWaveformPeaks(
  audioBuffer: AudioBuffer,
  peakCount = 120
): number[] {
  if (audioBuffer.numberOfChannels === 0) {
    return [];
  }

  const channel = audioBuffer.getChannelData(0);

  const blockSize = Math.max(
    1,
    Math.floor(channel.length / peakCount)
  );

  const peaks: number[] = [];

  for (let i = 0; i < peakCount; i++) {
    const start = i * blockSize;
    const end = Math.min(
      channel.length,
      start + blockSize
    );

    let peak = 0;

    for (let j = start; j < end; j++) {
      peak = Math.max(
        peak,
        Math.abs(channel[j])
      );
    }

    peaks.push(peak);
  }

  return peaks;
}

// --------------------------------------------------
// WAVEFORM
// --------------------------------------------------

function Waveform({
  peaks
}: {
  peaks?: number[];
}) {
  if (!peaks || peaks.length === 0) {
    return (
      <div className="pw-waveform-placeholder">
        <AudioWaveform size={18} />
      </div>
    );
  }

  return (
    <svg
      className="pw-waveform"
      viewBox="0 0 120 36"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {peaks.map((peak, index) => {
        const height = Math.max(1.5, peak * 30);

        return (
          <line
            key={index}
            x1={(index / peaks.length) * 120}
            x2={(index / peaks.length) * 120}
            y1={(36 - height) / 2}
            y2={(36 + height) / 2}
            stroke="currentColor"
            strokeWidth="0.65"
          />
        );
      })}
    </svg>
  );
}

// --------------------------------------------------
// PROJECT WORKSPACE
// --------------------------------------------------

export default function ProjectWorkspace({
  project,
  assets,
  onBack,
  onPreviewAsset,
  onOpenLibrary,
  onBpmChange
}: Props) {
  // ------------------------------------------------
  // STATE
  // ------------------------------------------------

  const [view, setView] = useState<"arrange" | "beat">(
    "arrange"
  );

  const [arrangement, setArrangement] = useState<Arrangement>(
    () => readArrangement(project.id)
  );

  const [libraryOpen, setLibraryOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("All");

  const [barWidth, setBarWidth] = useState(
    DEFAULT_BAR_WIDTH
  );

  const [clipLength, setClipLength] = useState("1");

  const [snapGrid, setSnapGrid] = useState<SnapGrid>(
    "1/16"
  );

  const [selectedClipId, setSelectedClipId] = useState<
    string | null
  >(null);

  const [draggingClipId, setDraggingClipId] = useState<
    string | null
  >(null);

  const [playheadBar, setPlayheadBar] = useState(1);

  const [playbackState, setPlaybackState] =
    useState<PlaybackState>("stopped");

  const [bpm, setBpm] = useState(project.bpm);

  const [masterVolume, setMasterVolume] = useState(
    () => readProjectMixerSettings(project.id).masterVolume
  );

  const [message, setMessage] = useState("");
  const [saveStatus, setSaveStatus] = useState("Saved locally");

  const [waveforms, setWaveforms] = useState<WaveformMap>(
    {}
  );

  // ------------------------------------------------
  // REFS
  // ------------------------------------------------

  const timelineScrollRef = useRef<HTMLDivElement>(null);
  const playbackRequestRef = useRef(0);

  const waveformBufferIdsRef = useRef<Set<string>>(
    new Set()
  );

  const clipboardRef = useRef<ArrangementClip | null>(
    null
  );

  const bpmCallbackRef = useRef(onBpmChange);

  const clipDragCleanupRef = useRef<
    (() => void) | null
  >(null);

  // ------------------------------------------------
  // DERIVED DATA
  // ------------------------------------------------

  const snapGridStep = SNAP_GRID_STEPS[snapGrid];

  const waveformKey = useMemo(
    () =>
      Array.from(
        new Set(
          arrangement.clips
            .map((clip) => clip.assetId)
            .filter((id): id is string => Boolean(id))
        )
      ).join("|"),
    [arrangement.clips]
  );

  const filteredAssets = useMemo(() => {
    const query = search.trim().toLowerCase();

    return assets.filter((asset) => {
      const matchesCategory =
        category === "All" ||
        asset.category === category;

      const matchesSearch =
        !query ||
        asset.name.toLowerCase().includes(query) ||
        asset.category.toLowerCase().includes(query);

      return matchesCategory && matchesSearch;
    });
  }, [assets, category, search]);

  const selectedClip = arrangement.clips.find(
    (clip) => clip.id === selectedClipId
  );

  const trackSettings = useMemo<
    ArrangementTrackSettings[]
  >(
    () =>
      arrangement.tracks.map((track) => ({
        id: track.id,
        muted: track.muted,
        solo: track.solo,
        volume: track.volume,
        pan: track.pan
      })),
    [arrangement.tracks]
  );

  const playbackLabel =
    playbackState === "playing"
      ? "PLAYING"
      : playbackState === "paused"
        ? "PAUSED"
        : "STOPPED";

  // ------------------------------------------------
  // CALLBACKS
  // ------------------------------------------------

  const publishBpmChange = useCallback(
    (projectId: string, nextBpm: number) => {
      bpmCallbackRef.current(projectId, nextBpm);
    },
    []
  );

  useEffect(() => {
    bpmCallbackRef.current = onBpmChange;
  }, [onBpmChange]);

  // ------------------------------------------------
  // SAVE ARRANGEMENT
  // ------------------------------------------------

  useEffect(() => {
    const storageKey = `studio-arrangement-${project.id}`;

    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify(arrangement)
      );

      setSaveStatus("Saved locally");
    } catch (error) {
      console.error(
        "Could not save arrangement:",
        error
      );

      setSaveStatus("Save failed");
    }
  }, [arrangement, project.id]);

  // ------------------------------------------------
  // PROJECT TEMPO
  // ------------------------------------------------

  useEffect(() => {
    setBpm(project.bpm);
    audioEngine.setBpm(project.bpm);
  }, [project.id, project.bpm]);

  // ------------------------------------------------
  // PROJECT MASTER MIXER
  // ------------------------------------------------

  useEffect(() => {
    setMasterVolume(
      readProjectMixerSettings(project.id).masterVolume
    );
  }, [project.id]);

  useEffect(() => {
    audioEngine.setMasterVolume(masterVolume);
  }, [masterVolume]);

  function changeMasterVolume(value: number): void {
    if (!Number.isFinite(value)) {
      return;
    }

    const next = Math.max(
      0,
      Math.min(100, Math.round(value))
    );

    setMasterVolume(next);

    saveProjectMixerSettings(project.id, {
      masterVolume: next
    });
  }

  // ------------------------------------------------
  // LIVE TRACK MIXER
  // ------------------------------------------------

  useEffect(() => {
    audioEngine.setArrangementTrackSettings(
      trackSettings
    );
  }, [trackSettings]);

  // ------------------------------------------------
  // LOAD WAVEFORMS
  // ------------------------------------------------

  useEffect(() => {
    let cancelled = false;

    async function loadWaveforms(): Promise<void> {
      const ids = waveformKey
        ? waveformKey.split("|")
        : [];

      for (const assetId of ids) {
        if (
          waveformBufferIdsRef.current.has(assetId)
        ) {
          continue;
        }

        try {
          const blob = await getStoredAudioBlob(assetId);

          if (!blob || cancelled) {
            continue;
          }

          const decoder = new OfflineAudioContext(
            1,
            1,
            44100
          );

          const buffer = await decoder.decodeAudioData(
            await blob.arrayBuffer()
          );

          if (cancelled) {
            continue;
          }

          const peaks = getWaveformPeaks(buffer);

          waveformBufferIdsRef.current.add(assetId);

          setWaveforms((current) => ({
            ...current,
            [assetId]: peaks
          }));
        } catch (error) {
          console.error(
            "Waveform generation failed:",
            error
          );
        }
      }
    }

    void loadWaveforms();

    return () => {
      cancelled = true;
    };
  }, [waveformKey]);

  // ------------------------------------------------
  // STOP ARRANGEMENT
  // ------------------------------------------------

  function stopPlayback(): void {
    playbackRequestRef.current++;

    audioEngine.stopArrangement(true);

    setPlaybackState("stopped");
    setPlayheadBar(1);
  }

  // ------------------------------------------------
  // CLEANUP
  // ------------------------------------------------

  useEffect(() => {
    return () => {
      playbackRequestRef.current++;

      clipDragCleanupRef.current?.();
      clipDragCleanupRef.current = null;

      audioEngine.stopArrangement(true);
    };
  }, []);

  // ------------------------------------------------
  // PLAYHEAD SYNCHRONIZATION
  // ------------------------------------------------

  useEffect(() => {
    if (playbackState !== "playing") {
      return;
    }

    let frame = 0;
    let cancelled = false;

    const updatePlayhead = () => {
      if (cancelled) {
        return;
      }

      const state = audioEngine.getTransportState();

      if (state !== "started") {
        frame = requestAnimationFrame(updatePlayhead);
        return;
      }

      const position = audioEngine.getTransportPosition();

      const currentBar =
        1 +
        position.bar +
        position.beat / 4 +
        position.sixteenth / 16;

      setPlayheadBar(currentBar);

      frame = requestAnimationFrame(updatePlayhead);
    };

    frame = requestAnimationFrame(updatePlayhead);

    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [playbackState]);

  // ------------------------------------------------
  // START PLAYBACK
  // ------------------------------------------------

  async function startPlayback(): Promise<void> {
    const requestId = ++playbackRequestRef.current;

    setMessage("Preparing arrangement...");

    const playableClips = arrangement.clips.filter(
      (clip) =>
        Boolean(clip.assetId) ||
        isDrumPattern(clip.pattern)
    );

    if (playableClips.length === 0) {
      setMessage(
        "Add audio samples or create a Pattern clip before starting playback."
      );
      return;
    }

    try {
      await audioEngine.initialize();

      if (
        playbackRequestRef.current !== requestId
      ) {
        return;
      }

      const decodedClips: ArrangementAudioClip[] = [];

      for (const clip of playableClips) {
        if (
          playbackRequestRef.current !== requestId
        ) {
          return;
        }

        // PATTERN CLIP

        if (
          !clip.assetId &&
          isDrumPattern(clip.pattern)
        ) {
          decodedClips.push({
            id: clip.id,
            trackId: clip.trackId,
            startBar: clip.startBar,
            lengthBars: clip.lengthBars,
            pattern: clonePattern(clip.pattern)
          });

          continue;
        }

        // AUDIO CLIP

        if (!clip.assetId) {
          continue;
        }

        const blob = await getStoredAudioBlob(
          clip.assetId
        );

        if (!blob) {
          console.warn(
            `Audio file not found: ${clip.name}`
          );

          continue;
        }

        const buffer =
          await audioEngine.decodeArrangementAsset(
            clip.assetId,
            blob
          );

        decodedClips.push({
          id: clip.id,
          trackId: clip.trackId,
          startBar: clip.startBar,
          lengthBars: clip.lengthBars,
          buffer
        });
      }

      if (
        playbackRequestRef.current !== requestId
      ) {
        return;
      }

      if (decodedClips.length === 0) {
        setMessage(
          "No playable audio or pattern clips were found."
        );
        return;
      }

      await audioEngine.startArrangement(
        decodedClips,
        trackSettings,
        bpm,
        () => {
          if (
            playbackRequestRef.current === requestId
          ) {
            setPlaybackState("stopped");
            setPlayheadBar(1);
          }
        }
      );

      if (
        playbackRequestRef.current !== requestId
      ) {
        audioEngine.stopArrangement(true);
        return;
      }

      setPlaybackState("playing");
      setPlayheadBar(1);
      setMessage("");
    } catch (error) {
      console.error(
        "Arrangement playback failed:",
        error
      );

      audioEngine.stopArrangement(true);

      setPlaybackState("stopped");

      setMessage(
        error instanceof Error
          ? error.message
          : "Playback failed. Check your audio files and browser permissions."
      );
    }
  }

  // ------------------------------------------------
  // PLAY / PAUSE / RESUME
  // ------------------------------------------------

  async function togglePlayback(): Promise<void> {
    if (playbackState === "playing") {
      audioEngine.pauseTransport();
      setPlaybackState("paused");
      return;
    }

    if (playbackState === "paused") {
      try {
        await audioEngine.startTransport();
        setPlaybackState("playing");
        setMessage("");
      } catch (error) {
        console.error(
          "Could not resume playback:",
          error
        );

        setMessage(
          "Could not resume arrangement playback."
        );
      }

      return;
    }

    await startPlayback();
  }

  // ------------------------------------------------
  // TEMPO
  // ------------------------------------------------

  function changeTempo(value: number): void {
    if (!Number.isFinite(value)) {
      return;
    }

    const next = Math.max(
      40,
      Math.min(240, Math.round(value))
    );

    if (playbackState !== "stopped") {
      stopPlayback();
    }

    setBpm(next);
    audioEngine.setBpm(next);

    publishBpmChange(project.id, next);
  }

  // ------------------------------------------------
  // TIMELINE EXTENSION
  // ------------------------------------------------

  function extendTimeline(): void {
    setArrangement((current) => ({
      ...current,
      timelineBars:
        current.timelineBars + BARS_PER_EXTENSION
    }));

    setMessage(
      `${BARS_PER_EXTENSION} bars added to the Arrangement.`
    );

    requestAnimationFrame(() => {
      const scroll = timelineScrollRef.current;

      if (scroll) {
        scroll.scrollTo({
          left: scroll.scrollWidth,
          behavior: "smooth"
        });
      }
    });
  }

  // ------------------------------------------------
  // TRACK SELECTION
  // ------------------------------------------------

  function selectTrack(trackId: string): void {
    setArrangement((current) => ({
      ...current,
      selectedTrackId: trackId
    }));
  }

  // ------------------------------------------------
  // UPDATE TRACK
  // ------------------------------------------------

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

  // ------------------------------------------------
  // ADD TRACK
  // ------------------------------------------------

  function addTrack(): void {
    const index = arrangement.tracks.length;

    const track: Track = {
      id: createId(),
      name: `Audio ${index + 1}`,
      color: TRACK_COLORS[index % TRACK_COLORS.length],
      muted: false,
      solo: false,
      volume: 85,
      pan: 0
    };

    setArrangement((current) => ({
      ...current,
      tracks: [...current.tracks, track],
      selectedTrackId: track.id
    }));

    setMessage(`${track.name} added.`);

    requestAnimationFrame(() => {
      const scroll = timelineScrollRef.current;

      if (scroll) {
        scroll.scrollTop = scroll.scrollHeight;
      }
    });
  }

  // ------------------------------------------------
  // DELETE TRACK
  // ------------------------------------------------

  function deleteTrack(trackId: string): void {
    if (arrangement.tracks.length <= 1) {
      setMessage(
        "A project must have at least one track."
      );
      return;
    }

    const track = arrangement.tracks.find(
      (item) => item.id === trackId
    );

    if (!track) {
      return;
    }

    if (
      !window.confirm(
        `Delete "${track.name}" and its clips?`
      )
    ) {
      return;
    }

    if (playbackState !== "stopped") {
      stopPlayback();
    }

    setArrangement((current) => {
      const tracks = current.tracks.filter(
        (item) => item.id !== trackId
      );

      return {
        ...current,
        tracks,
        clips: current.clips.filter(
          (clip) => clip.trackId !== trackId
        ),
        selectedTrackId:
          current.selectedTrackId === trackId
            ? tracks[0].id
            : current.selectedTrackId
      };
    });

    setSelectedClipId(null);
    setMessage("Track deleted.");
  }

  // ------------------------------------------------
  // ADD PATTERN CLIP
  // ------------------------------------------------

  function addEmptyClip(): void {
    const track = arrangement.tracks.find(
      (item) =>
        item.id === arrangement.selectedTrackId
    );

    if (!track) {
      setMessage("Select a track first.");
      return;
    }

    const length = Number(clipLength);

    const snappedPlayhead = snapBarPosition(
      playheadBar,
      snapGridStep
    );

    const startBar = clampBarPosition(
      snappedPlayhead
    );

    const session = readProjectAudioSession(
      project.id,
      bpm,
      createInitialPattern()
    );

    const pattern = clonePattern(session.pattern);

    const clip: ArrangementClip = {
      id: createId(),
      trackId: track.id,
      assetId: null,
      name: "Drum Pattern",
      startBar,
      lengthBars: length,
      pattern
    };

    if (playbackState !== "stopped") {
      stopPlayback();
    }

    setArrangement((current) => ({
      ...current,
      clips: [...current.clips, clip],
      timelineBars: getExpandedTimelineBars(
        current.timelineBars,
        clip.startBar,
        clip.lengthBars
      )
    }));

    setSelectedClipId(clip.id);

    setMessage(
      "Beat Lab pattern added. The pattern is saved inside this Arrangement clip."
    );
  }

  // ------------------------------------------------
  // ADD AUDIO ASSET TO TRACK
  // ------------------------------------------------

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
      startBar: clampBarPosition(startBar),
      lengthBars: 1
    };

    if (playbackState !== "stopped") {
      stopPlayback();
    }

    setArrangement((current) => ({
      ...current,
      clips: [...current.clips, clip],
      selectedTrackId: trackId,
      timelineBars: getExpandedTimelineBars(
        current.timelineBars,
        clip.startBar,
        clip.lengthBars
      )
    }));

    setSelectedClipId(clip.id);

    setMessage(
      `${asset.name} added to the arrangement.`
    );
  }

  // ------------------------------------------------
  // DELETE CLIP
  // ------------------------------------------------

  function deleteClip(clipId: string): void {
    if (playbackState !== "stopped") {
      stopPlayback();
    }

    setArrangement((current) => ({
      ...current,
      clips: current.clips.filter(
        (clip) => clip.id !== clipId
      )
    }));

    setSelectedClipId(null);
    setMessage("Clip deleted.");
  }

  // ------------------------------------------------
  // DUPLICATE CLIP
  // ------------------------------------------------

  function duplicateClip(clipId: string): void {
    const clip = arrangement.clips.find(
      (item) => item.id === clipId
    );

    if (!clip) {
      return;
    }

    if (playbackState !== "stopped") {
      stopPlayback();
    }

    const nextBar = Number(
      (clip.startBar + clip.lengthBars).toFixed(5)
    );

    const duplicate: ArrangementClip = {
      ...clip,
      id: createId(),
      startBar: nextBar,
      pattern: clip.pattern
        ? clonePattern(clip.pattern)
        : undefined
    };

    setArrangement((current) => ({
      ...current,
      clips: [...current.clips, duplicate],
      timelineBars: getExpandedTimelineBars(
        current.timelineBars,
        duplicate.startBar,
        duplicate.lengthBars
      )
    }));

    setSelectedClipId(duplicate.id);
    setMessage("Clip duplicated.");
  }

  // ------------------------------------------------
  // RESIZE CLIP
  // ------------------------------------------------

  function handleResizeStart(
    event: ReactPointerEvent<HTMLDivElement>,
    clip: ArrangementClip
  ): void {
    event.preventDefault();
    event.stopPropagation();

    if (playbackState !== "stopped") {
      stopPlayback();
    }

    const pointerId = event.pointerId;
    const startX = event.clientX;
    const originalEndBar =
      clip.startBar + clip.lengthBars;

    const minimumLength = Math.max(
      MIN_CLIP_LENGTH_BARS,
      (MIN_CLIP_WIDTH_PX + 8) / barWidth
    );

    function onMove(moveEvent: PointerEvent): void {
      if (moveEvent.pointerId !== pointerId) {
        return;
      }

      const deltaBars =
        (moveEvent.clientX - startX) / barWidth;

      const rawEndBar =
        originalEndBar + deltaBars;

      const snappedEndBar = snapBarPosition(
        rawEndBar,
        snapGridStep
      );

      const nextLength = Number(
        Math.max(
          minimumLength,
          snappedEndBar - clip.startBar
        ).toFixed(5)
      );

      setArrangement((current) => ({
        ...current,
        clips: current.clips.map((item) =>
          item.id === clip.id
            ? {
                ...item,
                lengthBars: nextLength
              }
            : item
        ),
        timelineBars: getExpandedTimelineBars(
          current.timelineBars,
          clip.startBar,
          nextLength
        )
      }));
    }

    function cleanup(): void {
      window.removeEventListener(
        "pointermove",
        onMove
      );

      window.removeEventListener(
        "pointerup",
        onUp
      );

      window.removeEventListener(
        "pointercancel",
        onUp
      );
    }

    function onUp(upEvent: PointerEvent): void {
      if (upEvent.pointerId !== pointerId) {
        return;
      }

      cleanup();
      setMessage("Clip length updated.");
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  // ------------------------------------------------
  // MOVE CLIP WITH POINTER EVENTS
  // ------------------------------------------------

  function handleClipPointerDown(
    event: ReactPointerEvent<HTMLDivElement>,
    clip: ArrangementClip
  ): void {
    const target = event.target as HTMLElement;

    if (
      event.button !== 0 ||
      target.closest(
        "button, .pw-clip-actions, .pw-clip-resize"
      )
    ) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    clipDragCleanupRef.current?.();

    const scrollAtStart =
      timelineScrollRef.current?.scrollLeft ?? 0;

    const drag: ActiveClipDrag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startScrollLeft: scrollAtStart,
      originalStartBar: clip.startBar,
      started: false
    };

    setSelectedClipId(clip.id);

    setArrangement((current) => ({
      ...current,
      selectedTrackId: clip.trackId
    }));

    function cleanup(): void {
      window.removeEventListener(
        "pointermove",
        onMove
      );

      window.removeEventListener(
        "pointerup",
        onUp
      );

      window.removeEventListener(
        "pointercancel",
        onUp
      );

      if (
        clipDragCleanupRef.current === cleanup
      ) {
        clipDragCleanupRef.current = null;
      }
    }

    function onMove(moveEvent: PointerEvent): void {
      if (moveEvent.pointerId !== drag.pointerId) {
        return;
      }

      const scroll = timelineScrollRef.current;

      if (!scroll) {
        return;
      }

      const scrollRect = scroll.getBoundingClientRect();

      // HORIZONTAL AUTO-SCROLL

      const rightEdgeDistance =
        scrollRect.right - moveEvent.clientX;

      const leftEdgeDistance =
        moveEvent.clientX - scrollRect.left;

      if (
        rightEdgeDistance < 58 &&
        scroll.scrollLeft + scroll.clientWidth <
          scroll.scrollWidth - 2
      ) {
        const scrollSpeed = Math.max(
          5,
          (58 - rightEdgeDistance) * 0.28
        );

        scroll.scrollLeft += scrollSpeed;
      } else if (
        leftEdgeDistance < 58 &&
        scroll.scrollLeft > 0
      ) {
        const scrollSpeed = Math.max(
          5,
          (58 - leftEdgeDistance) * 0.28
        );

        scroll.scrollLeft -= scrollSpeed;
      }

      const totalDeltaX =
        moveEvent.clientX -
        drag.startX +
        scroll.scrollLeft -
        drag.startScrollLeft;

      if (
        !drag.started &&
        Math.abs(totalDeltaX) < 4 &&
        Math.abs(moveEvent.clientY - event.clientY) < 4
      ) {
        return;
      }

      if (!drag.started) {
        drag.started = true;

        setDraggingClipId(clip.id);

        if (playbackState !== "stopped") {
          stopPlayback();
        }
      }

      const rawStartBar =
        drag.originalStartBar +
        totalDeltaX / barWidth;

      const snappedStartBar = snapBarPosition(
        rawStartBar,
        snapGridStep
      );

      const nextStartBar = clampBarPosition(
        snappedStartBar
      );

      const pointedElement = document.elementFromPoint(
        moveEvent.clientX,
        moveEvent.clientY
      );

      const targetLane =
        pointedElement instanceof Element
          ? pointedElement.closest<HTMLElement>(
              ".pw-track-lane"
            )
          : null;

      const hoveredTrackId =
        targetLane?.dataset.trackId;

      setArrangement((current) => {
        const currentClip = current.clips.find(
          (item) => item.id === clip.id
        );

        if (!currentClip) {
          return current;
        }

        const nextTrackId =
          hoveredTrackId &&
          current.tracks.some(
            (track) => track.id === hoveredTrackId
          )
            ? hoveredTrackId
            : currentClip.trackId;

        const nextTimelineBars =
          getExpandedTimelineBars(
            current.timelineBars,
            nextStartBar,
            currentClip.lengthBars
          );

        const unchanged =
          Math.abs(
            currentClip.startBar - nextStartBar
          ) < 0.00001 &&
          currentClip.trackId === nextTrackId &&
          current.selectedTrackId === nextTrackId &&
          current.timelineBars === nextTimelineBars;

        if (unchanged) {
          return current;
        }

        return {
          ...current,
          selectedTrackId: nextTrackId,
          timelineBars: nextTimelineBars,
          clips: current.clips.map((item) =>
            item.id === clip.id
              ? {
                  ...item,
                  startBar: nextStartBar,
                  trackId: nextTrackId
                }
              : item
          )
        };
      });
    }

    function onUp(upEvent: PointerEvent): void {
      if (upEvent.pointerId !== drag.pointerId) {
        return;
      }

      cleanup();
      setDraggingClipId(null);

      if (drag.started) {
        setMessage("Clip moved.");
      }
    }

    clipDragCleanupRef.current = cleanup;

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  // ------------------------------------------------
  // TIMELINE DROP POSITION
  // ------------------------------------------------

  function getBarFromDrop(
    event: DragEvent<HTMLDivElement>
  ): number {
    const rectangle =
      event.currentTarget.getBoundingClientRect();

    const position =
      event.clientX - rectangle.left;

    const rawBar =
      1 + position / barWidth;

    const snappedBar = snapBarPosition(
      rawBar,
      snapGridStep
    );

    return clampBarPosition(snappedBar);
  }

  // ------------------------------------------------
  // DRAG AUDIO ASSET FROM LIBRARY
  // ------------------------------------------------

  function handleAssetDragStart(
    event: DragEvent<HTMLDivElement>,
    asset: SoundAsset
  ): void {
    event.dataTransfer.setData(
      ASSET_MIME,
      asset.id
    );

    event.dataTransfer.setData(
      "text/plain",
      asset.id
    );

    event.dataTransfer.effectAllowed = "copy";
  }

  // ------------------------------------------------
  // DROP AUDIO ASSET ON TRACK
  // ------------------------------------------------

  function handleTrackDrop(
    event: DragEvent<HTMLDivElement>,
    trackId: string
  ): void {
    event.preventDefault();

    const assetId =
      event.dataTransfer.getData(ASSET_MIME) ||
      event.dataTransfer.getData("text/plain");

    if (!assetId) {
      return;
    }

    const asset = assets.find(
      (item) => item.id === assetId
    );

    if (!asset) {
      return;
    }

    const startBar = getBarFromDrop(event);

    addAssetToTrack(
      asset,
      trackId,
      startBar
    );
  }

  // ------------------------------------------------
  // CLIP PREVIEW
  // ------------------------------------------------

  function previewClip(clip: ArrangementClip): void {
    if (!clip.assetId) {
      setMessage(
        "Pattern clips play through Arrangement. Use Beat Lab to edit the source pattern and add a new clip."
      );

      return;
    }

    const asset = assets.find(
      (item) => item.id === clip.assetId
    );

    if (asset) {
      void onPreviewAsset(asset);
    }
  }

  // ------------------------------------------------
  // VIEW SWITCHING
  // ------------------------------------------------

  function openBeatLab(): void {
    if (playbackState !== "stopped") {
      stopPlayback();
    }

    setView("beat");
  }

  // ------------------------------------------------
  // KEYBOARD SHORTCUTS
  // ------------------------------------------------

  useEffect(() => {
    function handleKeyboard(event: KeyboardEvent): void {
      const target = event.target as HTMLElement | null;

      const isEditing =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable;

      if (isEditing || view !== "arrange") {
        return;
      }

      const command =
        event.metaKey || event.ctrlKey;

      if (
        command &&
        event.key.toLowerCase() === "c"
      ) {
        const clip = arrangement.clips.find(
          (item) => item.id === selectedClipId
        );

        if (clip) {
          clipboardRef.current = {
            ...clip,
            pattern: clip.pattern
              ? clonePattern(clip.pattern)
              : undefined
          };

          setMessage("Clip copied.");
          event.preventDefault();
        }
      }

      if (
        command &&
        event.key.toLowerCase() === "v"
      ) {
        const copied = clipboardRef.current;

        if (copied) {
          const duplicate: ArrangementClip = {
            ...copied,
            id: createId(),
            trackId: arrangement.selectedTrackId,
            startBar: Number(
              (
                copied.startBar +
                copied.lengthBars
              ).toFixed(5)
            ),
            pattern: copied.pattern
              ? clonePattern(copied.pattern)
              : undefined
          };

          if (playbackState !== "stopped") {
            stopPlayback();
          }

          setArrangement((current) => ({
            ...current,
            clips: [...current.clips, duplicate],
            timelineBars: getExpandedTimelineBars(
              current.timelineBars,
              duplicate.startBar,
              duplicate.lengthBars
            )
          }));

          setSelectedClipId(duplicate.id);
          event.preventDefault();
        }
      }

      if (
        command &&
        event.key.toLowerCase() === "d" &&
        selectedClipId
      ) {
        duplicateClip(selectedClipId);
        event.preventDefault();
      }

      if (
        (event.key === "Delete" ||
          event.key === "Backspace") &&
        selectedClipId
      ) {
        deleteClip(selectedClipId);
        event.preventDefault();
      }

      if (event.key === " ") {
        event.preventDefault();
        void togglePlayback();
      }
    }

    window.addEventListener(
      "keydown",
      handleKeyboard
    );

    return () => {
      window.removeEventListener(
        "keydown",
        handleKeyboard
      );
    };
  }, [
    arrangement,
    selectedClipId,
    view,
    playbackState
  ]);

  // ------------------------------------------------
  // RENDER
  // ------------------------------------------------

  return (
    <section className="project-workspace">

      {/* TOP BAR */}

      <header className="pw-topbar">
        <div className="pw-brand-area">
          <button
            className="pw-back-button"
            onClick={onBack}
            title="Back to projects"
            aria-label="Back to projects"
          >
            <ArrowLeft size={16} />
          </button>

          <div className="pw-brand-mark">
            <AudioWaveform size={19} />
          </div>

          <div className="pw-brand-name">
            <strong>STUDIO</strong>
            <span>PRODUCTION WORKSPACE</span>
          </div>

          <div className="pw-topbar-divider" />

          <div className="pw-project-name">
            <strong>{project.name}</strong>
            <span>
              {project.genre} · {project.key}
            </span>
          </div>
        </div>

        <div className="pw-save-status">
          <Check size={13} />
          {saveStatus}
        </div>
      </header>

      {/* TRANSPORT */}

      <section className="pw-transport">
        <div className="pw-transport-controls">
          <button
            className="pw-transport-button"
            onClick={stopPlayback}
            title="Return to start"
            aria-label="Return to start"
          >
            <SkipBack size={17} />
          </button>

          <button
            className={`pw-play-button ${
              playbackState === "playing" ? "playing" : ""
            }`}
            onClick={() => void togglePlayback()}
            title={
              playbackState === "playing"
                ? "Pause arrangement"
                : playbackState === "paused"
                  ? "Resume arrangement"
                  : "Play arrangement"
            }
            aria-label={
              playbackState === "playing"
                ? "Pause arrangement"
                : playbackState === "paused"
                  ? "Resume arrangement"
                  : "Play arrangement"
            }
          >
            {playbackState === "playing" ? (
              <Pause size={18} fill="currentColor" />
            ) : (
              <Play size={18} fill="currentColor" />
            )}
          </button>

          <button
            className="pw-transport-button"
            onClick={stopPlayback}
            title="Stop"
            aria-label="Stop"
          >
            <Square size={15} fill="currentColor" />
          </button>
        </div>

        <div className="pw-transport-divider" />

        <div className="pw-tempo-control">
          <span>TEMPO</span>

          <input
            type="number"
            min="40"
            max="240"
            value={bpm}
            onChange={(event) =>
              changeTempo(Number(event.target.value))
            }
            aria-label="Project tempo"
          />

          <small>BPM</small>
        </div>

        <div className="pw-transport-divider" />

        <div className="pw-time-signature">
          <span>TIME</span>
          <strong>4/4</strong>
        </div>

        <div className="pw-transport-divider" />

        <div className="pw-key-display">
          <span>KEY</span>
          <strong>{project.key}</strong>
        </div>

        <div className="pw-transport-spacer" />

        <div className="pw-master-control">
          <span>MASTER</span>
          <Volume2 size={13} />

          <input
            type="range"
            min="0"
            max="100"
            value={masterVolume}
            onChange={(event) =>
              changeMasterVolume(Number(event.target.value))
            }
            aria-label="Master volume"
            title={`Master volume ${masterVolume}%`}
          />

          <strong>{masterVolume}%</strong>
        </div>

        <div className="pw-position-display">
          <span>POSITION</span>

          <strong>
            BAR{" "}
            {String(
              Math.max(
                1,
                Math.floor(playheadBar)
              )
            ).padStart(2, "0")}
          </strong>
        </div>

        <div
          className={`pw-playback-indicator ${
            playbackState !== "stopped" ? "active" : ""
          }`}
        >
          <span />
          {playbackLabel}
        </div>
      </section>

      {/* WORKSPACE TOOLBAR */}

      <div className="pw-workspace-toolbar">
        <nav className="pw-tabs">
          <button
            className={
              view === "arrange" ? "active" : ""
            }
            onClick={() => setView("arrange")}
          >
            <AudioWaveform size={16} />
            Arrangement
          </button>

          <button
            className={
              view === "beat" ? "active" : ""
            }
            onClick={openBeatLab}
          >
            <Music2 size={16} />
            Beat Lab
          </button>
        </nav>

        {view === "arrange" && (
          <div className="pw-toolbar-actions">
            <button
              className="pw-action-button"
              onClick={addTrack}
            >
              <Plus size={15} />
              Add track
            </button>

            <label className="pw-length-control">
              <span>LENGTH</span>

              <select
                value={clipLength}
                onChange={(event) =>
                  setClipLength(event.target.value)
                }
                aria-label="Pattern clip length"
              >
                <option value="1">1 bar</option>
                <option value="2">2 bars</option>
                <option value="4">4 bars</option>
                <option value="8">8 bars</option>
              </select>
            </label>

            <label className="pw-length-control">
              <span>GRID</span>

              <select
                value={snapGrid}
                onChange={(event) =>
                  setSnapGrid(event.target.value as SnapGrid)
                }
                aria-label="Timeline snap grid"
                title="Choose how clips snap when moving or resizing"
              >
                <option value="1/16">1/16</option>
                <option value="1/8">1/8</option>
                <option value="1/4">1/4</option>
                <option value="1/2">1/2</option>
                <option value="1 bar">1 bar</option>
                <option value="Off">Off</option>
              </select>
            </label>

            <button
              className="pw-action-button primary"
              onClick={addEmptyClip}
              title="Add the saved Beat Lab pattern to the selected track"
            >
              <Plus size={15} />
              Pattern
            </button>

            <button
              className="pw-action-button"
              onClick={extendTimeline}
              title={`Add ${BARS_PER_EXTENSION} more bars`}
            >
              <Plus size={14} />
              {BARS_PER_EXTENSION} Bars
            </button>

            <div className="pw-toolbar-divider" />

            <button
              className="pw-icon-action"
              onClick={() =>
                setBarWidth((current) =>
                  Math.max(56, current - 12)
                )
              }
              title="Zoom out"
              aria-label="Zoom out"
            >
              <ZoomOut size={16} />
            </button>

            <span className="pw-zoom-value">
              {Math.round(
                (barWidth / DEFAULT_BAR_WIDTH) * 100
              )}
              %
            </span>

            <button
              className="pw-icon-action"
              onClick={() =>
                setBarWidth((current) =>
                  Math.min(160, current + 12)
                )
              }
              title="Zoom in"
              aria-label="Zoom in"
            >
              <ZoomIn size={16} />
            </button>

            <div className="pw-toolbar-divider" />

            <button
              className="pw-icon-action"
              disabled={!selectedClip}
              onClick={() => {
                if (selectedClipId) {
                  duplicateClip(selectedClipId);
                }
              }}
              title="Duplicate clip"
              aria-label="Duplicate clip"
            >
              <Copy size={16} />
            </button>

            <button
              className="pw-icon-action danger"
              disabled={!selectedClip}
              onClick={() => {
                if (selectedClipId) {
                  deleteClip(selectedClipId);
                }
              }}
              title="Delete selected clip"
              aria-label="Delete selected clip"
            >
              <Trash2 size={16} />
            </button>
          </div>
        )}
      </div>

      {/* ARRANGEMENT EDITOR */}

      {view === "arrange" && (
        <>
          <div
            className={`pw-main-layout ${
              libraryOpen
                ? "library-open"
                : "library-closed"
            }`}
          >
            <main className="pw-arrangement-panel">

              <div className="pw-arrangement-heading">
                <div>
                  <span className="pw-section-label">
                    ARRANGEMENT
                  </span>

                  <strong>
                    {arrangement.tracks.length} tracks
                    <span className="pw-heading-separator">
                      /
                    </span>
                    {arrangement.clips.length} clips
                  </strong>
                </div>

                <div className="pw-arrangement-heading-right">
                  <span>
                    {arrangement.timelineBars} BARS
                  </span>
                  <span>4/4 TIME</span>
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

              <div
                className="pw-timeline-scroll"
                ref={timelineScrollRef}
              >
                <div
                  className="pw-timeline-board"
                  style={{
                    width: `${
                      TRACK_HEADER_WIDTH +
                      arrangement.timelineBars * barWidth
                    }px`
                  }}
                >

                  {/* BAR RULER */}

                  <div
                    className="pw-ruler-row"
                    style={{
                      gridTemplateColumns: `${TRACK_HEADER_WIDTH}px ${
                        arrangement.timelineBars * barWidth
                      }px`
                    }}
                  >
                    <div className="pw-ruler-label">
                      <SlidersHorizontal size={13} />
                      TRACK / MIXER
                    </div>

                    <div
                      className="pw-ruler-bars"
                      style={{
                        gridTemplateColumns: `repeat(${arrangement.timelineBars}, ${barWidth}px)`
                      }}
                    >
                      {Array.from(
                        { length: arrangement.timelineBars },
                        (_, index) => (
                          <div
                            className={`pw-bar-number ${
                              index % 4 === 0 ? "major" : ""
                            }`}
                            key={index}
                          >
                            {index + 1}
                          </div>
                        )
                      )}
                    </div>
                  </div>

                  {/* TRACK ROWS */}

                  {arrangement.tracks.map((track) => {
                    const trackClips =
                      arrangement.clips.filter(
                        (clip) =>
                          clip.trackId === track.id
                      );

                    return (
                      <div
                        className={`pw-track-row ${
                          arrangement.selectedTrackId === track.id
                            ? "selected"
                            : ""
                        }`}
                        key={track.id}
                        style={{
                          gridTemplateColumns: `${TRACK_HEADER_WIDTH}px ${
                            arrangement.timelineBars * barWidth
                          }px`
                        }}
                      >

                        {/* TRACK MIXER */}

                        <div
                          className="pw-track-controls"
                          onClick={() =>
                            selectTrack(track.id)
                          }
                        >
                          <div
                            className="pw-track-color"
                            style={{
                              background: track.color
                            }}
                          />

                          <div className="pw-track-control-content">
                            <input
                              value={track.name}
                              onChange={(event) =>
                                updateTrack(track.id, {
                                  name: event.target.value
                                })
                              }
                              onClick={(event) =>
                                event.stopPropagation()
                              }
                              maxLength={30}
                              aria-label="Track name"
                            />

                            <div className="pw-track-mixer">
                              <button
                                className={`pw-mixer-button ${
                                  track.muted ? "active" : ""
                                }`}
                                onClick={(event) => {
                                  event.stopPropagation();

                                  updateTrack(track.id, {
                                    muted: !track.muted
                                  });
                                }}
                                title="Mute track"
                              >
                                M
                              </button>

                              <button
                                className={`pw-mixer-button ${
                                  track.solo
                                    ? "solo-active"
                                    : ""
                                }`}
                                onClick={(event) => {
                                  event.stopPropagation();

                                  updateTrack(track.id, {
                                    solo: !track.solo
                                  });
                                }}
                                title="Solo track"
                              >
                                S
                              </button>

                              <Volume2 size={12} />

                              <input
                                className="pw-track-volume"
                                type="range"
                                min="0"
                                max="100"
                                value={track.volume}
                                onChange={(event) =>
                                  updateTrack(track.id, {
                                    volume: Number(
                                      event.target.value
                                    )
                                  })
                                }
                                onClick={(event) =>
                                  event.stopPropagation()
                                }
                                aria-label={`${track.name} volume`}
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
                                <Trash2 size={13} />
                              </button>
                            </div>

                            <div className="pw-track-pan-row">
                              <span>PAN</span>

                              <input
                                type="range"
                                min="-100"
                                max="100"
                                step="1"
                                value={track.pan}
                                onChange={(event) =>
                                  updateTrack(track.id, {
                                    pan: Number(event.target.value)
                                  })
                                }
                                onClick={(event) =>
                                  event.stopPropagation()
                                }
                                aria-label={`${track.name} pan`}
                                title={`${track.name} pan: ${track.pan}`}
                              />

                              <strong>
                                {track.pan === 0
                                  ? "C"
                                  : track.pan < 0
                                    ? `${Math.abs(track.pan)}L`
                                    : `${track.pan}R`}
                              </strong>
                            </div>
                          </div>
                        </div>

                        {/* TIMELINE LANE */}

                        <div
                          className="pw-track-lane"
                          data-track-id={track.id}
                          style={{
                            width: `${
                              arrangement.timelineBars * barWidth
                            }px`,
                            backgroundImage: `repeating-linear-gradient(to right, transparent 0, transparent ${
                              Math.max(1, barWidth / 16 - 1)
                            }px, rgba(143, 159, 163, .07) ${
                              Math.max(1, barWidth / 16 - 1)
                            }px, rgba(143, 159, 163, .07) ${
                              barWidth / 16
                            }px), repeating-linear-gradient(to right, transparent 0, transparent ${
                              barWidth - 1
                            }px, #303a3d ${
                              barWidth - 1
                            }px, #303a3d ${barWidth}px)`
                          }}
                          onClick={() =>
                            selectTrack(track.id)
                          }
                          onDragOver={(event) => {
                            event.preventDefault();
                            event.dataTransfer.dropEffect = "copy";
                          }}
                          onDrop={(event) =>
                            handleTrackDrop(
                              event,
                              track.id
                            )
                          }
                        >
                          <div
                            className="pw-lane-grid"
                            style={{
                              width: `${
                                arrangement.timelineBars * barWidth
                              }px`,
                              backgroundImage: `repeating-linear-gradient(to right, transparent 0, transparent ${
                                barWidth * 4 - 1
                              }px, rgba(143, 159, 163, .24) ${
                                barWidth * 4 - 1
                              }px, rgba(143, 159, 163, .24) ${
                                barWidth * 4
                              }px)`
                            }}
                          />

                          {/* CLIPS */}

                          {trackClips.map((clip) => {
                            const clipWidth = Math.max(
                              MIN_CLIP_WIDTH_PX,
                              clip.lengthBars * barWidth - 8
                            );

                            const compact =
                              clipWidth < 96;

                            return (
                              <div
                                className={`pw-clip ${
                                  selectedClipId === clip.id
                                    ? "selected"
                                    : ""
                                } ${
                                  clip.assetId
                                    ? "audio-clip"
                                    : "pattern-clip"
                                } ${
                                  compact ? "compact" : ""
                                } ${
                                  draggingClipId === clip.id
                                    ? "dragging"
                                    : ""
                                }`}
                                key={clip.id}
                                onPointerDown={(event) =>
                                  handleClipPointerDown(
                                    event,
                                    clip
                                  )
                                }
                                onClick={(event) => {
                                  event.stopPropagation();
                                  setSelectedClipId(clip.id);
                                  selectTrack(track.id);
                                }}
                                style={{
                                  left: `${
                                    (clip.startBar - 1) *
                                      barWidth +
                                    4
                                  }px`,
                                  width: `${clipWidth}px`,
                                  minWidth: `${MIN_CLIP_WIDTH_PX}px`,
                                  borderLeftColor: track.color,
                                  zIndex:
                                    draggingClipId === clip.id
                                      ? 20
                                      : 2
                                }}
                                title={`${clip.name} · Bar ${clip.startBar.toFixed(3)}`}
                              >
                                <div className="pw-clip-title">
                                  <GripVertical size={12} />
                                  <span>{clip.name}</span>
                                </div>

                                {clip.assetId ? (
                                  <Waveform
                                    peaks={
                                      waveforms[clip.assetId]
                                    }
                                  />
                                ) : (
                                  <div className="pw-pattern-preview">
                                    <AudioWaveform size={24} />
                                    {clip.pattern
                                      ? "DRUM PATTERN"
                                      : "EMPTY PATTERN"}
                                  </div>
                                )}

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
                                      duplicateClip(clip.id);
                                    }}
                                    title="Duplicate clip"
                                    aria-label="Duplicate clip"
                                  >
                                    <Copy size={11} />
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

                                <div
                                  className="pw-clip-resize"
                                  onPointerDown={(event) =>
                                    handleResizeStart(
                                      event,
                                      clip
                                    )
                                  }
                                  title="Drag to resize clip"
                                />
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}

                  {/* PLAYHEAD */}

                  <div
                    className="pw-playhead"
                    style={{
                      left: `${
                        TRACK_HEADER_WIDTH +
                        (playheadBar - 1) * barWidth
                      }px`
                    }}
                  >
                    <div className="pw-playhead-head" />
                  </div>
                </div>
              </div>

              <div className="pw-arrangement-footer">
                <span>Space: Play / Pause</span>
                <span>Ctrl / Cmd + D: Duplicate</span>
                <span>
                  Drag clips to move · Resize the right edge · Grid {snapGrid}
                </span>
              </div>
            </main>

            {/* SOUND LIBRARY */}

            {libraryOpen && (
              <aside className="pw-sound-browser">
                <div className="pw-sound-browser-heading">
                  <div className="pw-sound-browser-icon">
                    <Library size={18} />
                  </div>

                  <div>
                    <strong>Sound Library</strong>
                    <span>
                      {assets.length} imported sounds
                    </span>
                  </div>

                  <button
                    className="pw-library-close"
                    onClick={() =>
                      setLibraryOpen(false)
                    }
                    title="Close library"
                    aria-label="Close library"
                  >
                    <X size={16} />
                  </button>
                </div>

                <div className="pw-sound-search">
                  <Search size={15} />

                  <input
                    value={search}
                    onChange={(event) =>
                      setSearch(event.target.value)
                    }
                    placeholder="Search sounds..."
                  />
                </div>

                <div className="pw-sound-filter">
                  <select
                    value={category}
                    onChange={(event) =>
                      setCategory(event.target.value)
                    }
                    aria-label="Filter sound category"
                  >
                    {LIBRARY_CATEGORIES.map((item) => (
                      <option
                        key={item}
                        value={item}
                      >
                        {item === "All"
                          ? "All categories"
                          : item}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="pw-sound-list">
                  {filteredAssets.length > 0 ? (
                    filteredAssets.map((asset) => (
                      <div
                        className="pw-sound-item"
                        key={asset.id}
                        draggable
                        onDragStart={(event) =>
                          handleAssetDragStart(
                            event,
                            asset
                          )
                        }
                      >
                        <div className="pw-sound-drag">
                          <GripVertical size={15} />
                        </div>

                        <div className="pw-sound-file-icon">
                          <FileAudio size={16} />
                        </div>

                        <div className="pw-sound-info">
                          <strong title={asset.name}>
                            {asset.name}
                          </strong>

                          <span>
                            {asset.category} ·{" "}
                            {formatSize(asset.size)}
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
                      <FileAudio size={28} />

                      <strong>
                        {search || category !== "All"
                          ? "No matching sounds"
                          : "Your library is empty"}
                      </strong>

                      <span>
                        Import audio files to start building your arrangement.
                      </span>
                    </div>
                  )}
                </div>

                <div className="pw-sound-browser-footer">
                  <span>
                    Drag any sound directly onto a track.
                  </span>

                  <button
                    className="pw-import-button"
                    onClick={onOpenLibrary}
                  >
                    <Plus size={15} />
                    Import sounds
                  </button>
                </div>
              </aside>
            )}

            {/* ACTIVITY BAR */}

            <aside className="pw-activity-bar">
              <button
                className={`pw-activity-button ${
                  libraryOpen ? "active" : ""
                }`}
                onClick={() =>
                  setLibraryOpen((current) => !current)
                }
                title={
                  libraryOpen
                    ? "Close Sound Library"
                    : "Open Sound Library"
                }
                aria-label={
                  libraryOpen
                    ? "Close Sound Library"
                    : "Open Sound Library"
                }
                aria-pressed={libraryOpen}
              >
                <Library size={19} />
              </button>

              <div className="pw-activity-spacer" />

              <button
                className="pw-activity-button"
                onClick={openBeatLab}
                title="Open Beat Lab"
                aria-label="Open Beat Lab"
              >
                <Music2 size={19} />
              </button>

              <button
                className="pw-activity-button"
                onClick={() =>
                  setLibraryOpen(true)
                }
                title="Browse sounds"
                aria-label="Browse sounds"
              >
                <Headphones size={19} />
              </button>
            </aside>
          </div>

          <EditorDock
            projectId={project.id}
            bpm={bpm}
            onBpmChange={publishBpmChange}
            tracks={arrangement.tracks}
            selectedTrackId={arrangement.selectedTrackId}
            onTrackChange={updateTrack}
            masterVolume={masterVolume}
            onMasterVolumeChange={changeMasterVolume}
          />
        </>
      )}

      {/* BEAT LAB */}

      {view === "beat" && (
        <div className="pw-beat-view">
          <div className="pw-beat-heading">
            <div>
              <span className="pw-section-label">
                PATTERN CREATION
              </span>

              <h2>Beat Lab</h2>

              <p>
                Drum sequencing and virtual instruments for this project.
              </p>
            </div>
          </div>

          <AudioLab
            projectId={project.id}
            initialBpm={bpm}
            onBpmChange={publishBpmChange}
          />
        </div>
      )}
    </section>
  );
}
