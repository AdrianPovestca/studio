import { useEffect, useRef, useState } from "react";
import type { ChangeEvent } from "react";

import {
  AlertCircle,
  CheckCircle2,
  FileAudio,
  HardDrive,
  LoaderCircle,
  Package,
  Trash2,
  Upload
} from "lucide-react";

import {
  formatSamplePackSize,
  importSamplePack,
  listSamplePacks,
  removeSamplePack
} from "../audio/SamplePackManager";

import type {
  SamplePackRecord
} from "../audio/SamplePackManager";

import "./PackManager.css";

type Props = {
  onAssetsChanged: () => Promise<void>;
};

function formatDate(value: string): string {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "Unknown date";
  }

  return new Intl.DateTimeFormat("en", {
    day: "numeric",
    month: "short",
    year: "numeric"
  }).format(date);
}

function getPackCategories(pack: SamplePackRecord): string[] {
  return Array.from(
    new Set(pack.items.map((item) => item.category))
  ).sort();
}

export default function PackManager({
  onAssetsChanged
}: Props) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [packs, setPacks] = useState<SamplePackRecord[]>([]);

  const [loading, setLoading] = useState(true);

  const [importing, setImporting] = useState(false);

  const [message, setMessage] = useState("");

  const [error, setError] = useState("");

  async function refreshPacks(): Promise<void> {
    setPacks(await listSamplePacks());
  }

  useEffect(() => {
    let mounted = true;

    listSamplePacks()
      .then((result) => {
        if (mounted) {
          setPacks(result);
        }
      })
      .catch((loadError: unknown) => {
        console.error(
          "Could not load sample packs:",
          loadError
        );

        if (mounted) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Could not load installed sample packs."
          );
        }
      })
      .finally(() => {
        if (mounted) {
          setLoading(false);
        }
      });

    return () => {
      mounted = false;
    };
  }, []);

  async function handleImport(
    event: ChangeEvent<HTMLInputElement>
  ): Promise<void> {
    const input = event.currentTarget;

    const files = Array.from(input.files || []);

    input.value = "";

    if (files.length === 0) {
      return;
    }

    setImporting(true);
    setMessage("");
    setError("");

    const importedNames: string[] = [];
    const errors: string[] = [];

    let addedAssets = 0;
    let reusedAssets = 0;
    let skippedFiles = 0;

    try {
      for (const file of files) {
        try {
          const result = await importSamplePack(file);

          importedNames.push(result.pack.name);

          addedAssets += result.newAssetsCount;
          reusedAssets += result.reusedAssetsCount;
          skippedFiles += result.skippedCount;
        } catch (importError) {
          console.error(
            `Could not install ${file.name}:`,
            importError
          );

          errors.push(
            importError instanceof Error
              ? `${file.name}: ${importError.message}`
              : `${file.name}: Import failed.`
          );
        }
      }

      await refreshPacks();

      await onAssetsChanged();

      if (importedNames.length > 0) {
        setMessage(
          `${importedNames.length} pack(s) installed. ` +
          `${addedAssets} new audio file(s) added to Sound Library. ` +
          `${reusedAssets} existing file(s) reused.` +
          (
            skippedFiles > 0
              ? ` ${skippedFiles} unsupported or limited file(s) skipped.`
              : ""
          )
        );
      }

      if (errors.length > 0) {
        setError(errors.join(" "));
      }

      if (
        importedNames.length === 0 &&
        errors.length === 0
      ) {
        setMessage("No sample packs were installed.");
      }
    } catch (refreshError) {
      console.error(
        "Could not refresh the sample library:",
        refreshError
      );

      setError(
        "The pack was processed, but the library could not be refreshed. Reload Studio to update the view."
      );
    } finally {
      setImporting(false);
    }
  }

  async function handleRemove(
    pack: SamplePackRecord
  ): Promise<void> {
    const confirmed = window.confirm(
      `Remove "${pack.name}" from Pack Manager?\n\nThe audio files will remain in Sound Library and will not be deleted from projects.`
    );

    if (!confirmed) {
      return;
    }

    setError("");
    setMessage("");

    try {
      await removeSamplePack(pack.id);

      await refreshPacks();

      setMessage(
        `"${pack.name}" was removed from Pack Manager. Its audio files remain in Sound Library.`
      );
    } catch (removeError) {
      console.error(
        "Could not remove sample pack:",
        removeError
      );

      setError(
        removeError instanceof Error
          ? removeError.message
          : "Could not remove this sample pack."
      );
    }
  }

  const totalSamples = packs.reduce(
    (total, pack) => total + pack.items.length,
    0
  );

  const totalSize = packs.reduce(
    (total, pack) => total + pack.totalAudioSize,
    0
  );

  return (
    <section className="pack-manager">

      <div className="pm-heading">
        <div>
          <div className="eyebrow">
            CONTENT MANAGEMENT
          </div>

          <h1>Pack Manager</h1>

          <p>
            Install and organize your audio sample collections.
            All imported sounds are added to your shared Sound Library.
          </p>
        </div>

        <button
          type="button"
          className="pm-import-button"
          onClick={() => fileInputRef.current?.click()}
          disabled={importing}
        >
          {importing ? (
            <LoaderCircle
              size={16}
              className="pm-loading-icon"
            />
          ) : (
            <Upload size={16} />
          )}

          {importing ? "Installing packs" : "Import ZIP"}
        </button>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        hidden
        multiple
        accept=".zip,application/zip"
        onChange={handleImport}
      />

      <div className="pm-stat-grid">

        <div className="pm-stat-card">
          <div className="pm-stat-icon">
            <Package size={17} />
          </div>

          <div>
            <strong>{packs.length}</strong>
            <span>Installed packs</span>
          </div>
        </div>

        <div className="pm-stat-card">
          <div className="pm-stat-icon">
            <FileAudio size={17} />
          </div>

          <div>
            <strong>{totalSamples.toLocaleString("en")}</strong>
            <span>Audio files</span>
          </div>
        </div>

        <div className="pm-stat-card">
          <div className="pm-stat-icon">
            <HardDrive size={17} />
          </div>

          <div>
            <strong>{formatSamplePackSize(totalSize)}</strong>
            <span>Pack audio size</span>
          </div>
        </div>

      </div>

      {message && (
        <div className="pm-feedback pm-success">
          <CheckCircle2 size={16} />
          <span>{message}</span>
        </div>
      )}

      {error && (
        <div className="pm-feedback pm-error">
          <AlertCircle size={16} />
          <span>{error}</span>
        </div>
      )}

      {importing && (
        <div className="pm-import-progress">
          <LoaderCircle
            size={17}
            className="pm-loading-icon"
          />

          <div>
            <strong>Installing sample packs</strong>

            <span>
              Extracting audio, checking duplicates and updating Sound Library.
            </span>
          </div>
        </div>
      )}

      <div className="pm-section-heading">
        <div>
          <h2>Installed libraries</h2>

          <p>
            Your locally installed sample collections.
          </p>
        </div>

        <span>
          {packs.length} {packs.length === 1 ? "PACK" : "PACKS"}
        </span>
      </div>

      {loading ? (
        <div className="pm-empty">
          <LoaderCircle
            size={20}
            className="pm-loading-icon"
          />

          <span>Loading installed packs...</span>
        </div>
      ) : packs.length === 0 ? (
        <div className="pm-empty">
          <div className="pm-empty-icon">
            <Package size={26} />
          </div>

          <strong>No sample packs installed</strong>

          <span>
            Import a ZIP archive containing WAV, AIFF, MP3,
            OGG, M4A or FLAC files.
          </span>

          <button
            type="button"
            className="pm-empty-button"
            onClick={() => fileInputRef.current?.click()}
            disabled={importing}
          >
            <Upload size={15} />
            Choose a sample pack
          </button>
        </div>
      ) : (
        <div className="pm-pack-grid">
          {packs.map((pack) => {
            const categories = getPackCategories(pack);

            return (
              <article
                className="pm-pack-card"
                key={pack.id}
              >
                <div className="pm-pack-top">
                  <div className="pm-pack-icon">
                    <Package size={21} />
                  </div>

                  <button
                    type="button"
                    className="pm-remove-button"
                    onClick={() => void handleRemove(pack)}
                    title="Remove from Pack Manager"
                    aria-label={`Remove ${pack.name}`}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>

                <div className="pm-pack-info">
                  <h3 title={pack.name}>
                    {pack.name}
                  </h3>

                  <span title={pack.archiveName}>
                    {pack.archiveName}
                  </span>
                </div>

                <div className="pm-pack-metadata">
                  <div>
                    <strong>
                      {pack.items.length.toLocaleString("en")}
                    </strong>

                    <span>audio files</span>
                  </div>

                  <div>
                    <strong>
                      {formatSamplePackSize(pack.totalAudioSize)}
                    </strong>

                    <span>uncompressed</span>
                  </div>
                </div>

                <div className="pm-category-list">
                  {categories.map((category) => (
                    <span key={category}>
                      {category}
                    </span>
                  ))}
                </div>

                <div className="pm-pack-footer">
                  <span>
                    Installed {formatDate(pack.installedAt)}
                  </span>

                  <span className="pm-installed-status">
                    <CheckCircle2 size={12} />
                    Installed
                  </span>
                </div>

                <div className="pm-pack-details">
                  <span>
                    {pack.newAssetsCount} new
                  </span>

                  <span>
                    {pack.reusedAssetsCount} reused
                  </span>

                  {pack.skippedCount > 0 && (
                    <span>
                      {pack.skippedCount} skipped
                    </span>
                  )}
                </div>

              </article>
            );
          })}
        </div>
      )}

      <div className="pm-storage-note">
        <HardDrive size={15} />

        <span>
          Audio files are stored locally in IndexedDB.
          Removing a pack from this page only removes its pack record.
          The actual audio files remain available in Sound Library and existing projects.
        </span>
      </div>

    </section>
  );
}