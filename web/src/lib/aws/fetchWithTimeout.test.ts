import { describe, it, expect, vi, afterEach } from "vitest";
import { fetchWithTimeout } from "./fetchWithTimeout";

// Node 20 / undici globals (fetch, Response, AbortSignal) are present in the
// vitest "node" environment — no polyfill needed.

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("fetchWithTimeout", () => {
  it("resolves with the response and hands fetch an unaborted AbortSignal + the caller's init", async () => {
    let seen: RequestInit | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: string, init: RequestInit) => {
        seen = init;
        return new Response("ok");
      }),
    );

    const res = await fetchWithTimeout("https://x.test", { method: "POST" }, 1000);

    expect(await res.text()).toBe("ok");
    expect(seen?.method).toBe("POST");
    expect(seen?.signal).toBeInstanceOf(AbortSignal);
    expect((seen?.signal as AbortSignal).aborted).toBe(false);
  });

  it("aborts the in-flight fetch once the deadline passes", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_input: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            (init.signal as AbortSignal).addEventListener("abort", () =>
              reject(Object.assign(new Error("aborted"), { name: "AbortError" })),
            );
          }),
      ),
    );

    const p = fetchWithTimeout("https://x.test", {}, 5000);
    const assertion = expect(p).rejects.toMatchObject({ name: "AbortError" });
    await vi.advanceTimersByTimeAsync(5000);
    await assertion;
  });

  it("clears the timer on success so a later tick never aborts the finished request", async () => {
    vi.useFakeTimers();
    let captured: AbortSignal | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: string, init: RequestInit) => {
        captured = init.signal as AbortSignal;
        return new Response("ok");
      }),
    );

    await fetchWithTimeout("https://x.test", {}, 5000);
    // Push past the original deadline; a leaked timer would flip aborted → true.
    await vi.advanceTimersByTimeAsync(10000);

    expect(captured?.aborted).toBe(false);
  });
});
