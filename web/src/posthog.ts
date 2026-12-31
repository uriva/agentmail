import type { PostHog } from "posthog-js";

// @ts-ignore: Vite injects import.meta.env at build time
const posthogKey: string = import.meta.env?.VITE_POSTHOG_KEY ?? "";

const initPosthog = (): Promise<PostHog | null> =>
  typeof window === "undefined" || !posthogKey
    ? Promise.resolve(null)
    : import("posthog-js").then(({ posthog }) => {
      posthog.init(posthogKey, {
        api_host: "https://us.i.posthog.com",
        capture_pageview: false,
        capture_pageleave: true,
        autocapture: false,
        disable_session_recording: true,
        persistence: "sessionStorage",
      });
      return posthog;
    });

const readyCell: Promise<PostHog | null>[] = [];

export const getPosthog = (): Promise<PostHog | null> =>
  readyCell[0] ?? (readyCell[0] = initPosthog());

export const captureCtaClick = (
  event: "compare_cta_clicked" | "guide_cta_clicked",
  path: string,
) =>
(
  label: string,
  location: string,
  intent?: "free" | "paid",
): void => {
  getPosthog().then((posthog) => {
    if (!posthog) return;
    posthog.capture(event, {
      path,
      label,
      location,
      ...(intent ? { intent } : {}),
    });
  }).catch(() => {});
};
