import { useEffect, useState } from "react";
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { LogOut, UserRound } from "lucide-react";

import App from "../App";
import AuthScreen from "./AuthScreen";
import { getSupabaseClient } from "../lib/supabase";

import "./AuthGate.css";

export default function AuthGate() {
  const [supabase, setSupabase] =
    useState<SupabaseClient | null>(null);

  const [session, setSession] =
    useState<Session | null>(null);

  const [loading, setLoading] = useState(true);
  const [configurationError, setConfigurationError] =
    useState("");

  const [showAccountMenu, setShowAccountMenu] =
    useState(false);

  const [signOutLoading, setSignOutLoading] =
    useState(false);

  useEffect(() => {
    let mounted = true;

    let client: SupabaseClient;

    try {
      client = getSupabaseClient();

      if (mounted) {
        setSupabase(client);
      }
    } catch (error) {
      setConfigurationError(
        error instanceof Error
          ? error.message
          : "Supabase could not be configured."
      );

      setLoading(false);

      return;
    }

    const {
      data: { subscription }
    } = client.auth.onAuthStateChange(
      (_event, nextSession) => {
        if (!mounted) {
          return;
        }

        setSession(nextSession);
        setLoading(false);
        setShowAccountMenu(false);
      }
    );

    void client.auth
      .getSession()
      .then(({ data, error }) => {
        if (!mounted) {
          return;
        }

        if (error) {
          throw error;
        }

        setSession(data.session);
        setLoading(false);
      })
      .catch((error: unknown) => {
        if (!mounted) {
          return;
        }

        console.error(
          "Could not restore Studio authentication session:",
          error
        );

        setConfigurationError(
          error instanceof Error
            ? error.message
            : "Could not restore your session."
        );

        setLoading(false);
      });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  async function handleSignOut(): Promise<void> {
    if (!supabase || signOutLoading) {
      return;
    }

    setSignOutLoading(true);

    try {
      const { error } = await supabase.auth.signOut();

      if (error) {
        throw error;
      }

      setShowAccountMenu(false);
    } catch (error) {
      console.error("Studio sign out failed:", error);

      setConfigurationError(
        error instanceof Error
          ? error.message
          : "Could not sign out."
      );
    } finally {
      setSignOutLoading(false);
    }
  }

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

  const userEmail = session.user.email || "Studio account";

  return (
    <>
      <App />

      <div className="auth-account-control">
        {showAccountMenu && (
          <div className="auth-account-menu">
            <span className="auth-account-label">
              SIGNED IN AS
            </span>

            <strong title={userEmail}>
              {userEmail}
            </strong>

            <button
              type="button"
              onClick={() => void handleSignOut()}
              disabled={signOutLoading}
            >
              <LogOut size={15} />
              {signOutLoading ? "Signing out..." : "Sign out"}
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