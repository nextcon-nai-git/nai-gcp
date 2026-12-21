import React, { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deferred, ui } from "../../tests/ui/harness";
import { AVP_TEST_ASOS } from "@/__tests__/avp-test-fixture";

const m = vi.hoisted(() => ({
  user: null as { uid: string; getIdToken: () => Promise<string> } | null,
  role: "OPERATIONS",
  tenantId: null as string | null,
  servedCompanies: ["GRUPO_AVP"],
  isUserLoading: false,
  userError: null as Error | null,
  fetch: vi.fn(),
}));
vi.mock("@/firebase", () => ({ useUser: () => m }));
import { useAvpQueue } from "./use-avp-queue";

let view: ReturnType<typeof ui>;
let queue: ReturnType<typeof useAvpQueue>;
function Probe() {
  const result = useAvpQueue(m.user?.uid ?? null);
  React.useLayoutEffect(() => {
    queue = result;
  });
  return <p>{result.asosList.map((item) => item.colaborador).join(", ")}</p>;
}
const source = { ...AVP_TEST_ASOS[0], id: "synthetic-request", status: "NÃO INICIADO" as const };
const response = (value: unknown) => new Response(JSON.stringify(value));
const changes = ["logout", "account", "unmount"] as const;

beforeEach(() => {
  view = ui();
  localStorage.clear();
  m.user = { uid: "account-a", getIdToken: vi.fn().mockResolvedValue("token-a") };
  m.role = "OPERATIONS";
  m.tenantId = null;
  m.servedCompanies = ["GRUPO_AVP"];
  m.isUserLoading = false;
  m.userError = null;
  m.fetch
    .mockReset()
    .mockImplementation(async (_url: string, init?: RequestInit) =>
      response(
        init?.method === "PATCH"
          ? { revision: "confirmed-revision" }
          : { status: "READY", revision: "initial-revision", items: [source] }
      )
    );
  vi.stubGlobal("fetch", m.fetch);
});
afterEach(async () => {
  await view.cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});
async function changeSession(change: (typeof changes)[number]) {
  if (change === "unmount") await view.render(null);
  else {
    m.user = change === "logout" ? null : { uid: "account-b", getIdToken: async () => "token-b" };
    await view.render(<Probe />);
  }
}

describe("AVP queue requests stay in the initiating session", () => {
  it("does not hydrate a previous access scope after unmount and same-user portfolio revocation", async () => {
    await view.render(<Probe />);
    expect(queue.asosList[0].id).toBe(source.id);
    await view.render(null);
    m.servedCompanies = [];
    const freshRead = deferred<Response>();
    m.fetch.mockReturnValueOnce(freshRead.promise);
    await view.render(<Probe />);
    expect(queue.asosList).toEqual([]);
    expect(view.container.textContent).not.toContain(source.colaborador);
    expect(localStorage.getItem("nai_grupo_avp_asos_cache:account-a")).toBeNull();
    await act(async () =>
      freshRead.resolve(new Response(JSON.stringify({ error: "Acesso revogado" }), { status: 403 }))
    );
  });

  it("hydrates a validated cache only when its complete access scope still matches", async () => {
    await view.render(<Probe />);
    await view.render(null);
    const refresh = deferred<Response>();
    m.fetch.mockReturnValueOnce(refresh.promise);
    await view.render(<Probe />);
    expect(queue.asosList[0].id).toBe(source.id);
    expect(queue.syncState.checkedAt).toBeNull();
    await act(async () =>
      refresh.resolve(response({ status: "READY", revision: "fresh", items: [source] }))
    );
  });

  it("discards legacy cache arrays while server validation is pending", async () => {
    localStorage.setItem("nai_grupo_avp_asos_cache:account-a", JSON.stringify([source]));
    const refresh = deferred<Response>();
    m.fetch.mockReturnValueOnce(refresh.promise);
    await view.render(<Probe />);
    expect(queue.asosList).toEqual([]);
    expect(localStorage.getItem("nai_grupo_avp_asos_cache:account-a")).toBeNull();
    await act(async () =>
      refresh.resolve(response({ status: "READY", revision: "fresh", items: [source] }))
    );
  });

  it.each(["portfolio", "role", "tenant", "loading", "error"])(
    "clears cached rows and blocks pending PATCH after same-user %s changes",
    async (change) => {
      await view.render(<Probe />);
      const token = deferred<string>();
      m.user!.getIdToken = () => token.promise;
      await act(async () => {
        queue.updateAsos((items) => items.map((item) => ({ ...item, status: "AGENDADO" })));
      });
      if (change === "portfolio") m.servedCompanies = [];
      if (change === "role") m.role = "GUEST";
      if (change === "tenant") m.tenantId = "different-tenant";
      if (change === "loading") m.isUserLoading = true;
      if (change === "error") m.userError = new Error("profile unavailable");
      // Only the abandoned write retains the delayed token promise.
      m.user!.getIdToken = async () => "current-token";
      m.fetch.mockResolvedValue(
        new Response(JSON.stringify({ error: "Acesso revogado" }), { status: 403 })
      );
      await view.render(<Probe />);
      expect(view.container.textContent).not.toContain(source.colaborador);
      expect(queue.syncState.saving).toBe(false);
      await act(async () => token.resolve("abandoned-token"));
      expect(m.fetch.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(0);
      expect(localStorage.getItem("nai_grupo_avp_asos_cache:account-a")).toBeNull();
    }
  );

  it.each(changes)("does not dispatch a late GET after %s during token lookup", async (change) => {
    const token = deferred<string>();
    m.user!.getIdToken = () => token.promise;
    await view.render(<Probe />);
    await changeSession(change);
    const calls = m.fetch.mock.calls.length;
    await act(async () => token.resolve("old-token"));
    expect(m.fetch).toHaveBeenCalledTimes(calls);
    expect(
      m.fetch.mock.calls.some(([, init]) => init?.headers.Authorization === "Bearer old-token")
    ).toBe(false);
  });

  it("rejects a late successful GET after the same user loses the AVP portfolio", async () => {
    const oldRead = deferred<Response>();
    m.fetch.mockReturnValueOnce(oldRead.promise);
    await view.render(<Probe />);
    m.servedCompanies = [];
    m.fetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "Acesso revogado" }), { status: 403 })
    );
    await view.render(<Probe />);
    await act(async () =>
      oldRead.resolve(response({ status: "READY", revision: "stale", items: [source] }))
    );
    expect(queue.asosList).toEqual([]);
    expect(localStorage.getItem("nai_grupo_avp_asos_cache:account-a")).toBeNull();
  });

  it("does not reset the confirmed queue when only the portfolio order changes", async () => {
    m.servedCompanies = ["GRUPO_AVP", "another-company"];
    await view.render(<Probe />);
    m.servedCompanies = ["another-company", "GRUPO_AVP"];
    await view.render(<Probe />);
    expect(m.fetch).toHaveBeenCalledOnce();
    expect(queue.asosList[0].id).toBe(source.id);
  });

  it.each(changes)(
    "does not dispatch a late PATCH after %s during token lookup",
    async (change) => {
      await view.render(<Probe />);
      const token = deferred<string>();
      m.user!.getIdToken = () => token.promise;
      await act(async () => {
        expect(
          queue.updateAsos((items) => items.map((item) => ({ ...item, status: "AGENDADO" })))
        ).toBe(true);
      });
      expect(queue.syncState.saving).toBe(true);
      await changeSession(change);
      const calls = m.fetch.mock.calls.length;
      await act(async () => token.resolve("old-token"));
      expect(m.fetch).toHaveBeenCalledTimes(calls);
      expect(m.fetch.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(0);
      expect(queue.syncState.saving).toBe(change === "unmount");
    }
  );

  it("confirms a single edit when the initiating session remains active", async () => {
    await view.render(<Probe />);
    await act(async () => {
      expect(
        queue.updateAsos((items) => items.map((item) => ({ ...item, status: "AGENDADO" })))
      ).toBe(true);
    });
    const writes = m.fetch.mock.calls.filter(([, init]) => init?.method === "PATCH");
    expect(writes).toHaveLength(1);
    expect(JSON.parse(writes[0][1].body)).toMatchObject({
      revision: "initial-revision",
      changes: [{ id: source.id, fields: { status: "AGENDADO" } }],
    });
    expect(queue.asosList[0].status).toBe("AGENDADO");
    expect(queue.syncState.saving).toBe(false);
  });

  it("does not replace a confirmed edit with a refresh that started before the write", async () => {
    await view.render(<Probe />);
    const staleRead = deferred<Response>();
    m.fetch.mockReturnValueOnce(staleRead.promise);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await act(async () => {
      expect(
        queue.updateAsos((items) => items.map((item) => ({ ...item, status: "AGENDADO" })))
      ).toBe(true);
    });
    expect(queue.syncState.saving).toBe(false);
    expect(queue.asosList[0].status).toBe("AGENDADO");
    await act(async () =>
      staleRead.resolve(
        response({
          status: "READY",
          revision: "initial-revision",
          items: [source],
        })
      )
    );
    expect(queue.asosList[0].status).toBe("AGENDADO");
    await act(async () => {
      queue.updateAsos((items) => items.map((item) => ({ ...item, status: "EXAME FEITO" })));
    });
    const writes = m.fetch.mock.calls.filter(([, init]) => init?.method === "PATCH");
    expect(writes).toHaveLength(2);
    expect(JSON.parse(writes[1][1].body).revision).toBe("confirmed-revision");
  });
});

it("keeps the comparison scoped to the server response and clears it when the session changes", async () => {
  const review = { spreadsheet: { cost: 8200 } };
  m.fetch.mockResolvedValueOnce(
    response({ status: "CONNECTED", revision: "v1", items: [source], review })
  );
  await view.render(<Probe />);
  expect(queue.review).toEqual(review);
  expect(localStorage.getItem("nai_grupo_avp_asos_cache:account-a")).not.toContain("8200");
  m.servedCompanies = [];
  m.fetch.mockResolvedValueOnce(new Response("{}", { status: 403 }));
  await view.render(<Probe />);
  expect(queue.review).toBeUndefined();
});

const decision = { id: source.id, field: "status", choice: "local" as const };
const disputed = {
  status: "CONNECTED",
  revision: "v1",
  items: [source],
  review: { revision: "v1", disputes: [{ ...decision, local: "private-local-value" }] },
};

it("recarrega o resultado da decisão individual, sem aplicar antes da resposta nem salvar a revisão em cache", async () => {
  const write = deferred<Response>();
  m.fetch
    .mockResolvedValueOnce(response(disputed))
    .mockReturnValueOnce(write.promise)
    .mockResolvedValueOnce(
      response({
        status: "CONNECTED",
        revision: "v2",
        items: [{ ...source, status: "AGENDADO" }],
      })
    );
  await view.render(<Probe />);
  expect(localStorage.getItem("nai_grupo_avp_asos_cache:account-a")).not.toContain(
    "private-local-value"
  );
  await act(async () => {
    await queue.resolveConflict("v0", decision);
  });
  expect(m.fetch).toHaveBeenCalledOnce();
  let result: Promise<void>;
  await act(async () => {
    result = queue.resolveConflict("v1", decision);
    await queue.resolveConflict("v1", decision);
  });
  expect(m.fetch).toHaveBeenCalledTimes(2);
  expect(queue.asosList[0].status).toBe(source.status);
  expect(queue.syncState.saving).toBe(true);
  expect(JSON.parse(m.fetch.mock.calls[1][1].body)).toEqual({
    revision: "v1",
    resolution: decision,
  });
  await act(async () => {
    write.resolve(response({ success: true, revision: "v2" }));
    await result;
  });
  expect(m.fetch).toHaveBeenCalledTimes(3);
  expect(queue.asosList[0].status).toBe("AGENDADO");
  expect(queue.syncState.saving).toBe(false);
  expect(queue.review).toBeUndefined();
});

it("não continua a decisão de uma sessão encerrada", async () => {
  const write = deferred<Response>();
  m.fetch.mockResolvedValueOnce(response(disputed)).mockReturnValueOnce(write.promise);
  await view.render(<Probe />);
  let result: Promise<void>;
  await act(async () => {
    result = queue.resolveConflict("v1", decision);
  });
  await changeSession("logout");
  await act(async () => {
    write.resolve(response({ success: true, revision: "v2" }));
    await result;
  });
  expect(m.fetch).toHaveBeenCalledTimes(2);
  expect(queue.asosList).toEqual([]);
  expect(queue.review).toBeUndefined();
});

it("mantém a comparação visível e impede que o editor comum substitua uma divergência", async () => {
  m.fetch.mockResolvedValueOnce(response(disputed));
  await view.render(<Probe />);
  await act(async () => {
    expect(queue.updateAsos([{ ...source, status: "AGENDADO" }])).toBe(false);
  });
  expect(queue.syncState.error).toContain("Conferir planilha");
  expect(queue.review?.revision).toBe("v1");
  expect(queue.asosList[0].status).toBe(source.status);
  expect(m.fetch).toHaveBeenCalledOnce();
});

it("descarta a decisão antiga após resposta concorrente e mostra a versão mais recente", async () => {
  m.fetch
    .mockResolvedValueOnce(response(disputed))
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "A fila mudou." }), { status: 409 })
    )
    .mockResolvedValueOnce(
      response({ ...disputed, revision: "v2", review: { ...disputed.review, revision: "v2" } })
    );
  await view.render(<Probe />);
  await act(async () => {
    await queue.resolveConflict("v1", decision);
  });
  expect(queue.review?.revision).toBe("v2");
  expect(queue.syncState.error).toBe("A fila mudou.");
  expect(queue.syncState.saving).toBe(false);
  await act(async () => {
    await queue.resolveConflict("v1", decision);
  });
  expect(m.fetch).toHaveBeenCalledTimes(3);
});

describe("regras de escrita da fila compartilhada", () => {
  it("reverte alterações no cache após erro e evita uma segunda edição simultânea", async () => {
    await view.render(<Probe />);
    const pending = deferred<Response>();
    m.fetch.mockReturnValueOnce(pending.promise);
    await act(async () => {
      expect(queue.updateAsos([{ ...source, status: "AGENDADO" }])).toBe(true);
    });
    await act(async () => {
      expect(queue.updateAsos([])).toBe(false);
    });
    expect(queue.syncState.error).toMatch(/Aguarde/);
    await act(async () => {
      pending.resolve(new Response(JSON.stringify({ error: "Edição recusada" }), { status: 409 }));
    });
    expect(queue.asosList[0].status).toEqual(source.status);
    expect(queue.syncState.error).toBe("Edição recusada");
    expect(
      JSON.parse(localStorage.getItem("nai_grupo_avp_asos_cache:account-a")!).items[0].status
    ).toBe(source.status);
  });
  it("mantém identidades e rejeita mais de 100 mudanças antes de enviar", async () => {
    const items = Array.from({ length: 101 }, (_, i) => ({ ...source, id: "item-" + i }));
    m.fetch.mockResolvedValueOnce(response({ status: "READY", revision: "v1", items }));
    await view.render(<Probe />);
    expect(queue.asosList).toHaveLength(101);
    await act(async () => {
      expect(queue.updateAsos(items.slice(1))).toBe(false);
    });
    expect(queue.syncState.error).toMatch(/planilha original/);
    await act(async () => {
      expect(
        queue.updateAsos((entries) => entries.map((x) => ({ ...x, status: "AGENDADO" })))
      ).toBe(false);
    });
    expect(queue.syncState.error).toMatch(/100 solicitações/);
    expect(m.fetch).toHaveBeenCalledOnce();
  });
  it("limpa inclusive o cache quando o acesso é retirado durante uma decisão", async () => {
    const denied = () =>
      new Response(JSON.stringify({ error: "Acesso revogado" }), { status: 403 });
    m.fetch
      .mockResolvedValueOnce(response(disputed))
      .mockResolvedValueOnce(denied())
      .mockResolvedValueOnce(denied());
    await view.render(<Probe />);
    await act(async () => {
      await queue.resolveConflict("v1", decision);
    });
    expect(queue.asosList).toEqual([]);
    expect(queue.review).toBeUndefined();
    expect(localStorage.getItem("nai_grupo_avp_asos_cache:account-a")).toBeNull();
  });
  it("atualiza a fila visível no intervalo e preserva o retorno mesmo se o cache local estiver cheio", async () => {
    vi.useFakeTimers();
    try {
      await view.render(<Probe />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(queue.source.intervalSeconds * 1000);
      });
      expect(m.fetch).toHaveBeenCalledTimes(2);
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw Error("quota");
      });
      await act(async () => {
        expect(queue.updateAsos([{ ...source, status: "AGENDADO" }])).toBe(true);
      });
      expect(queue.asosList[0].status).toBe("AGENDADO");
    } finally {
      vi.restoreAllMocks();
      vi.useRealTimers();
    }
  });
});
