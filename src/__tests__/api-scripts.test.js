// @vitest-environment node
import { afterEach, it, expect, vi } from "vitest";
// O import de cada script inicia automaticamente a carga. Todos os adaptadores são em memória.
const { rows, init } = vi.hoisted(() => ({ rows: new Map(), init: vi.fn() }));
vi.mock("dotenv", () => ({ config: vi.fn() }));
vi.mock("firebase-admin/app", () => ({ initializeApp: init, getApps: () => [] }));
vi.mock("firebase-admin/firestore", () => {
  function branch(prefix = "") {
    const step = (name) => branch(prefix + "/" + name);
    return {
      collection: step,
      doc: step,
      get: async () => ({ exists: rows.has(prefix) }),
      set: async (data) => rows.set(prefix, data),
    };
  }
  return { getFirestore: () => branch() };
});
afterEach(() => {
  rows.clear();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
async function execute(load) {
  vi.stubEnv("NEXT_PUBLIC_FIREBASE_PROJECT_ID", "demo-local");
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  await load();
  await vi.waitFor(() => expect(log.mock.calls.some(([value]) => value.includes("🏁"))).toBe(true));
  expect(init).toHaveBeenCalledWith({ projectId: "demo-local" });
}
it("normaliza os identificadores e não sobrescreve o que já existia", async () => {
  rows.set("/companies/alpha-tech", { active: false });
  await execute(() => import("../scripts/import-clients"));
  expect(rows.get("/companies/alpha-tech")).toEqual({ active: false });
  expect(rows.size).toBeGreaterThan(1);
  for (const [key, value] of rows) {
    expect(key).toMatch(/^\/companies\/[a-z0-9-]+$/);
    if (value.active) expect(value.source).toBe("commercial_import_script");
  }
});
it("associa cada card e seu checklist ao cadastro correspondente", async () => {
  await execute(() => import("../scripts/populate-data"));
  const tasks = [...rows].filter(([key]) => key.startsWith("/companies/leads/tasks/"));
  expect(tasks.length).toBeGreaterThan(0);
  expect(rows.size).toEqual(tasks.length * 2);
  for (const [, task] of tasks) {
    expect(rows.get("/companies/" + task.id)).toMatchObject({
      name: task.companyName,
      active: true,
    });
    expect(task.checklist.map((c) => [c.checked, c.mandatory])).toEqual([
      [true, true],
      [false, true],
    ]);
  }
});
