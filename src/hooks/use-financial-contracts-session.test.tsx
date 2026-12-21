import React, { act } from "react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { deferred, ui } from "../../tests/ui/harness";
const state = vi.hoisted(() => ({
  user: { uid: "synthetic", getIdToken: vi.fn() },
  role: "CLIENT_ADMIN",
  tenantId: "company",
  isUserLoading: false,
  userError: null as Error | null,
}));
vi.mock("@/firebase", () => ({ useUser: () => state }));
import { useFinancialContracts } from "./use-financial-contracts";

function Contracts({ company = "company" }: { company?: string }) {
  const { data, error, isLoading, refresh } = useFinancialContracts(company);
  return (
    <>
      <button onClick={refresh}>Atualizar</button>
      {isLoading ? "Carregando" : error || data.map((c) => c.title).join(",")}
    </>
  );
}
const response = (title: string) => ({ ok: true, json: async () => ({ contracts: [{ title }] }) });
const read = vi.fn();
let view: ReturnType<typeof ui>;
beforeEach(() => {
  view = ui();
  state.role = "CLIENT_ADMIN";
  state.tenantId = "company";
  state.isUserLoading = false;
  state.userError = null;
  state.user.getIdToken.mockReset().mockResolvedValue("synthetic-token");
  read.mockReset().mockResolvedValue(response("Contrato anterior"));
  vi.stubGlobal("fetch", read);
});
afterEach(async () => {
  await view.cleanup();
  vi.unstubAllGlobals();
});
it.each([
  { role: "PROVIDER" },
  { role: "SCOPED_PROVIDER" },
  { role: "GUEST" },
  { isUserLoading: true },
  { userError: new Error("profile failed") },
  { tenantId: "other" },
])(
  "oculta o resultado e bloqueia uma nova leitura quando a permissão muda (%#)",
  async (change) => {
    await view.render(<Contracts />);
    expect(view.container.textContent).toContain("Contrato anterior");
    Object.assign(state, change);
    await view.render(<Contracts />);
    await view.click("Atualizar");
    expect(view.container.textContent).not.toContain("Contrato anterior");
    expect(read).toHaveBeenCalledTimes(1);
    expect(state.user.getIdToken).toHaveBeenCalledTimes(1);
  }
);
it("não envia uma consulta pendente após perder a permissão", async () => {
  const token = deferred<string>();
  state.user.getIdToken.mockReturnValueOnce(token.promise);
  await view.render(<Contracts />);
  state.role = "PROVIDER";
  await view.render(<Contracts />);
  await act(async () => token.resolve("old"));
  expect(read).not.toHaveBeenCalled();
});
it("somente reapresenta contratos após uma nova leitura ao recuperar o acesso", async () => {
  await view.render(<Contracts />);
  state.isUserLoading = true;
  await view.render(<Contracts />);
  const pending = deferred<unknown>();
  read.mockReturnValueOnce(pending.promise);
  state.isUserLoading = false;
  await view.render(<Contracts />);
  expect(view.container.textContent).not.toContain("Contrato anterior");
  await act(async () => pending.resolve(response("Contrato conferido")));
  expect(view.container.textContent).toContain("Contrato conferido");
});
it("ignora a resposta tardia da empresa anterior e atualiza sem reutilizar dados", async () => {
  state.role = "SUPER_ADMIN";
  const old = deferred<unknown>();
  read.mockReturnValueOnce(old.promise).mockResolvedValueOnce(response("Novo contrato"));
  await view.render(<Contracts />);
  await view.render(<Contracts company="next" />);
  expect(read.mock.calls[0][1].signal.aborted).toBe(true);
  await act(async () => old.resolve(response("Contrato anterior")));
  expect(view.container.textContent).toContain("Novo contrato");
  expect(view.container.textContent).not.toContain("Contrato anterior");
  const pending = deferred<unknown>();
  read.mockReturnValueOnce(pending.promise);
  await view.click("Atualizar");
  expect(view.container.textContent).toContain("Carregando");
  expect(view.container.textContent).not.toContain("Novo contrato");
  await act(async () =>
    pending.resolve({ ok: false, json: async () => ({ error: "Acesso negado" }) })
  );
  expect(view.container.textContent).toContain("Acesso negado");
});
