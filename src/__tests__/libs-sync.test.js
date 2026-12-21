import { afterEach, expect, it, vi } from "vitest";
import { OfflineSyncEngine as queue } from "../lib/offline-sync";
import { fetchJson } from "../lib/http-client";
const item = { type: "checklist", companyId: "alpha", payload: { step: 2 } };
afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("keeps only failed operations, in order, then retries them on the next online event", async () => {
  const connection = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const request = vi
    .fn()
    .mockResolvedValueOnce({ ok: true })
    .mockResolvedValueOnce({ ok: false })
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue({ ok: true });
  vi.stubGlobal("fetch", request);
  localStorage.setItem("nai_offline_sync_queue", "{");
  expect(queue.getQueue()).toEqual([]);
  const a = await queue.enqueue(item);
  const b = await queue.enqueue({ ...item, companyId: "beta" });
  const c = await queue.enqueue({ ...item, type: "ppe_kiosk" });
  expect(await queue.processQueue()).toEqual({ processed: 0, failed: 0 });
  expect(request).not.toHaveBeenCalled();
  connection.mockReturnValue(true);
  expect(await queue.processQueue()).toEqual({ processed: 1, failed: 2 });
  expect(request).toHaveBeenNthCalledWith(
    1,
    "/api/offline-sync",
    expect.objectContaining({ method: "POST", body: JSON.stringify(a) })
  );
  expect(queue.getQueue()).toEqual([b, c]);
  connection.mockReturnValue(false);
  const status = vi.fn();
  const events = new EventTarget();
  vi.stubGlobal("window", events);
  queue.initAutoSync(status);
  expect(status).toHaveBeenCalledWith(false, 2);
  connection.mockReturnValue(true);
  events.dispatchEvent(new Event("online"));
  await vi.waitFor(() => expect(status).toHaveBeenLastCalledWith(true, 0));
  expect(request.mock.calls.slice(3).map(([, o]) => JSON.parse(o.body))).toEqual([b, c]);
  await queue.enqueue(item);
  expect(queue.getQueue()).toEqual([]);
  expect(await queue.processQueue()).toEqual({ processed: 0, failed: 0 });
});
it("has no browser storage dependency during server rendering", () => {
  vi.stubGlobal("window", undefined);
  expect(queue.getQueue()).toEqual([]);
  expect(queue.initAutoSync()).toBeUndefined();
});
it("retries transient transport failures, but enforces size limits on buffered responses", async () => {
  const buffered = (text) => ({
    ok: true,
    headers: new Headers(),
    arrayBuffer: async () => new TextEncoder().encode(text).buffer,
  });
  const request = vi
    .fn()
    .mockRejectedValueOnce(new Error("reset"))
    .mockResolvedValueOnce(buffered("[1]"))
    .mockResolvedValueOnce(buffered("[10]"))
    .mockResolvedValueOnce(new Response("[]", { headers: { "content-length": "900" } }));
  vi.stubGlobal("fetch", request);
  const opts = { maxResponseBytes: 3, retryDelayMs: 1 };
  expect(await fetchJson("/data", opts)).toEqual([1]);
  for (const path of ["/long", "/declared"])
    await expect(fetchJson(path, opts)).rejects.toThrow("size limit");
  expect(request).toHaveBeenCalledTimes(4);
});
it("expires the least recently inserted response when the cache reaches its bound", async () => {
  const request = vi.fn(async () => new Response("[]"));
  vi.stubGlobal("fetch", request);
  const read = (i) =>
    fetchJson("/records/" + i, {
      cacheTtlMs: 60000,
      headers: { "x-module": "nai", accept: "application/json" },
    });
  for (let i = 0; i < 101; i++) await read(i);
  await read(100);
  expect(request).toHaveBeenCalledTimes(101);
  await read(0);
  expect(request).toHaveBeenCalledTimes(102);
});
it("retries rate-limited and unavailable reads before accepting a valid response", async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(new Response("", { status: 429 }))
    .mockResolvedValueOnce(new Response("", { status: 503 }))
    .mockResolvedValueOnce(new Response("[3]"));
  vi.stubGlobal("fetch", request);
  await expect(fetchJson("/retry", { retryDelayMs: 1 })).resolves.toEqual([3]);
  expect(request).toHaveBeenCalledTimes(3);
});

it("does not retry a permanent client error", async () => {
  const request = vi.fn().mockResolvedValue(new Response("", { status: 404 }));
  vi.stubGlobal("fetch", request);
  await expect(fetchJson("/missing")).rejects.toThrow("404");
  expect(request).toHaveBeenCalledOnce();
});
