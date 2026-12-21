import {
  useCallback,
  useEffect,
  useRef,
  useState
} from "react";

import type {
  Session,
  SupabaseClient
} from "@supabase/supabase-js";

import {
  Cloud,
  LoaderCircle,
  LogOut,
  RefreshCw,
  UserRound
} from "lucide-react";

import App from "../App";
import AuthScreen from "./AuthScreen";

import { getSupabaseClient } from "../lib/supabase";

import {
  clearLocalStudioWorkspace,
  downloadWorkspaceBackup,
  getLastWorkspaceSync,
  getLocalWorkspaceOwner,
  hasLocalStudioWorkspaceData,
  restoreWorkspaceBackup,
  runWithWorkspaceLock,
  setLastWorkspaceSync,
  setLocalWorkspaceOwner,
  uploadWorkspaceBackup,
  validateWorkspaceBackup
} from "../audio/CloudWorkspaceSync";

import "./AuthGate.css";

type WorkspacePhase =
  | "checking"
  | "migration-required"
  | "ready"
  | "syncing"
  | "error";

type SyncPromiseEntry = {
  userId: string;
  generation: number;
  promise: Promise<Blob>;
};

function formatSyncTime(value: string | null): string {
  if (!value) {
    return "Not synced yet";
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "Not synced yet";
  }

  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(date);
}

function getErrorMessage(
  error: unknown,
  fallback: string
): string {
  return error instanceof Error
    ? error.message
    : fallback;
}

export default function AuthGate() {
  const [supabase, setSupabase] =
    useState<SupabaseClient | null>(null);

  const [session, setSession] =
    useState<Session | null>(null);

  const [loading, setLoading] = useState(true);

  const [configurationError, setConfigurationError] =
    useState("");

  const [workspacePhase, setWorkspacePhase] =
    useState<WorkspacePhase>("checking");

  const [workspaceError, setWorkspaceError] =
    useState("");

  const [workspaceMessage, setWorkspaceMessage] =
    useState("");

  const [syncBusy, setSyncBusy] = useState(false);

  const [lastSyncAt, setLastSyncAt] =
    useState<string | null>(getLastWorkspaceSync);

  const [showAccountMenu, setShowAccountMenu] =
    useState(false);

  /*
   * The user whose workspace is currently prepared.
   * App must never render for another user.
   */
  const [preparedUserId, setPreparedUserId] =
    useState<string | null>(null);

  /*
   * Immediate authentication identity.
   * This ref is updated before React finishes rendering.
   */
  const authSessionRef = useRef<Session | null>(null);

  const authGenerationRef = useRef(0);

  const preparedUserRef = useRef<string | null>(null);

  /*
   * Prevents multiple user actions from being started
   * before React has processed the first state update.
   */
  const workspaceActionRef = useRef(false);

  /*
   * Serializes operations inside this AuthGate instance.
   * Every queued operation also acquires the cross-tab
   * Web Lock from CloudWorkspaceSync.
   */
  const workspaceQueueRef = useRef<Promise<void>>(
    Promise.resolve()
  );

  /*
   * Cloud backup discovered during migration.
   */
  const pendingCloudBackupRef = useRef<Blob | null>(null);

  const pendingCloudBackupUserRef = useRef<string | null>(
    null
  );

  /*
   * Normal sync operations are shared within this tab.
   * Operations with completion callbacks are not shared,
   * because their callback may perform account-specific work.
   */
  const syncPromiseRef =
    useRef<SyncPromiseEntry | null>(null);

  const syncTaskCountRef = useRef(0);

  const userId = session?.user.id ?? null;

  /* =======================================================
     SESSION IDENTITY AND GENERATION
  ======================================================= */

  const updateSession = useCallback(
    (nextSession: Session | null): void => {
      const previousUserId =
        authSessionRef.current?.user.id ?? null;

      const nextUserId =
        nextSession?.user.id ?? null;

      const identityChanged =
        previousUserId !== nextUserId;

      if (identityChanged) {
        /*
         * Invalidate asynchronous operations started
         * for the previous authenticated user.
         */
        authGenerationRef.current += 1;

        preparedUserRef.current = null;
        setPreparedUserId(null);

        pendingCloudBackupRef.current = null;
        pendingCloudBackupUserRef.current = null;

        setWorkspacePhase("checking");
        setWorkspaceError("");
        setWorkspaceMessage("");
        setLastSyncAt(null);
        setShowAccountMenu(false);
      }

      authSessionRef.current = nextSession;

      setSession(nextSession);
      setLoading(false);
      setConfigurationError("");
    },
    []
  );

  const isCurrentSession = useCallback(
    (
      expectedUserId: string,
      expectedGeneration: number
    ): boolean => {
      return (
        authSessionRef.current?.user.id ===
          expectedUserId &&
        authGenerationRef.current ===
          expectedGeneration
      );
    },
    []
  );

  const assertCurrentSession = useCallback(
    (
      expectedUserId: string,
      expectedGeneration: number
    ): void => {
      if (
        !isCurrentSession(
          expectedUserId,
          expectedGeneration
        )
      ) {
        throw new Error(
          "The active Studio account changed while this operation was running. The operation was stopped."
        );
      }
    },
    [isCurrentSession]
  );

  const markWorkspaceReady = useCallback(
    (
      expectedUserId: string,
      expectedGeneration: number
    ): boolean => {
      if (
        !isCurrentSession(
          expectedUserId,
          expectedGeneration
        )
      ) {
        return false;
      }

      preparedUserRef.current = expectedUserId;

      setPreparedUserId(expectedUserId);
      setWorkspaceError("");
      setWorkspacePhase("ready");

      return true;
    },
    [isCurrentSession]
  );

  /* =======================================================
     SERIAL WORKSPACE OPERATION QUEUE
  ======================================================= */

  const runWorkspaceExclusive = useCallback(
    async <T,>(
      operation: () => Promise<T>
    ): Promise<T> => {
      const previousOperation =
        workspaceQueueRef.current;

      let releaseOperation!: () => void;

      const currentOperation = new Promise<void>(
        (resolve) => {
          releaseOperation = resolve;
        }
      );

      /*
       * Reserve this position in the local queue.
       */
      workspaceQueueRef.current =
        previousOperation
          .catch(() => undefined)
          .then(() => currentOperation);

      /*
       * Wait for the preceding operation.
       */
      await previousOperation.catch(() => undefined);

      try {
        /*
         * The Web Lock coordinates this operation
         * with other Studio tabs on the same origin.
         */
        return await runWithWorkspaceLock(operation);
      } finally {
        releaseOperation();
      }
    },
    []
  );

  /* =======================================================
     SUPABASE INITIALIZATION AND SESSION RESTORE
  ======================================================= */

  useEffect(() => {
    let mounted = true;
    let receivedAuthEvent = false;

    let client: SupabaseClient;

    try {
      client = getSupabaseClient();

      if (!mounted) {
        return;
      }

      setSupabase(client);
    } catch (error) {
      if (mounted) {
        setConfigurationError(
          getErrorMessage(
            error,
            "Supabase could not be configured."
          )
        );

        setLoading(false);
      }

      return;
    }

    const {
      data: { subscription }
    } = client.auth.onAuthStateChange(
      (_event, nextSession) => {
        if (!mounted) {
          return;
        }

        receivedAuthEvent = true;

        updateSession(nextSession);
      }
    );

    /*
     * Register the listener before reading the stored session.
     * An auth event received first takes precedence.
     */
    void client.auth
      .getSession()
      .then(({ data, error }) => {
        if (!mounted || receivedAuthEvent) {
          return;
        }

        if (error) {
          throw error;
        }

        updateSession(data.session);
      })
      .catch((error: unknown) => {
        if (!mounted || receivedAuthEvent) {
          return;
        }

        console.error(
          "Could not restore Studio authentication session:",
          error
        );

        setConfigurationError(
          getErrorMessage(
            error,
            "Could not restore your session."
          )
        );

        setLoading(false);
      });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [updateSession]);

  /* =======================================================
     PREPARE AUTHENTICATED USER WORKSPACE
  ======================================================= */

  useEffect(() => {
    if (!supabase || !userId) {
      return;
    }

    const authenticatedSupabase = supabase;
    const authenticatedUserId = userId;
    const generation = authGenerationRef.current;

    let active = true;

    setWorkspacePhase("checking");
    setWorkspaceError("");
    setWorkspaceMessage("");
    setLastSyncAt(null);

    async function prepareWorkspace(): Promise<void> {
      try {
        await runWorkspaceExclusive(async () => {
          if (
            !active ||
            !isCurrentSession(
              authenticatedUserId,
              generation
            )
          ) {
            return;
          }

          let localOwner = getLocalWorkspaceOwner();

          /*
           * CASE 1:
           * This browser already belongs to this account.
           */
          if (localOwner === authenticatedUserId) {
            const hasLocalData =
              await hasLocalStudioWorkspaceData();

            if (
              !active ||
              !isCurrentSession(
                authenticatedUserId,
                generation
              )
            ) {
              return;
            }

            if (hasLocalData) {
              setLastSyncAt(getLastWorkspaceSync());

              markWorkspaceReady(
                authenticatedUserId,
                generation
              );

              return;
            }

            /*
             * The local workspace is empty.
             * Try to restore this account's cloud backup.
             */
            const cloudBackup =
              await downloadWorkspaceBackup(
                authenticatedSupabase,
                authenticatedUserId
              );

            if (
              !active ||
              !isCurrentSession(
                authenticatedUserId,
                generation
              )
            ) {
              return;
            }

            if (cloudBackup) {
              await restoreWorkspaceBackup(cloudBackup);

              /*
               * The restore completed successfully.
               * Record ownership before releasing the lock.
               */
              setLocalWorkspaceOwner(
                authenticatedUserId
              );

              const restoredAt =
                new Date().toISOString();

              setLastWorkspaceSync(restoredAt);

              if (
                !active ||
                !isCurrentSession(
                  authenticatedUserId,
                  generation
                )
              ) {
                return;
              }

              setLastSyncAt(restoredAt);

              setWorkspaceMessage(
                "Your private cloud workspace was restored."
              );
            } else {
              setLastWorkspaceSync(null);
              setLastSyncAt(null);
            }

            markWorkspaceReady(
              authenticatedUserId,
              generation
            );

            return;
          }

          /*
           * CASE 2:
           * Another account previously owned this browser.
           *
           * Never delete or open that workspace automatically.
           */
          if (localOwner !== null) {
            const hasPreviousAccountData =
              await hasLocalStudioWorkspaceData();

            if (
              !active ||
              !isCurrentSession(
                authenticatedUserId,
                generation
              )
            ) {
              return;
            }

            if (hasPreviousAccountData) {
              setWorkspaceError(
                [
                  "This browser still contains a Studio workspace belonging to another account.",
                  "",
                  "Studio has not deleted or opened those projects and sounds.",
                  "",
                  "Sign out without clearing local data, then sign back in with the previous account so its workspace can be synchronized safely."
                ].join("\n")
              );

              setWorkspacePhase("error");

              return;
            }

            /*
             * No actual workspace data remains.
             * The previous owner marker can be removed.
             */
            setLocalWorkspaceOwner(null);

            localOwner = null;
          }

          /*
           * CASE 3:
           * No account owns the local workspace.
           */
          if (localOwner === null) {
            const hasLegacyData =
              await hasLocalStudioWorkspaceData();

            if (
              !active ||
              !isCurrentSession(
                authenticatedUserId,
                generation
              )
            ) {
              return;
            }

            const cloudBackup =
              await downloadWorkspaceBackup(
                authenticatedSupabase,
                authenticatedUserId
              );

            if (
              !active ||
              !isCurrentSession(
                authenticatedUserId,
                generation
              )
            ) {
              return;
            }

            /*
             * Legacy local data exists.
             * Ask the user before importing or replacing it.
             */
            if (hasLegacyData) {
              pendingCloudBackupRef.current =
                cloudBackup;

              pendingCloudBackupUserRef.current =
                authenticatedUserId;

              setLastSyncAt(null);

              setWorkspaceMessage(
                cloudBackup
                  ? "An existing cloud backup was also found for this account."
                  : "Your existing local workspace has not been uploaded yet."
              );

              setWorkspacePhase("migration-required");

              return;
            }

            /*
             * No local workspace exists.
             * Restore a cloud backup if one is available.
             */
            if (cloudBackup) {
              await restoreWorkspaceBackup(cloudBackup);

              setLocalWorkspaceOwner(
                authenticatedUserId
              );

              const restoredAt =
                new Date().toISOString();

              setLastWorkspaceSync(restoredAt);

              if (
                !active ||
                !isCurrentSession(
                  authenticatedUserId,
                  generation
                )
              ) {
                return;
              }

              setLastSyncAt(restoredAt);

              setWorkspaceMessage(
                "Your private Studio workspace has been restored."
              );

              markWorkspaceReady(
                authenticatedUserId,
                generation
              );

              return;
            }

            /*
             * First account on this browser.
             * No local data and no cloud backup.
             */
            if (
              !active ||
              !isCurrentSession(
                authenticatedUserId,
                generation
              )
            ) {
              return;
            }

            setLocalWorkspaceOwner(
              authenticatedUserId
            );

            setLastWorkspaceSync(null);
            setLastSyncAt(null);

            markWorkspaceReady(
              authenticatedUserId,
              generation
            );
          }
        });
      } catch (error) {
        console.error(
          "Could not prepare the private Studio workspace:",
          error
        );

        if (
          active &&
          isCurrentSession(
            authenticatedUserId,
            generation
          )
        ) {
          setWorkspaceError(
            getErrorMessage(
              error,
              "Could not prepare your private workspace."
            )
          );

          setWorkspacePhase("error");
        }
      }
    }

    void prepareWorkspace();

    return () => {
      active = false;
    };
  }, [
    supabase,
    userId,
    runWorkspaceExclusive,
    isCurrentSession,
    markWorkspaceReady
  ]);

  /* =======================================================
     CLOUD SYNC
  ======================================================= */

  const syncWorkspace = useCallback(
    async (
      options: {
        allowUnprepared?: boolean;
        onBackupUploaded?: (
          backup: Blob
        ) => Promise<void> | void;
      } = {}
    ): Promise<Blob> => {
      if (!supabase || !userId) {
        throw new Error(
          "You must be signed in before syncing Studio."
        );
      }

      const authenticatedSupabase = supabase;
      const authenticatedUserId = userId;
      const generation = authGenerationRef.current;

      assertCurrentSession(
        authenticatedUserId,
        generation
      );

      if (
        !options.allowUnprepared &&
        preparedUserRef.current !== authenticatedUserId
      ) {
        throw new Error(
          "Your private workspace is not ready yet. Please wait before syncing."
        );
      }

      /*
       * Share only regular sync operations.
       * A custom callback must always run as part of its own
       * operation so account-specific actions cannot be skipped.
       */
      const canReuseSync =
        options.onBackupUploaded === undefined;

      if (canReuseSync) {
        const existingSync = syncPromiseRef.current;

        if (
          existingSync &&
          existingSync.userId === authenticatedUserId &&
          existingSync.generation === generation
        ) {
          return existingSync.promise;
        }
      }

      syncTaskCountRef.current += 1;
      setSyncBusy(true);

      const task = runWorkspaceExclusive(async () => {
        assertCurrentSession(
          authenticatedUserId,
          generation
        );

        if (
          !options.allowUnprepared &&
          preparedUserRef.current !== authenticatedUserId
        ) {
          throw new Error(
            "Your private workspace is no longer ready for synchronization."
          );
        }

        const backup = await uploadWorkspaceBackup(
          authenticatedSupabase,
          authenticatedUserId
        );

        assertCurrentSession(
          authenticatedUserId,
          generation
        );

        const syncedAt = new Date().toISOString();

        setLastWorkspaceSync(syncedAt);
        setLastSyncAt(syncedAt);

        setWorkspaceMessage(
          "Your private Studio backup is up to date."
        );

        /*
         * This callback runs while the cross-tab lock is held.
         * It is used for ownership changes and safe sign out.
         */
        if (options.onBackupUploaded) {
          await options.onBackupUploaded(backup);
        }

        return backup;
      });

      const entry: SyncPromiseEntry = {
        userId: authenticatedUserId,
        generation,
        promise: task
      };

      if (canReuseSync) {
        syncPromiseRef.current = entry;
      }

      try {
        return await task;
      } finally {
        if (syncPromiseRef.current === entry) {
          syncPromiseRef.current = null;
        }

        syncTaskCountRef.current = Math.max(
          0,
          syncTaskCountRef.current - 1
        );

        setSyncBusy(
          syncTaskCountRef.current > 0
        );
      }
    },
    [
      supabase,
      userId,
      assertCurrentSession,
      runWorkspaceExclusive
    ]
  );

  /* =======================================================
     AUTOMATIC SYNC
  ======================================================= */

  useEffect(() => {
    if (
      workspacePhase !== "ready" ||
      !session ||
      !supabase ||
      !userId ||
      preparedUserId !== userId ||
      preparedUserRef.current !== userId
    ) {
      return;
    }

    const authenticatedUserId = userId;
    const generation = authGenerationRef.current;

    let active = true;

    async function runBackgroundSync(): Promise<void> {
      if (
        !active ||
        !isCurrentSession(
          authenticatedUserId,
          generation
        )
      ) {
        return;
      }

      try {
        await syncWorkspace();
      } catch (error) {
        console.error(
          "Studio automatic cloud sync failed:",
          error
        );

        if (
          active &&
          isCurrentSession(
            authenticatedUserId,
            generation
          )
        ) {
          setWorkspaceMessage(
            `Cloud sync failed: ${getErrorMessage(
              error,
              "Unknown synchronization error."
            )}`
          );
        }
      }
    }

    const interval = window.setInterval(() => {
      void runBackgroundSync();
    }, 5 * 60 * 1000);

    /*
     * Synchronize when the user returns to Studio.
     */
    function handleVisibilityChange(): void {
      if (document.visibilityState === "visible") {
        void runBackgroundSync();
      }
    }

    document.addEventListener(
      "visibilitychange",
      handleVisibilityChange
    );

    return () => {
      active = false;

      window.clearInterval(interval);

      document.removeEventListener(
        "visibilitychange",
        handleVisibilityChange
      );
    };
  }, [
    workspacePhase,
    session,
    supabase,
    userId,
    preparedUserId,
    syncWorkspace,
    isCurrentSession
  ]);

  /* =======================================================
     IMPORT EXISTING LOCAL WORKSPACE
  ======================================================= */

  async function handleImportExistingWorkspace(): Promise<void> {
    if (
      !userId ||
      !supabase ||
      workspaceActionRef.current
    ) {
      return;
    }

    const authenticatedUserId = userId;
    const generation = authGenerationRef.current;

    if (
      pendingCloudBackupUserRef.current !==
      authenticatedUserId
    ) {
      setWorkspaceError(
        "The migration session has changed. Reload Studio and try again."
      );

      return;
    }

    const existingCloudBackup =
      pendingCloudBackupRef.current;

    if (existingCloudBackup) {
      const confirmed = window.confirm(
        [
          "A cloud backup already exists for this account.",
          "",
          "Importing this local workspace will replace that cloud backup.",
          "",
          "The local projects and sounds will be uploaded to this account.",
          "",
          "Continue?"
        ].join("\n")
      );

      if (!confirmed) {
        return;
      }
    }

    workspaceActionRef.current = true;

    setWorkspaceError("");

    setWorkspaceMessage(
      "Importing your existing workspace into your private account..."
    );

    setWorkspacePhase("syncing");

    try {
      await new Promise<void>((resolve) => {
        window.requestAnimationFrame(() => resolve());
      });

      assertCurrentSession(
        authenticatedUserId,
        generation
      );

      /*
       * Upload the local workspace and assign ownership
       * inside the same cross-tab locked operation.
       */
      await syncWorkspace({
        allowUnprepared: true,

        onBackupUploaded: () => {
          assertCurrentSession(
            authenticatedUserId,
            generation
          );

          setLocalWorkspaceOwner(
            authenticatedUserId
          );

          pendingCloudBackupRef.current = null;
          pendingCloudBackupUserRef.current = null;
        }
      });

      assertCurrentSession(
        authenticatedUserId,
        generation
      );

      const syncedAt =
        getLastWorkspaceSync() ??
        new Date().toISOString();

      setLastSyncAt(syncedAt);

      setWorkspaceMessage(
        "Your existing projects and sounds have been imported into your private account."
      );

      markWorkspaceReady(
        authenticatedUserId,
        generation
      );
    } catch (error) {
      console.error(
        "Could not import the existing Studio workspace:",
        error
      );

      if (
        isCurrentSession(
          authenticatedUserId,
          generation
        )
      ) {
        setWorkspaceError(
          getErrorMessage(
            error,
            "Could not import the existing workspace."
          )
        );

        setWorkspacePhase("migration-required");
      }
    } finally {
      workspaceActionRef.current = false;
    }
  }

  /* =======================================================
     START FRESH OR RESTORE EXISTING CLOUD BACKUP
  ======================================================= */

  async function handleStartFreshWorkspace(): Promise<void> {
    if (
      !userId ||
      workspaceActionRef.current
    ) {
      return;
    }

    const authenticatedUserId = userId;
    const generation = authGenerationRef.current;

    if (
      pendingCloudBackupUserRef.current !==
      authenticatedUserId
    ) {
      setWorkspaceError(
        "The migration session has changed. Reload Studio and try again."
      );

      return;
    }

    const cloudBackup =
      pendingCloudBackupRef.current;

    const confirmationMessage = cloudBackup
      ? [
          "Restore this account's existing cloud workspace?",
          "",
          "The local workspace currently in this browser will be removed.",
          "",
          "Studio will then restore the private cloud backup.",
          "",
          "Continue?"
        ].join("\n")
      : [
          "Start with an empty Studio workspace?",
          "",
          "Existing local projects and sounds on this browser will be removed.",
          "",
          "This action will not upload those local files.",
          "",
          "Continue?"
        ].join("\n");

    const confirmed = window.confirm(
      confirmationMessage
    );

    if (!confirmed) {
      return;
    }

    workspaceActionRef.current = true;

    setWorkspaceError("");

    setWorkspaceMessage(
      cloudBackup
        ? "Restoring your private cloud workspace..."
        : "Preparing an empty workspace..."
    );

    setWorkspacePhase("syncing");

    try {
      await new Promise<void>((resolve) => {
        window.requestAnimationFrame(() => resolve());
      });

      await runWorkspaceExclusive(async () => {
        assertCurrentSession(
          authenticatedUserId,
          generation
        );

        /*
         * CRITICAL SAFETY CHECK:
         * Validate the complete cloud archive before deleting
         * any local workspace databases or project data.
         */
        if (cloudBackup) {
          await validateWorkspaceBackup(cloudBackup);

          /*
           * The active account may have changed while the
           * backup was being validated.
           */
          assertCurrentSession(
            authenticatedUserId,
            generation
          );
        }

        /*
         * The backup is now fully validated.
         * It is safe to clear the old local workspace.
         */
        await clearLocalStudioWorkspace();

        assertCurrentSession(
          authenticatedUserId,
          generation
        );

        if (cloudBackup) {
          await restoreWorkspaceBackup(cloudBackup);

          /*
           * Record ownership only after successful restoration.
           */
          setLocalWorkspaceOwner(
            authenticatedUserId
          );

          const restoredAt =
            new Date().toISOString();

          setLastWorkspaceSync(restoredAt);

          if (
            !isCurrentSession(
              authenticatedUserId,
              generation
            )
          ) {
            return;
          }

          setLastSyncAt(restoredAt);

          setWorkspaceMessage(
            "Your private cloud workspace has been restored."
          );
        } else {
          assertCurrentSession(
            authenticatedUserId,
            generation
          );

          setLocalWorkspaceOwner(
            authenticatedUserId
          );

          setLastWorkspaceSync(null);
          setLastSyncAt(null);

          setWorkspaceMessage(
            "Your new private workspace is ready."
          );
        }

        pendingCloudBackupRef.current = null;
        pendingCloudBackupUserRef.current = null;

        markWorkspaceReady(
          authenticatedUserId,
          generation
        );
      });
    } catch (error) {
      console.error(
        "Could not prepare the selected Studio workspace:",
        error
      );

      if (
        isCurrentSession(
          authenticatedUserId,
          generation
        )
      ) {
        setWorkspaceError(
          getErrorMessage(
            error,
            "Could not prepare the selected workspace."
          )
        );

        setWorkspacePhase("migration-required");
      }
    } finally {
      workspaceActionRef.current = false;
    }
  }

  /* =======================================================
     MANUAL SYNC
  ======================================================= */

  async function handleManualSync(): Promise<void> {
    if (
      !userId ||
      workspaceActionRef.current
    ) {
      return;
    }

    setWorkspaceMessage(
      "Uploading your private workspace..."
    );

    try {
      await syncWorkspace();
    } catch (error) {
      console.error(
        "Manual Studio cloud sync failed:",
        error
      );

      setWorkspaceMessage(
        `Cloud sync failed: ${getErrorMessage(
          error,
          "Unknown synchronization error."
        )}`
      );
    }
  }

  /* =======================================================
     SIGN OUT SAFELY
  ======================================================= */

  async function handleSignOut(): Promise<void> {
    if (
      !supabase ||
      !userId ||
      workspaceActionRef.current
    ) {
      return;
    }

    const authenticatedSupabase = supabase;
    const authenticatedUserId = userId;
    const generation = authGenerationRef.current;

    if (
      syncTaskCountRef.current > 0
    ) {
      setWorkspaceMessage(
        "A cloud sync is already running. Please wait for it to finish before signing out."
      );

      return;
    }

    if (
      preparedUserRef.current !== authenticatedUserId
    ) {
      setWorkspaceMessage(
        "The private workspace is not ready. Studio cannot safely sign out yet."
      );

      return;
    }

    const confirmed = window.confirm(
      [
        "Save your Studio workspace and sign out?",
        "",
        "Studio will upload a private backup before clearing this browser's local workspace.",
        "",
        "Continue?"
      ].join("\n")
    );

    if (!confirmed) {
      return;
    }

    workspaceActionRef.current = true;

    setShowAccountMenu(false);
    setWorkspaceError("");

    setWorkspaceMessage(
      "Saving your workspace before signing out..."
    );

    /*
     * App unmounts before database deletion starts.
     */
    setWorkspacePhase("syncing");

    let backup: Blob | null = null;

    try {
      await new Promise<void>((resolve) => {
        window.requestAnimationFrame(() => resolve());
      });

      assertCurrentSession(
        authenticatedUserId,
        generation
      );

      /*
       * Upload, clear local data and sign out while the
       * same cross-tab lock is held.
       *
       * If sign out fails, the uploaded backup is retained
       * for local recovery in the catch block.
       */
      await syncWorkspace({
        onBackupUploaded: async (uploadedBackup) => {
          backup = uploadedBackup;

          assertCurrentSession(
            authenticatedUserId,
            generation
          );

          /*
           * The uploaded backup has already been validated
           * by uploadWorkspaceBackup(). Validate it again
           * before deleting the local workspace.
           */
          await validateWorkspaceBackup(uploadedBackup);

          assertCurrentSession(
            authenticatedUserId,
            generation
          );

          await clearLocalStudioWorkspace();

          /*
           * The cloud backup now contains the workspace.
           * The local browser no longer owns its data.
           */
          setLocalWorkspaceOwner(null);
          setLastWorkspaceSync(null);
          setLastSyncAt(null);

          preparedUserRef.current = null;
          setPreparedUserId(null);

          assertCurrentSession(
            authenticatedUserId,
            generation
          );

          const { error } =
            await authenticatedSupabase.auth.signOut();

          if (error) {
            throw error;
          }
        }
      });

      /*
       * The auth listener normally handles this transition.
       * Calling updateSession again is safe.
       */
      updateSession(null);
    } catch (error) {
      console.error(
        "Safe Studio sign out failed:",
        error
      );

      /*
       * Another account may already have become active.
       * Never restore the previous account's data into it.
       */
      if (
        !isCurrentSession(
          authenticatedUserId,
          generation
        )
      ) {
        return;
      }

      let recoveryError = "";

      const recoveryBackup = backup;

      if (recoveryBackup) {
        try {
          await runWorkspaceExclusive(async () => {
            assertCurrentSession(
              authenticatedUserId,
              generation
            );

            /*
             * Validate the recovery archive before clearing
             * anything from the current local workspace.
             */
            await validateWorkspaceBackup(recoveryBackup);

            assertCurrentSession(
              authenticatedUserId,
              generation
            );

            /*
             * Recover from a partial clear by restoring
             * the backup that was just uploaded.
             */
            await clearLocalStudioWorkspace();

            await restoreWorkspaceBackup(
              recoveryBackup
            );

            setLocalWorkspaceOwner(
              authenticatedUserId
            );

            const recoveredAt =
              new Date().toISOString();

            setLastWorkspaceSync(recoveredAt);
            setLastSyncAt(recoveredAt);

            preparedUserRef.current =
              authenticatedUserId;

            setPreparedUserId(
              authenticatedUserId
            );
          });
        } catch (restoreError) {
          console.error(
            "Could not recover the local Studio workspace:",
            restoreError
          );

          recoveryError = getErrorMessage(
            restoreError,
            "The local workspace could not be restored."
          );
        }
      }

      if (
        !isCurrentSession(
          authenticatedUserId,
          generation
        )
      ) {
        return;
      }

      setWorkspaceError(
        [
          getErrorMessage(
            error,
            "Could not safely sign out."
          ),
          recoveryError
        ]
          .filter(Boolean)
          .join("\n\n")
      );

      if (recoveryError) {
        setWorkspacePhase("error");
      } else {
        preparedUserRef.current =
          authenticatedUserId;

        setPreparedUserId(
          authenticatedUserId
        );

        setWorkspacePhase("ready");
      }
    } finally {
      workspaceActionRef.current = false;
    }
  }

  /* =======================================================
     SIGN OUT WITHOUT DELETING LOCAL DATA
  ======================================================= */

  async function handleSignOutPreservingLocalWorkspace(): Promise<void> {
    if (
      !supabase ||
      !userId ||
      workspaceActionRef.current
    ) {
      return;
    }

    const authenticatedSupabase = supabase;
    const authenticatedUserId = userId;
    const generation = authGenerationRef.current;

    const confirmed = window.confirm(
      [
        "Sign out without changing local Studio data?",
        "",
        "Projects and sounds currently stored in this browser will be left untouched.",
        "",
        "You can sign back in with the account that owns this workspace.",
        "",
        "Continue?"
      ].join("\n")
    );

    if (!confirmed) {
      return;
    }

    workspaceActionRef.current = true;

    setWorkspaceError("");
    setWorkspaceMessage("Signing out...");
    setWorkspacePhase("syncing");

    try {
      await runWorkspaceExclusive(async () => {
        assertCurrentSession(
          authenticatedUserId,
          generation
        );

        /*
         * This action deliberately does not clear local data.
         */
        const { error } =
          await authenticatedSupabase.auth.signOut();

        if (error) {
          throw error;
        }
      });

      updateSession(null);
    } catch (error) {
      console.error(
        "Could not sign out while preserving the local workspace:",
        error
      );

      if (
        isCurrentSession(
          authenticatedUserId,
          generation
        )
      ) {
        setWorkspaceError(
          getErrorMessage(
            error,
            "Could not sign out."
          )
        );

        setWorkspacePhase("error");
      }
    } finally {
      workspaceActionRef.current = false;
    }
  }

  /* =======================================================
     AUTHENTICATION STATES
  ======================================================= */

  if (loading) {
    return (
      <main className="auth-loading-screen">
        <div className="auth-loading-mark">
          <UserRound size={21} />
        </div>

        <strong>STUDIO</strong>
        <span>Checking your session...</span>
      </main>
    );
  }

  if (configurationError) {
    return (
      <main className="auth-configuration-error">
        <div>
          <strong>STUDIO CONNECTION ERROR</strong>

          <p>{configurationError}</p>

          <span>
            Check your Supabase configuration and try again.
          </span>
        </div>
      </main>
    );
  }

  if (!supabase) {
    return null;
  }

  if (!session) {
    return <AuthScreen supabase={supabase} />;
  }

  /*
   * Do not render App while the current user's workspace
   * is being checked, restored or migrated.
   */
  if (
    !userId ||
    preparedUserId !== userId ||
    preparedUserRef.current !== userId
  ) {
    if (
      workspacePhase !== "migration-required" &&
      workspacePhase !== "error" &&
      workspacePhase !== "syncing"
    ) {
      return (
        <main className="auth-loading-screen">
          <div className="auth-loading-mark">
            <Cloud size={21} />
          </div>

          <strong>STUDIO</strong>
          <span>Preparing your private workspace...</span>
        </main>
      );
    }
  }

  /* =======================================================
     WORKSPACE PREPARATION STATES
  ======================================================= */

  if (workspacePhase === "checking") {
    return (
      <main className="auth-loading-screen">
        <div className="auth-loading-mark">
          <Cloud size={21} />
        </div>

        <strong>STUDIO</strong>
        <span>Preparing your private workspace...</span>
      </main>
    );
  }

  if (workspacePhase === "syncing") {
    return (
      <main className="auth-loading-screen">
        <div className="auth-loading-mark">
          <LoaderCircle
            size={21}
            className="auth-spinner"
          />
        </div>

        <strong>STUDIO</strong>

        <span>
          {workspaceMessage || "Saving your workspace..."}
        </span>
      </main>
    );
  }

  if (workspacePhase === "migration-required") {
    const hasPendingCloudBackup =
      pendingCloudBackupUserRef.current === userId &&
      pendingCloudBackupRef.current !== null;

    return (
      <main className="auth-migration-screen">
        <section className="auth-migration-card">
          <div className="auth-brand">
            <div className="auth-brand-mark">
              <Cloud size={22} />
            </div>

            <div>
              <strong>STUDIO</strong>
              <span>PRIVATE WORKSPACE SETUP</span>
            </div>
          </div>

          <div className="auth-migration-heading">
            <span className="auth-eyebrow">
              EXISTING WORKSPACE FOUND
            </span>

            <h1>Bring your work with you.</h1>

            <p>
              We found Studio projects or sounds saved in
              this browser. You can import them into your
              private account or choose a clean workspace.
            </p>
          </div>

          {hasPendingCloudBackup && (
            <div className="auth-message">
              An existing cloud backup was also found for
              this account.
            </div>
          )}

          {workspaceError && (
            <div className="auth-message auth-error">
              {workspaceError}
            </div>
          )}

          {workspaceMessage && (
            <div className="auth-account-message">
              {workspaceMessage}
            </div>
          )}

          <div className="auth-migration-actions">
            <button
              type="button"
              className="auth-submit"
              onClick={() =>
                void handleImportExistingWorkspace()
              }
              disabled={syncBusy}
            >
              <Cloud size={17} />
              Import existing workspace
            </button>

            <button
              type="button"
              className="auth-migration-secondary"
              onClick={() =>
                void handleStartFreshWorkspace()
              }
              disabled={syncBusy}
            >
              <RefreshCw size={15} />

              {hasPendingCloudBackup
                ? "Restore cloud backup"
                : "Start with an empty workspace"}
            </button>
          </div>

          <div className="auth-migration-note">
            {hasPendingCloudBackup
              ? "Importing local data replaces this account's existing cloud backup. Restoring the cloud backup replaces the local workspace in this browser."
              : "Importing creates a private cloud backup for this account. It does not delete the local workspace."}
          </div>
        </section>
      </main>
    );
  }

  if (workspacePhase === "error") {
    return (
      <main className="auth-configuration-error">
        <div>
          <strong>PRIVATE WORKSPACE ERROR</strong>

          <p>{workspaceError}</p>

          <span>
            Studio has not opened another user's local
            workspace.
          </span>

          <button
            type="button"
            className="auth-retry-button"
            onClick={() => window.location.reload()}
          >
            Retry
          </button>

          <button
            type="button"
            className="auth-retry-button"
            onClick={() =>
              void handleSignOutPreservingLocalWorkspace()
            }
          >
            Sign out and keep local data
          </button>
        </div>
      </main>
    );
  }

  /*
   * Final safety gate.
   * App is rendered only for the prepared user.
   */
  if (
    workspacePhase !== "ready" ||
    preparedUserId !== userId ||
    preparedUserRef.current !== userId
  ) {
    return (
      <main className="auth-loading-screen">
        <div className="auth-loading-mark">
          <Cloud size={21} />
        </div>

        <strong>STUDIO</strong>
        <span>Preparing your private workspace...</span>
      </main>
    );
  }

  /* =======================================================
     AUTHENTICATED APP
  ======================================================= */

  const userEmail =
    session.user.email || "Studio account";

  return (
    <>
      <App />

      <div className="auth-account-control">
        {showAccountMenu && (
          <div className="auth-account-menu">
            <span className="auth-account-label">
              SIGNED IN AS
            </span>

            <strong
              className="auth-account-email"
              title={userEmail}
            >
              {userEmail}
            </strong>

            <div className="auth-sync-status">
              <span>LAST CLOUD SYNC</span>

              <strong>
                {formatSyncTime(lastSyncAt)}
              </strong>
            </div>

            {workspaceMessage && (
              <div className="auth-account-message">
                {workspaceMessage}
              </div>
            )}

            <button
              type="button"
              className="auth-account-sync"
              onClick={() =>
                void handleManualSync()
              }
              disabled={syncBusy}
            >
              {syncBusy ? (
                <LoaderCircle
                  size={15}
                  className="auth-spinner"
                />
              ) : (
                <Cloud size={15} />
              )}

              {syncBusy ? "Syncing..." : "Sync now"}
            </button>

            <button
              type="button"
              className="auth-account-signout"
              onClick={() =>
                void handleSignOut()
              }
              disabled={syncBusy}
            >
              <LogOut size={15} />
              Sign out
            </button>
          </div>
        )}

        <button
          type="button"
          className="auth-account-trigger"
          onClick={() =>
            setShowAccountMenu((current) => !current)
          }
          aria-label="Account menu"
          aria-expanded={showAccountMenu}
          title={userEmail}
        >
          <UserRound size={17} />
        </button>
      </div>
    </>
  );
}