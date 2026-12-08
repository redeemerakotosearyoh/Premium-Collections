import { useEffect, useState, type FormEvent } from "react";
import {
  ArrowUpRight,
  Check,
  Eye,
  EyeOff,
  LockKeyhole,
  LoaderCircle,
  ShieldCheck,
} from "lucide-react";
import { NavigationBackButton } from "../../components/RoleAwareNavigation";
import { Button } from "../../components/ui/Button";
import { Input } from "../../components/ui/Input";
import { authenticateDeveloper } from "./devAdminAuth";
import { normalizeUserFacingError } from "../../shared/userFacingError.js";

type LoginState = "idle" | "loading" | "invalid" | "error" | "authenticated";

export function DeveloperLoginPage({
  onAuthenticated,
  notice,
  onBack,
}: {
  onAuthenticated: () => void;
  notice?: string;
  onBack: () => void;
  onNavigate: (path: string) => void;
}) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loginState, setLoginState] = useState<LoginState>("idle");
  const [message, setMessage] = useState<string | null>(notice ?? null);

  useEffect(() => {
    const previousTitle = document.title;
    document.title = "Developer Access | Premium Collections";
    return () => {
      document.title = previousTitle;
    };
  }, []);

  useEffect(() => {
    if (loginState !== "authenticated") {
      return;
    }
    const timer = window.setTimeout(onAuthenticated, 450);
    return () => window.clearTimeout(timer);
  }, [loginState, onAuthenticated]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage(null);
    if (!username.trim() || !password) {
      setLoginState("error");
      setMessage("Enter your developer username and password.");
      return;
    }

    setLoginState("loading");
    try {
      const authenticated = await authenticateDeveloper({
        username: username.trim(),
        password,
      });
      setPassword("");
      setLoginState(authenticated ? "authenticated" : "invalid");
    } catch (error) {
      setLoginState("error");
      setMessage(
        normalizeUserFacingError(
          error,
          "Developer sign-in could not be completed.",
        ),
      );
    }
  }

  return (
    <main className="developer-access-shell">
      <div className="developer-access-frame">
        <header className="developer-access-header">
          <div className="flex items-center gap-3">
            <NavigationBackButton
              backLabel="Back to the previous page"
              onBack={onBack}
            />
            <a
              aria-label="Premium Collections home"
              className="developer-access-brand"
              href="/"
            >
              <span className="developer-access-brand-mark">
                <LockKeyhole aria-hidden="true" size={18} strokeWidth={1.8} />
              </span>
              <span className="developer-access-brand-copy">
                <span>PREMIUM COLLECTIONS</span>
                <span>DEVELOPER ACCESS</span>
              </span>
            </a>
          </div>
          <div className="flex items-center gap-3">
            <span className="developer-access-private hidden sm:inline-flex">
              <span aria-hidden="true" />
              PRIVATE ADMIN PORTAL
            </span>
          </div>
        </header>

        <div className="developer-access-content">
          <section
            aria-label="Developer portal"
            className="developer-access-intro"
          >
            <div className="developer-access-art">
              <svg
                aria-hidden="true"
                fill="none"
                viewBox="0 0 360 300"
                xmlns="http://www.w3.org/2000/svg"
              >
                <defs>
                  <linearGradient
                    id="developer-lock-metal"
                    x1="120"
                    x2="248"
                    y1="80"
                    y2="230"
                  >
                    <stop stopColor="#f4f3e8" />
                    <stop offset="1" stopColor="#a9b79f" />
                  </linearGradient>
                  <radialGradient id="developer-lock-light">
                    <stop stopColor="#b8e65c" stopOpacity=".24" />
                    <stop offset="1" stopColor="#b8e65c" stopOpacity="0" />
                  </radialGradient>
                </defs>
                <circle
                  cx="180"
                  cy="148"
                  r="130"
                  fill="url(#developer-lock-light)"
                />
                <circle
                  className="developer-access-orbit"
                  cx="180"
                  cy="150"
                  r="116"
                  stroke="#b8e65c"
                  strokeOpacity=".22"
                />
                <circle
                  cx="180"
                  cy="150"
                  r="98"
                  stroke="#fff"
                  strokeDasharray="1 9"
                  strokeLinecap="round"
                  strokeOpacity=".22"
                />
                <path
                  d="M66 150h32m164 0h32M180 20v30m0 200v30"
                  stroke="#b8e65c"
                  strokeOpacity=".35"
                />
                <circle cx="66" cy="150" r="2.5" fill="#b8e65c" />
                <circle cx="294" cy="150" r="2.5" fill="#b8e65c" />
                <circle cx="180" cy="20" r="2.5" fill="#b8e65c" />
                <circle cx="180" cy="280" r="2.5" fill="#b8e65c" />
                <path
                  d="M125 135v-21a55 55 0 0 1 110 0v21"
                  stroke="url(#developer-lock-metal)"
                  strokeLinecap="round"
                  strokeWidth="9"
                />
                <rect
                  x="108"
                  y="130"
                  width="144"
                  height="106"
                  rx="22"
                  fill="#171d19"
                  stroke="url(#developer-lock-metal)"
                  strokeWidth="1.5"
                />
                <path
                  d="M180 169a12 12 0 0 0-7 21v17h14v-17a12 12 0 0 0-7-21Z"
                  fill="#b8e65c"
                />
                <path
                  d="M180 199v8"
                  stroke="#171d19"
                  strokeLinecap="round"
                  strokeWidth="2"
                />
              </svg>
            </div>
            <div className="developer-access-intro-copy">
              <p className="developer-access-kicker">
                <span aria-hidden="true" />
                PLATFORM OPERATIONS
              </p>
              <h2>
                One platform.
                <br />
                Built for live.
              </h2>
              <p>
                A private workspace for the systems that power Premium Collections.
              </p>
            </div>
          </section>

          <section
            aria-labelledby="developer-login-title"
            className="developer-access-panel"
          >

            <div className="developer-access-panel-heading">
              <span className="developer-access-panel-icon">
                <ShieldCheck aria-hidden="true" size={19} strokeWidth={1.7} />
              </span>
              <p className="developer-access-label">DEVELOPER PORTAL</p>
              <h1 id="developer-login-title">Welcome back.</h1>
              <p className="developer-access-description">
                Sign in to manage live operations and application settings.
              </p>
            </div>

            <form className="developer-access-form" onSubmit={handleSubmit}>
              <Input
                autoComplete="username"
                autoCapitalize="none"
                className="developer-access-input"
                disabled={
                  loginState === "loading" || loginState === "authenticated"
                }
                id="developer-username"
                label="Username"
                name="username"
                onChange={(event) => setUsername(event.target.value)}
                required
                value={username}
              />
              <div className="developer-access-password">
                <Input
                  autoComplete="current-password"
                  className="developer-access-input pr-12"
                  disabled={
                    loginState === "loading" || loginState === "authenticated"
                  }
                  id="developer-password"
                  label="Password"
                  name="password"
                  onChange={(event) => setPassword(event.target.value)}
                  required
                  type={showPassword ? "text" : "password"}
                  value={password}
                />
                <button
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword}
                  className="developer-access-toggle"
                  disabled={
                    loginState === "loading" || loginState === "authenticated"
                  }
                  onClick={() => setShowPassword((visible) => !visible)}
                  type="button"
                >
                  {showPassword ? (
                    <EyeOff aria-hidden="true" size={17} />
                  ) : (
                    <Eye aria-hidden="true" size={17} />
                  )}
                </button>
              </div>

              {loginState === "invalid" && (
                <p className="developer-access-feedback" role="alert">
                  The username or password is incorrect.
                </p>
              )}
              {message && (
                <p className="developer-access-feedback" role="alert">
                  {message}
                </p>
              )}
              {loginState === "authenticated" && (
                <p className="developer-access-success" role="status">
                  <Check aria-hidden="true" size={15} />
                  Access verified. Opening your workspace…
                </p>
              )}

              <Button
                aria-busy={loginState === "loading"}
                className="developer-access-submit"
                disabled={
                  loginState === "loading" || loginState === "authenticated"
                }
                type="submit"
              >
                {loginState === "loading" && (
                  <LoaderCircle
                    aria-hidden="true"
                    className="animate-spin"
                    size={17}
                  />
                )}
                {loginState === "loading"
                  ? "Verifying access"
                  : loginState === "authenticated"
                    ? "Access verified"
                    : "Sign in securely"}
                {loginState === "idle" && (
                  <ArrowUpRight aria-hidden="true" size={16} />
                )}
              </Button>
            </form>

            <p className="developer-access-note">
              <LockKeyhole aria-hidden="true" size={13} />
              Backend-verified access, separate from the business-owner account.
            </p>
          </section>
        </div>

        <footer className="developer-access-footer">
          <span>
            PREMIUM COLLECTIONS <span aria-hidden="true">/</span> PLATFORM CONTROL
          </span>
          <span>AUTHORIZED ACCESS ONLY</span>
        </footer>
      </div>
    </main>
  );
}
