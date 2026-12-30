import { pipe } from "gamla";

const POSTHOG_HOST = Deno.env.get("POSTHOG_HOST") ?? "https://us.i.posthog.com";
const POSTHOG_API_KEY = Deno.env.get("POSTHOG_API_KEY") ?? "";

const pendingBackgroundTasks = new Set<Promise<unknown>>();
const captureEventForTests: (((
  distinctId: string,
  event: string,
  properties: Record<string, unknown>,
) => void) | undefined)[] = [];

const setCaptureEventForTests = (
  capture?: (
    distinctId: string,
    event: string,
    properties: Record<string, unknown>,
  ) => void,
): void => {
  captureEventForTests[0] = capture;
};

const trackBackgroundTask = <T>(p: Promise<T>): Promise<T> => {
  const tracked = p.catch(() => {}).finally(() => {
    pendingBackgroundTasks.delete(tracked);
  });
  pendingBackgroundTasks.add(tracked);
  return p;
};

const waitBackgroundTasks = async (): Promise<void> => {
  if (pendingBackgroundTasks.size === 0) return;
  await Promise.allSettled([...pendingBackgroundTasks]);
  return waitBackgroundTasks();
};

const withOrganizationGroup = (
  orgId: string,
  properties: Record<string, unknown>,
): Record<string, unknown> => ({
  ...properties,
  $groups: {
    ...(typeof properties.$groups === "object" && properties.$groups !== null
      ? properties.$groups
      : {}),
    organization: orgId,
  },
});

const captureEvent = (
  distinctId: string,
  event: string,
  properties: Record<string, unknown> = {},
): Promise<void> => {
  const captureForTest = captureEventForTests[0];
  if (captureForTest) {
    captureForTest(distinctId, event, properties);
    return Promise.resolve();
  }
  return POSTHOG_API_KEY
    ? trackBackgroundTask(
      fetch(`${POSTHOG_HOST}/capture/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          api_key: POSTHOG_API_KEY,
          event,
          distinct_id: distinctId,
          properties: { ...properties, $lib: "agentmail-api" },
          timestamp: new Date().toISOString(),
        }),
      }).then(() => undefined),
    )
    : Promise.resolve();
};

const captureOrgEvent = (
  orgId: string,
  event: string,
  properties: Record<string, unknown>,
): Promise<void> =>
  captureEvent(orgId, event, withOrganizationGroup(orgId, properties));

const trackOrgEvent = (orgId: string, event: string) =>
  pipe(
    (properties: Record<string, unknown>) =>
      captureOrgEvent(orgId, event, { ...properties, orgId }),
  );

const safeErrorCode = (raw: unknown): string | undefined =>
  typeof raw === "string" &&
    /^[A-Za-z0-9_:-]{1,64}$/.test(raw) &&
    !raw.startsWith("am_")
    ? raw
    : undefined;

export {
  captureEvent,
  captureOrgEvent,
  safeErrorCode,
  setCaptureEventForTests,
  trackBackgroundTask,
  trackOrgEvent,
  waitBackgroundTasks,
  withOrganizationGroup,
};
