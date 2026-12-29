import hydrate from "preact-iso/hydrate";
import {
  ErrorBoundary,
  LocationProvider,
  Route,
  Router,
  useLocation,
} from "preact-iso";
import { useEffect, useRef } from "preact/hooks";
import { Login } from "./login.tsx";
import { Dashboard } from "./dashboard.tsx";
import { Landing } from "./landing.tsx";
import { Docs } from "./docs.tsx";
import { Privacy } from "./privacy.tsx";
import { Terms } from "./terms.tsx";
import { Pricing } from "./pricing.tsx";
import { Compare } from "./compare.tsx";
import { CompareResend } from "./compareResend.tsx";
import { CompareMailosaur } from "./compareMailosaur.tsx";
import { CompareMailSlurp } from "./compareMailSlurp.tsx";
import { CompareTestmail } from "./compareTestmail.tsx";
import { CompareAgentmailTo } from "./compareAgentmailTo.tsx";
import { GuideCustomDomains } from "./guideCustomDomains.tsx";
import { GuideMcp } from "./guideMcp.tsx";
import { GuideHermesOpenclaw } from "./guideHermesOpenclaw.tsx";
import { GuidePython } from "./guidePython.tsx";
import { GuideE2eTesting } from "./guideE2eTesting.tsx";
import { GuidePlaywright } from "./guidePlaywright.tsx";
import { GuideGmailAlternative } from "./guideGmailAlternative.tsx";
import { SelfHost } from "./selfHost.tsx";
import { BlogSharedDomain } from "./blogSharedDomain.tsx";
import { Header } from "./header.tsx";
import { useAuth } from "./db.ts";
import { shouldAutoCapturePageview } from "./onboardingUx.ts";
import { getPosthog } from "./posthog.ts";
import "./app.css";

const PageviewTracker = () => {
  const { path, url } = useLocation();
  const lastTrackedUrl = useRef<string | null>(null);

  useEffect(() => {
    if (!shouldAutoCapturePageview(path) || lastTrackedUrl.current === url) {
      return;
    }
    lastTrackedUrl.current = url;
    getPosthog().then((posthog) => {
      if (!posthog) return;
      posthog.capture("$pageview");
    });
  }, [path, url]);

  return null;
};

const NotFound = () => (
  <div class="flex items-center justify-center min-h-[60vh]">
    <div class="text-center">
      <p class="font-mono text-xs uppercase tracking-[0.25em] text-blue-400 mb-3">
        404
      </p>
      <h1 class="display-serif text-4xl sm:text-5xl text-white mb-3">
        Page not found
      </h1>
      <p class="text-slate-400 mb-6">
        The page you're looking for doesn't exist or has moved.
      </p>
      <div class="flex items-center justify-center gap-3">
        <a
          href="/"
          class="px-5 py-2.5 bg-blue-600 hover:bg-blue-500 text-white font-medium rounded-lg transition-colors"
        >
          Back to home →
        </a>
        <a
          href="/docs"
          class="px-5 py-2.5 border border-slate-700 hover:border-slate-500 text-slate-200 font-medium rounded-lg transition-colors font-mono text-sm"
        >
          Read the docs
        </a>
      </div>
    </div>
  </div>
);

const AppPage = () => {
  const { isLoading, error, user } = useAuth();
  const { url, route } = useLocation();

  useEffect(() => {
    if (!isLoading && (error || !user)) {
      route(`/login?next=${encodeURIComponent(url)}`, true);
    }
  }, [isLoading, error, user, url, route]);

  if (isLoading) {
    return (
      <div class="flex items-center justify-center h-64">
        <div class="text-slate-400">Loading...</div>
      </div>
    );
  }
  if (error || !user) return null;
  return <Dashboard />;
};

const App = () => (
  <ErrorBoundary>
    <PageviewTracker />
    <div class="min-h-full flex flex-col">
      <Header />
      <main class="flex-1 max-w-6xl mx-auto w-full px-4 py-8">
        <Router>
          <Route path="/" component={Landing} />
          <Route path="/app" component={AppPage} />
          <Route path="/login" component={Login} />
          <Route path="/signup" component={Login} />
          <Route path="/sign-up" component={Login} />
          <Route path="/register" component={Login} />
          <Route path="/auth/signup" component={Login} />
          <Route path="/docs" component={Docs} />
          <Route path="/privacy" component={Privacy} />
          <Route path="/terms" component={Terms} />
          <Route path="/pricing" component={Pricing} />
          <Route path="/compare" component={Compare} />
          <Route path="/compare/agentmail-vs-resend" component={CompareResend} />
          <Route
            path="/compare/agentmail-vs-mailosaur"
            component={CompareMailosaur}
          />
          <Route
            path="/compare/agentmail-vs-mailslurp"
            component={CompareMailSlurp}
          />
          <Route
            path="/compare/agentmail-vs-testmail"
            component={CompareTestmail}
          />
          <Route
            path="/compare/agentmail-vs-agentmail-to"
            component={CompareAgentmailTo}
          />
          <Route path="/guides/custom-domains" component={GuideCustomDomains} />
          <Route path="/guides/mcp" component={GuideMcp} />
          <Route path="/guides/hermes-openclaw" component={GuideHermesOpenclaw} />
          <Route path="/guides/python" component={GuidePython} />
          <Route path="/guides/e2e-email-testing" component={GuideE2eTesting} />
          <Route
            path="/guides/playwright-email-testing"
            component={GuidePlaywright}
          />
          <Route
            path="/guides/gmail-alternative-for-ai-agents"
            component={GuideGmailAlternative}
          />
          <Route path="/self-host" component={SelfHost} />
          <Route
            path="/blog/shared-email-domain-for-ai-agents"
            component={BlogSharedDomain}
          />
          <Route default component={NotFound} />
        </Router>
      </main>
    </div>
  </ErrorBoundary>
);

export const App_ = () => (
  <LocationProvider>
    <App />
  </LocationProvider>
);

if (typeof window !== "undefined") {
  hydrate(<App_ />);
}
