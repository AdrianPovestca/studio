/* =========================================================
   STUDIO — STORAGE MANAGEMENT
   Monitors browser storage and persistence.
   Does not delete or modify user data.
========================================================= */

export type StoragePressure =
  | "normal"
  | "warning"
  | "critical"
  | "unknown";

export interface StudioStorageStatus {
  supported: boolean;

  usageBytes: number | null;
  quotaBytes: number | null;
  remainingBytes: number | null;
  usagePercent: number | null;

  persistent: boolean | null;
  persistenceSupported: boolean;

  pressure: StoragePressure;

  checkedAt: string;
}

export interface StudioPersistenceResult {
  supported: boolean;
  alreadyPersistent: boolean;
  granted: boolean;
}

type StorageEstimateResult = {
  usage?: number;
  quota?: number;
  usageDetails?: Record<string, number>;
};

type BrowserStorageAPI = {
  estimate?: () => Promise<StorageEstimateResult>;

  persisted?: () => Promise<boolean>;

  persist?: () => Promise<boolean>;
};

/* =========================================================
   INTERNAL HELPERS
========================================================= */

function getBrowserStorage(): BrowserStorageAPI | null {
  if (
    typeof navigator === "undefined" ||
    !("storage" in navigator)
  ) {
    return null;
  }

  return navigator.storage as BrowserStorageAPI;
}

function isValidByteValue(
  value: unknown
): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0
  );
}

function calculatePressure(
  usagePercent: number | null
): StoragePressure {
  if (usagePercent === null) {
    return "unknown";
  }

  if (usagePercent >= 90) {
    return "critical";
  }

  if (usagePercent >= 80) {
    return "warning";
  }

  return "normal";
}

function createUnavailableStatus(): StudioStorageStatus {
  return {
    supported: false,

    usageBytes: null,
    quotaBytes: null,
    remainingBytes: null,
    usagePercent: null,

    persistent: null,
    persistenceSupported: false,

    pressure: "unknown",

    checkedAt: new Date().toISOString()
  };
}

/* =========================================================
   STORAGE STATUS
========================================================= */

/**
 * Reads the browser's estimated storage usage and quota.
 *
 * Important:
 * These figures describe storage for the current origin,
 * not exclusively Studio's audio library.
 */
export async function getStudioStorageStatus(): Promise<StudioStorageStatus> {
  const storage = getBrowserStorage();

  if (!storage || typeof storage.estimate !== "function") {
    return createUnavailableStatus();
  }

  const estimate = await storage.estimate();

  const usageBytes = isValidByteValue(estimate.usage)
    ? estimate.usage
    : null;

  const quotaBytes = isValidByteValue(estimate.quota)
    ? estimate.quota
    : null;

  const remainingBytes =
    usageBytes !== null && quotaBytes !== null
      ? Math.max(0, quotaBytes - usageBytes)
      : null;

  const usagePercent =
    usageBytes !== null &&
    quotaBytes !== null &&
    quotaBytes > 0
      ? Math.min(
          100,
          Math.round((usageBytes / quotaBytes) * 1000) / 10
        )
      : null;

  let persistent: boolean | null = null;

  if (typeof storage.persisted === "function") {
    try {
      persistent = await storage.persisted();
    } catch (error) {
      console.warn(
        "Could not read browser storage persistence:",
        error
      );
    }
  }

  return {
    supported: true,

    usageBytes,
    quotaBytes,
    remainingBytes,
    usagePercent,

    persistent,

    persistenceSupported:
      typeof storage.persist === "function",

    pressure: calculatePressure(usagePercent),

    checkedAt: new Date().toISOString()
  };
}

/* =========================================================
   STORAGE PERSISTENCE
========================================================= */

/**
 * Requests persistent storage from the browser.
 *
 * This function should be called after an explicit user
 * interaction, for example by clicking a button.
 *
 * A successful request reduces the risk of automatic
 * storage eviction. It does not replace a backup.
 */
export async function requestStudioStoragePersistence(): Promise<StudioPersistenceResult> {
  const storage = getBrowserStorage();

  if (!storage) {
    return {
      supported: false,
      alreadyPersistent: false,
      granted: false
    };
  }

  if (typeof storage.persisted === "function") {
    try {
      const alreadyPersistent = await storage.persisted();

      if (alreadyPersistent) {
        return {
          supported: true,
          alreadyPersistent: true,
          granted: true
        };
      }
    } catch (error) {
      console.warn(
        "Could not check existing storage persistence:",
        error
      );
    }
  }

  if (typeof storage.persist !== "function") {
    return {
      supported: false,
      alreadyPersistent: false,
      granted: false
    };
  }

  try {
    const granted = await storage.persist();

    return {
      supported: true,
      alreadyPersistent: false,
      granted
    };
  } catch (error) {
    console.error(
      "Could not request persistent storage:",
      error
    );

    return {
      supported: true,
      alreadyPersistent: false,
      granted: false
    };
  }
}

/* =========================================================
   FORMATTING
========================================================= */

export function formatStorageBytes(
  bytes: number | null
): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) {
    return "Unavailable";
  }

  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }

  if (bytes < 1024 ** 2) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }

  if (bytes < 1024 ** 3) {
    return `${(bytes / 1024 ** 2).toFixed(2)} MB`;
  }

  if (bytes < 1024 ** 4) {
    return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  }

  return `${(bytes / 1024 ** 4).toFixed(2)} TB`;
}

/* =========================================================
   STATUS MESSAGES
========================================================= */

export function getStoragePressureMessage(
  pressure: StoragePressure
): string {
  switch (pressure) {
    case "normal":
      return "Browser storage usage is within the normal range.";

    case "warning":
      return "Storage usage is high. Export a backup before importing large audio libraries.";

    case "critical":
      return "Storage usage is very high. Avoid importing more audio until you have reviewed your storage and created a backup.";

    default:
      return "Storage usage could not be estimated by this browser.";
  }
}