import {
  useRef,
  useState
} from "react";

import type {
  ChangeEvent
} from "react";

import {
  Archive,
  AlertTriangle,
  CheckCircle2,
  Download,
  FileArchive,
  HardDrive,
  LoaderCircle,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Upload
} from "lucide-react";

import {
  createStudioBackup,
  restoreStudioBackup
} from "../audio/StudioBackup";

import {
  repairMissingDrumSampleAssets
} from "../audio/StudioSampleRepair";

import type {
  StudioBackupProgress,
  StudioBackupRestoreResult
} from "../audio/StudioBackup";

import "./BackupSettings.css";

/* =========================================================
   HELPERS
========================================================= */

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }

  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }

  if (bytes < 1024 ** 3) {
    return `${(bytes / 1024 ** 2).toFixed(2)} MB`;
  }

  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

function createBackupFilename(): string {
  const date = new Date();

  const timestamp = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
    "-",
    String(date.getHours()).padStart(2, "0"),
    String(date.getMinutes()).padStart(2, "0")
  ].join("");

  return `studio-backup-${timestamp}.zip`;
}

/* =========================================================
   COMPONENT
========================================================= */

export default function BackupSettings() {
  const backupInputRef = useRef<HTMLInputElement>(null);

  const [selectedFile, setSelectedFile] =
    useState<File | null>(null);

  const [busy, setBusy] = useState(false);

  const [progress, setProgress] =
    useState<StudioBackupProgress | null>(null);

  const [message, setMessage] = useState("");

  const [error, setError] = useState("");

  const [backupSize, setBackupSize] =
    useState<number | null>(null);

  const [restoreResult, setRestoreResult] =
    useState<StudioBackupRestoreResult | null>(null);

  /* =======================================================
     CREATE BACKUP
  ======================================================= */

  async function handleCreateBackup(): Promise<void> {
    setBusy(true);
    setError("");
    setMessage("");
    setProgress(null);
    setRestoreResult(null);
    setBackupSize(null);

    try {
      /*
       * Repair legacy Beat Lab mappings before exporting.
       */
      setProgress({
        phase: "export",
        message: "Checking Beat Lab audio references...",
        current: 0,
        total: 1,
        percent: 0
      });

      const repair =
        await repairMissingDrumSampleAssets();

      if (repair.unresolved > 0) {
        throw new Error(
          [
            "Backup was stopped because some Beat Lab mappings still point to missing audio assets.",
            "",
            ...repair.warnings
          ].join("\n")
        );
      }

      if (repair.repaired > 0) {
        setMessage(
          `${repair.repaired} missing Beat Lab audio reference(s) repaired. Creating backup...`
        );
      }

      /*
       * Create the archive only after all known drum
       * mappings have been checked and repaired.
       */
      const backup = await createStudioBackup(
        setProgress
      );

      setBackupSize(backup.size);

      const url = URL.createObjectURL(backup);

      const anchor = document.createElement("a");

      anchor.href = url;
      anchor.download = createBackupFilename();

      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();

      window.setTimeout(() => {
        URL.revokeObjectURL(url);
      }, 60_000);

      const repairMessage =
        repair.repaired > 0
          ? `${repair.repaired} Beat Lab mapping(s) repaired. `
          : "";

      setMessage(
        `${repairMessage}Studio backup created successfully. Keep a copy outside this device.`
      );
    } catch (backupError) {
      console.error(
        "Studio backup failed:",
        backupError
      );

      setError(
        backupError instanceof Error
          ? backupError.message
          : "Could not create Studio backup."
      );
    } finally {
      setBusy(false);
    }
  }

  /* =======================================================
     SELECT BACKUP FILE
  ======================================================= */

  function handleBackupSelection(
    event: ChangeEvent<HTMLInputElement>
  ): void {
    const file =
      event.currentTarget.files?.[0] || null;

    setSelectedFile(file);
    setError("");
    setMessage("");
    setProgress(null);
    setRestoreResult(null);

    event.currentTarget.value = "";
  }

  /* =======================================================
     RESTORE BACKUP
  ======================================================= */

  async function handleRestoreBackup(): Promise<void> {
    if (!selectedFile || busy) {
      return;
    }

    const confirmed = window.confirm(
      [
        "Restore this Studio backup?",
        "",
        "This operation merges the backup with your current Studio data.",
        "",
        "Existing projects and existing project data will not be overwritten.",
        "Audio files will be deduplicated.",
        "Missing project data and mappings will be restored.",
        "",
        "Continue?"
      ].join("\n")
    );

    if (!confirmed) {
      return;
    }

    setBusy(true);
    setError("");
    setMessage("");
    setProgress(null);
    setRestoreResult(null);

    try {
      const result = await restoreStudioBackup(
        selectedFile,
        setProgress
      );

      setRestoreResult(result);

      setMessage(
        "Backup restored. Reload Studio to refresh the project list and audio library."
      );

      setSelectedFile(null);
    } catch (restoreError) {
      console.error(
        "Studio backup restore failed:",
        restoreError
      );

      setError(
        restoreError instanceof Error
          ? restoreError.message
          : "Could not restore Studio backup."
      );
    } finally {
      setBusy(false);
    }
  }

  /* =======================================================
     RENDER
  ======================================================= */

  return (
    <section className="backup-settings">
      <div className="backup-settings-heading">
        <div className="backup-heading-icon">
          <Archive size={20} />
        </div>

        <div>
          <div className="backup-eyebrow">
            DATA PROTECTION
          </div>

          <h2>Backup & Restore</h2>

          <p>
            Export your Studio workspace or restore it from a
            previous backup.
          </p>
        </div>
      </div>

      <div className="backup-cards">
        {/* =================================================
            EXPORT
        ================================================= */}

        <article className="backup-card">
          <div className="backup-card-icon">
            <Download size={19} />
          </div>

          <div className="backup-card-content">
            <h3>Create backup</h3>

            <p>
              Export your projects, local settings, audio
              library, Beat Lab mappings, Piano Sampler
              mappings and Sample Pack records into one ZIP
              archive.
            </p>

            <ul className="backup-includes">
              <li>
                <CheckCircle2 size={14} />
                Projects and arrangements
              </li>

              <li>
                <CheckCircle2 size={14} />
                Piano Roll and project settings
              </li>

              <li>
                <CheckCircle2 size={14} />
                Audio files and mappings
              </li>

              <li>
                <CheckCircle2 size={14} />
                Sample Pack information
              </li>
            </ul>

            <button
              type="button"
              className="backup-primary-button"
              onClick={() => void handleCreateBackup()}
              disabled={busy}
            >
              {busy && progress?.phase === "export" ? (
                <LoaderCircle
                  size={16}
                  className="backup-spin"
                />
              ) : (
                <Download size={16} />
              )}

              Create full backup
            </button>

            {backupSize !== null && (
              <div className="backup-file-size">
                <FileArchive size={14} />

                Last backup size: {formatBytes(backupSize)}
              </div>
            )}
          </div>
        </article>

        {/* =================================================
            RESTORE
        ================================================= */}

        <article className="backup-card">
          <div className="backup-card-icon">
            <RefreshCw size={19} />
          </div>

          <div className="backup-card-content">
            <h3>Restore backup</h3>

            <p>
              Select a previously exported Studio ZIP backup.
              Missing assets, project data and mappings will
              be restored.
            </p>

            <div className="backup-restore-note">
              <ShieldCheck size={16} />

              <span>
                Restore uses a non-destructive merge.
                Existing project data is preserved.
              </span>
            </div>

            <input
              ref={backupInputRef}
              type="file"
              accept=".zip,application/zip"
              hidden
              onChange={handleBackupSelection}
            />

            <button
              type="button"
              className="backup-secondary-button"
              onClick={() =>
                backupInputRef.current?.click()
              }
              disabled={busy}
            >
              <Upload size={16} />
              Choose backup file
            </button>

            {selectedFile && (
              <div className="backup-selected-file">
                <FileArchive size={15} />

                <div>
                  <strong>{selectedFile.name}</strong>

                  <span>
                    {formatBytes(selectedFile.size)}
                  </span>
                </div>
              </div>
            )}

            <button
              type="button"
              className="backup-primary-button"
              onClick={() => void handleRestoreBackup()}
              disabled={busy || !selectedFile}
            >
              {busy && progress?.phase === "restore" ? (
                <LoaderCircle
                  size={16}
                  className="backup-spin"
                />
              ) : (
                <RotateCcw size={16} />
              )}

              Restore selected backup
            </button>
          </div>
        </article>
      </div>

      {/* ===================================================
          PROGRESS
      =================================================== */}

      {busy && progress && (
        <div className="backup-progress-card">
          <div className="backup-progress-heading">
            <LoaderCircle
              size={16}
              className="backup-spin"
            />

            <strong>{progress.message}</strong>

            <span>{progress.percent}%</span>
          </div>

          <div className="backup-progress-track">
            <div
              className="backup-progress-fill"
              style={{
                width: `${progress.percent}%`
              }}
            />
          </div>
        </div>
      )}

      {/* ===================================================
          FEEDBACK
      =================================================== */}

      {message && (
        <div className="backup-feedback backup-feedback-success">
          <CheckCircle2 size={17} />

          <span>{message}</span>
        </div>
      )}

      {error && (
        <div className="backup-feedback backup-feedback-error">
          <AlertTriangle size={17} />

          <span style={{ whiteSpace: "pre-line" }}>
            {error}
          </span>
        </div>
      )}

      {/* ===================================================
          RESTORE REPORT
      =================================================== */}

      {restoreResult && (
        <div className="backup-restore-report">
          <div className="backup-report-heading">
            <CheckCircle2 size={18} />

            <strong>Restore report</strong>
          </div>

          <div className="backup-report-grid">
            <div>
              <strong>
                {restoreResult.assetsRegistered}
              </strong>
              <span>Audio assets processed</span>
            </div>

            <div>
              <strong>{restoreResult.newAssets}</strong>
              <span>New audio files</span>
            </div>

            <div>
              <strong>{restoreResult.reusedAssets}</strong>
              <span>Reused duplicates</span>
            </div>

            <div>
              <strong>{restoreResult.drumMappings}</strong>
              <span>Beat Lab mappings</span>
            </div>

            <div>
              <strong>{restoreResult.pianoMappings}</strong>
              <span>Piano mappings</span>
            </div>

            <div>
              <strong>{restoreResult.samplePacks}</strong>
              <span>Sample Packs</span>
            </div>

            <div>
              <strong>{restoreResult.projectsAdded}</strong>
              <span>Projects added</span>
            </div>

            <div>
              <strong>
                {restoreResult.projectDataKeysAdded}
              </strong>
              <span>Project data entries restored</span>
            </div>
          </div>

          {restoreResult.warnings.length > 0 && (
            <div className="backup-warnings">
              <div>
                <AlertTriangle size={16} />

                <strong>
                  {restoreResult.warnings.length} warning(s)
                </strong>
              </div>

              {restoreResult.warnings.map(
                (warning, index) => (
                  <p key={`${index}-${warning}`}>
                    {warning}
                  </p>
                )
              )}
            </div>
          )}

          <button
            type="button"
            className="backup-reload-button"
            onClick={() => window.location.reload()}
          >
            <RefreshCw size={15} />
            Reload Studio
          </button>
        </div>
      )}

      {/* ===================================================
          FOOTER
      =================================================== */}

      <div className="backup-settings-footer">
        <HardDrive size={15} />

        <span>
          Backups are downloaded to your device. Store an
          additional copy on another drive or cloud storage.
        </span>
      </div>
    </section>
  );
}