/* =========================================================
   STUDIO — LEGACY SAMPLE REPAIR
   Repairs drum mappings pointing to missing master assets.
   Legacy source: studio-sample-bank / drum-samples.
========================================================= */

import {
  getStudioAudioBlob,
  initializeStudioLibrary,
  listDrumSampleMappings,
  registerDrumSample,
  removeDrumSampleMapping
} from "./StudioLibrary";

import type {
  StudioDrumSampleMapping
} from "./StudioLibrary";

/* =========================================================
   TYPES
========================================================= */

type LegacyDrumSample = {
  id: string;
  lane: "kick" | "snare" | "hat";
  name: string;
  mimeType: string;
  size: number;
  velocityMin: number;
  velocityMax: number;
  createdAt: string;
  blob: Blob;
};

export interface StudioSampleRepairResult {
  checked: number;
  alreadyHealthy: number;
  repaired: number;
  unresolved: number;
  warnings: string[];
}

/* =========================================================
   CONSTANTS
========================================================= */

const LEGACY_DATABASE = "studio-sample-bank";
const LEGACY_STORE = "drum-samples";

/* =========================================================
   VALIDATION
========================================================= */

function isValidLane(
  lane: unknown
): lane is LegacyDrumSample["lane"] {
  return (
    lane === "kick" ||
    lane === "snare" ||
    lane === "hat"
  );
}

function normalizeVelocity(
  minimum: unknown,
  maximum: unknown
): { min: number; max: number } {
  if (
    typeof minimum === "number" &&
    typeof maximum === "number" &&
    Number.isInteger(minimum) &&
    Number.isInteger(maximum) &&
    minimum >= 1 &&
    maximum <= 127 &&
    minimum <= maximum
  ) {
    return {
      min: minimum,
      max: maximum
    };
  }

  return {
    min: 1,
    max: 127
  };
}

/* =========================================================
   LEGACY DATABASE
========================================================= */

async function legacyDatabaseExists(): Promise<boolean | null> {
  const databaseFactory = indexedDB as IDBFactory & {
    databases?: () => Promise<Array<{ name?: string }>>;
  };

  if (typeof databaseFactory.databases !== "function") {
    return null;
  }

  try {
    const databases = await databaseFactory.databases();

    return databases.some(
      (database) => database.name === LEGACY_DATABASE
    );
  } catch {
    return null;
  }
}

function readLegacyDrumSamples(): Promise<LegacyDrumSample[]> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(LEGACY_DATABASE);

    request.onsuccess = () => {
      const database = request.result;

      if (!database.objectStoreNames.contains(LEGACY_STORE)) {
        database.close();
        resolve([]);
        return;
      }

      const transaction = database.transaction(
        LEGACY_STORE,
        "readonly"
      );

      const readRequest = transaction
        .objectStore(LEGACY_STORE)
        .getAll();

      let samples: LegacyDrumSample[] = [];

      readRequest.onsuccess = () => {
        samples = (readRequest.result as unknown[]).filter(
          (value): value is LegacyDrumSample => {
            if (
              typeof value !== "object" ||
              value === null
            ) {
              return false;
            }

            const sample = value as Partial<LegacyDrumSample>;

            return (
              typeof sample.id === "string" &&
              sample.id.length > 0 &&
              isValidLane(sample.lane) &&
              sample.blob instanceof Blob
            );
          }
        );
      };

      readRequest.onerror = () => {
        database.close();

        reject(
          readRequest.error ||
            new Error("Could not read the legacy drum sample bank.")
        );
      };

      transaction.oncomplete = () => {
        database.close();
        resolve(samples);
      };

      transaction.onerror = () => {
        database.close();

        reject(
          transaction.error ||
            new Error("Could not read the legacy drum sample bank.")
        );
      };

      transaction.onabort = () => {
        database.close();

        reject(
          transaction.error ||
            new Error("Reading the legacy drum sample bank was interrupted.")
        );
      };
    };

    request.onerror = () => {
      reject(
        request.error ||
          new Error("Could not open the legacy drum sample database.")
      );
    };

    request.onblocked = () => {
      reject(
        new Error(
          "The legacy drum sample database is blocked by another browser tab."
        )
      );
    };
  });
}

/* =========================================================
   REPAIR ONE MAPPING
========================================================= */

async function repairMapping(
  mapping: StudioDrumSampleMapping,
  legacySample: LegacyDrumSample
): Promise<void> {
  if (!isValidLane(mapping.lane)) {
    throw new Error(
      `The existing mapping "${mapping.name}" has an invalid drum lane.`
    );
  }

  if (legacySample.lane !== mapping.lane) {
    throw new Error(
      `The legacy sample lane does not match the mapping "${mapping.name}".`
    );
  }

  const velocity = normalizeVelocity(
    mapping.velocityMin,
    mapping.velocityMax
  );

  const mimeType =
    mapping.mimeType ||
    legacySample.mimeType ||
    legacySample.blob.type ||
    "audio/unknown";

  const registration = await registerDrumSample(
    legacySample.blob,
    {
      lane: mapping.lane,
      name: mapping.name || legacySample.name,
      mimeType,
      velocityMin: velocity.min,
      velocityMax: velocity.max,
      createdAt:
        mapping.createdAt ||
        legacySample.createdAt ||
        new Date().toISOString()
    }
  );

  /*
   * Verify that the replacement mapping points to a
   * readable master asset before removing the old mapping.
   */
  const replacementBlob = await getStudioAudioBlob(
    registration.mapping.assetId
  );

  if (!replacementBlob) {
    throw new Error(
      `The replacement audio asset for "${mapping.name}" could not be verified.`
    );
  }

  /*
   * The old mapping is removed only after the replacement
   * has been successfully registered and verified.
   */
  if (registration.mapping.id !== mapping.id) {
    await removeDrumSampleMapping(mapping.id);
  }

  /*
   * Final verification of the current database mapping.
   */
  const finalBlob = await getStudioAudioBlob(
    registration.mapping.assetId
  );

  if (!finalBlob) {
    throw new Error(
      `The repaired mapping "${mapping.name}" still has no readable audio asset.`
    );
  }
}

/* =========================================================
   PUBLIC REPAIR API
========================================================= */

/**
 * Checks all Beat Lab mappings.
 *
 * Healthy mappings remain unchanged.
 * Broken mappings are rebuilt using their original legacy
 * audio Blob when that Blob is still available.
 *
 * No master audio asset is deleted.
 */
export async function repairMissingDrumSampleAssets(): Promise<StudioSampleRepairResult> {
  await initializeStudioLibrary();

  const mappings = await listDrumSampleMappings();

  const result: StudioSampleRepairResult = {
    checked: mappings.length,
    alreadyHealthy: 0,
    repaired: 0,
    unresolved: 0,
    warnings: []
  };

  if (mappings.length === 0) {
    return result;
  }

  const databaseExists = await legacyDatabaseExists();

  if (databaseExists === false) {
    for (const mapping of mappings) {
      const blob = await getStudioAudioBlob(
        mapping.assetId
      );

      if (blob) {
        result.alreadyHealthy++;
        continue;
      }

      result.unresolved++;

      result.warnings.push(
        `Beat Lab mapping "${mapping.name}" points to a missing audio asset, and the legacy sample database does not exist.`
      );
    }

    return result;
  }

  const legacySamples = await readLegacyDrumSamples();

  const legacyById = new Map(
    legacySamples.map((sample) => [
      sample.id,
      sample
    ])
  );

  for (const mapping of mappings) {
    const currentBlob = await getStudioAudioBlob(
      mapping.assetId
    );

    if (currentBlob) {
      result.alreadyHealthy++;
      continue;
    }

    const legacySample = legacyById.get(mapping.id);

    if (!legacySample) {
      result.unresolved++;

      result.warnings.push(
        `Beat Lab mapping "${mapping.name}" has no master asset and no matching legacy audio file.`
      );

      continue;
    }

    try {
      await repairMapping(
        mapping,
        legacySample
      );

      result.repaired++;
    } catch (error) {
      result.unresolved++;

      result.warnings.push(
        `Could not repair "${mapping.name}": ${
          error instanceof Error
            ? error.message
            : "Unknown repair error."
        }`
      );
    }
  }

  return result;
}