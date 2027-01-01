import React, { act, StrictMode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import {
  setupPages,
  click,
  clickTwice,
  find,
  all,
  change,
  text,
  response,
  upload,
} from "../../__tests__/pages-dom";
import Agents from "../../app/agentes-ia/page";
import { operationsAgents } from "../../lib/operations-agents";

const session = vi.hoisted(() => ({
  user: { uid: "u", getIdToken: vi.fn() },
  headers: vi.fn(),
}));
vi.mock("../../firebase", () => ({ useUser: () => session }));
vi.mock("../../contexts/sgi-context", () => ({ useSgi: () => session }));
vi.mock("../../lib/pgr-request-headers", () => ({ pgrRequestHeaders: session.headers }));
vi.mock("../../actions/sesmt-agents-actions", () => ({ askSesmtAgentAction: vi.fn() }));
vi.mock("../../lib/agent-access-control", () => ({
  getAllowedAgentsForUser: () => ({
    allowedRoles: ["engenheiro_seguranca"],
    userTitle: "Administração",
    isFullAccess: true,
  }),
}));

const { api, render, body } = setupPages();
const openLabel = /20 agentes de gestão/;
const submit = "Consultar agente";
const queue = operationsAgents.filter(({ auto }) => auto);
const first = queue[0].id;
const content = "#agents-operations textarea";
const report = (id) =>
  response({
    report: {
      id,
      status: "parcial",
      at: "2027-01-01T14:00:00Z",
      source: "Dados de teste",
      href: "/production",
      facts: ["Primeira evidência"],
      summary: `Resumo de ${id}`,
      actions: ["Revisar dados"],
      gaps: ["Sem comparativo"],
      reviewer: "Responsável",
      traceId: `registro-${id}`,
      model: "teste",
    },
  });

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(session, {
    activeClientId: "all",
    role: "ADMIN",
    tenantId: null,
    companyId: "nextcon",
  });
  session.headers.mockReset().mockResolvedValue({ Authorization: "Bearer token" });
  api.mockImplementation(async (_, args) => report(JSON.parse(args.body).id));
});
async function open() {
  await render(
    <StrictMode>
      <Agents />
    </StrictMode>
  );
  expect(api).not.toHaveBeenCalled();
  await click(openLabel);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
}
it.each([
  ["ENGINEER", null, "nextcon", false],
  ["ADMIN", "externa", "nextcon", false],
  ["ADMIN", null, "externa", false],
  ["CLIENT_ADMIN", null, null, false],
  ["SUPER_ADMIN", "corporativo", null, true],
])("respeita escopo de %s, tenant %s e empresa %s", async (role, tenantId, companyId, allowed) => {
  Object.assign(session, { role, tenantId, companyId });
  await render(<Agents />);
  expect(openLabel.test(text())).toBe(allowed);
  expect(text()).toContain("Agentes de IA do SESMT");
  expect(api).not.toHaveBeenCalled();
});
it("executa a fila diária uma única vez em ordem e separa a rodada manual da consulta individual", async () => {
  await open();
  expect(api.mock.calls.map(([, args]) => JSON.parse(args.body))).toEqual(
    queue.map(({ id }) => ({ id, daily: true }))
  );
  expect(session.headers).toHaveBeenCalledWith(session.user, true);
  expect(api).toHaveBeenCalledWith(
    "/api/ai-agents/operations",
    expect.objectContaining({
      method: "POST",
      cache: "no-store",
      headers: { Authorization: "Bearer token" },
    })
  );
  expect(all("#agents-operations option")).toHaveLength(20);
  expect(queue).toHaveLength(20);
  expect(text()).toContain("Rodada de gestão");
  for (const expected of [
    "Análise parcial",
    "Brasília",
    "Primeira evidência",
    "Sem comparativo",
    "Revisar dados",
    "Responsável",
    "Dados de teste",
    `registro-${first}`,
  ])
    expect(text()).toContain(expected);
  await change(content, "  conferir os totais  ");
  await clickTwice(submit);
  expect(api).toHaveBeenCalledTimes(queue.length + 1);
  expect(body()).toEqual({ id: first, context: "conferir os totais" });
  expect(text()).toContain("Consulta individual");
  api.mockClear();
  await click(/Executar rodada/);
  expect(api.mock.calls.map(([, args]) => JSON.parse(args.body))).toEqual(
    queue.map(({ id }) => ({ id, round: true }))
  );
  await click(/Controlador de margem/);
  expect(document.querySelector(content).value).toBe("");
  expect(text()).toContain("Resumo de controlador-margem");
  await click(openLabel);
  expect(text()).not.toContain("Resumo de");
});
it("interrompe a fila e ignora uma resposta tardia", async () => {
  let complete;
  api.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      })
  );
  await open();
  expect(api).toHaveBeenCalledTimes(1);
  const signal = api.mock.calls[0][1].signal;
  await click("Interromper");
  expect(signal.aborted).toBe(true);
  await act(async () => complete(report(first)));
  expect(api).toHaveBeenCalledTimes(1);
  expect(text()).toContain("Fila interrompida");
  expect(text()).not.toContain("Resumo de");
});
it("trocar a empresa impede despachar um pedido pendente e elimina o rascunho", async () => {
  let resolveHeader;
  session.headers.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveHeader = resolve;
      })
  );
  await open();
  await change(content, "Texto privado");
  session.activeClientId = "troca";
  await render(
    <StrictMode>
      <Agents />
    </StrictMode>
  );
  await act(async () => resolveHeader({}));
  expect(api).not.toHaveBeenCalled();
  expect(document.querySelector(content)).toBeNull();
});
it.each([401, 403, 429])("interrompe a rodada diante do código %s", async (status) => {
  api.mockResolvedValueOnce(report(first)).mockResolvedValueOnce(response({}, status));
  await open();
  expect(api).toHaveBeenCalledTimes(2);
  expect(text()).toContain(status === 429 ? "Limite de consultas" : "Acesso negado");
  expect(text().includes("Resumo de")).toBe(status === 429);
});
it("isola falhas individuais e respostas de outro agente, sem ocultar os demais resultados", async () => {
  api
    .mockRejectedValueOnce(Error())
    .mockResolvedValueOnce(report(first))
    .mockResolvedValueOnce(response({ error: "Erro conhecido" }, 500));
  await open();
  expect(text()).toContain("3 falhas");
  expect(text()).toContain("Confira a conexão");
  await click(/Controlador de margem/);
  expect(text()).toContain("Resposta inválida");
  await click(/Gestor de contratos/);
  expect(text()).toContain("Erro conhecido");
  await change("select", "diretor-executivo");
  expect(text()).toContain("Resumo de diretor-executivo");
});

it("mantém a triagem documental sem mídia e exige autorização ao trocar a imagem", async () => {
  await open();
  await change("select", "inspetor-virtual");
  expect(find(submit).disabled).toBe(false);
  expect(text()).toContain("Resumo de inspetor-virtual");
  await upload('[type="file"]', new File(["x"], "x.txt", { type: "text/plain" }));
  expect(text()).toContain("Falha na leitura");
  const photo = { width: 2500, height: 1000, close: vi.fn() };
  vi.stubGlobal("createImageBitmap", vi.fn().mockResolvedValue(photo));
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage });
  const small = "data:image/jpeg;base64,YWJj";
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL")
    .mockReturnValueOnce("a".repeat(391000))
    .mockReturnValue(small);
  const file = new File(["não enviar original"], "reservado.png", { type: "image/png" });
  await upload('[type="file"]', file);
  expect(photo.close).toHaveBeenCalled();
  expect(drawImage).toHaveBeenCalledWith(photo, 0, 0, 1152, 461);
  expect(find(submit).disabled).toBe(true);
  await click(document.querySelector('[type="checkbox"]'));
  await click(submit);
  expect(body()).toEqual({ id: "inspetor-virtual", images: [small], mediaAuthorized: true });
  await upload('[type="file"]', file);
  expect(find(submit).disabled).toBe(true);
  await click("Remover mídia");
  await change(content, "Máquina sem identificação");
  await click(submit);
  expect(body()).toEqual({ id: "inspetor-virtual", context: "Máquina sem identificação" });
});

it("extrai três quadros de vídeo localmente, descarta o arquivo e só envia os quadros autorizados", async () => {
  await open();
  await click(/Ergonomista assistente/);
  const video = document.createElement("video");
  const create = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation((tag, ...args) =>
    tag === "video" ? video : create(tag, ...args)
  );
  const positions = [];
  Object.defineProperties(video, {
    duration: { value: 10 },
    videoWidth: { value: 640 },
    videoHeight: { value: 480 },
    load: { value: vi.fn() },
    src: {
      set() {
        video.dispatchEvent(new Event("loadedmetadata"));
      },
    },
    currentTime: {
      set(value) {
        positions.push(value);
        video.dispatchEvent(new Event("seeked"));
      },
    },
  });
  const revoke = vi.fn();
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL() {
        return "blob:video";
      }
      static revokeObjectURL = revoke;
    }
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: vi.fn() });
  const frame = "data:image/jpeg;base64,YWJj";
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(frame);
  await upload('[type="file"]', new File(["fake"], "video.mp4", { type: "video/mp4" }));
  expect(positions).toEqual([1, 5, 9]);
  expect(revoke).toHaveBeenCalledWith("blob:video");
  expect(find(submit).disabled).toBe(true);
  await click(document.querySelector('[type="checkbox"]'));
  await click(submit);
  expect(body()).toEqual({
    id: "ergonomista-assistente",
    images: [frame, frame, frame],
    mediaAuthorized: true,
  });
});
it("restringe a leitura de roteiro à voz local e a interrompe ao trocar de agente", async () => {
  await open();
  await click(/Telefonista/);
  expect(text()).toContain("Não há discagem automática");
  await click("Ouvir roteiro");
  expect(text()).toContain("Voz local em português indisponível");
  const synth = {
    speak: vi.fn(),
    cancel: vi.fn(),
    getVoices: () => [{ lang: "pt-BR", localService: true }],
  };
  vi.stubGlobal("speechSynthesis", synth);
  vi.stubGlobal(
    "SpeechSynthesisUtterance",
    class {
      constructor(text) {
        this.text = text;
      }
    }
  );
  await click("Ouvir roteiro");
  expect(synth.speak).toHaveBeenCalledWith(
    expect.objectContaining({ text: "Resumo de telefonista", lang: "pt-BR" })
  );
  await click(/Diretor executivo/);
  expect(synth.cancel).toHaveBeenCalledTimes(1);
});

it.each([
  "/health-control?tab=esteira",
  "/comercial?aba=funil",
  "/",
  "//example.com",
  "javascript:void(0)",
  "/\\example.com",
])("filtra link da fonte %s", async (href) => {
  const data = await report(first).json();
  data.report.href = href;
  api.mockResolvedValueOnce(response(data));
  await open();
  const link = document.querySelector("article a");
  expect(link?.getAttribute("href")).toBe(
    ["/health-control?tab=esteira", "/comercial?aba=funil", "/"].includes(href) ? href : undefined
  );
});
