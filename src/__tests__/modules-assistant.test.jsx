import { act } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { find, text, click, change, submit, render, json } from "./modules-dom";
import WorkAssistantPage from "../app/assistente/page";
import { SstAnalysisForm } from "../components/sst/analysis-form";
import { VoiceAssistantButton } from "../components/voice/voice-assistant-button";
import Backup from "../components/GoogleDriveBackupWidget";

const state = vi.hoisted(() => ({
  activeClientId: "c1",
  user: { uid: "u1", getIdToken: async () => "session" },
  analyse: vi.fn(),
  toast: vi.fn(),
  sync: vi.fn(),
}));
vi.mock("../firebase", () => ({ useUser: () => state }));
vi.mock("../contexts/sgi-context", () => ({ useSgi: () => state }));
vi.mock("../hooks/use-toast", () => ({ useToast: () => state }));
vi.mock("../app/actions/sst-analysis", () => ({ runSstAnalysis: state.analyse }));
vi.mock("../actions/google-drive-backup", () => ({
  getGoogleDriveBackupStatus: async () => ({ isConnected: true, totalSyncedFiles: 4 }),
  syncDocumentToGoogleDrive: state.sync,
}));
vi.mock("../components/operations/operations-shortcuts", () => ({
  OperationsShortcuts: () => null,
}));
vi.mock("../components/operations/operational-kit-panel", () => ({
  OperationalKitPanel: ({ preview }) => <p>{preview?.title}</p>,
}));
vi.mock("../components/operations/work-source-panel", () => ({
  WorkSourcePanel: ({ lastRead }) => <p>{lastRead?.answer}</p>,
}));

beforeEach(() => {
  vi.clearAllMocks();
  state.activeClientId = "c1";
});
it("distingue leitura, proposta e confirmação e descarta as mensagens ao mudar a empresa", async () => {
  fetch
    .mockResolvedValueOnce(json({ configured: true }))
    .mockResolvedValueOnce(json({ checkedAt: "14h30" }))
    .mockResolvedValueOnce(
      json({
        answer: "Dados locais",
        sourceQuery: { source: "soc" },
        kitProposal: { title: "Lote teste" },
        proposalId: "plan",
        actions: [{ title: "Conferir agendamento", deadlineBasis: "plan" }],
      })
    )
    .mockResolvedValueOnce(json({ error: "Tente de novo" }, 503))
    .mockResolvedValueOnce(json({ count: 1, alreadyApplied: true }))
    .mockResolvedValueOnce(json({ configured: true }));
  await render(<WorkAssistantPage />);
  await click(/Testar conexão/);
  expect(text()).toContain("14h30");
  await change("#work-message", "  conferir kits  ");
  await click("Enviar");
  expect(JSON.parse(fetch.mock.calls[2][1].body)).toEqual({
    action: "chat",
    companyId: "c1",
    messages: [{ role: "user", content: "conferir kits" }],
  });
  expect(text()).toContain("Conferir agendamento");
  expect(text()).toContain("Lote teste");
  expect(text(find('[role="log"]'))).not.toContain("Dados locais");
  expect(fetch).toHaveBeenCalledTimes(3);
  await click(/Confirmar e criar/);
  expect(text()).toContain("Tente de novo");
  await click(/Confirmar e criar/);
  expect(JSON.parse(fetch.mock.calls[4][1].body)).toEqual({
    action: "apply",
    companyId: "c1",
    proposalId: "plan",
  });
  expect(text()).toContain("nenhuma duplicação");
  state.activeClientId = "all";
  await render(<WorkAssistantPage />);
  expect(find("textarea").disabled).toBe(true);
  expect(text()).not.toContain("Lote teste");
});
it("apresenta falhas de configuração, de conexão e de conversa preservando o texto digitado", async () => {
  fetch
    .mockResolvedValueOnce(json({ error: "Sem credencial" }, 401))
    .mockResolvedValueOnce(json({ configured: true }))
    .mockRejectedValueOnce(Error("Sem conexão"))
    .mockResolvedValueOnce(json({ error: "Sem resposta" }, 503));
  await render(<WorkAssistantPage />);
  expect(text()).toContain("Sem credencial");
  state.activeClientId = "c2";
  await render(<WorkAssistantPage />);
  await click(/Testar conexão/);
  expect(text()).toContain("Sem conexão");
  await change("textarea", "exemplo");
  await click("Enviar");
  expect(text()).toContain("Sem resposta");
  expect(find("textarea").value).toBe("exemplo");
});
it("aplica a ficha NIOSH, valida o arquivo e limpa a análise anterior na edição", async () => {
  state.analyse
    .mockResolvedValueOnce({
      success: true,
      result: { tarefasAvaliadas: [{ ok: true, nota: null }], itens: [] },
    })
    .mockResolvedValueOnce({ success: false, error: "Dados insuficientes" })
    .mockRejectedValueOnce(Error());
  await render(<SstAnalysisForm moduleId="ergonomia" />);
  await change("select", "NIOSH");
  expect(find('[name="grupoA"]')).toBeNull();
  await change('[name="cargaKg"]', "10");
  const media = find('[type="file"]');
  await change(media, { size: 10485761 });
  expect(media.validationMessage).toContain("10 MiB");
  await change(media, new File(["fake"], "teste.png"));
  expect(media.validity.customError).toBe(false);
  await submit();
  expect(state.analyse.mock.calls[0][3].get("cargaKg")).toBe("10");
  expect(text()).toMatch(/Tarefas Avaliadas.*Sim.*A conferir.*Nenhum item/);
  await change("select", "REBA");
  expect(text()).not.toContain("Tarefas Avaliadas");
  await submit();
  expect(text()).toContain("Dados insuficientes");
  await submit();
  expect(text()).toContain("conexão foi interrompida");
});
it("aciona reconhecimento pt-BR e informa a revogação do microfone", async () => {
  const transcript = vi.fn();
  const speech = {};
  vi.stubGlobal(
    "SpeechRecognition",
    class {
      constructor() {
        speech.control = this;
      }
      start() {
        this.onstart();
      }
      stop() {
        this.onend();
      }
    }
  );
  vi.spyOn(console, "error").mockImplementation(() => {});
  await render(<VoiceAssistantButton onTranscript={transcript} />);
  await click(find("button"));
  const { control } = speech;
  expect(control.lang).toBe("pt-BR");
  expect(text()).toContain("ouvindo");
  control.onresult({ results: [[{ transcript: "olá" }]] });
  expect(transcript).toHaveBeenCalledWith("olá");
  await click(find("button"));
  expect(text()).not.toContain("ouvindo");
  await act(async () => control.onerror({ error: "not-allowed" }));
  expect(state.toast).toHaveBeenCalledWith(
    expect.objectContaining({ title: "Microfone Bloqueado" })
  );
});
it("avisa quando a busca por voz não é suportada", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  await render(<VoiceAssistantButton onTranscript={vi.fn()} />);
  await click(find("button"));
  expect(state.toast).toHaveBeenCalledWith(
    expect.objectContaining({ title: "Recurso Indisponível" })
  );
});
it("incrementa os backups apenas quando a sincronização é confirmada", async () => {
  state.sync
    .mockResolvedValueOnce({ sucesso: false, mensagem: "pendente" })
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValueOnce({ sucesso: true });
  await render(<Backup />);
  await click(/Sincronizar/);
  await click(/Sincronizar/);
  expect(text()).toContain("4 arquivos confirmados");
  expect(state.toast.mock.calls.map(([item]) => item.description)).toEqual(["pendente", "offline"]);
  await click(/Sincronizar/);
  expect(text()).toContain("5 arquivos confirmados");
});
