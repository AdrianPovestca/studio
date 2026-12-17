import {
  useCallback,
  useEffect,
  useState
} from "react";

import {
  AlertTriangle,
  CheckCircle2,
  HardDrive,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  ShieldAlert,
  ArrowLeft
} from "lucide-react";

import {
  formatStorageBytes,
  getStoragePressureMessage,
  getStudioStorageStatus,
  requestStudioStoragePersistence
} from "../audio/StorageManager";

import type {
  StudioStorageStatus
} from "../audio/StorageManager";

import BackupSettings from "./BackupSettings";

import "./StorageSettings.css";

/* =========================================================
   TYPES
========================================================= */

type Props = {
  onBack: () => void;
};

/* =========================================================
   HELPERS
========================================================= */

function getPersistenceLabel(
  status: StudioStorageStatus
): string {
  if (status.persistent === true) {
    return "Persistent storage enabled";
  }

  if (status.persistent === false) {
    return "Persistent storage not enabled";
  }

  return "Persistence status unavailable";
}

/* =========================================================
   COMPONENT
========================================================= */

export default function StorageSettings({
  onBack
}: Props) {
  const [status, setStatus] =
    useState<StudioStorageStatus | null>(null);

  const [loading, setLoading] = useState(true);

  const [requesting, setRequesting] = useState(false);

  const [message, setMessage] = useState("");

  const [error, setError] = useState("");

  /* =======================================================
     REFRESH STORAGE STATUS
  ======================================================= */

  const refreshStatus = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      const result = await getStudioStorageStatus();

      setStatus(result);
    } catch (refreshError) {
      console.error(
        "Could not refresh Studio storage status:",
        refreshError
      );

      setError(
        refreshError instanceof Error
          ? refreshError.message
          : "Could not read browser storage information."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  /* =======================================================
     REQUEST PERSISTENT STORAGE
  ======================================================= */

  async function handleRequestPersistence(): Promise<void> {
    setRequesting(true);
    setMessage("");
    setError("");

    try {
      const result =
        await requestStudioStoragePersistence();

      if (!result.supported) {
        setMessage(
          "This browser does not support persistent storage requests."
        );
      } else if (
        result.alreadyPersistent ||
        result.granted
      ) {
        setMessage(
          "Persistent storage is enabled for this application."
        );
      } else {
        setMessage(
          "The browser did not grant persistent storage. Your application can still work, but browser storage may be more likely to be cleared automatically."
        );
      }

      await refreshStatus();
    } catch (requestError) {
      console.error(
        "Could not request persistent storage:",
        requestError
      );

      setError(
        requestError instanceof Error
          ? requestError.message
          : "Could not request persistent storage."
      );
    } finally {
      setRequesting(false);
    }
  }

  /* =======================================================
     DERIVED STORAGE DATA
  ======================================================= */

  const usagePercent = status?.usagePercent ?? null;

  const progressWidth =
    usagePercent === null
      ? 0
      : Math.max(
          0,
          Math.min(100, usagePercent)
        );

  /* =======================================================
     RENDER
  ======================================================= */

  return (
    <section className="storage-settings">
      <header className="storage-settings-header">
        <div>
          <div className="storage-settings-eyebrow">
            STUDIO SETTINGS
          </div>

          <h1>Storage</h1>

          <p>
            Monitor browser storage and protect your local
            music projects.
          </p>
        </div>

        <button
          type="button"
          className="storage-back-button"
          onClick={onBack}
        >
          <ArrowLeft size={16} />
          Back
        </button>
      </header>

      {/* =================================================
          FEEDBACK
      ================================================= */}

      {error && (
        <div className="storage-feedback storage-feedback-error">
          <AlertTriangle size={17} />
          <span>{error}</span>
        </div>
      )}

      {message && (
        <div className="storage-feedback storage-feedback-message">
          <CheckCircle2 size={17} />
          <span>{message}</span>
        </div>
      )}

      {/* =================================================
          STORAGE CARDS
      ================================================= */}

      <div className="storage-settings-grid">
        {/* BROWSER STORAGE */}

        <section className="storage-card-main">
          <div className="storage-card-heading">
            <div className="storage-card-icon">
              <HardDrive size={19} />
            </div>

            <div>
              <h2>Browser storage</h2>

              <p>
                Estimated usage for this website
              </p>
            </div>

            <button
              type="button"
              className="storage-refresh-button"
              onClick={() => void refreshStatus()}
              disabled={loading}
              aria-label="Refresh storage information"
              title="Refresh storage information"
            >
              {loading ? (
                <LoaderCircle
                  size={16}
                  className="storage-spin"
                />
              ) : (
                <RefreshCw size={16} />
              )}
            </button>
          </div>

          {loading && !status ? (
            <div className="storage-loading">
              <LoaderCircle
                size={18}
                className="storage-spin"
              />

              Reading browser storage...
            </div>
          ) : status && !status.supported ? (
            <div className="storage-unavailable">
              <AlertTriangle size={19} />

              <div>
                <strong>
                  Storage estimate unavailable
                </strong>

                <p>
                  This browser does not provide the Storage
                  Estimate API. Studio can still use local
                  storage, but cannot display a reliable usage
                  estimate here.
                </p>
              </div>
            </div>
          ) : status ? (
            <>
              <div className="storage-usage-summary">
                <div>
                  <span className="storage-value-label">
                    USED
                  </span>

                  <strong>
                    {formatStorageBytes(
                      status.usageBytes
                    )}
                  </strong>
                </div>

                <div className="storage-usage-separator" />

                <div>
                  <span className="storage-value-label">
                    ESTIMATED QUOTA
                  </span>

                  <strong>
                    {formatStorageBytes(
                      status.quotaBytes
                    )}
                  </strong>
                </div>
              </div>

              <div className="storage-progress-heading">
                <span>Storage usage</span>

                <strong>
                  {usagePercent === null
                    ? "Unavailable"
                    : `${usagePercent.toFixed(1)}%`}
                </strong>
              </div>

              <div
                className={`storage-progress-track ${
                  status.pressure
                }`}
                role="progressbar"
                aria-label="Browser storage usage"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={usagePercent ?? 0}
              >
                <div
                  className="storage-progress-fill"
                  style={{
                    width: `${progressWidth}%`
                  }}
                />
              </div>

              <div className="storage-remaining">
                <span>
                  Estimated remaining space
                </span>

                <strong>
                  {formatStorageBytes(
                    status.remainingBytes
                  )}
                </strong>
              </div>

              <div
                className={`storage-pressure-message ${status.pressure}`}
              >
                {status.pressure === "normal" ? (
                  <CheckCircle2 size={17} />
                ) : (
                  <AlertTriangle size={17} />
                )}

                <span>
                  {getStoragePressureMessage(
                    status.pressure
                  )}
                </span>
              </div>
            </>
          ) : (
            <div className="storage-unavailable">
              <AlertTriangle size={19} />

              <span>
                Storage information could not be loaded.
              </span>
            </div>
          )}

          <p className="storage-footnote">
            These figures are estimates for the entire
            website origin. They can include Studio data,
            browser caches and data from other features on
            the same origin. They are not an exact measurement
            of audio files alone.
          </p>
        </section>

        {/* STORAGE PROTECTION */}

        <section className="storage-card-persistence">
          <div className="storage-card-heading">
            <div className="storage-card-icon">
              {status?.persistent ? (
                <ShieldCheck size={19} />
              ) : (
                <ShieldAlert size={19} />
              )}
            </div>

            <div>
              <h2>Storage protection</h2>

              <p>
                Reduce the risk of automatic browser cleanup
              </p>
            </div>
          </div>

          <div
            className={`storage-persistence-status ${
              status?.persistent
                ? "enabled"
                : "disabled"
            }`}
          >
            {status?.persistent ? (
              <CheckCircle2 size={17} />
            ) : (
              <ShieldAlert size={17} />
            )}

            <strong>
              {status
                ? getPersistenceLabel(status)
                : "Checking persistence..."}
            </strong>
          </div>

          <p className="storage-persistence-description">
            Persistent storage asks the browser to protect
            this website's stored data from automatic
            eviction when device storage becomes low. The
            browser decides whether to grant the request.
          </p>

          <button
            type="button"
            className="storage-persistence-button"
            onClick={() =>
              void handleRequestPersistence()
            }
            disabled={
              requesting ||
              loading ||
              !status?.persistenceSupported ||
              status.persistent === true
            }
          >
            {requesting ? (
              <LoaderCircle
                size={16}
                className="storage-spin"
              />
            ) : (
              <ShieldCheck size={16} />
            )}

            {status?.persistent
              ? "Protection enabled"
              : requesting
                ? "Requesting..."
                : "Enable persistent storage"}
          </button>

          {!status?.persistenceSupported && status && (
            <p className="storage-footnote">
              This browser does not expose the persistent
              storage request API.
            </p>
          )}

          <div className="storage-important-note">
            <strong>Important</strong>

            <p>
              Persistent storage is not a backup. It does
              not protect against manually clearing browser
              data, device failure or accidental deletion.
              Keep independent project backups.
            </p>
          </div>
        </section>
      </div>

      {/* =================================================
          STORAGE STATUS
      ================================================= */}

      <section className="storage-status-footer">
        <div>
          <span className="storage-status-dot" />

          Local-first storage
        </div>

        <span>
          {status
            ? `Last checked ${new Date(
                status.checkedAt
              ).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit"
              })}`
            : "Storage status not checked"}
        </span>
      </section>

      {/* =================================================
          BACKUP AND RESTORE
      ================================================= */}

      <BackupSettings />
    </section>
  );
}