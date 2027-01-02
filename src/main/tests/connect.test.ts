import { afterEach, describe, expect, it, vi } from "vitest";
import { Retry, labelled, userAgent } from "../connect";

afterEach(() => vi.useRealTimers());

describe("signing in", () => {
  it("names the app, its version and the computer", () => {
    expect(userAgent("0.5.1", "BIURO (Ania)-łódź")).toBe("XBPM Desktop/0.5.1 (BIURO Ania-d)");
    expect(userAgent("0.5.1", "")).toBe("XBPM Desktop/0.5.1");
  });

  it("adds the name to a request and keeps its other headers", async () => {
    const inner = vi.fn(async () => new Response());
    await labelled("XBPM Desktop/1 (PC)", inner as unknown as typeof fetch)("http://x", { headers: { Accept: "a" } });
    expect(inner).toHaveBeenCalledWith("http://x", { headers: { Accept: "a", "User-Agent": "XBPM Desktop/1 (PC)" } });
  });

  it("retries later and later, one at a time", () => {
    vi.useFakeTimers();
    const job = vi.fn();
    const retry = new Retry(job);
    retry.later();
    retry.later();
    vi.advanceTimersByTime(3_000);
    expect(job).toHaveBeenCalledTimes(1);
    retry.later();
    vi.advanceTimersByTime(3_000);
    expect(job).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(3_000);
    expect(job).toHaveBeenCalledTimes(2);
  });
});
