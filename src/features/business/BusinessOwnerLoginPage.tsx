import { useEffect, useRef, useState, type FormEvent } from "react";
import { Eye, EyeOff, LoaderCircle } from "lucide-react";
import { NavigationBackButton } from "../../components/RoleAwareNavigation";
import { Button } from "../../components/ui/Button";
import { Input } from "../../components/ui/Input";
import { normalizeUserFacingError } from "../../shared/userFacingError.js";
import daavisOriginalPhoto from "../../assets/daavis-live-original-circular-photo.webp";
import { BusinessAccessLock } from "./components/BusinessAccessLock";

type LoginErrors = {
  username?: string;
  password?: string;
};

type AuthenticationState =
  | "idle"
  | "loading"
  | "preparing"
  | "invalid-credentials"
  | "error"
  | "authenticated";

export type BusinessOwnerAuthenticator = (credentials: {
  username: string;
  password: string;
}) => Promise<boolean>;

type BusinessOwnerLoginPageProps = {
  authenticate?: BusinessOwnerAuthenticator;
  notice?: string;
  onAuthenticated?: (loadingDeadline: number) => void | Promise<void>;
  onBack: () => void;
  onNavigate: (path: string) => void;
};

export function BusinessOwnerLoginPage({
  authenticate,
  notice,
  onAuthenticated,
  onBack,
}: BusinessOwnerLoginPageProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState<LoginErrors>({});
  const [message, setMessage] = useState<string | null>(notice ?? null);
  const [authenticationState, setAuthenticationState] =
    useState<AuthenticationState>("idle");
  const submissionInFlight = useRef(false);
  const isBusy =
    authenticationState === "loading" ||
    authenticationState === "preparing" ||
    authenticationState === "authenticated";

  useEffect(() => {
    const previousTitle = document.title;
    document.title = "Business Owner Login | Premium Collections";

    return () => {
      document.title = previousTitle;
    };
  }, []);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isBusy || submissionInFlight.current) {
      return;
    }

    const nextErrors: LoginErrors = {};
    if (!username.trim()) {
      nextErrors.username = "Enter your username.";
    }
    if (!password) {
      nextErrors.password = "Enter your password.";
    }

    setErrors(nextErrors);
    setMessage(null);
    setAuthenticationState("idle");

    if (Object.keys(nextErrors).length > 0) {
      if (nextErrors.username) {
        document.getElementById("business-username")?.focus();
      } else {
        document.getElementById("business-password")?.focus();
      }
      return;
    }

    if (!authenticate) {
      setMessage(
        "Business sign-in is not connected yet. Your credentials were not sent.",
      );
      return;
    }

    const loadingDeadline = Date.now() + 5_000;
    setAuthenticationState("loading");
    submissionInFlight.current = true;
    try {
      const verified = await authenticate({
        username: username.trim(),
        password,
      });
      setPassword("");
      if (!verified) {
        setAuthenticationState("invalid-credentials");
        return;
      }

      setAuthenticationState("preparing");
      await onAuthenticated?.(loadingDeadline);
      setAuthenticationState("authenticated");
    } catch (error) {
      console.error(
        "Business owner sign-in or studio initialization failed.",
        error instanceof Error ? error.name : "UnknownError",
      );
      setPassword("");
      setMessage(
        normalizeUserFacingError(
          error,
          "We couldn’t complete sign-in. Please try again.",
        ),
      );
      setAuthenticationState("error");
    } finally {
      submissionInFlight.current = false;
    }
  };

  const clearFeedback = () => {
    setMessage(null);
    setAuthenticationState("idle");
  };

  return (
    <div className="flex min-h-[100svh] flex-col bg-canvas">
      <header className="mx-auto flex w-full max-w-7xl items-center justify-between gap-4 px-4 py-4 sm:px-8 sm:py-6">
        <div className="flex items-center gap-3">
          <NavigationBackButton
            backLabel="Back to the previous page"
            onBack={onBack}
          />
          <a
            aria-label="Premium Collections customer home"
            className="inline-flex min-h-11 items-center gap-3 rounded-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-charcoal/20"
            href="/"
          >
            <img
              alt=""
              className="size-10 rounded-xl object-cover"
              height={192}
              src="/icons/daavis-live-christmas-192.png"
              width={192}
            />
            <span className="font-heading text-base font-bold tracking-tight text-primary sm:text-lg">
              Premium Collections
            </span>
          </a>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-7xl flex-1 items-center px-4 py-5 sm:px-8 sm:py-8">
        <div className="mx-auto grid w-full max-w-5xl overflow-hidden rounded-3xl border border-border bg-white shadow-soft lg:grid-cols-[0.95fr_1.05fr]">
          <aside className="hidden flex-col items-center justify-center gap-8 bg-soft-grey px-10 py-12 text-center lg:flex">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
              Business owner portal
            </p>
            <img
              alt="Premium Collections clothing seller presenting garments"
              className="aspect-square w-full max-w-[19rem] rounded-full object-contain"
              decoding="async"
              height={768}
              src={daavisOriginalPhoto}
              width={768}
            />
            <p className="font-heading text-xl font-semibold tracking-tight text-primary">
              Premium Collections
            </p>
          </aside>

          <section className="px-5 py-8 sm:px-10 sm:py-12 lg:px-12">
            <div className="mb-8">
              <p className="mb-3 inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-muted">
                <BusinessAccessLock
                  isUnlocked={authenticationState === "authenticated"}
                />
                Business access
              </p>
              <h1 className="font-heading text-3xl font-semibold tracking-tight text-primary sm:text-4xl">
                Welcome back
              </h1>
              <p className="mt-3 max-w-md text-sm leading-6 text-secondary sm:text-base sm:leading-7">
                Sign in to manage your live shopping experience.
              </p>
            </div>

            <form
              aria-busy={
                authenticationState === "loading" ||
                authenticationState === "preparing"
              }
              className="grid gap-5"
              noValidate
              onSubmit={handleSubmit}
            >
              <Input
                autoComplete="username"
                disabled={isBusy}
                error={errors.username}
                id="business-username"
                label="Username"
                name="username"
                onChange={(event) => {
                  setUsername(event.target.value);
                  setErrors((previous) => ({
                    ...previous,
                    username: undefined,
                  }));
                  clearFeedback();
                }}
                placeholder="Enter your username"
                required
                value={username}
              />

              <div className="relative">
                <Input
                  autoComplete="current-password"
                  className="pr-12"
                  disabled={isBusy}
                  error={errors.password}
                  id="business-password"
                  label="Password"
                  name="password"
                  onChange={(event) => {
                    setPassword(event.target.value);
                    setErrors((previous) => ({
                      ...previous,
                      password: undefined,
                    }));
                    clearFeedback();
                  }}
                  placeholder="Enter your password"
                  required
                  type={showPassword ? "text" : "password"}
                  value={password}
                />
                <button
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword}
                  className="absolute right-2 top-[2.15rem] inline-flex size-10 items-center justify-center rounded-control text-muted transition-colors hover:bg-soft-grey hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-charcoal/20"
                  onClick={() => setShowPassword((visible) => !visible)}
                  disabled={isBusy}
                  type="button"
                >
                  {showPassword ? (
                    <EyeOff aria-hidden="true" size={18} />
                  ) : (
                    <Eye aria-hidden="true" size={18} />
                  )}
                </button>
              </div>

              <div className="flex min-h-8 items-center justify-end">
                <button
                  className="rounded-control px-1 py-1 text-sm font-medium text-secondary underline decoration-border underline-offset-4 transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-charcoal/20"
                  onClick={() => {
                    setErrors({});
                    setAuthenticationState("idle");
                    setMessage(
                      "Password recovery will be available when business sign-in is connected.",
                    );
                  }}
                  disabled={isBusy}
                  type="button"
                >
                  Forgot password?
                </button>
              </div>

              {authenticationState === "invalid-credentials" && (
                <p
                  aria-live="assertive"
                  className="rounded-control border border-error/20 bg-error-surface px-4 py-3 text-sm leading-6 text-error"
                  role="alert"
                >
                  The username or password is incorrect. Check your details and
                  try again.
                </p>
              )}

              {authenticationState === "error" && (
                <p
                  aria-live="assertive"
                  className="rounded-control border border-error/20 bg-error-surface px-4 py-3 text-sm leading-6 text-error"
                  role="alert"
                >
                    {message ?? "We couldn’t complete sign-in. Please try again."}
                </p>
              )}

              {message && (
                <p
                  aria-live="polite"
                  className="rounded-control border border-border bg-soft-grey px-4 py-3 text-sm leading-6 text-secondary"
                  role="status"
                >
                  {message}
                </p>
              )}

              <Button
                aria-busy={authenticationState === "loading"}
                className="mt-1 min-h-12 w-full"
                disabled={isBusy}
                type="submit"
              >
                {(authenticationState === "loading" ||
                  authenticationState === "preparing") && (
                  <LoaderCircle
                    aria-hidden="true"
                    className="animate-spin"
                    size={17}
                  />
                )}
                {authenticationState === "loading"
                  ? "Signing in…"
                  : authenticationState === "preparing"
                    ? "Preparing your live studio…"
                  : authenticationState === "authenticated"
                    ? "Access verified"
                    : "Sign In"}
              </Button>
              {authenticationState === "preparing" && (
                <p className="text-center text-sm text-secondary" role="status">
                  Preparing your live studio…
                </p>
              )}
            </form>

            <p className="mt-6 flex items-start gap-2 border-t border-border pt-5 text-xs leading-5 text-muted">
              <BusinessAccessLock
                isUnlocked={authenticationState === "authenticated"}
              />
              <span>
                Business access is separate from the customer experience.
                This temporary local demo sign-in is for development only; it
                is not production authentication.
              </span>
            </p>
          </section>
        </div>
      </main>

      <footer className="px-4 pb-5 text-center text-xs text-muted sm:pb-6">
        Premium Collections
      </footer>
    </div>
  );
}
