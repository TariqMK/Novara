// Manual update check: asks GitHub for Novara's latest release, only when the user selects
// the version number. One request to api.github.com; nothing is downloaded, installed or kept.

export const REPOSITORY = "TariqMK/Novara";
export const LATEST_URL = `https://api.github.com/repos/${REPOSITORY}/releases/latest`;
export const RELEASES_PAGE = `https://github.com/${REPOSITORY}/releases`;
export const ISSUES_URL = `https://github.com/${REPOSITORY}/issues/new`;
export const TIMEOUT_MS = 10_000;

/** An error whose message is the finished text to show the user. */
export class UpdateError extends Error {}

export type UpdateKind = "newer" | "upToDate" | "dev" | "branch";

export interface UpdateInfo {
  current: string;
  latest: string;
  url: string;
  notes: string;
  kind: UpdateKind;
}

const RELEASE_RE = /^v?(\d+)\.(\d+)\.(\d+)$/;
const BRANCH_RE = /^v?\d+\.\d+\.\d+-[a-z0-9-]+\.\d+$/;

export function parseVersion(text: string): [number, number, number] | null {
  const m = RELEASE_RE.exec(text.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

export function isNewer(latest: string, current: string): boolean {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

function kindOf(current: string, latest: string): UpdateKind {
  if (BRANCH_RE.test(current.trim())) return "branch";
  if (!parseVersion(current)) return "dev";
  return isNewer(latest, current) ? "newer" : "upToDate";
}

/** Reads GitHub's answer. Throws UpdateError if it is not a release Novara understands. */
export function parseRelease(data: unknown, current: string): UpdateInfo {
  const unreadable = new UpdateError("GitHub sent an answer Novara can't read. Try again later.");
  if (typeof data !== "object" || data === null || Array.isArray(data)) throw unreadable;
  const r = data as Record<string, unknown>;
  if (typeof r.tag_name !== "string" || !parseVersion(r.tag_name)) throw unreadable;
  const url = typeof r.html_url === "string" && r.html_url.startsWith("https://") ? r.html_url : RELEASES_PAGE;
  const notes = typeof r.body === "string" ? r.body.trim() : "";
  return { current, latest: r.tag_name, url, notes, kind: kindOf(current, r.tag_name) };
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** Sends the one request and turns every failure into a message for the user. */
export async function checkForUpdates(current: string, fetchFn: Fetch = fetch.bind(window)): Promise<UpdateInfo> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetchFn(LATEST_URL, {
      signal: ctrl.signal,
      headers: { Accept: "application/vnd.github+json", "User-Agent": `Novara/${current}` },
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
  } catch (e) {
    if (ctrl.signal.aborted) throw new UpdateError("Can't reach GitHub: no answer within 10 seconds. Check the internet connection.");
    // The web view does not say when a security certificate was refused, so the message covers its usual causes too.
    const reason = e instanceof Error ? e.message : String(e);
    throw new UpdateError(
      `Can't reach GitHub: ${reason}. Check the internet connection, the computer's date and time, and any antivirus or VPN that inspects web traffic.`,
    );
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 404) throw new UpdateError("No Novara releases are published yet.");
  if (res.status === 403 || res.status === 429) throw new UpdateError("GitHub limits how often it can be checked. Try again in an hour.");
  if (!res.ok) throw new UpdateError(`GitHub answered with error ${res.status}. Try again later.`);
  let data: unknown;
  try {
    data = await res.json();
  } catch {
    throw new UpdateError("GitHub sent an answer Novara can't read. Try again later.");
  }
  return parseRelease(data, current);
}

/** Headline and detail for the result dialog, and whether to offer the release page. */
export function summary(info: UpdateInfo): { headline: string; detail: string; offerPage: boolean } {
  switch (info.kind) {
    case "newer":
      return {
        headline: `Novara ${info.latest} is available.`,
        detail: `You have ${info.current}. Open the release page to download the new version.`,
        offerPage: true,
      };
    case "upToDate":
      return { headline: "Novara is up to date.", detail: `${info.current} is the latest release.`, offerPage: false };
    case "dev":
      return {
        headline: "This is a development build.",
        detail: `You are running ${info.current}. The latest release is ${info.latest}.`,
        offerPage: true,
      };
    case "branch":
      return {
        headline: "This is a test build.",
        detail: `You are running ${info.current}. The latest release is ${info.latest}.`,
        offerPage: true,
      };
  }
}

/** The bug report form on GitHub, with only the version and operating system filled in. */
export function reportProblemUrl(version: string, os: string): string {
  return `${ISSUES_URL}?template=bug.yml&version=${encodeURIComponent(version)}&os=${encodeURIComponent(os)}`;
}
