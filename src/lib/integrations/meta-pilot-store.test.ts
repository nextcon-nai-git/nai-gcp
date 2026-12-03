// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({
  records: new Map<string, Record<string, unknown>>(),
  fetch: vi.fn(),
  access: vi.fn(),
  now: 1700000000000,
}));
vi.mock("googleapis/build/src/apis/secretmanager", () => ({
  auth: { GoogleAuth: class {} },
  secretmanager: () => ({ projects: { secrets: { versions: { access: state.access } } } }),
}));
vi.mock("@/lib/firebase-admin", () => {
  const ref = (path: string) => ({
    path,
    collection: (key: string) => ref(path + "/" + key),
    doc: (key: string) => ref(path + "/" + key),
    orderBy: () => ref(path),
    limit: () => ref(path),
    update: async (patch: Record<string, unknown>) =>
      state.records.set(path, { ...state.records.get(path), ...patch }),
  });
  return {
    adminDb: {
      collection: (id: string) => ref(id),
      runTransaction: async (fn: (tx: unknown) => unknown) =>
        fn({
          get: async (r: { path: string }) => {
            const data = state.records.get(r.path);
            return {
              exists: !!data,
              get: (k: string) => data?.[k],
              docs: data ? [{ get: (k: string) => data[k] }] : [],
            };
          },
          create: (r: { path: string }, v: Record<string, unknown>) => state.records.set(r.path, v),
        }),
    },
  };
});
import { sendPilot } from "./meta-pilot-store";
const cfg = {
  phoneNumberId: "12345",
  recipient: "5511999990000",
  revision: "de305d54-75b4-431b-adb2-eb6b9e546014",
};
const root = "integrations/whatsapp-meta-pilot";
const channel = root + "/channels/" + cfg.revision;
beforeEach(() => {
  state.records.clear();
  state.records.set(root, cfg);
  state.fetch.mockReset();
  vi.stubGlobal("fetch", state.fetch);
  state.access.mockResolvedValue({
    data: {
      payload: {
        data: Buffer.from(
          JSON.stringify({
            accessToken: "synthetic",
            appSecret: "synthetic",
            verifyToken: "synthetic",
          })
        ).toString("base64"),
      },
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});
it("reutiliza a confirmação ao repetir a operação e usa apenas o número cadastrado", async () => {
  state.fetch.mockResolvedValue({
    ok: true,
    json: async () => ({ messages: [{ id: "synthetic-id" }] }),
  });
  await sendPilot(cfg, "test", null, "staff");
  await sendPilot(cfg, "test", null, "staff");
  expect(state.fetch).toHaveBeenCalledTimes(1);
  expect(JSON.parse(state.fetch.mock.calls[0][1].body)).toMatchObject({
    to: cfg.recipient,
    type: "template",
  });
  expect(state.records.get(channel + "/outgoing/test")?.state).toBe("accepted");
});
it("bloqueia texto fora da janela e não repete envio incerto", async () => {
  await expect(sendPilot(cfg, "text", "teste", "staff")).rejects.toMatchObject({ status: 409 });
  expect(state.fetch).not.toHaveBeenCalled();
  state.records.set(channel + "/incoming", { at: Date.now() - 1000 });
  state.fetch.mockRejectedValue(Error("timeout"));
  await expect(sendPilot(cfg, "reply", "teste", "staff")).rejects.toMatchObject({ status: 502 });
  await expect(sendPilot(cfg, "reply", "teste", "staff")).rejects.toMatchObject({ status: 409 });
  expect(state.fetch).toHaveBeenCalledTimes(1);
  expect(state.records.get(channel + "/outgoing/reply")?.state).toBe("unknown");
});
