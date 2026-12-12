import ProjectWorkspace from "./components/ProjectWorkspace";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";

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

type Page =
  | "dashboard"
  | "projects"
  | "library"
  | "collections"
  | "packs"
  | "user-library"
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

type StoredAsset = SoundAsset & {
  blob: Blob;
};

const DB_NAME = "studio-local-library";
const STORE_NAME = "audio-assets";
const PROJECT_STORAGE = "studio-projects";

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

function createId(): string {
  return crypto.randomUUID();
}

function readProjects(): Project[] {
  try {
    return JSON.parse(
      localStorage.getItem(PROJECT_STORAGE) || "[]"
    ) as Project[];
  } catch {
    return [];
  }
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);

    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME, {
          keyPath: "id"
        });
      }
    };

    request.onsuccess = () => resolve(request.result);

    request.onerror = () => reject(request.error);
  });
}

async function saveAudio(file: File): Promise<void> {
  const db = await openDatabase();

  const asset: StoredAsset = {
    id: createId(),
    name: file.name,
    type: file.type || "audio/unknown",
    size: file.size,
    category: "Unsorted",
    favorite: false,
    createdAt: new Date().toISOString(),
    blob: file
  };

  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, "readwrite");

    transaction.objectStore(STORE_NAME).put(asset);

    transaction.oncomplete = () => {
      db.close();
      resolve();
    };

    transaction.onerror = () => {
      db.close();
      reject(transaction.error);
    };
  });
}

async function loadAudioAssets(): Promise<SoundAsset[]> {
  const db = await openDatabase();

  return new Promise((resolve, reject) => {
    const request = db
      .transaction(STORE_NAME, "readonly")
      .objectStore(STORE_NAME)
      .getAll();

    request.onsuccess = () => {
      const items = (request.result as StoredAsset[]).map(
        ({ blob: _blob, ...metadata }) => metadata
      );

      db.close();
      resolve(items);
    };

    request.onerror = () => {
      db.close();
      reject(request.error);
    };
  });
}

async function getAudioBlob(id: string): Promise<Blob | null> {
  const db = await openDatabase();

  return new Promise((resolve, reject) => {
    const request = db
      .transaction(STORE_NAME, "readonly")
      .objectStore(STORE_NAME)
      .get(id);

    request.onsuccess = () => {
      db.close();

      resolve(
        (request.result as StoredAsset | undefined)?.blob || null
      );
    };

    request.onerror = () => {
      db.close();
      reject(request.error);
    };
  });
}

async function updateAudioAsset(
  id: string,
  patch: Partial<SoundAsset>
): Promise<void> {
  const db = await openDatabase();

  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, "readwrite");
    const store = transaction.objectStore(STORE_NAME);
    const request = store.get(id);

    request.onsuccess = () => {
      if (request.result) {
        store.put({
          ...request.result,
          ...patch
        });
      }
    };

    transaction.oncomplete = () => {
      db.close();
      resolve();
    };

    transaction.onerror = () => {
      db.close();
      reject(transaction.error);
    };
  });
}

async function deleteAudioAsset(id: string): Promise<void> {
  const db = await openDatabase();

  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, "readwrite");

    transaction.objectStore(STORE_NAME).delete(id);

    transaction.oncomplete = () => {
      db.close();
      resolve();
    };

    transaction.onerror = () => {
      db.close();
      reject(transaction.error);
    };
  });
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

function formatDate(value: string): string {
  return new Intl.DateTimeFormat("en", {
    day: "numeric",
    month: "short"
  }).format(new Date(value));
}

export default function App() {
  const [page, setPage] = useState<Page>("dashboard");

  const [projects, setProjects] = useState<Project[]>(readProjects);

  const [assets, setAssets] = useState<SoundAsset[]>([]);

  const [activeProjectId, setActiveProjectId] = useState<string | null>(
    null
  );

  const [search, setSearch] = useState("");

  const [activeCategory, setActiveCategory] = useState("All");

  const [showNewProject, setShowNewProject] = useState(false);

  const [projectName, setProjectName] = useState("");

  const [projectBpm, setProjectBpm] = useState("120");

  const [notice, setNotice] = useState("");

  const [playingId, setPlayingId] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);

  const fileInput = useRef<HTMLInputElement>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);

  const audioUrlRef = useRef<string | null>(null);

  const activeProject = projects.find(
    (project) => project.id === activeProjectId
  );

  useEffect(() => {
    localStorage.setItem(
      PROJECT_STORAGE,
      JSON.stringify(projects)
    );
  }, [projects]);

  useEffect(() => {
    loadAudioAssets()
      .then(setAssets)
      .catch(() => {
        setNotice("Could not access local audio storage.");
      })
      .finally(() => {
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    return () => {
      audioRef.current?.pause();

      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
      }
    };
  }, []);

  const filteredAssets = useMemo(() => {
    return assets.filter((asset) => {
      const matchesCategory =
        activeCategory === "All" ||
        asset.category === activeCategory;

      const matchesSearch =
        !search ||
        asset.name.toLowerCase().includes(search.toLowerCase()) ||
        asset.category.toLowerCase().includes(search.toLowerCase());

      return matchesCategory && matchesSearch;
    });
  }, [assets, activeCategory, search]);

  const favoriteAssets = assets.filter(
    (asset) => asset.favorite
  );

  const recentProjects = [...projects]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 4);

  function navigate(nextPage: Page): void {
    setPage(nextPage);
    setSearch("");
    setActiveCategory("All");
  }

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

  async function refreshAssets(): Promise<void> {
    setAssets(await loadAudioAssets());
  }

  async function handleFiles(
    event: ChangeEvent<HTMLInputElement>
  ): Promise<void> {
    const input = event.currentTarget;

    const files = Array.from(input.files || []);

    let imported = 0;

    for (const file of files) {
      const isAudio =
        file.type.startsWith("audio/") ||
        /\.(wav|mp3|aiff|aif|flac|ogg|m4a)$/i.test(file.name);

      if (!isAudio) {
        continue;
      }

      try {
        await saveAudio(file);
        imported++;
      } catch {
        setNotice(`Could not import ${file.name}.`);
      }
    }

    await refreshAssets();

    input.value = "";

    if (imported > 0) {
      setNotice(
        `${imported} audio file${imported === 1 ? "" : "s"} imported.`
      );
    } else if (files.length > 0) {
      setNotice("No supported audio files were selected.");
    }
  }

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

  async function previewAsset(asset: SoundAsset): Promise<void> {
    if (playingId === asset.id) {
      stopPreview();
      return;
    }

    stopPreview();

    try {
      const blob = await getAudioBlob(asset.id);

      if (!blob) {
        setNotice("Audio file was not found in local storage.");
        return;
      }

      const url = URL.createObjectURL(blob);

      audioUrlRef.current = url;

      const audio = new Audio(url);

      audioRef.current = audio;

      audio.onended = () => stopPreview();

      audio.onerror = () => {
        stopPreview();
        setNotice("This audio file could not be played.");
      };

      await audio.play();

      setPlayingId(asset.id);
    } catch {
      stopPreview();
      setNotice("Could not play this audio file.");
    }
  }

  async function toggleFavorite(asset: SoundAsset): Promise<void> {
    await updateAudioAsset(asset.id, {
      favorite: !asset.favorite
    });

    await refreshAssets();
  }

  async function changeCategory(
    asset: SoundAsset,
    category: string
  ): Promise<void> {
    await updateAudioAsset(asset.id, {
      category
    });

    await refreshAssets();
  }

  async function removeAsset(asset: SoundAsset): Promise<void> {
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

    await deleteAudioAsset(asset.id);

    await refreshAssets();
  }

  function removeProject(project: Project): void {
    if (
      !window.confirm(`Delete project "${project.name}"?`)
    ) {
      return;
    }

    setProjects((current) =>
      current.filter((item) => item.id !== project.id)
    );

    localStorage.removeItem(
      `studio-arrangement-${project.id}`
    );

    if (activeProjectId === project.id) {
      setActiveProjectId(null);
      setPage("projects");
    }
  }

  function renderAsset(asset: SoundAsset) {
    return (
      <div className="asset-row" key={asset.id}>
        <button
          className={`asset-play ${
            playingId === asset.id ? "is-playing" : ""
          }`}
          onClick={() => previewAsset(asset)}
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
            {formatSize(asset.size)} · {formatDate(asset.createdAt)}
          </span>
        </div>

        <select
          className="asset-category-select"
          value={asset.category}
          onChange={(event) =>
            changeCategory(asset, event.target.value)
          }
          aria-label={`Category for ${asset.name}`}
        >
          {categories
            .filter((category) => category !== "All")
            .map((category) => (
              <option key={category} value={category}>
                {category}
              </option>
            ))}
        </select>

        <button
          className={`icon-button ${
            asset.favorite ? "favorite-active" : ""
          }`}
          onClick={() => toggleFavorite(asset)}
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
          onClick={() => removeAsset(asset)}
          aria-label="Delete audio file"
        >
          <Trash2 size={16} />
        </button>
      </div>
    );
  }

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
              {project.bpm} BPM · Updated {formatDate(project.updatedAt)}
            </span>
          </div>
        </button>

        <button
          className="icon-button project-delete"
          onClick={() => removeProject(project)}
          aria-label={`Delete ${project.name}`}
        >
          <Trash2 size={16} />
        </button>
      </div>
    );
  }

  /*
   * IMPORTANT:
   * The project workspace is rendered outside the dashboard shell.
   * This gives the DAW the entire browser viewport.
   */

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

          <p>Open an existing project or create a new one.</p>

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

  const pageTitle: Record<Page, string> = {
    dashboard: "Overview",
    projects: "Projects",
    library: "Sound Library",
    collections: "Collections",
    packs: "Pack Manager",
    "user-library": "My Sounds",
    workspace: "Workspace"
  };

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
                <Icon size={18} strokeWidth={1.8} />

                <span>{item.label}</span>

                {item.id === "library" && assets.length > 0 && (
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
            className="nav-item"
            onClick={() =>
              setNotice("Settings will be added in a later phase.")
            }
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
              className="icon-button"
              onClick={() =>
                setNotice(
                  "Settings will be available in a later phase."
                )
              }
              aria-label="Settings"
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
                    Your music workspace. Projects, sounds and ideas in one place.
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
                    <span>Start creating from scratch</span>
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
                    <span>Continue where you left off</span>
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
                    <span>Explore your local library</span>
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

                  <span>Your next track starts here.</span>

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
                  <p>Sound files stored on this device</p>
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
                    <span>{assets.length} imported</span>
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
                    <span>{favoriteAssets.length} saved</span>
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
                  <p>Choose a starting tempo and style</p>
                </div>
              </div>

              <div className="template-grid">
                {templates.map((template) => (
                  <button
                    className="template-card"
                    key={template.name}
                    onClick={() => createFromTemplate(template)}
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

          {page === "library" && (
            <>
              <div className="page-heading-row">
                <div>
                  <div className="eyebrow">
                    SOUND BROWSER
                  </div>

                  <h1>Sound Library</h1>

                  <p>
                    Browse, organize and preview your imported audio.
                  </p>
                </div>

                <button
                  className="button-primary"
                  onClick={() => fileInput.current?.click()}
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
                      onClick={() => setActiveCategory(category)}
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
                  <span>Loading local library...</span>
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
                    {search || activeCategory !== "All"
                      ? "No matching audio"
                      : "Your library is empty"}
                  </strong>

                  <span>
                    Import WAV, MP3, AIFF, FLAC or other supported audio files.
                  </span>

                  <button
                    className="button-secondary"
                    onClick={() => fileInput.current?.click()}
                  >
                    <Upload size={16} />
                    Import audio files
                  </button>
                </div>
              )}

              <div className="library-footnote">
                <HardDrive size={15} />

                Audio files are stored locally in this browser.
                They are not uploaded to a server.
              </div>
            </>
          )}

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
                    Use the heart icon beside an imported sound to save it here.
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

          {page === "packs" && (
            <>
              <div className="page-heading-row">
                <div>
                  <div className="eyebrow">
                    CONTENT MANAGEMENT
                  </div>

                  <h1>Pack Manager</h1>

                  <p>
                    Manage the instrument and sample libraries planned for Studio.
                  </p>
                </div>
              </div>

              <div className="pack-notice">
                <Package size={19} />

                <div>
                  <strong>
                    Library installation is not connected yet.
                  </strong>

                  <span>
                    These are planned content categories, not downloaded or installed packs.
                  </span>
                </div>
              </div>

              <div className="pack-grid">
                {[
                  [
                    "Core Drums",
                    "Kick, snare, hats, percussion"
                  ],
                  [
                    "Electronic Drums",
                    "808s, electronic kits and one-shots"
                  ],
                  [
                    "Keys & Pianos",
                    "Grand piano, upright and electric keys"
                  ],
                  [
                    "Synth Collection",
                    "Bass, leads, pads and plucks"
                  ],
                  [
                    "Guitars & Strings",
                    "Acoustic, electric and orchestral"
                  ],
                  [
                    "FX & Atmosphere",
                    "Transitions, textures and ambience"
                  ]
                ].map(([name, description]) => (
                  <div className="pack-card" key={name}>
                    <div className="pack-card-icon">
                      <Package size={21} />
                    </div>

                    <strong>{name}</strong>

                    <span>{description}</span>

                    <div className="pack-status">
                      NOT INSTALLED
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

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
                  onClick={() => {
                    navigate("library");

                    window.setTimeout(() => {
                      fileInput.current?.click();
                    }, 0);
                  }}
                >
                  <Upload size={17} />
                  Import sounds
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
                    Import your own samples and audio recordings.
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
        </div>
      </main>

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
                onClick={() => setShowNewProject(false)}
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
              New projects start with a default key of C minor.
              Tempo and key can be changed later.
            </div>

            <div className="modal-actions">
              <button
                type="button"
                className="button-secondary"
                onClick={() => setShowNewProject(false)}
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

      <div className="mobile-bottom-bar">
        {navItems.slice(0, 4).map((item) => {
          const Icon = item.icon;

          return (
            <button
              key={item.id}
              className={page === item.id ? "active" : ""}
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