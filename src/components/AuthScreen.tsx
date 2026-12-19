import { useState } from "react";
import type { FormEvent } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AudioWaveform, ArrowRight, LoaderCircle } from "lucide-react";

import "./AuthScreen.css";

type AuthMode = "sign-in" | "sign-up";

type Props = {
  supabase: SupabaseClient;
};

export default function AuthScreen({ supabase }: Props) {
  const [mode, setMode] = useState<AuthMode>("sign-in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [successMessage, setSuccessMessage] = useState("");

  function changeMode(nextMode: AuthMode): void {
    setMode(nextMode);
    setPassword("");
    setConfirmPassword("");
    setErrorMessage("");
    setSuccessMessage("");
  }

  async function handleSubmit(
    event: FormEvent<HTMLFormElement>
  ): Promise<void> {
    event.preventDefault();

    setErrorMessage("");
    setSuccessMessage("");

    const normalizedEmail = email.trim().toLowerCase();

    if (!normalizedEmail || !password) {
      setErrorMessage("Enter your email and password.");
      return;
    }

    if (mode === "sign-up") {
      if (password.length < 8) {
        setErrorMessage(
          "Your password must contain at least 8 characters."
        );
        return;
      }

      if (password !== confirmPassword) {
        setErrorMessage("Your passwords do not match.");
        return;
      }
    }

    setLoading(true);

    try {
      if (mode === "sign-in") {
        const { error } = await supabase.auth.signInWithPassword({
          email: normalizedEmail,
          password
        });

        if (error) {
          throw error;
        }

        return;
      }

      const { data, error } = await supabase.auth.signUp({
        email: normalizedEmail,
        password,
        options: {
          emailRedirectTo: window.location.origin
        }
      });

      if (error) {
        throw error;
      }

      if (data.session) {
        setSuccessMessage("Your account has been created.");
      } else {
        setSuccessMessage(
          "Account created. Check your email to confirm your address before signing in."
        );
      }

      setPassword("");
      setConfirmPassword("");
    } catch (error) {
      console.error("Studio authentication error:", error);

      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Authentication failed. Please try again."
      );
    } finally {
      setLoading(false);
    }
  }

  const isSignUp = mode === "sign-up";

  return (
    <main className="auth-screen">
      <div className="auth-background" />

      <section className="auth-card">
        <div className="auth-brand">
          <div className="auth-brand-mark">
            <AudioWaveform size={24} strokeWidth={1.7} />
          </div>

          <div>
            <strong>STUDIO</strong>
            <span>MUSIC PRODUCTION WORKSPACE</span>
          </div>
        </div>

        <div className="auth-heading">
          <span className="auth-eyebrow">
            {isSignUp ? "GET STARTED" : "WELCOME BACK"}
          </span>

          <h1>
            {isSignUp
              ? "Create your account."
              : "Your studio awaits."}
          </h1>

          <p>
            {isSignUp
              ? "Create an account to start your own music workspace."
              : "Sign in to continue to your workspace."}
          </p>
        </div>

        <div className="auth-mode-switch">
          <button
            type="button"
            className={!isSignUp ? "active" : ""}
            onClick={() => changeMode("sign-in")}
            disabled={loading}
          >
            Sign in
          </button>

          <button
            type="button"
            className={isSignUp ? "active" : ""}
            onClick={() => changeMode("sign-up")}
            disabled={loading}
          >
            Create account
          </button>
        </div>

        <form
          className="auth-form"
          onSubmit={(event) => void handleSubmit(event)}
        >
          <label>
            <span>Email address</span>

            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
              autoComplete="email"
              required
              disabled={loading}
            />
          </label>

          <label>
            <span>Password</span>

            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder={
                isSignUp
                  ? "At least 8 characters"
                  : "Enter your password"
              }
              autoComplete={
                isSignUp ? "new-password" : "current-password"
              }
              minLength={isSignUp ? 8 : undefined}
              required
              disabled={loading}
            />
          </label>

          {isSignUp && (
            <label>
              <span>Confirm password</span>

              <input
                type="password"
                value={confirmPassword}
                onChange={(event) =>
                  setConfirmPassword(event.target.value)
                }
                placeholder="Enter your password again"
                autoComplete="new-password"
                minLength={8}
                required
                disabled={loading}
              />
            </label>
          )}

          {errorMessage && (
            <div className="auth-message auth-error" role="alert">
              {errorMessage}
            </div>
          )}

          {successMessage && (
            <div className="auth-message auth-success" role="status">
              {successMessage}
            </div>
          )}

          <button
            className="auth-submit"
            type="submit"
            disabled={loading}
          >
            {loading ? (
              <>
                <LoaderCircle size={17} className="auth-spinner" />
                Please wait...
              </>
            ) : (
              <>
                {isSignUp ? "Create account" : "Sign in"}
                <ArrowRight size={17} />
              </>
            )}
          </button>
        </form>

        <div className="auth-footer">
          <span>STUDIO</span>
          <span>CREATE · ARRANGE · PRODUCE</span>
        </div>
      </section>
    </main>
  );
}