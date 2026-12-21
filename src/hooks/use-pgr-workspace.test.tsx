import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  user: { uid: "account-a" } as { uid: string } | null,
  profile: {
    role: "ENGINEER",
    tenantId: null as string | null,
    companyId: null as string | null,
    servedCompanies: ["one"],
    isUserLoading: false,
    userError: null as Error | null,
  },
  headers: vi.fn(),
}));
vi.mock("@/firebase", () => ({ useUser: () => ({ user: state.user, ...state.profile }) }));
vi.mock("@/lib/pgr-request-headers", () => ({ pgrRequestHeaders: state.headers }));
import {
  useOperationalTaskList,
  usePgrCollection,
  usePgrCompanies,
  updatePgrTask,
} from "./use-pgr-workspace";

type Result = { data: unknown[]; loading: boolean; error?: string };
type Scope = { enabled?: boolean; company?: string; kind?: "tasks" | "risks" };
let host: HTMLDivElement, root: Root, commits: Array<Result & { uid?: string; scope: string }>;
let requests: Array<{
  url: string;
  init: RequestInit;
  resolve: (value: Response) => void;
  reject: (error: Error) => void;
}>;
function View({ enabled = true, company, kind = "tasks" }: Scope) {
  const companies = usePgrCompanies(enabled && !company);
  const records = usePgrCollection(kind, company || null, enabled && !!company);
  const result = company ? records : companies;
  useLayoutEffect(() => {
    commits.push({
      ...result,
      uid: state.user?.uid,
      scope: `${company || "companies"}/${kind}/${enabled}`,
    });
  });
  return <output>{JSON.stringify(result)}</output>;
}
const render = (props: Scope = {}) => act(async () => root.render(<View {...props} />));
const reply = (index: number, body: unknown, status = 200) =>
  act(async () => requests[index].resolve(new Response(JSON.stringify(body), { status })));
const last = () => commits.at(-1)!;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  state.user = { uid: "account-a" };
  state.profile = {
    role: "ENGINEER",
    tenantId: null,
    companyId: null,
    servedCompanies: ["one"],
    isUserLoading: false,
    userError: null,
  };
  state.headers.mockReset().mockResolvedValue({ Authorization: "Bearer example" });
  requests = [];
  commits = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(
      (url: string, init: RequestInit) =>
        new Promise<Response>((resolve, reject) => requests.push({ url, init, resolve, reject }))
    )
  );
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("PGR subscription boundaries", () => {
  it.each(["role", "tenant", "company", "portfolio"])(
    "clears cached companies and requests current data after %s changes for the same account",
    async (change) => {
      await render();
      await reply(0, { companies: [{ id: "private-a" }] });
      const previousCommits = commits.length;
      if (change === "role") state.profile.role = "OPERATIONS";
      if (change === "tenant") state.profile.tenantId = "other";
      if (change === "company") state.profile.companyId = "other";
      if (change === "portfolio") state.profile.servedCompanies = ["other"];
      await render();
      expect(commits.slice(previousCommits).every((c) => c.data.length === 0)).toBe(true);
      expect(requests).toHaveLength(2);
      expect(requests[0].init.signal?.aborted).toBe(true);
    }
  );
  it.each(["loading", "error"])(
    "hides data and stops polling while the current profile is %s",
    async (condition) => {
      await render({ company: "one" });
      await reply(0, { tasks: [{ id: "private-task" }] });
      if (condition === "loading") state.profile.isUserLoading = true;
      else state.profile.userError = new Error("Perfil suspenso");
      await render({ company: "one" });
      expect(last()).toMatchObject({ data: [], loading: false });
      await act(async () => vi.advanceTimersByTime(60000));
      expect(requests).toHaveLength(1);
      expect(requests[0].init.signal?.aborted).toBe(true);
    }
  );
  it("does not restart a query for an equivalent portfolio array", async () => {
    state.profile.servedCompanies = ["one", "two"];
    await render();
    await reply(0, { companies: [{ id: "one" }] });
    state.profile.servedCompanies = ["two", "one", "one"];
    await render();
    expect(requests).toHaveLength(1);
    expect(last().data).toEqual([{ id: "one" }]);
  });
  it("hides companies in every render after switching accounts", async () => {
    await render();
    await reply(0, { companies: [{ id: "private-a" }] });
    state.user = { uid: "account-b" };
    await render();
    expect(commits.filter((c) => c.uid === "account-b").every((c) => c.data.length === 0)).toBe(
      true
    );
    expect(last().loading).toBe(true);
  });
  it("hides the prior company before effects when selecting another company", async () => {
    await render({ company: "one" });
    await reply(0, { tasks: [{ id: "private-one" }] });
    await render({ company: "two" });
    expect(
      commits.filter((c) => c.scope.startsWith("two/")).every((c) => c.data.length === 0)
    ).toBe(true);
    expect(requests[0].init.signal?.aborted).toBe(true);
  });
  it("hides previous records when changing collection kind", async () => {
    await render({ company: "one" });
    await reply(0, { tasks: [{ id: "task" }] });
    await render({ company: "one", kind: "risks" });
    expect(
      commits.filter((c) => c.scope.includes("/risks/")).every((c) => c.data.length === 0)
    ).toBe(true);
    expect(requests[1].url).toBe("/api/pgr/risks?companyId=one");
  });
  it.each([{}, { company: "one" }])("hides data immediately after logout: %j", async (props) => {
    await render(props);
    await reply(
      0,
      props.company ? { tasks: [{ id: "secret" }] } : { companies: [{ id: "secret" }] }
    );
    state.user = null;
    await render(props);
    expect(commits.filter((c) => c.uid === undefined).every((c) => c.data.length === 0)).toBe(true);
    expect(last().loading).toBe(false);
    expect(requests[0].init.signal?.aborted).toBe(true);
  });
  it("does not send a request if credentials finish after logout", async () => {
    let release!: (value: object) => void;
    state.headers.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        })
    );
    await render();
    state.user = null;
    await render();
    await act(async () => release({ Authorization: "Bearer old-session" }));
    expect(fetch).not.toHaveBeenCalled();
  });
  it("ignores late results after a company changes", async () => {
    await render({ company: "one" });
    await render({ company: "two" });
    await reply(1, { tasks: [{ id: "current" }] });
    await reply(0, { tasks: [{ id: "obsolete" }] });
    expect(last().data).toEqual([{ id: "current" }]);
  });
  it("keeps the newest refresh if requests finish out of order", async () => {
    await render({ company: "one" });
    await act(async () => window.dispatchEvent(new Event("nai:pgr-task-updated")));
    await reply(1, { tasks: [{ id: "new" }] });
    await reply(0, { tasks: [{ id: "old" }] });
    expect(last().data).toEqual([{ id: "new" }]);
  });
  it("exposes failed company reads instead of silently presenting an empty list", async () => {
    await render();
    await reply(0, { error: "Acesso negado" }, 403);
    expect(last()).toMatchObject({ data: [], loading: false, error: "Acesso negado" });
  });
  it("rejects malformed collection responses", async () => {
    await render({ company: "one" });
    await reply(0, { tasks: { id: "not-an-array" } });
    expect(last()).toMatchObject({ data: [], loading: false });
    expect(last().error).toBeTruthy();
  });
  it("bounds a stalled token and ignores credentials arriving after the deadline", async () => {
    let release!: (value: object) => void;
    state.headers.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        })
    );
    await render({ company: "one" });
    await act(async () => vi.advanceTimersByTime(25000));
    expect(last()).toMatchObject({
      data: [],
      loading: false,
      error: expect.stringContaining("25 segundos"),
    });
    await act(async () => release({ Authorization: "Bearer expired" }));
    expect(requests).toHaveLength(0);
    await act(async () => vi.advanceTimersByTime(5000));
    await reply(0, { tasks: [{ id: "current" }] });
    expect(last().data).toEqual([{ id: "current" }]);
  });
  it("aborts a hung read, rejects its late result and lets the next refresh recover", async () => {
    await render({ company: "one" });
    await act(async () => vi.advanceTimersByTime(25000));
    expect(requests[0].init.signal?.aborted).toBe(true);
    await reply(0, { tasks: [{ id: "stale" }] });
    expect(last().data).toEqual([]);
    await act(async () => window.dispatchEvent(new Event("focus")));
    await reply(1, { tasks: [{ id: "current" }] });
    expect(last().data).toEqual([{ id: "current" }]);
    await act(async () => window.dispatchEvent(new Event("focus")));
    await act(async () => requests[2].resolve(new Response("Forbidden", { status: 403 })));
    expect(last()).toMatchObject({ data: [], error: "Acesso negado" });
  });
  it("shows the limit notice and clears previous data after refresh failure", async () => {
    await render({ company: "one" });
    await reply(0, { tasks: [{ id: "row" }], limited: true });
    expect(last().error).toContain("500");
    await act(async () => vi.advanceTimersByTime(30000));
    await reply(1, { error: "Consulta indisponível" }, 503);
    expect(last()).toMatchObject({ data: [], error: "Consulta indisponível", loading: false });
  });
  it("stops polling and hides data when disabled", async () => {
    await render({ company: "one" });
    await reply(0, { tasks: [{ id: "row" }] });
    await render({ company: "one", enabled: false });
    expect(
      commits.filter((c) => c.scope.endsWith("/false")).every((c) => c.data.length === 0)
    ).toBe(true);
    await act(async () => vi.advanceTimersByTime(60000));
    expect(requests).toHaveLength(1);
  });
  it("announces task updates only after successful persistence", async () => {
    const changed = vi.fn();
    window.addEventListener("nai:pgr-task-updated", changed);
    const user = { getIdToken: vi.fn() };
    const saved = updatePgrTask(user, "one", "task", { status: "done" });
    await act(async () => {});
    expect(changed).not.toHaveBeenCalled();
    await reply(0, { ok: true });
    await saved;
    expect(changed).toHaveBeenCalledTimes(1);
    const rejected = updatePgrTask(user, "one", "task", { status: "done" });
    const assertion = expect(rejected).rejects.toThrow("Acesso negado");
    await act(async () => {});
    await reply(1, { error: "Acesso negado" }, 403);
    await assertion;
    expect(changed).toHaveBeenCalledTimes(1);
    window.removeEventListener("nai:pgr-task-updated", changed);
  });
});

it("scopes operational tasks to a company, ordering and optional board", async () => {
  function Tasks({ company, recent }: { company: string | null; recent?: boolean }) {
    const items = useOperationalTaskList<{ id: string }>(
      company,
      recent,
      recent ? "commercial" : undefined
    );
    return <output>{items.data.map((item) => item.id).join(",")}</output>;
  }
  await act(async () => root.render(<Tasks company={null} />));
  expect(requests).toHaveLength(0);
  await act(async () => root.render(<Tasks company="one" recent />));
  expect(requests[0].url).toBe("/api/operational/tasks?company=one&order=recent&board=commercial");
  await reply(0, { tasks: [{ id: "task-one" }] });
  expect(host.textContent).toBe("task-one");
  await act(async () => root.render(<Tasks company="one" />));
  expect(requests[1].url).toBe("/api/operational/tasks?company=one&order=due");
  await act(async () => root.render(<Tasks company={null} />));
  expect(host.textContent).toBe("");
  expect(requests[1].init.signal?.aborted).toBe(true);
});
