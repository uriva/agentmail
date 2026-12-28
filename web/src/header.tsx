import { useLocation } from "preact-iso";
import { auth, useAuth } from "./db.ts";
import { getPosthog } from "./posthog.ts";

const authRoutePaths = new Set([
  "/login",
  "/signup",
  "/sign-up",
  "/register",
  "/auth/signup",
]);

export const headerCtaLabel = "Get free inbox";

export const isAuthRoute = (path: string): boolean =>
  authRoutePaths.has(path.replace(/\/+$/, "") || "/");

export const shouldShowHeaderCta = ({
  isAuthenticated,
  path,
}: {
  readonly isAuthenticated: boolean;
  readonly path: string;
}): boolean => !isAuthenticated && !isAuthRoute(path);

const trackHeaderCtaClick = (label: string) => {
  const path = typeof window === "undefined" ? "/" : window.location.pathname;
  getPosthog().then((posthog) => {
    if (!posthog) return;
    posthog.capture("header_cta_clicked", { path, label });
  }).catch(() => {});
};

export const Header = () => {
  const { user } = useAuth();
  const { path } = useLocation();
  const showAuthLinks = shouldShowHeaderCta({
    isAuthenticated: Boolean(user),
    path,
  });

  return (
    <header class="border-b border-slate-700 bg-slate-900/80 backdrop-blur-sm sticky top-0 z-10">
      <div class="max-w-6xl mx-auto px-4 h-14 flex items-center justify-between gap-3">
        <a
          href="/"
          class="text-lg font-semibold text-white tracking-tight shrink-0"
        >
          AgentMail
        </a>
        <div class="flex items-center gap-3 sm:gap-4">
          <a
            href="/pricing"
            class="text-sm text-slate-400 hover:text-white transition-colors"
          >
            Pricing
          </a>
          <a
            href="/docs"
            class="text-sm text-slate-400 hover:text-white transition-colors"
          >
            Docs
          </a>
          <a
            href="/compare"
            class="hidden sm:inline text-sm text-slate-400 hover:text-white transition-colors"
          >
            Compare
          </a>
          <a
            href="https://github.com/uriva/agentmail"
            target="_blank"
            rel="noopener noreferrer"
            class="hidden md:inline text-sm text-slate-400 hover:text-white transition-colors"
          >
            GitHub
          </a>
          {user
            ? (
              <>
                <a
                  href="/app"
                  class="text-sm text-slate-400 hover:text-white transition-colors"
                >
                  Dashboard
                </a>
                <span class="hidden sm:inline text-sm text-slate-500">
                  {user.email}
                </span>
                <button
                  onClick={() => auth.signOut()}
                  class="text-sm text-slate-400 hover:text-white transition-colors whitespace-nowrap"
                >
                  Sign out
                </button>
              </>
            )
            : showAuthLinks
            ? (
              <>
                <a
                  href="/login"
                  onClick={() => trackHeaderCtaClick("Sign in")}
                  class="hidden sm:inline text-sm text-slate-400 hover:text-white transition-colors whitespace-nowrap"
                >
                  Sign in
                </a>
                <a
                  href="/login"
                  onClick={() => trackHeaderCtaClick(headerCtaLabel)}
                  class="px-3 py-1.5 text-sm font-medium bg-blue-600 hover:bg-blue-500 text-white rounded-lg transition-colors whitespace-nowrap"
                >
                  {headerCtaLabel}
                </a>
              </>
            )
            : null}
        </div>
      </div>
    </header>
  );
};
