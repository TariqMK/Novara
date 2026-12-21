// Tests for the update check (with no network) and the Report a Problem link.
import { describe, expect, it, vi } from "vitest";
import { checkForUpdates, isNewer, parseRelease, parseVersion, RELEASES_PAGE, reportProblemUrl, summary, TIMEOUT_MS, UpdateError } from "../src/updates";

const release = { tag_name: "v1.2.0", html_url: "https://github.com/TariqMK/Novara/releases/tag/v1.2.0", body: " Notes \n" };

function fakeFetch(status: number, body: unknown): (url: string, init: RequestInit) => Promise<Response> {
  return async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
}

describe("versions", () => {
  it("parses release versions with or without v", () => {
    expect(parseVersion("v1.2.3")).toEqual([1, 2, 3]);
    expect(parseVersion(" 0.10.0 ")).toEqual([0, 10, 0]);
    expect(parseVersion("0.0.0-dev")).toBeNull();
    expect(parseVersion("v1.5.0-new-sync.1")).toBeNull();
  });

  it("compares as numbers", () => {
    expect(isNewer("v0.10.0", "v0.9.0")).toBe(true);
    expect(isNewer("v1.0.0", "v1.0.0")).toBe(false);
    expect(isNewer("v1.0.0", "v0.0.0-dev")).toBe(false);
  });
});

describe("parseRelease", () => {
  it("finds a newer release", () => {
    const r = parseRelease(release, "v1.1.9");
    expect(r).toMatchObject({ kind: "newer", latest: "v1.2.0", notes: "Notes", url: release.html_url });
    expect(summary(r)).toEqual({
      headline: "Novara v1.2.0 is available.",
      detail: "You have v1.1.9. Open the release page to download the new version.",
      offerPage: true,
    });
  });

  it("says up to date, development build and test build", () => {
    expect(summary(parseRelease(release, "v1.2.0")).headline).toBe("Novara is up to date.");
    expect(summary(parseRelease(release, "v0.0.0-dev")).headline).toBe("This is a development build.");
    expect(summary(parseRelease(release, "v1.3.0-new-sync.1")).headline).toBe("This is a test build.");
  });

  it("uses the releases page for a missing or non-https link", () => {
    expect(parseRelease({ tag_name: "v1.0.0" }, "v1.0.0").url).toBe(RELEASES_PAGE);
    expect(parseRelease({ tag_name: "v1.0.0", html_url: "http://evil.example" }, "v1.0.0").url).toBe(RELEASES_PAGE);
  });

  it("refuses answers it can't read", () => {
    expect(() => parseRelease([], "v1.0.0")).toThrow(UpdateError);
    expect(() => parseRelease({ tag_name: "latest" }, "v1.0.0")).toThrow(/can't read/);
  });
});

describe("checkForUpdates errors", () => {
  const cases: [number, unknown, RegExp][] = [
    [404, {}, /No Novara releases are published yet\./],
    [403, {}, /limits how often/],
    [429, {}, /limits how often/],
    [500, {}, /error 500\. Try again later\./],
    [200, "not json", /can't read/],
  ];
  for (const [status, body, msg] of cases) {
    it(`explains HTTP ${status}${typeof body === "string" ? " with bad JSON" : ""}`, async () => {
      await expect(checkForUpdates("v1.0.0", fakeFetch(status, body))).rejects.toThrow(msg);
    });
  }

  it("explains a lost connection", async () => {
    const fail = async () => {
      throw new TypeError("Load failed");
    };
    await expect(checkForUpdates("v1.0.0", fail)).rejects.toThrow(
      "Can't reach GitHub: Load failed. Check the internet connection, the computer's date and time, and any antivirus or VPN that inspects web traffic.",
    );
  });

  it("explains a timeout", async () => {
    vi.useFakeTimers();
    try {
      const hang = (_url: string, init: RequestInit) =>
        new Promise<Response>((_, reject) => init.signal!.addEventListener("abort", () => reject(new Error("aborted"))));
      const check = expect(checkForUpdates("v1.0.0", hang)).rejects.toThrow(/^Can't reach GitHub: no answer within 10 seconds\. Check the internet connection\.$/);
      await vi.advanceTimersByTimeAsync(TIMEOUT_MS);
      await check;
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns the release on success", async () => {
    await expect(checkForUpdates("v1.0.0", fakeFetch(200, release))).resolves.toMatchObject({ kind: "newer" });
  });
});

describe("reportProblemUrl", () => {
  it("fills in only the version and system, encoded", () => {
    expect(reportProblemUrl("v0.0.0-dev", "macOS 27.2")).toBe(
      "https://github.com/TariqMK/Novara/issues/new?template=bug.yml&version=v0.0.0-dev&os=macOS%2027.2",
    );
  });
});
