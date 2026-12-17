import ProjectWorkspace from "./components/ProjectWorkspace";
import PackManager from "./components/PackManager";
import StorageSettings from "./components/StorageSettings";

import {
  deleteStudioAudioAssetSafely,
  removeProjectLocalData
} from "./audio/StudioDataIntegrity";

import {
  getStudioAudioBlob,
  listStudioAudioAssets,
  registerStudioAudioAsset,
  updateStudioAudioAsset
} from "./audio/StudioLibrary";

import {
  useEffect,
  useMemo,
  useRef,
  useState
} from "react";

import type {
  ChangeEvent,
  FormEvent
} from "react";

import {
  AudioWaveform,
  LayoutDashboard,
  FolderOpen,
  Library,
  Heart,
  Package,
  Upload,
  Music2,
  Search,
  Plus,
  Play,
  Pause,
  Trash2,
  ChevronRight,
  FileAudio,
  HardDrive,
  X,
  Settings,
  Disc3,
  ArrowUpRight,
  Menu
} from "lucide-react";

/* =========================================================
   TYPES
========================================================= */

type Page =
  | "dashboard"
  | "projects"
  | "library"
  | "collections"
  | "packs"
  | "user-library"
  | "settings"
  | "workspace";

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

/* =========================================================
   STORAGE
========================================================= */

const PROJECT_STORAGE = "studio-projects";

/* =========================================================
   CATEGORIES
========================================================= */

const categories = [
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

/* =========================================================
   NAVIGATION
========================================================= */

const navItems = [
  {
    id: "dashboard" as Page,
    label: "Overview",
    icon: LayoutDashboard
  },
  {
    id: "projects" as Page,
    label: "Projects",
    icon: FolderOpen
  },
  {
    id: "library" as Page,
    label: "Sound Library",
    icon: Library
  },
  {
    id: "collections" as Page,
    label: "Collections",
    icon: Heart
  },
  {
    id: "packs" as Page,
    label: "Pack Manager",
    icon: Package
  },
  {
    id: "user-library" as Page,
    label: "My Sounds",
    icon: HardDrive
  }
];

/* =========================================================
   PROJECT TEMPLATES
========================================================= */

const templates = [
  {
    name: "Hip-Hop",
    bpm: 90,
    key: "C minor",
    genre: "Hip-Hop"
  },
  {
    name: "Trap",
    bpm: 140,
    key: "F minor",
    genre: "Trap"
  },
  {
    name: "Lo-Fi",
    bpm: 82,
    key: "A minor",
    genre: "Lo-Fi"
  },
  {
    name: "Electronic",
    bpm: 124,
    key: "D minor",
    genre: "Electronic"
  }
];

/* =========================================================
   PROJECT HELPERS
========================================================= */

function createId(): string {
  return crypto.randomUUID();
}

function readProjects(): Project[] {
  try {
    const raw = localStorage.getItem(PROJECT_STORAGE);

    if (!raw) {
      return [];
    }

    const parsed = JSON.parse(raw) as unknown;

    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed as Project[];
  } catch {
    return [];
  }
}

/* =========================================================
   CENTRAL AUDIO LIBRARY API
========================================================= */

async function saveAudio(
  file: File
): Promise<{ created: boolean }> {
  const result = await registerStudioAudioAsset(file, {
    name: file.name,
    mimeType: file.type || "audio/unknown",
    category: "Unsorted",
    createdAt: new Date().toISOString()
  });

  return {
    created: result.created
  };
}

async function loadAudioAssets(): Promise<SoundAsset[]> {
  return listStudioAudioAssets();
}

async function getAudioBlob(
  id: string
): Promise<Blob | null> {
  return getStudioAudioBlob(id);
}

async function updateAudioAsset(
  id: string,
  patch: Partial<
    Pick<SoundAsset, "name" | "category" | "favorite">
  >
): Promise<void> {
  await updateStudioAudioAsset(id, patch);
}

/* =========================================================
   SAFE AUDIO ASSET DELETION
========================================================= */

async function deleteAudioAsset(
  id: string
): Promise<void> {
  const result = await deleteStudioAudioAssetSafely(id);

  if (!result.assetExists) {
    throw new Error(
      "This audio file no longer exists in the local library."
    );
  }

  if (!result.deleted) {
    const details = result.references
      .map((reference) => `• ${reference}`)
      .join("\n");

    throw new Error(
      `This audio file is still being used and cannot be deleted.\n\n${details}`
    );
  }
}

/* =========================================================
   FORMATTERS
========================================================= */

function formatSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }

  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }

  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("en", {
    day: "numeric",
    month: "short"
  }).format(new Date(value));
}

/* =========================================================
   APP
========================================================= */

export default function App() {
  const [page, setPage] = useState<Page>("dashboard");

  const [projects, setProjects] = useState<Project[]>(
    readProjects
  );

  const [assets, setAssets] = useState<SoundAsset[]>([]);

  const [activeProjectId, setActiveProjectId] =
    useState<string | null>(null);

  const [search, setSearch] = useState("");

  const [activeCategory, setActiveCategory] =
    useState("All");

  const [showNewProject, setShowNewProject] =
    useState(false);

  const [projectName, setProjectName] = useState("");

  const [projectBpm, setProjectBpm] = useState("120");

  const [notice, setNotice] = useState("");

  const [playingId, setPlayingId] =
    useState<string | null>(null);

  const [loading, setLoading] = useState(true);

  const fileInput = useRef<HTMLInputElement>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);

  const audioUrlRef = useRef<string | null>(null);

  const activeProject = projects.find(
    (project) => project.id === activeProjectId
  );

  /* =======================================================
     PROJECT PERSISTENCE
  ======================================================= */

  useEffect(() => {
    try {
      localStorage.setItem(
        PROJECT_STORAGE,
        JSON.stringify(projects)
      );
    } catch (error) {
      console.error(
        "Could not save the project list:",
        error
      );

      setNotice(
        "Could not save the project list. Check browser storage."
      );
    }
  }, [projects]);

  /* =======================================================
     AUDIO LIBRARY INITIAL LOAD
  ======================================================= */

  useEffect(() => {
    let active = true;

    loadAudioAssets()
      .then((loadedAssets) => {
        if (active) {
          setAssets(loadedAssets);
        }
      })
      .catch((error: unknown) => {
        console.error(
          "Could not load the Studio audio library:",
          error
        );

        if (active) {
          setNotice(
            "Could not access local audio storage."
          );
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  /* =======================================================
     AUDIO PREVIEW CLEANUP
  ======================================================= */

  useEffect(() => {
    return () => {
      audioRef.current?.pause();

      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
      }
    };
  }, []);

  /* =======================================================
     DERIVED DATA
  ======================================================= */

  const filteredAssets = useMemo(() => {
    return assets.filter((asset) => {
      const matchesCategory =
        activeCategory === "All" ||
        asset.category === activeCategory;

      const matchesSearch =
        !search ||
        asset.name
          .toLowerCase()
          .includes(search.toLowerCase()) ||
        asset.category
          .toLowerCase()
          .includes(search.toLowerCase());

      return matchesCategory && matchesSearch;
    });
  }, [assets, activeCategory, search]);

  const favoriteAssets = assets.filter(
    (asset) => asset.favorite
  );

  const recentProjects = [...projects]
    .sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt)
    )
    .slice(0, 4);

  /* =======================================================
     NAVIGATION
  ======================================================= */

  function navigate(nextPage: Page): void {
    setPage(nextPage);
    setSearch("");
    setActiveCategory("All");
    setNotice("");
  }

  /* =======================================================
     PROJECT CREATION
  ======================================================= */

  function createProject(
    name: string,
    bpm: number,
    key: string,
    genre: string
  ): void {
    const project: Project = {
      id: createId(),
      name,
      bpm,
      key,
      genre,
      updatedAt: new Date().toISOString()
    };

    setProjects((current) => [
      project,
      ...current
    ]);

    setActiveProjectId(project.id);
    setShowNewProject(false);
    setProjectName("");
    setPage("workspace");
  }

  function handleCreateProject(
    event: FormEvent<HTMLFormElement>
  ): void {
    event.preventDefault();

    const bpm = Number(projectBpm);

    if (
      !projectName.trim() ||
      !Number.isFinite(bpm) ||
      bpm < 40 ||
      bpm > 240
    ) {
      setNotice(
        "Enter a project name and BPM between 40 and 240."
      );

      return;
    }

    createProject(
      projectName.trim(),
      bpm,
      "C minor",
      "Custom"
    );
  }

  function createFromTemplate(
    template: (typeof templates)[number]
  ): void {
    createProject(
      `${template.name} — ${projects.length + 1}`,
      template.bpm,
      template.key,
      template.genre
    );
  }

  /* =======================================================
     AUDIO LIBRARY REFRESH
  ======================================================= */

  async function refreshAssets(): Promise<void> {
    const latestAssets = await loadAudioAssets();

    setAssets(latestAssets);
  }

  /* =======================================================
     AUDIO FILE IMPORT
  ======================================================= */

  async function handleFiles(
    event: ChangeEvent<HTMLInputElement>
  ): Promise<void> {
    const input = event.currentTarget;

    const files = Array.from(input.files || []);

    let importedCount = 0;
    let duplicateCount = 0;

    const failedFiles: string[] = [];

    for (const file of files) {
      const isAudio =
        file.type.startsWith("audio/") ||
        /\.(wav|mp3|aiff|aif|flac|ogg|m4a)$/i.test(
          file.name
        );

      if (!isAudio) {
        continue;
      }

      try {
        const result = await saveAudio(file);

        if (result.created) {
          importedCount++;
        } else {
          duplicateCount++;
        }
      } catch (error) {
        console.error(
          `Could not import ${file.name}:`,
          error
        );

        failedFiles.push(file.name);
      }
    }

    try {
      await refreshAssets();
    } catch (error) {
      console.error(
        "Could not refresh the audio library:",
        error
      );

      setNotice(
        "Audio import finished, but the library could not refresh."
      );
    }

    input.value = "";

    const messages: string[] = [];

    if (importedCount > 0) {
      messages.push(
        `${importedCount} new audio file${importedCount === 1 ? "" : "s"} imported`
      );
    }

    if (duplicateCount > 0) {
      messages.push(
        `${duplicateCount} duplicate file${duplicateCount === 1 ? "" : "s"} already in the library`
      );
    }

    if (failedFiles.length > 0) {
      messages.push(
        `${failedFiles.length} file${failedFiles.length === 1 ? "" : "s"} could not be imported`
      );
    }

    if (messages.length > 0) {
      setNotice(`${messages.join(". ")}.`);
    } else if (files.length > 0) {
      setNotice(
        "No supported audio files were selected."
      );
    }
  }

  /* =======================================================
     AUDIO PREVIEW
  ======================================================= */

  function stopPreview(): void {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
    }

    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }

    setPlayingId(null);
  }

  async function previewAsset(
    asset: SoundAsset
  ): Promise<void> {
    if (playingId === asset.id) {
      stopPreview();
      return;
    }

    stopPreview();

    try {
      const blob = await getAudioBlob(asset.id);

      if (!blob) {
        setNotice(
          "Audio file was not found in local storage."
        );

        return;
      }

      const url = URL.createObjectURL(blob);

      audioUrlRef.current = url;

      const audio = new Audio(url);

      audioRef.current = audio;

      audio.onended = () => stopPreview();

      audio.onerror = () => {
        stopPreview();

        setNotice(
          "This audio file could not be played."
        );
      };

      await audio.play();

      setPlayingId(asset.id);
    } catch (error) {
      console.error(
        "Could not preview audio:",
        error
      );

      stopPreview();

      setNotice(
        "Could not play this audio file."
      );
    }
  }

  /* =======================================================
     FAVORITES
  ======================================================= */

  async function toggleFavorite(
    asset: SoundAsset
  ): Promise<void> {
    try {
      await updateAudioAsset(asset.id, {
        favorite: !asset.favorite
      });

      await refreshAssets();
    } catch (error) {
      console.error(
        "Could not update audio favorite:",
        error
      );

      setNotice(
        "Could not update this favorite."
      );
    }
  }

  /* =======================================================
     CATEGORY
  ======================================================= */

  async function changeCategory(
    asset: SoundAsset,
    category: string
  ): Promise<void> {
    try {
      await updateAudioAsset(asset.id, {
        category
      });

      await refreshAssets();
    } catch (error) {
      console.error(
        "Could not update audio category:",
        error
      );

      setNotice(
        "Could not update this audio category."
      );
    }
  }

  /* =======================================================
     SAFE AUDIO DELETION
  ======================================================= */

  async function removeAsset(
    asset: SoundAsset
  ): Promise<void> {
    if (
      !window.confirm(
        `Delete "${asset.name}" from your local library?`
      )
    ) {
      return;
    }

    if (playingId === asset.id) {
      stopPreview();
    }

    try {
      await deleteAudioAsset(asset.id);

      await refreshAssets();

      setNotice(
        `"${asset.name}" was deleted from your local library.`
      );
    } catch (error) {
      console.error(
        "Could not delete audio asset:",
        error
      );

      setNotice(
        error instanceof Error
          ? error.message
          : "Could not safely delete this audio file."
      );
    }
  }

  /* =======================================================
     PROJECT DELETION
  ======================================================= */

  async function removeProject(
    project: Project
  ): Promise<void> {
    if (
      !window.confirm(
        `Delete project "${project.name}"?`
      )
    ) {
      return;
    }

    try {
      const cleanup = removeProjectLocalData(
        project.id
      );

      setProjects((current) =>
        current.filter(
          (item) => item.id !== project.id
        )
      );

      if (activeProjectId === project.id) {
        setActiveProjectId(null);
        setPage("projects");
      }

      setNotice(
        `Project "${project.name}" deleted. ${cleanup.removedKeys} saved data item(s) removed. Shared audio files were kept.`
      );
    } catch (error) {
      console.error(
        "Could not remove project data:",
        error
      );

      setNotice(
        error instanceof Error
          ? error.message
          : "Could not remove project data."
      );
    }
  }

  /* =======================================================
     ASSET ROW
  ======================================================= */

  function renderAsset(asset: SoundAsset) {
    return (
      <div className="asset-row" key={asset.id}>
        <button
          className={`asset-play ${
            playingId === asset.id ? "is-playing" : ""
          }`}
          onClick={() => void previewAsset(asset)}
          aria-label={
            playingId === asset.id
              ? "Stop preview"
              : "Preview audio"
          }
        >
          {playingId === asset.id ? (
            <Pause size={16} />
          ) : (
            <Play size={16} />
          )}
        </button>

        <div className="asset-icon">
          <FileAudio size={18} />
        </div>

        <div className="asset-info">
          <strong title={asset.name}>
            {asset.name}
          </strong>

          <span>
            {formatSize(asset.size)} ·{" "}
            {formatDate(asset.createdAt)}
          </span>
        </div>

        <select
          className="asset-category-select"
          value={asset.category}
          onChange={(event) =>
            void changeCategory(
              asset,
              event.target.value
            )
          }
          aria-label={`Category for ${asset.name}`}
        >
          {categories
            .filter((category) => category !== "All")
            .map((category) => (
              <option
                key={category}
                value={category}
              >
                {category}
              </option>
            ))}
        </select>

        <button
          className={`icon-button ${
            asset.favorite ? "favorite-active" : ""
          }`}
          onClick={() => void toggleFavorite(asset)}
          aria-label="Toggle favorite"
        >
          <Heart
            size={17}
            fill={
              asset.favorite
                ? "currentColor"
                : "none"
            }
          />
        </button>

        <button
          className="icon-button danger-hover"
          onClick={() => void removeAsset(asset)}
          aria-label="Delete audio file"
        >
          <Trash2 size={16} />
        </button>
      </div>
    );
  }

  /* =======================================================
     PROJECT CARD
  ======================================================= */

  function renderProject(project: Project) {
    return (
      <div className="project-card" key={project.id}>
        <button
          className="project-open"
          onClick={() => {
            setActiveProjectId(project.id);
            navigate("workspace");
          }}
        >
          <div className="project-art">
            <AudioWaveform size={28} />
          </div>

          <div className="project-card-info">
            <strong>{project.name}</strong>

            <span>
              {project.genre} · {project.key}
            </span>

            <span>
              {project.bpm} BPM · Updated{" "}
              {formatDate(project.updatedAt)}
            </span>
          </div>
        </button>

        <button
          className="icon-button project-delete"
          onClick={() => void removeProject(project)}
          aria-label={`Delete ${project.name}`}
        >
          <Trash2 size={16} />
        </button>
      </div>
    );
  }

  /* =======================================================
     FULL-SCREEN PROJECT WORKSPACE
  ======================================================= */

  if (page === "workspace") {
    if (activeProject) {
      return (
        <ProjectWorkspace
          key={activeProject.id}
          project={activeProject}
          assets={assets}
          onBack={() => navigate("projects")}
          onPreviewAsset={previewAsset}
          onOpenLibrary={() => navigate("library")}
          onBpmChange={(projectId, bpm) => {
            setProjects((current) =>
              current.map((item) =>
                item.id === projectId
                  ? {
                      ...item,
                      bpm,
                      updatedAt: new Date().toISOString()
                    }
                  : item
              )
            );
          }}
        />
      );
    }

    return (
      <div className="workspace-empty-screen">
        <div className="workspace-empty-content">
          <AudioWaveform size={38} />

          <h2>No project selected</h2>

          <p>
            Open an existing project or create a new one.
          </p>

          <button
            className="button-primary"
            onClick={() => navigate("projects")}
          >
            <FolderOpen size={16} />
            Open projects
          </button>

          <button
            className="workspace-empty-back"
            onClick={() => navigate("dashboard")}
          >
            Back to Overview
          </button>
        </div>
      </div>
    );
  }

  /* =======================================================
     PAGE TITLES
  ======================================================= */

  const pageTitle: Record<Page, string> = {
    dashboard: "Overview",
    projects: "Projects",
    library: "Sound Library",
    collections: "Collections",
    packs: "Pack Manager",
    "user-library": "My Sounds",
    settings: "Settings",
    workspace: "Workspace"
  };

  /* =======================================================
     MAIN APP LAYOUT
  ======================================================= */

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <AudioWaveform size={21} />
          </div>

          <div>
            <strong>STUDIO</strong>
            <span>PERSONAL MUSIC WORKSPACE</span>
          </div>

          <button
            className="icon-button mobile-menu"
            aria-label="Menu"
          >
            <Menu size={18} />
          </button>
        </div>

        <div className="sidebar-label">
          WORKSPACE
        </div>

        <nav className="main-nav">
          {navItems.map((item) => {
            const Icon = item.icon;

            return (
              <button
                key={item.id}
                className={`nav-item ${
                  page === item.id ? "active" : ""
                }`}
                onClick={() => navigate(item.id)}
              >
                <Icon
                  size={18}
                  strokeWidth={1.8}
                />

                <span>{item.label}</span>

                {item.id === "library" &&
                  assets.length > 0 && (
                    <span className="nav-count">
                      {assets.length}
                    </span>
                  )}
              </button>
            );
          })}
        </nav>

        <div className="sidebar-bottom">
          <div className="storage-card">
            <div className="storage-heading">
              <HardDrive size={16} />
              <span>Local library</span>
            </div>

            <strong>{assets.length} files</strong>

            <span>Stored on this device</span>
          </div>

          <button
            className={`nav-item ${
              page === "settings" ? "active" : ""
            }`}
            onClick={() => navigate("settings")}
          >
            <Settings size={18} />
            <span>Settings</span>
          </button>

          <div className="sidebar-footer">
            <div className="status-dot" />
            Local workspace
            <span>V1</span>
          </div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumbs">
            <span>Studio</span>
            <ChevronRight size={14} />
            <strong>{pageTitle[page]}</strong>
          </div>

          <div className="topbar-actions">
            <div className="global-search">
              <Search size={16} />

              <input
                value={search}
                onChange={(event) =>
                  setSearch(event.target.value)
                }
                placeholder="Search projects and sounds..."
              />

              <kbd>⌘ K</kbd>
            </div>

            <button
              className={`icon-button ${
                page === "settings" ? "active" : ""
              }`}
              onClick={() => navigate("settings")}
              aria-label="Settings"
              title="Settings"
            >
              <Settings size={18} />
            </button>
          </div>
        </header>

        <div className="page-content">
          {notice && (
            <div className="notice">
              <span>{notice}</span>

              <button
                className="icon-button"
                onClick={() => setNotice("")}
                aria-label="Dismiss"
              >
                <X size={16} />
              </button>
            </div>
          )}

          {/* =================================================
             DASHBOARD
          ================================================= */}

          {page === "dashboard" && (
            <>
              <section className="welcome-section">
                <div>
                  <div className="eyebrow">
                    YOUR CREATIVE SPACE
                  </div>

                  <h1>
                    Make something
                    <br />
                    worth listening to.
                  </h1>

                  <p>
                    Your music workspace. Projects, sounds and
                    ideas in one place.
                  </p>
                </div>

                <div className="welcome-art">
                  <AudioWaveform
                    size={102}
                    strokeWidth={0.8}
                  />
                </div>
              </section>

              <section className="quick-actions">
                <button
                  className="action-card primary-action"
                  onClick={() => setShowNewProject(true)}
                >
                  <div className="action-icon">
                    <Plus size={21} />
                  </div>

                  <div>
                    <strong>New project</strong>
                    <span>
                      Start creating from scratch
                    </span>
                  </div>

                  <ArrowUpRight size={18} />
                </button>

                <button
                  className="action-card"
                  onClick={() => navigate("projects")}
                >
                  <div className="action-icon">
                    <FolderOpen size={21} />
                  </div>

                  <div>
                    <strong>Open project</strong>
                    <span>
                      Continue where you left off
                    </span>
                  </div>

                  <ArrowUpRight size={18} />
                </button>

                <button
                  className="action-card"
                  onClick={() => navigate("library")}
                >
                  <div className="action-icon">
                    <Library size={21} />
                  </div>

                  <div>
                    <strong>Browse sounds</strong>
                    <span>
                      Explore your local library
                    </span>
                  </div>

                  <ArrowUpRight size={18} />
                </button>
              </section>

              <div className="section-heading">
                <div>
                  <h2>Recent projects</h2>
                  <p>Your latest work</p>
                </div>

                <button
                  className="text-button"
                  onClick={() => navigate("projects")}
                >
                  View all
                  <ChevronRight size={15} />
                </button>
              </div>

              {recentProjects.length > 0 ? (
                <div className="project-grid">
                  {recentProjects.map(renderProject)}
                </div>
              ) : (
                <div className="empty-state compact-empty">
                  <div className="empty-icon">
                    <Music2 size={24} />
                  </div>

                  <strong>No projects yet</strong>

                  <span>
                    Your next track starts here.
                  </span>

                  <button
                    className="button-secondary"
                    onClick={() => setShowNewProject(true)}
                  >
                    <Plus size={16} />
                    Create project
                  </button>
                </div>
              )}

              <div className="section-heading library-heading">
                <div>
                  <h2>Your library</h2>
                  <p>
                    Sound files stored on this device
                  </p>
                </div>

                <button
                  className="text-button"
                  onClick={() => navigate("library")}
                >
                  Open library
                  <ChevronRight size={15} />
                </button>
              </div>

              <div className="library-summary-grid">
                <button
                  className="library-summary"
                  onClick={() => navigate("library")}
                >
                  <div className="summary-icon">
                    <Disc3 size={20} />
                  </div>

                  <div>
                    <strong>Audio files</strong>
                    <span>
                      {assets.length} imported
                    </span>
                  </div>

                  <ChevronRight size={17} />
                </button>

                <button
                  className="library-summary"
                  onClick={() => navigate("collections")}
                >
                  <div className="summary-icon">
                    <Heart size={20} />
                  </div>

                  <div>
                    <strong>Favorites</strong>
                    <span>
                      {favoriteAssets.length} saved
                    </span>
                  </div>

                  <ChevronRight size={17} />
                </button>

                <button
                  className="library-summary"
                  onClick={() => navigate("packs")}
                >
                  <div className="summary-icon">
                    <Package size={20} />
                  </div>

                  <div>
                    <strong>Sound packs</strong>
                    <span>Manage collections</span>
                  </div>

                  <ChevronRight size={17} />
                </button>
              </div>
            </>
          )}

          {/* =================================================
             PROJECTS
          ================================================= */}

          {page === "projects" && (
            <>
              <div className="page-heading-row">
                <div>
                  <div className="eyebrow">
                    YOUR WORK
                  </div>

                  <h1>Projects</h1>

                  <p>
                    All your music projects, saved locally.
                  </p>
                </div>

                <button
                  className="button-primary"
                  onClick={() => setShowNewProject(true)}
                >
                  <Plus size={17} />
                  New project
                </button>
              </div>

              {projects.filter((project) =>
                project.name
                  .toLowerCase()
                  .includes(search.toLowerCase())
              ).length > 0 ? (
                <div className="project-grid">
                  {projects
                    .filter((project) =>
                      project.name
                        .toLowerCase()
                        .includes(search.toLowerCase())
                    )
                    .map(renderProject)}
                </div>
              ) : (
                <div className="empty-state">
                  <div className="empty-icon">
                    <FolderOpen size={25} />
                  </div>

                  <strong>No projects found</strong>

                  <span>
                    Create a project to get started.
                  </span>

                  <button
                    className="button-primary"
                    onClick={() => setShowNewProject(true)}
                  >
                    <Plus size={17} />
                    New project
                  </button>
                </div>
              )}

              <div className="section-heading templates-heading">
                <div>
                  <h2>Start with a template</h2>
                  <p>
                    Choose a starting tempo and style
                  </p>
                </div>
              </div>

              <div className="template-grid">
                {templates.map((template) => (
                  <button
                    className="template-card"
                    key={template.name}
                    onClick={() =>
                      createFromTemplate(template)
                    }
                  >
                    <span>{template.genre}</span>

                    <strong>{template.name}</strong>

                    <small>
                      {template.bpm} BPM · {template.key}
                    </small>

                    <Plus size={17} />
                  </button>
                ))}
              </div>
            </>
          )}

          {/* =================================================
             SOUND LIBRARY
          ================================================= */}

          {page === "library" && (
            <>
              <div className="page-heading-row">
                <div>
                  <div className="eyebrow">
                    SOUND BROWSER
                  </div>

                  <h1>Sound Library</h1>

                  <p>
                    Browse, organize and preview your imported
                    audio.
                  </p>
                </div>

                <button
                  className="button-primary"
                  onClick={() =>
                    fileInput.current?.click()
                  }
                >
                  <Upload size={17} />
                  Import audio
                </button>
              </div>

              <input
                ref={fileInput}
                type="file"
                accept="audio/*,.wav,.mp3,.aiff,.flac,.ogg,.m4a"
                multiple
                hidden
                onChange={handleFiles}
              />

              <div className="library-toolbar">
                <div className="category-tabs">
                  {categories.map((category) => (
                    <button
                      key={category}
                      className={
                        activeCategory === category
                          ? "selected"
                          : ""
                      }
                      onClick={() =>
                        setActiveCategory(category)
                      }
                    >
                      {category}
                    </button>
                  ))}
                </div>
              </div>

              <div className="library-table-heading">
                <span>NAME</span>
                <span>CATEGORY</span>
                <span>SIZE</span>
                <span>ACTIONS</span>
              </div>

              {loading ? (
                <div className="empty-state">
                  <span>
                    Loading local library...
                  </span>
                </div>
              ) : filteredAssets.length > 0 ? (
                <div className="asset-list">
                  {filteredAssets.map(renderAsset)}
                </div>
              ) : (
                <div className="empty-state">
                  <div className="empty-icon">
                    <FileAudio size={25} />
                  </div>

                  <strong>
                    {search ||
                    activeCategory !== "All"
                      ? "No matching audio"
                      : "Your library is empty"}
                  </strong>

                  <span>
                    Import WAV, MP3, AIFF, FLAC or other
                    supported audio files.
                  </span>

                  <button
                    className="button-secondary"
                    onClick={() =>
                      fileInput.current?.click()
                    }
                  >
                    <Upload size={16} />
                    Import audio files
                  </button>
                </div>
              )}

              <div className="library-footnote">
                <HardDrive size={15} />

                Audio files are stored locally in this
                browser. They are not uploaded to a server.
              </div>
            </>
          )}

          {/* =================================================
             COLLECTIONS
          ================================================= */}

          {page === "collections" && (
            <>
              <div className="page-heading-row">
                <div>
                  <div className="eyebrow">
                    ORGANIZATION
                  </div>

                  <h1>Collections</h1>

                  <p>
                    Keep your most useful sounds close.
                  </p>
                </div>
              </div>

              <button
                className="collection-card"
                onClick={() => {
                  setActiveCategory("All");
                  setSearch("");
                  navigate("library");
                }}
              >
                <div className="collection-icon">
                  <Heart size={22} />
                </div>

                <div>
                  <strong>Favorites</strong>
                  <span>
                    {favoriteAssets.length} saved sounds
                  </span>
                </div>

                <ChevronRight size={18} />
              </button>

              <div className="section-heading">
                <div>
                  <h2>Favorite sounds</h2>
                  <p>Your saved audio files</p>
                </div>
              </div>

              {favoriteAssets.length > 0 ? (
                <div className="asset-list">
                  {favoriteAssets.map(renderAsset)}
                </div>
              ) : (
                <div className="empty-state">
                  <div className="empty-icon">
                    <Heart size={25} />
                  </div>

                  <strong>No favorites yet</strong>

                  <span>
                    Use the heart icon beside an imported
                    sound to save it here.
                  </span>

                  <button
                    className="button-secondary"
                    onClick={() => navigate("library")}
                  >
                    Browse library
                  </button>
                </div>
              )}
            </>
          )}

          {/* =================================================
             PACK MANAGER
          ================================================= */}

          {page === "packs" && (
            <PackManager
              onAssetsChanged={refreshAssets}
            />
          )}

          {/* =================================================
             MY SOUNDS
          ================================================= */}

          {page === "user-library" && (
            <>
              <div className="page-heading-row">
                <div>
                  <div className="eyebrow">
                    YOUR CONTENT
                  </div>

                  <h1>My Sounds</h1>

                  <p>
                    Audio files you have imported into Studio.
                  </p>
                </div>

                <button
                  className="button-primary"
                  onClick={() => navigate("library")}
                >
                  <Upload size={17} />
                  Open Sound Library
                </button>
              </div>

              {assets.length > 0 ? (
                <div className="asset-list">
                  {assets.map(renderAsset)}
                </div>
              ) : (
                <div className="empty-state">
                  <div className="empty-icon">
                    <HardDrive size={25} />
                  </div>

                  <strong>No personal sounds yet</strong>

                  <span>
                    Import your own samples and audio
                    recordings.
                  </span>

                  <button
                    className="button-primary"
                    onClick={() => navigate("library")}
                  >
                    Open Sound Library
                  </button>
                </div>
              )}
            </>
          )}

          {/* =================================================
             SETTINGS
          ================================================= */}

          {page === "settings" && (
            <StorageSettings
              onBack={() => navigate("dashboard")}
            />
          )}
        </div>
      </main>

      {/* =====================================================
         NEW PROJECT MODAL
      ===================================================== */}

      {showNewProject && (
        <div
          className="modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setShowNewProject(false);
            }
          }}
        >
          <form
            className="project-modal"
            onSubmit={handleCreateProject}
          >
            <div className="modal-heading">
              <div>
                <div className="eyebrow">
                  NEW SESSION
                </div>

                <h2>Create project</h2>
              </div>

              <button
                type="button"
                className="icon-button"
                onClick={() =>
                  setShowNewProject(false)
                }
              >
                <X size={19} />
              </button>
            </div>

            <label>
              Project name

              <input
                autoFocus
                value={projectName}
                onChange={(event) =>
                  setProjectName(event.target.value)
                }
                placeholder="Untitled project"
                maxLength={60}
                required
              />
            </label>

            <label>
              Tempo (BPM)

              <input
                type="number"
                min="40"
                max="240"
                value={projectBpm}
                onChange={(event) =>
                  setProjectBpm(event.target.value)
                }
                required
              />
            </label>

            <div className="modal-note">
              New projects start with a default key of C
              minor. Tempo and key can be changed later.
            </div>

            <div className="modal-actions">
              <button
                type="button"
                className="button-secondary"
                onClick={() =>
                  setShowNewProject(false)
                }
              >
                Cancel
              </button>

              <button
                type="submit"
                className="button-primary"
              >
                <Plus size={16} />
                Create project
              </button>
            </div>
          </form>
        </div>
      )}

      {/* =====================================================
         MOBILE NAVIGATION
      ===================================================== */}

      <div className="mobile-bottom-bar">
        {navItems.slice(0, 4).map((item) => {
          const Icon = item.icon;

          return (
            <button
              key={item.id}
              className={
                page === item.id ? "active" : ""
              }
              onClick={() => navigate(item.id)}
            >
              <Icon size={19} />

              <span>
                {item.label.split(" ")[0]}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}