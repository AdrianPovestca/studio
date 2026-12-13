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
  muted: boolean;
  solo: boolean;
  volume: number;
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

type WaveformMap = Record<string, number[]>;

const DB_NAME = "studio-local-library";
const STORE_NAME = "audio-assets";

const BAR_COUNT = 64;
const TRACK_HEADER_WIDTH = 250;
const DEFAULT_BAR_WIDTH = 104;

const ASSET_MIME = "application/x-studio-asset";
const CLIP_MIME = "application/x-studio-clip";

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

function createId(): string {
  return crypto.randomUUID();
}

function createDefaultArrangement(): Arrangement {
  const tracks: Track[] = [
    {
      id: createId(),
      name: "Drums",
      color: TRACK_COLORS[0],
      muted: false,
      solo: false,
      volume: 85
    },
    {
      id: createId(),
      name: "Bass",
      color: TRACK_COLORS[1],
      muted: false,
      solo: false,
      volume: 85
    },
    {
      id: createId(),
      name: "Melody",
      color: TRACK_COLORS[2],
      muted: false,
      solo: false,
      volume: 85
    },
    {
      id: createId(),
      name: "Synth",
      color: TRACK_COLORS[3],
      muted: false,
      solo: false,
      volume: 85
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
        const tracks = parsed.tracks.map((track, index) => ({
          ...track,
          color:
            track.color ||
            TRACK_COLORS[index % TRACK_COLORS.length],
          muted: track.muted ?? false,
          solo: track.solo ?? false,
          volume: track.volume ?? 85
        }));

        const clips = parsed.clips.filter(
          (clip) =>
            tracks.some((track) => track.id === clip.trackId) &&
            Number.isFinite(clip.startBar) &&
            Number.isFinite(clip.lengthBars) &&
            clip.startBar >= 1 &&
            clip.lengthBars >= 1
        );

        const selectedExists = tracks.some(
          (track) => track.id === parsed.selectedTrackId
        );

        return {
          tracks,
          clips,
          selectedTrackId: selectedExists
            ? parsed.selectedTrackId
            : tracks[0].id
        };
      }
    }
  } catch (error) {
    console.error("Could not load arrangement:", error);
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
      reject(request.error);
    };

    request.onsuccess = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.close();
        resolve(null);
        return;
      }

      const transaction = db.transaction(STORE_NAME, "readonly");
      const getRequest = transaction.objectStore(STORE_NAME).get(id);

      getRequest.onsuccess = () => {
        const result = getRequest.result as
          | { blob?: Blob }
          | undefined;

        db.close();
        resolve(result?.blob || null);
      };

      getRequest.onerror = () => {
        db.close();
        reject(getRequest.error);
      };
    };
  });
}

function getWaveformPeaks(
  audioBuffer: AudioBuffer,
  peakCount = 120
): number[] {
  const channel = audioBuffer.getChannelData(0);
  const blockSize = Math.max(
    1,
    Math.floor(channel.length / peakCount)
  );

  const peaks: number[] = [];

  for (let i = 0; i < peakCount; i++) {
    const start = i * blockSize;
    const end = Math.min(channel.length, start + blockSize);

    let peak = 0;

    for (let j = start; j < end; j++) {
      peak = Math.max(peak, Math.abs(channel[j]));
    }

    peaks.push(peak);
  }

  return peaks;
}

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

  const [libraryOpen, setLibraryOpen] = useState(false);

  const [search, setSearch] = useState("");

  const [category, setCategory] = useState("All");

  const [barWidth, setBarWidth] = useState(DEFAULT_BAR_WIDTH);

  const [clipLength, setClipLength] = useState("1");

  const [selectedClipId, setSelectedClipId] = useState<string | null>(
    null
  );

  const [playheadBar, setPlayheadBar] = useState(1);

  const [isPlaying, setIsPlaying] = useState(false);

  const [bpm, setBpm] = useState(project.bpm);

  const [message, setMessage] = useState("");

  const [saveStatus, setSaveStatus] = useState("Saved locally");

  const [waveforms, setWaveforms] = useState<WaveformMap>({});

  const timelineScrollRef = useRef<HTMLDivElement>(null);

  const audioContextRef = useRef<AudioContext | null>(null);

  const sourcesRef = useRef<AudioBufferSourceNode[]>([]);

  const playbackTokenRef = useRef(0);

  const playbackStartRef = useRef(0);

  const playbackEndBarRef = useRef(1);

  const waveformBufferIdsRef = useRef<Set<string>>(new Set());

  const clipboardRef = useRef<ArrangementClip | null>(null);

  const bpmCallbackRef = useRef(onBpmChange);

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
        category === "All" || asset.category === category;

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

  const publishBpmChange = useCallback(
    (projectId: string, nextBpm: number) => {
      bpmCallbackRef.current(projectId, nextBpm);
    },
    []
  );

  useEffect(() => {
    bpmCallbackRef.current = onBpmChange;
  }, [onBpmChange]);

  // Save the complete arrangement for this project.

  useEffect(() => {
    const storageKey = `studio-arrangement-${project.id}`;

    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify(arrangement)
      );

      setSaveStatus("Saved locally");
    } catch (error) {
      console.error("Could not save arrangement:", error);
      setSaveStatus("Save failed");
    }
  }, [arrangement, project.id]);

  // Keep local tempo synchronized with project metadata.

  useEffect(() => {
    if (project.bpm !== bpm) {
      setBpm(project.bpm);
    }
  }, [project.bpm]);

  // Generate real waveform peaks for clips already on the timeline.

  useEffect(() => {
    let cancelled = false;

    async function loadWaveforms(): Promise<void> {
      const ids = waveformKey
        ? waveformKey.split("|")
        : [];

      for (const assetId of ids) {
        if (waveformBufferIdsRef.current.has(assetId)) {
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

  function stopPlayback(): void {
    playbackTokenRef.current++;

    sourcesRef.current.forEach((source) => {
      try {
        source.stop();
      } catch {
        // Source may already have stopped.
      }
    });

    sourcesRef.current = [];

    const context = audioContextRef.current;
    audioContextRef.current = null;

    if (context && context.state !== "closed") {
      void context.close().catch(console.error);
    }

    setIsPlaying(false);
    setPlayheadBar(1);
  }

  // Clean up playback when leaving this project.

  useEffect(() => {
    return () => {
      playbackTokenRef.current++;

      sourcesRef.current.forEach((source) => {
        try {
          source.stop();
        } catch {
          // Source may already have stopped.
        }
      });

      const context = audioContextRef.current;

      if (context && context.state !== "closed") {
        void context.close().catch(console.error);
      }
    };
  }, []);

  // Animate the playhead while the arrangement is playing.

  useEffect(() => {
    if (!isPlaying) {
      return;
    }

    let frame = 0;

    const updatePlayhead = () => {
      const context = audioContextRef.current;

      if (!context || context.state === "closed") {
        return;
      }

      const secondsPerBar = 240 / bpm;

      const elapsed = Math.max(
        0,
        context.currentTime - playbackStartRef.current
      );

      const currentBar = 1 + elapsed / secondsPerBar;

      if (currentBar >= playbackEndBarRef.current) {
        stopPlayback();
        return;
      }

      setPlayheadBar(currentBar);

      frame = requestAnimationFrame(updatePlayhead);
    };

    frame = requestAnimationFrame(updatePlayhead);

    return () => cancelAnimationFrame(frame);
  }, [isPlaying, bpm]);

  async function startPlayback(): Promise<void> {
    if (isPlaying) {
      stopPlayback();
      return;
    }

    const soloTracks = arrangement.tracks.filter(
      (track) => track.solo
    );

    const playableClips = arrangement.clips.filter((clip) => {
      const track = arrangement.tracks.find(
        (item) => item.id === clip.trackId
      );

      if (!track || !clip.assetId || track.muted) {
        return false;
      }

      if (soloTracks.length > 0 && !track.solo) {
        return false;
      }

      return track.volume > 0;
    });

    if (playableClips.length === 0) {
      setMessage(
        "Add audio samples to the timeline before starting playback."
      );
      return;
    }

    if (typeof AudioContext === "undefined") {
      setMessage("Web Audio is not available in this browser.");
      return;
    }

    stopPlayback();

    const token = playbackTokenRef.current;

    setMessage("Preparing audio...");

    let context: AudioContext | null = null;

    try {
      context = new AudioContext();
      audioContextRef.current = context;

      await context.resume();

      const decodedClips: Array<{
        clip: ArrangementClip;
        track: Track;
        buffer: AudioBuffer;
      }> = [];

      for (const clip of playableClips) {
        if (playbackTokenRef.current !== token) {
          await context.close();
          return;
        }

        const track = arrangement.tracks.find(
          (item) => item.id === clip.trackId
        );

        if (!track || !clip.assetId) {
          continue;
        }

        try {
          const blob = await getStoredAudioBlob(clip.assetId);

          if (!blob) {
            continue;
          }

          const buffer = await context.decodeAudioData(
            await blob.arrayBuffer()
          );

          decodedClips.push({
            clip,
            track,
            buffer
          });
        } catch (error) {
          console.error(
            "Audio decode failed:",
            clip.name,
            error
          );
        }
      }

      if (playbackTokenRef.current !== token) {
        await context.close();
        return;
      }

      if (decodedClips.length === 0) {
        await context.close();
        audioContextRef.current = null;

        setMessage("No playable audio files were found.");
        return;
      }

      const secondsPerBar = 240 / bpm;
      const scheduledStart = context.currentTime + 0.12;

      const finalBar = Math.max(
        ...decodedClips.map(
          ({ clip }) => clip.startBar + clip.lengthBars
        )
      );

      for (const item of decodedClips) {
        const source = context.createBufferSource();
        const gain = context.createGain();

        source.buffer = item.buffer;

        gain.gain.value = Math.max(
          0,
          Math.min(1, item.track.volume / 100)
        );

        source.connect(gain);
        gain.connect(context.destination);

        const when =
          scheduledStart +
          (item.clip.startBar - 1) * secondsPerBar;

        const maxDuration =
          item.clip.lengthBars * secondsPerBar;

        const duration = Math.min(
          item.buffer.duration,
          maxDuration
        );

        if (duration > 0) {
          source.start(when, 0, duration);
          sourcesRef.current.push(source);
        }
      }

      playbackStartRef.current = scheduledStart;
      playbackEndBarRef.current = finalBar;

      setPlayheadBar(1);
      setIsPlaying(true);
      setMessage("");
    } catch (error) {
      console.error("Arrangement playback failed:", error);

      if (context && context.state !== "closed") {
        await context.close();
      }

      audioContextRef.current = null;
      sourcesRef.current = [];

      setIsPlaying(false);

      setMessage(
        "Playback failed. Check the audio files and browser permissions."
      );
    }
  }

  function changeTempo(value: number): void {
    if (!Number.isFinite(value)) {
      return;
    }

    const next = Math.max(40, Math.min(240, value));

    if (isPlaying) {
      stopPlayback();
    }

    setBpm(next);
    publishBpmChange(project.id, next);
  }

  function selectTrack(trackId: string): void {
    setArrangement((current) => ({
      ...current,
      selectedTrackId: trackId
    }));
  }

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
    const index = arrangement.tracks.length;

    const track: Track = {
      id: createId(),
      name: `Audio ${index + 1}`,
      color: TRACK_COLORS[index % TRACK_COLORS.length],
      muted: false,
      solo: false,
      volume: 85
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

    if (!window.confirm(`Delete "${track.name}" and its clips?`)) {
      return;
    }

    setArrangement((current) => {
      const tracks = current.tracks.filter(
        (item) => item.id !== trackId
      );

      return {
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

  function addEmptyClip(): void {
    const track = arrangement.tracks.find(
      (item) => item.id === arrangement.selectedTrackId
    );

    if (!track) {
      setMessage("Select a track first.");
      return;
    }

    const length = Number(clipLength);

    const startBar = Math.min(
      BAR_COUNT - length + 1,
      Math.max(1, Math.floor(playheadBar))
    );

    const clip: ArrangementClip = {
      id: createId(),
      trackId: track.id,
      assetId: null,
      name: "New pattern",
      startBar,
      lengthBars: length
    };

    setArrangement((current) => ({
      ...current,
      clips: [...current.clips, clip]
    }));

    setSelectedClipId(clip.id);
    setMessage(
      "Pattern clip created. Beat Lab integration is the next step."
    );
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
      clips: [...current.clips, clip],
      selectedTrackId: trackId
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

  function duplicateClip(clipId: string): void {
    const clip = arrangement.clips.find(
      (item) => item.id === clipId
    );

    if (!clip) {
      return;
    }

    const nextBar = Math.min(
      BAR_COUNT - clip.lengthBars + 1,
      clip.startBar + clip.lengthBars
    );

    const duplicate: ArrangementClip = {
      ...clip,
      id: createId(),
      startBar: nextBar
    };

    setArrangement((current) => ({
      ...current,
      clips: [...current.clips, duplicate]
    }));

    setSelectedClipId(duplicate.id);
    setMessage("Clip duplicated.");
  }

  function handleResizeStart(
    event: ReactPointerEvent<HTMLDivElement>,
    clip: ArrangementClip
  ): void {
    event.preventDefault();
    event.stopPropagation();

    const startX = event.clientX;
    const originalLength = clip.lengthBars;

    const onMove = (moveEvent: PointerEvent) => {
      const delta = moveEvent.clientX - startX;
      const deltaBars = Math.round(delta / barWidth);

      const nextLength = Math.max(
        1,
        Math.min(
          BAR_COUNT - clip.startBar + 1,
          originalLength + deltaBars
        )
      );

      setArrangement((current) => ({
        ...current,
        clips: current.clips.map((item) =>
          item.id === clip.id
            ? { ...item, lengthBars: nextLength }
            : item
        )
      }));
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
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
        Math.floor(position / barWidth) + 1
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
        ),
        selectedTrackId: trackId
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
        "This pattern clip is not connected to Beat Lab yet."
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

  // Keyboard shortcuts for editing clips and playback.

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

      const command = event.metaKey || event.ctrlKey;

      if (command && event.key.toLowerCase() === "c") {
        const clip = arrangement.clips.find(
          (item) => item.id === selectedClipId
        );

        if (clip) {
          clipboardRef.current = { ...clip };
          setMessage("Clip copied.");
          event.preventDefault();
        }
      }

      if (command && event.key.toLowerCase() === "v") {
        const copied = clipboardRef.current;

        if (copied) {
          const duplicate: ArrangementClip = {
            ...copied,
            id: createId(),
            trackId: arrangement.selectedTrackId,
            startBar: Math.min(
              BAR_COUNT - copied.lengthBars + 1,
              copied.startBar + copied.lengthBars
            )
          };

          setArrangement((current) => ({
            ...current,
            clips: [...current.clips, duplicate]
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
        (event.key === "Delete" || event.key === "Backspace") &&
        selectedClipId
      ) {
        deleteClip(selectedClipId);
        event.preventDefault();
      }

      if (event.key === " ") {
        event.preventDefault();

        if (isPlaying) {
          stopPlayback();
        } else {
          void startPlayback();
        }
      }
    }

    window.addEventListener("keydown", handleKeyboard);

    return () => {
      window.removeEventListener("keydown", handleKeyboard);
    };
  }, [
    arrangement,
    selectedClipId,
    view,
    isPlaying,
    bpm
  ]);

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
            <span>{project.genre} · {project.key}</span>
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
            onClick={() => {
              stopPlayback();
              setPlayheadBar(1);
            }}
            title="Return to start"
            aria-label="Return to start"
          >
            <SkipBack size={17} />
          </button>

          <button
            className={`pw-play-button ${
              isPlaying ? "playing" : ""
            }`}
            onClick={() =>
              isPlaying
                ? stopPlayback()
                : void startPlayback()
            }
            title={isPlaying ? "Stop arrangement" : "Play arrangement"}
            aria-label={isPlaying ? "Stop arrangement" : "Play arrangement"}
          >
            {isPlaying ? (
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

        <div className="pw-position-display">
          <span>POSITION</span>
          <strong>
            BAR{" "}
            {String(
              Math.max(1, Math.floor(playheadBar))
            ).padStart(2, "0")}
          </strong>
        </div>

        <div
          className={`pw-playback-indicator ${
            isPlaying ? "active" : ""
          }`}
        >
          <span />
          {isPlaying ? "PLAYING" : "STOPPED"}
        </div>
      </section>

      {/* WORKSPACE TOOLBAR */}

      <div className="pw-workspace-toolbar">
        <nav className="pw-tabs">
          <button
            className={view === "arrange" ? "active" : ""}
            onClick={() => setView("arrange")}
          >
            <AudioWaveform size={16} />
            Arrangement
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
              >
                <option value="1">1 bar</option>
                <option value="2">2 bars</option>
                <option value="4">4 bars</option>
                <option value="8">8 bars</option>
              </select>
            </label>

            <button
              className="pw-action-button primary"
              onClick={addEmptyClip}
            >
              <Plus size={15} />
              Pattern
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
              )}%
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
              disabled={!selectedClipId}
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
              disabled={!selectedClipId}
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
        <div
          className={`pw-main-layout ${
            libraryOpen ? "library-open" : "library-closed"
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
                  <span className="pw-heading-separator">/</span>
                  {arrangement.clips.length} clips
                </strong>
              </div>

              <div className="pw-arrangement-heading-right">
                <span>{BAR_COUNT} BARS</span>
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

            {/* THIS AREA SCROLLS VERTICALLY AND HORIZONTALLY */}

            <div
              className="pw-timeline-scroll"
              ref={timelineScrollRef}
            >
              <div
                className="pw-timeline-board"
                style={{
                  width: `${
                    TRACK_HEADER_WIDTH +
                    BAR_COUNT * barWidth
                  }px`
                }}
              >

                {/* BAR RULER */}

                <div
                  className="pw-ruler-row"
                  style={{
                    gridTemplateColumns: `${TRACK_HEADER_WIDTH}px ${
                      BAR_COUNT * barWidth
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
                      gridTemplateColumns: `repeat(${BAR_COUNT}, ${barWidth}px)`
                    }}
                  >
                    {Array.from(
                      { length: BAR_COUNT },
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
                      style={{
                        gridTemplateColumns: `${TRACK_HEADER_WIDTH}px ${
                          BAR_COUNT * barWidth
                        }px`
                      }}
                    >

                      {/* TRACK MIXER */}

                      <div
                        className="pw-track-controls"
                        onClick={() => selectTrack(track.id)}
                      >
                        <div
                          className="pw-track-color"
                          style={{ background: track.color }}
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
                                track.solo ? "solo-active" : ""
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
                                  volume: Number(event.target.value)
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
                        </div>
                      </div>

                      {/* TIMELINE LANE */}

                      <div
                        className="pw-track-lane"
                        style={{
                          width: `${BAR_COUNT * barWidth}px`,
                          backgroundImage: `repeating-linear-gradient(to right, transparent 0, transparent ${
                            barWidth - 1
                          }px, #303a3d ${
                            barWidth - 1
                          }px, #303a3d ${barWidth}px)`
                        }}
                        onClick={() => selectTrack(track.id)}
                        onDragOver={(event) => {
                          event.preventDefault();
                          event.dataTransfer.dropEffect = "copy";
                        }}
                        onDrop={(event) =>
                          handleTrackDrop(event, track.id)
                        }
                      >
                        <div
                          className="pw-lane-grid"
                          style={{
                            width: `${BAR_COUNT * barWidth}px`,
                            backgroundImage: `repeating-linear-gradient(to right, transparent 0, transparent ${
                              barWidth * 4 - 1
                            }px, rgba(143, 159, 163, .24) ${
                              barWidth * 4 - 1
                            }px, rgba(143, 159, 163, .24) ${
                              barWidth * 4
                            }px)`
                          }}
                        />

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
                            onClick={(event) => {
                              event.stopPropagation();
                              setSelectedClipId(clip.id);
                              selectTrack(track.id);
                            }}
                            style={{
                              left: `${
                                (clip.startBar - 1) * barWidth + 4
                              }px`,
                              width: `${
                                clip.lengthBars * barWidth - 8
                              }px`,
                              borderLeftColor: track.color
                            }}
                            title={`${clip.name} · Bar ${clip.startBar}`}
                          >
                            <div className="pw-clip-title">
                              <GripVertical size={12} />
                              <span>{clip.name}</span>
                            </div>

                            {clip.assetId ? (
                              <Waveform
                                peaks={waveforms[clip.assetId]}
                              />
                            ) : (
                              <div className="pw-pattern-preview">
                                <AudioWaveform size={24} />
                                PATTERN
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
                                handleResizeStart(event, clip)
                              }
                              title="Drag to resize clip"
                            />
                          </div>
                        ))}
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
              <span>Space: Play / Stop</span>
              <span>Ctrl / Cmd + D: Duplicate</span>
              <span>
                Drag samples to add · Drag clips to move · Drag edge to resize
              </span>
            </div>
          </main>

          {/* LIBRARY DRAWER */}

          {libraryOpen && (
            <aside className="pw-sound-browser">
              <div className="pw-sound-browser-heading">
                <div className="pw-sound-browser-icon">
                  <Library size={18} />
                </div>

                <div>
                  <strong>Sound Library</strong>
                  <span>{assets.length} imported sounds</span>
                </div>

                <button
                  className="pw-library-close"
                  onClick={() => setLibraryOpen(false)}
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
                  onChange={(event) => setSearch(event.target.value)}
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
                    <option key={item} value={item}>
                      {item === "All" ? "All categories" : item}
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
                        handleAssetDragStart(event, asset)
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

          {/* VS CODE-STYLE ACTIVITY BAR */}

          <aside className="pw-activity-bar">
            <button
              className={`pw-activity-button ${
                libraryOpen ? "active" : ""
              }`}
              onClick={() => setLibraryOpen((current) => !current)}
              title={libraryOpen ? "Close Sound Library" : "Open Sound Library"}
              aria-label={libraryOpen ? "Close Sound Library" : "Open Sound Library"}
              aria-pressed={libraryOpen}
            >
              <Library size={19} />
            </button>

            <div className="pw-activity-spacer" />

            <button
              className="pw-activity-button"
              onClick={() => setView("beat")}
              title="Open Beat Lab"
              aria-label="Open Beat Lab"
            >
              <Music2 size={19} />
            </button>

            <button
              className="pw-activity-button"
              onClick={() => setLibraryOpen(true)}
              title="Browse sounds"
              aria-label="Browse sounds"
            >
              <Headphones size={19} />
            </button>
          </aside>
        </div>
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
            initialBpm={project.bpm}
            onBpmChange={publishBpmChange}
          />
        </div>
      )}
    </section>
  );
}