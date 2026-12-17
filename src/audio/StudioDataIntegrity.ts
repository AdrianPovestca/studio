/* =========================================================
   STUDIO — DATA INTEGRITY
   Protects shared audio assets and project-local data.
========================================================= */

export interface StudioAssetDeletionResult {
  assetExists: boolean;
  deleted: boolean;
  references: string[];
}

export interface ProjectCleanupResult {
  removedKeys: number;
}

type StoredAudioAsset = {
  id: string;
  name: string;
  contentHash?: string;
  blob?: Blob;
};

type ContentIndexEntry = {
  contentHash: string;
  assetId: string;
};

type DrumMapping = {
  id: string;
  assetId: string;
  lane: string;
  name: string;
};

type PianoMapping = {
  id: string;
  assetId: string;
  rootMidi: number;
  name: string;
};

type PackItem = {
  assetId: string;
  name: string;
};

type SamplePack = {
  id: string;
  name: string;
  archiveName: string;
  items: PackItem[];
};

type ObjectStoreDefinition = {
  name: string;
  keyPath: string;
};

const LOCAL_DATABASE = "studio-local-library";
const LOCAL_STORE = "audio-assets";

const UNIFIED_DATABASE = "studio-unified-library";

const CONTENT_INDEX_STORE = "content-index";
const DRUM_MAPPING_STORE = "drum-samples";
const PIANO_MAPPING_STORE = "piano-samples";

const PACK_DATABASE = "studio-sample-packs";
const PACK_STORE = "packs";

const LOCAL_STORES: ObjectStoreDefinition[] = [
  {
    name: LOCAL_STORE,
    keyPath: "id"
  }
];

const UNIFIED_STORES: ObjectStoreDefinition[] = [
  {
    name: CONTENT_INDEX_STORE,
    keyPath: "contentHash"
  },
  {
    name: DRUM_MAPPING_STORE,
    keyPath: "id"
  },
  {
    name: PIANO_MAPPING_STORE,
    keyPath: "id"
  },
  {
    name: "migration-meta",
    keyPath: "key"
  }
];

const PACK_STORES: ObjectStoreDefinition[] = [
  {
    name: PACK_STORE,
    keyPath: "id"
  }
];

const PROJECT_STORAGE_PREFIXES = [
  "studio-arrangement-",
  "studio-project-audio:",
  "studio-project-piano:",
  "studio-project-mixer:",
  "studio-midi-roll-"
];

const ASSET_REFERENCE_PROPERTIES = new Set([
  "assetid",
  "audioassetid",
  "sampleassetid",
  "sourceassetid",
  "assetids",
  "audioassetids",
  "sampleassetids"
]);

/* =========================================================
   GENERAL HELPERS
========================================================= */

function isRecord(
  value: unknown
): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function uniqueReferences(
  references: string[]
): string[] {
  return [...new Set(references)];
}

function getProjectStorageDescription(
  key: string
): string {
  if (key.startsWith("studio-arrangement-")) {
    const projectId = key.slice(
      "studio-arrangement-".length
    );

    return `Arrangement "${projectId}"`;
  }

  if (key.startsWith("studio-project-audio:")) {
    const projectId = key.slice(
      "studio-project-audio:".length
    );

    return `Project audio settings "${projectId}"`;
  }

  if (key.startsWith("studio-project-piano:")) {
    const projectId = key.slice(
      "studio-project-piano:".length
    );

    return `Project piano settings "${projectId}"`;
  }

  if (key.startsWith("studio-project-mixer:")) {
    const projectId = key.slice(
      "studio-project-mixer:".length
    );

    return `Project mixer settings "${projectId}"`;
  }

  if (key.startsWith("studio-midi-roll-")) {
    const projectAndTrack = key.slice(
      "studio-midi-roll-".length
    );

    return `Piano Roll "${projectAndTrack}"`;
  }

  if (key === "studio-projects") {
    return "Project list";
  }

  return `Project data "${key}"`;
}

/* =========================================================
   DATABASE CONNECTION
========================================================= */

function openDatabase(
  name: string,
  version: number,
  stores: ObjectStoreDefinition[]
): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(
      new Error("This browser does not support IndexedDB.")
    );
  }

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, version);

    request.onupgradeneeded = () => {
      const database = request.result;

      for (const definition of stores) {
        if (
          !database.objectStoreNames.contains(
            definition.name
          )
        ) {
          database.createObjectStore(definition.name, {
            keyPath: definition.keyPath
          });
        }
      }
    };

    request.onsuccess = () => {
      const database = request.result;

      const missingStores = stores
        .filter(
          (definition) =>
            !database.objectStoreNames.contains(
              definition.name
            )
        )
        .map((definition) => definition.name);

      if (missingStores.length > 0) {
        database.close();

        reject(
          new Error(
            `Database "${name}" is missing required stores: ${missingStores.join(", ")}.`
          )
        );

        return;
      }

      database.onversionchange = () => {
        database.close();
      };

      resolve(database);
    };

    request.onerror = () => {
      reject(
        request.error ||
          new Error(`Could not open database "${name}".`)
      );
    };

    request.onblocked = () => {
      reject(
        new Error(
          `Database "${name}" is blocked by another browser tab. Close other Studio tabs and try again.`
        )
      );
    };
  });
}

/* =========================================================
   INDEXEDDB HELPERS
========================================================= */

function readAll<T>(
  database: IDBDatabase,
  storeName: string
): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(
      storeName,
      "readonly"
    );

    const request = transaction
      .objectStore(storeName)
      .getAll();

    let records: T[] = [];

    request.onsuccess = () => {
      records = request.result as T[];
    };

    request.onerror = () => {
      reject(
        request.error ||
          new Error(`Could not read "${storeName}".`)
      );
    };

    transaction.oncomplete = () => {
      resolve(records);
    };

    transaction.onerror = () => {
      reject(
        transaction.error ||
          new Error(`Could not read "${storeName}".`)
      );
    };

    transaction.onabort = () => {
      reject(
        transaction.error ||
          new Error(
            `Reading "${storeName}" was interrupted.`
          )
      );
    };
  });
}

function readOne<T>(
  database: IDBDatabase,
  storeName: string,
  key: IDBValidKey
): Promise<T | null> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(
      storeName,
      "readonly"
    );

    const request = transaction
      .objectStore(storeName)
      .get(key);

    let record: T | null = null;

    request.onsuccess = () => {
      record =
        (request.result as T | undefined) || null;
    };

    request.onerror = () => {
      reject(
        request.error ||
          new Error(`Could not read "${storeName}".`)
      );
    };

    transaction.oncomplete = () => {
      resolve(record);
    };

    transaction.onerror = () => {
      reject(
        transaction.error ||
          new Error(`Could not read "${storeName}".`)
      );
    };
  });
}

function deleteOne(
  database: IDBDatabase,
  storeName: string,
  key: IDBValidKey
): Promise<void> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(
      storeName,
      "readwrite"
    );

    transaction.objectStore(storeName).delete(key);

    transaction.oncomplete = () => {
      resolve();
    };

    transaction.onerror = () => {
      reject(
        transaction.error ||
          new Error(
            `Could not delete from "${storeName}".`
          )
      );
    };

    transaction.onabort = () => {
      reject(
        transaction.error ||
          new Error(
            `Deletion from "${storeName}" was interrupted.`
          )
      );
    };
  });
}

/* =========================================================
   PROJECT STORAGE REFERENCES
========================================================= */

/**
 * Recursively searches saved project data for known asset
 * reference properties. This also protects future project
 * settings that store asset IDs in nested objects.
 */
function findAssetReferencesInValue(
  value: unknown,
  assetId: string,
  path = "root",
  depth = 0
): string[] {
  if (depth > 30 || value === null || value === undefined) {
    return [];
  }

  if (Array.isArray(value)) {
    const references: string[] = [];

    value.forEach((item, index) => {
      references.push(
        ...findAssetReferencesInValue(
          item,
          assetId,
          `${path}[${index}]`,
          depth + 1
        )
      );
    });

    return references;
  }

  if (!isRecord(value)) {
    return [];
  }

  const references: string[] = [];

  for (const [key, child] of Object.entries(value)) {
    const childPath = `${path}.${key}`;
    const normalizedKey = key.toLowerCase();

    if (
      ASSET_REFERENCE_PROPERTIES.has(normalizedKey)
    ) {
      if (child === assetId) {
        references.push(childPath);
        continue;
      }

      if (
        Array.isArray(child) &&
        child.some((item) => item === assetId)
      ) {
        references.push(childPath);
        continue;
      }
    }

    references.push(
      ...findAssetReferencesInValue(
        child,
        assetId,
        childPath,
        depth + 1
      )
    );
  }

  return references;
}

function findProjectStorageReferences(
  assetId: string
): string[] {
  const references: string[] = [];

  try {
    const keys: string[] = [];

    for (
      let index = 0;
      index < localStorage.length;
      index++
    ) {
      const key = localStorage.key(index);

      if (!key) {
        continue;
      }

      const isProjectData =
        key === "studio-projects" ||
        PROJECT_STORAGE_PREFIXES.some((prefix) =>
          key.startsWith(prefix)
        ) ||
        (
          key.startsWith("studio-project-") &&
          key.includes(":")
        );

      if (isProjectData) {
        keys.push(key);
      }
    }

    for (const key of keys) {
      const raw = localStorage.getItem(key);

      if (raw === null) {
        continue;
      }

      let parsed: unknown;

      try {
        parsed = JSON.parse(raw);
      } catch {
        references.push(
          `Unverified project data (${key})`
        );

        continue;
      }

      const paths = findAssetReferencesInValue(
        parsed,
        assetId
      );

      const description =
        getProjectStorageDescription(key);

      for (const path of paths) {
        references.push(
          `${description} — ${path}`
        );
      }
    }
  } catch (error) {
    console.error(
      "Could not inspect project-local storage:",
      error
    );

    references.push(
      "Unverified project data — local storage could not be inspected"
    );
  }

  return references;
}

/* =========================================================
   COLLECT ALL ASSET REFERENCES
========================================================= */

async function collectAssetReferences(
  unifiedDatabase: IDBDatabase,
  packDatabase: IDBDatabase,
  assetId: string
): Promise<string[]> {
  const [
    drumMappings,
    pianoMappings,
    packs
  ] = await Promise.all([
    readAll<DrumMapping>(
      unifiedDatabase,
      DRUM_MAPPING_STORE
    ),
    readAll<PianoMapping>(
      unifiedDatabase,
      PIANO_MAPPING_STORE
    ),
    readAll<SamplePack>(
      packDatabase,
      PACK_STORE
    )
  ]);

  const references: string[] = [];

  /* -------------------------
     BEAT LAB REFERENCES
  ------------------------- */

  for (const mapping of drumMappings) {
    if (
      !isRecord(mapping) ||
      typeof mapping.assetId !== "string"
    ) {
      references.push(
        "Unverified Beat Lab sample mapping"
      );

      continue;
    }

    if (mapping.assetId === assetId) {
      references.push(
        `Beat Lab — ${mapping.lane || "drum"}: ${mapping.name || "Unnamed sample"}`
      );
    }
  }

  /* -------------------------
     PIANO SAMPLER REFERENCES
  ------------------------- */

  for (const mapping of pianoMappings) {
    if (
      !isRecord(mapping) ||
      typeof mapping.assetId !== "string"
    ) {
      references.push(
        "Unverified Piano Sampler mapping"
      );

      continue;
    }

    if (mapping.assetId === assetId) {
      const rootMidi =
        typeof mapping.rootMidi === "number"
          ? ` (MIDI ${mapping.rootMidi})`
          : "";

      references.push(
        `Piano Sampler — ${mapping.name || "Unnamed sample"}${rootMidi}`
      );
    }
  }

  /* -------------------------
     SAMPLE PACK REFERENCES
  ------------------------- */

  for (const pack of packs) {
    if (
      !isRecord(pack) ||
      !Array.isArray(pack.items)
    ) {
      references.push(
        "Unverified Sample Pack record"
      );

      continue;
    }

    const packName =
      typeof pack.name === "string" && pack.name.trim()
        ? pack.name
        : typeof pack.archiveName === "string"
          ? pack.archiveName
          : "Unnamed pack";

    for (const item of pack.items) {
      if (
        !isRecord(item) ||
        typeof item.assetId !== "string"
      ) {
        references.push(
          `Unverified item in Sample Pack "${packName}"`
        );

        continue;
      }

      if (item.assetId === assetId) {
        references.push(
          `Sample Pack "${packName}" — ${item.name || "Unnamed audio file"}`
        );
      }
    }
  }

  /* -------------------------
     PROJECT AND ARRANGEMENT REFERENCES
  ------------------------- */

  references.push(
    ...findProjectStorageReferences(assetId)
  );

  return uniqueReferences(references);
}

/* =========================================================
   SAFE AUDIO ASSET DELETION
========================================================= */

/**
 * Deletes an audio asset only when every known reference
 * can be inspected and no reference uses the asset.
 *
 * The databases and localStorage cannot participate in one
 * atomic transaction. Therefore, failures stop the deletion
 * rather than pretending that it completed successfully.
 */
export async function deleteStudioAudioAssetSafely(
  assetId: string
): Promise<StudioAssetDeletionResult> {
  if (!assetId.trim()) {
    throw new Error("An audio asset ID is required.");
  }

  const openedDatabases: IDBDatabase[] = [];

  try {
    const localDatabase = await openDatabase(
      LOCAL_DATABASE,
      1,
      LOCAL_STORES
    );

    openedDatabases.push(localDatabase);

    const unifiedDatabase = await openDatabase(
      UNIFIED_DATABASE,
      1,
      UNIFIED_STORES
    );

    openedDatabases.push(unifiedDatabase);

    const packDatabase = await openDatabase(
      PACK_DATABASE,
      1,
      PACK_STORES
    );

    openedDatabases.push(packDatabase);

    const asset = await readOne<StoredAudioAsset>(
      localDatabase,
      LOCAL_STORE,
      assetId
    );

    if (!asset) {
      return {
        assetExists: false,
        deleted: false,
        references: []
      };
    }

    const references = await collectAssetReferences(
      unifiedDatabase,
      packDatabase,
      assetId
    );

    if (references.length > 0) {
      return {
        assetExists: true,
        deleted: false,
        references
      };
    }

    /*
     * Remove index entries first.
     *
     * If index cleanup fails, the audio Blob remains intact.
     * If the following Blob deletion fails, StudioLibrary's
     * next initialization can rebuild the content index.
     */
    const indexEntries = await readAll<ContentIndexEntry>(
      unifiedDatabase,
      CONTENT_INDEX_STORE
    );

    const matchingEntries = indexEntries.filter(
      (entry) =>
        isRecord(entry) &&
        entry.assetId === assetId &&
        typeof entry.contentHash === "string"
    );

    for (const entry of matchingEntries) {
      await deleteOne(
        unifiedDatabase,
        CONTENT_INDEX_STORE,
        entry.contentHash
      );
    }

    /*
     * Final master asset deletion.
     */
    await deleteOne(
      localDatabase,
      LOCAL_STORE,
      assetId
    );

    return {
      assetExists: true,
      deleted: true,
      references: []
    };
  } finally {
    for (const database of openedDatabases) {
      database.close();
    }
  }
}

/* =========================================================
   PROJECT DATA CLEANUP
========================================================= */

/**
 * Removes all known localStorage data for one project.
 *
 * If removal fails partway through, previously removed values
 * are restored on a best-effort basis before the error is raised.
 *
 * The global "studio-projects" registry is intentionally not
 * removed here. App.tsx updates that list separately.
 */
export function removeProjectLocalData(
  projectId: string
): ProjectCleanupResult {
  if (!projectId.trim()) {
    throw new Error("A project ID is required.");
  }

  if (typeof localStorage === "undefined") {
    throw new Error(
      "Local storage is unavailable. Project data was not removed."
    );
  }

  const exactKeys = new Set([
    `studio-arrangement-${projectId}`,
    `studio-project-audio:${projectId}`,
    `studio-project-piano:${projectId}`,
    `studio-project-mixer:${projectId}`,
    `studio-project-${projectId}`
  ]);

  const midiPrefix =
    `studio-midi-roll-${projectId}-`;

  const projectScopedPrefix =
    `studio-project-`;

  const keysToRemove: string[] = [];

  try {
    for (
      let index = 0;
      index < localStorage.length;
      index++
    ) {
      const key = localStorage.key(index);

      if (!key) {
        continue;
      }

      const matchesKnownKey =
        exactKeys.has(key) ||
        key.startsWith(midiPrefix);

      const matchesProjectScopedKey =
        key.startsWith(projectScopedPrefix) &&
        key.endsWith(`:${projectId}`);

      if (
        matchesKnownKey ||
        matchesProjectScopedKey
      ) {
        keysToRemove.push(key);
      }
    }

    const savedValues = keysToRemove.map((key) => ({
      key,
      value: localStorage.getItem(key)
    }));

    const removedKeys: string[] = [];

    try {
      for (const item of savedValues) {
        localStorage.removeItem(item.key);
        removedKeys.push(item.key);
      }
    } catch (error) {
      const rollbackErrors: string[] = [];

      for (const item of savedValues) {
        if (!removedKeys.includes(item.key)) {
          continue;
        }

        try {
          if (item.value !== null) {
            localStorage.setItem(
              item.key,
              item.value
            );
          }
        } catch {
          rollbackErrors.push(item.key);
        }
      }

      if (rollbackErrors.length > 0) {
        throw new Error(
          `Project cleanup was interrupted. Some data could not be restored: ${rollbackErrors.join(", ")}.`
        );
      }

      throw error;
    }

    return {
      removedKeys: removedKeys.length
    };
  } catch (error) {
    console.error(
      "Could not safely remove project-local data:",
      error
    );

    throw new Error(
      error instanceof Error
        ? `Could not safely remove project data: ${error.message}`
        : "Could not safely remove project data."
    );
  }
}