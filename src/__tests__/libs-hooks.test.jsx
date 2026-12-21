import { act, useLayoutEffect } from "react";
import { it, expect, vi, afterEach, beforeEach } from "vitest";
import { ui } from "../../tests/ui/harness";
import { useAppointmentsQueue } from "../hooks/use-appointments-queue";
import { useCompanyTasks } from "../hooks/use-company-tasks";
import { useIsMobile } from "../hooks/use-mobile";
import { useDebounce, useDebouncedCallback } from "../hooks/useDebounce";
const db = vi.hoisted(() => ({ listeners: [] }));
vi.mock("../firebase", () => ({ useFirestore: () => db }));
vi.mock("firebase/firestore", () => ({
  collection: (_, ...path) => path.join("/"),
  where: (...args) => args,
  orderBy: (...args) => args,
  query: (...parts) => parts,
  onSnapshot: (query, emit, fail) => {
    const stop = vi.fn();
    db.listeners.push({ query, emit, fail, stop });
    return stop;
  },
}));
let view, state;
function Probe({ useValue }) {
  const value = useValue();
  useLayoutEffect(() => {
    state = value;
  });
  return null;
}
const render = (useValue) => view.render(<Probe useValue={useValue} />);
const docs = (...rows) => ({ docs: rows.map(({ id, ...fields }) => ({ id, data: () => fields })) });
beforeEach(() => {
  view = ui();
  db.listeners.length = 0;
});
afterEach(async () => {
  await view.cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it("queries the current day and prioritizes waiting employees by arrival", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-08-02T14:00Z"));
  await render(useAppointmentsQueue);
  const [l] = db.listeners;
  expect(state.loading).toBe(true);
  expect(l.query).toEqual([
    "agendamentos",
    ["data_hora", ">=", "2026-08-02T00:00:00.000Z"],
    ["data_hora", "<=", "2026-08-02T23:59:59.999Z"],
    ["data_hora", "asc"],
  ]);
  const row = (id, time) => ({ id, status: "Em Espera", check_in_at: time });
  await act(() =>
    l.emit(docs(row("b", "14:14"), row("a", "14:11"), { id: "c", status: "Concluído" }))
  );
  expect(state.appointments.map((x) => x.agendamento_id)).toEqual(["a", "b", "c"]);
  expect(state.data).toBe(state.appointments);
  vi.spyOn(console, "error").mockImplementation(() => {});
  const error = new Error("unavailable");
  await act(() => l.fail(error));
  expect(state).toMatchObject({ loading: false, error });
  await view.render(null);
  expect(l.stop).toHaveBeenCalledOnce();
});
it("combines company tasks only after all responses and discards stale tenant snapshots", async () => {
  const show = (ids, enabled = true) =>
    render(function useTasks() {
      return useCompanyTasks(db, "alice", ids, enabled);
    });
  await show(["a"], false);
  expect(state.isLoading).toBe(false);
  expect(db.listeners).toHaveLength(0);
  await show(["b", "a", "a"]);
  const [a, b] = db.listeners;
  expect(a.query).toEqual(["companies/a/tasks", ["dueDate", "asc"]]);
  await act(() => b.emit(docs({ id: "last", dueDate: "2026-12-02", companyId: "other" })));
  expect(state).toMatchObject({ data: [], isLoading: true });
  await act(() => a.emit(docs({ id: "first", dueDate: "2026-12-01" })));
  expect(state.data.map((x) => [x.id, x.companyId])).toEqual([
    ["first", "a"],
    ["last", "b"],
  ]);
  await show(["a", "b"]);
  expect(db.listeners).toHaveLength(2);
  await show(["c"]);
  expect(a.stop).toHaveBeenCalledOnce();
  expect(b.stop).toHaveBeenCalledOnce();
  await act(() => b.emit(docs({ id: "stale" })));
  expect(state).toEqual({ isLoading: true, data: [], error: null });
  const error = new Error("denied");
  await act(() => db.listeners[2].fail(error));
  await act(() => db.listeners[2].emit(docs({ id: "too-late" })));
  expect(state).toEqual({ isLoading: false, data: [], error });
});
it("updates on breakpoint changes and removes the listener on unmount", async () => {
  const media = new EventTarget();
  const remove = vi.spyOn(media, "removeEventListener");
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => media)
  );
  vi.stubGlobal("innerWidth", 767);
  await render(useIsMobile);
  expect(state).toBe(true);
  vi.stubGlobal("innerWidth", 768);
  await act(() => {
    media.dispatchEvent(new Event("change"));
  });
  expect(state).toBe(false);
  await view.render(null);
  expect(remove).toHaveBeenCalledWith("change", expect.any(Function));
});
it("debounces typed values and callbacks independently", async () => {
  vi.useFakeTimers();
  const callback = vi.fn();
  const show = (text) =>
    render(function useSearch() {
      return { value: useDebounce(text, 50), search: useDebouncedCallback(callback, 100) };
    });
  await show("old");
  await show("first");
  await act(() => state.search("first"));
  await show("final");
  await act(() => state.search("final"));
  expect(state.value).toBe("old");
  await act(() => {
    vi.advanceTimersByTime(50);
  });
  expect(state.value).toBe("final");
  expect(callback).not.toHaveBeenCalled();
  await act(() => {
    vi.advanceTimersByTime(50);
  });
  expect(callback).toHaveBeenCalledExactlyOnceWith("final");
});
