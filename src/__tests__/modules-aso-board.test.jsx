import { expect, it, vi } from "vitest";
import { find, by, all, text, click, change, submit, render, json, downloads } from "./modules-dom";
import Board from "../components/aso/aso-flow-board";

const ctx = vi.hoisted(() => ({
  user: { uid: "op", getIdToken: async () => "session" },
  read: vi.fn(),
}));
vi.mock("../firebase", () => ({ useUser: () => ctx }));
vi.mock("../lib/aso-flow-import", async (original) => ({
  ...(await original()),
  readAsoFlowFile: ctx.read,
}));
vi.mock("../components/clients/avp-periodic-map", () => ({
  AvpPeriodicMap: ({ onSelect }) => (
    <button onClick={() => onSelect("", "all")}>Ver cartões</button>
  ),
}));
const clinic = { id: "unit", name: "Teste", email: "clinic@example.invalid", companyIds: ["c"] };
const card = {
  id: "one",
  version: 1,
  companyId: "c",
  companyName: "Empresa",
  cnpj: "00000000000000",
  employeeName: "Teste 1",
  employeeId: "person",
  city: "Salvador",
  state: "BA",
  unit: "Sul",
  examType: "periodico",
  cycle: "2026-10",
  clinic,
  appointment: { date: "2026-10-02", time: "09:00" },
  clientEmail: "client@example.invalid",
  status: "scheduled",
  kit: { fileName: "kit.pdf" },
  events: [{ version: 1, status: "scheduled", at: "2026-10-01" }],
};
const candidate = {
  id: "ret",
  fileName: "retorno.pdf",
  from: clinic.email,
  subject: "Retorno",
  receivedAt: "2026-12-01",
};
const capabilities = { emailSend: true, emailMonitoring: true, clientEmailSend: true };
async function start({
  cards = [card],
  permissions = capabilities,
  initialCompany = "",
  catalog = { companies: [{ id: "c", name: "Empresa", active: true }] },
  nextCursor = null,
  intercept = () => null,
} = {}) {
  const posts = [];
  fetch.mockImplementation(async (path, init) => {
    const body =
      init?.method === "POST"
        ? typeof init.body === "string"
          ? JSON.parse(init.body)
          : init.body
        : null;
    if (body) posts.push(body);
    if (path.includes("/companies")) return json(catalog);
    if (path.includes("/esocial"))
      return json({ events: [{ id: "e", eventType: "S2220", status: "accepted", receipt: "r1" }] });
    const special = intercept(path, body);
    if (special) return special;
    if (body) return json({ card: cards[0] });
    if (path.includes("/documents") || path.includes("&download=")) return new Response("fixture");
    return json({ cards, nextCursor, capabilities: permissions, clinics: [clinic] });
  });
  await render(<Board initialCompany={initialCompany} />);
  return posts;
}
const dialog = () => find('[role="dialog"]');
const action = (label) => click(by(label, "button", dialog()));
const form = () => find("form", dialog());
it("descarta páginas repetidas e uma carteira inválida", async () => {
  await start({ nextCursor: "repeat" });
  expect(text()).toContain("consulta repetiu");
  await render(null);
  await start({ catalog: {} });
  expect(text()).toContain("carregar os clientes autorizados");
  expect(find("article")).toBeNull();
});
it.each([
  ["", "Selecione um cliente para consultar"],
  ["c", "nenhum resultado parcial"],
])(
  "impede exibir lote parcial acima de 10.000 solicitações (%s)",
  async (initialCompany, notice) => {
    await start({ cards: Array(10000).fill(null), nextCursor: "more", initialCompany });
    expect(text()).toContain(notice);
    expect(find("article")).toBeNull();
  }
);
it("aplica filtro de cidade, mapa e expansão e exige recalibração após editar", async () => {
  const cards = Array.from({ length: 51 }, (_, i) => ({
    ...card,
    id: String(i),
    city: i === 0 ? "Manaus" : "Salvador",
  }));
  await start({ cards });
  expect(all("article")).toHaveLength(50);
  await click(/Mostrar mais/);
  expect(all("article")).toHaveLength(51);
  const cities = find('[aria-label="Cidade da esteira"]');
  await change(cities, cities.options[1].value);
  expect(all("article")).toHaveLength(1);
  const status = find('[aria-label="Situação no mapa"]');
  await change(status, status.options[1].value);
  await click("Mapa");
  await click("Cards");
  await click("Mapa");
  await click("Ver cartões");
  expect(all("article").length).toBeGreaterThan(1);
  const [probability, duration] = all("input[type=number]");
  await change(probability, "0.5");
  await change(duration, "10");
  await click(find("input[type=checkbox]"));
  expect(text()).toContain("5.00");
  await change(probability, "0.6");
  expect(find("input[type=checkbox]").checked).toBe(false);
});
it("mostra o comprovante e impede novo envio ou registro manual do kit", async () => {
  const kitDelivery = {
    reference: "comprovante-235",
    recipient: clinic.email,
    sentAt: "2026-10-01T15:00:00Z",
    method: "gmail",
  };
  const posts = await start({ cards: [{ ...card, status: "kit_sent", kitDelivery }] });
  await click("Teste 1");
  expect(text(dialog())).toContain(kitDelivery.reference);
  expect(by("Envio externo: kit", "button", dialog()).disabled).toBe(true);
  await action("Enviar e-mail");
  await click(find("[type=checkbox]", form()));
  expect(find("button[type=submit]", form()).disabled).toBe(true);
  await submit(form());
  expect(posts).toHaveLength(0);
});
it("após salvar o envio externo, exibe o comprovante e passa ao comparecimento", async () => {
  const posts = await start({
    intercept: (_path, body) =>
      body?.action === "record_kit_delivery"
        ? json({
            card: {
              ...card,
              status: "kit_sent",
              version: 2,
              kitDelivery: { ...body, method: "manual" },
            },
          })
        : null,
  });
  await click("Teste 1");
  await action("Envio externo: kit");
  await change("[name=sentAt]", "2026-10-01T12:00");
  await change("[name=reference]", "protocolo-123");
  await click(find("[type=checkbox]", form()));
  await click(find("button[type=submit]", form()));
  expect(posts).toHaveLength(1);
  expect(text(dialog())).toContain("protocolo-123");
  expect(text(form())).toContain("Confirmar comparecimento");
  expect(by("Envio externo: kit", "button", dialog()).disabled).toBe(true);
});
it("após o comparecimento mantém cancelamento disponível sem oferecer falta", async () => {
  const posts = await start({
    cards: [{ ...card, status: "waiting_aso", attendedDate: "2026-10-02" }],
  });
  await click("Teste 1");
  await action("Falta / cancelar");
  expect(find("[name=outcome]", form()).value).toBe("");
  expect(find('[value="cancelled"]', form())).not.toBeNull();
  await change("[name=reason]", "Motivo informado");
  await submit(form());
  expect(posts).toHaveLength(0);
  expect(text(form())).toContain("Selecione a ocorrência antes de salvar.");
  expect(find('[value="no_show"]', form())).toBeNull();
});
it("bloqueia o submit direto do kit sem aceite e do ASO ainda não conferido", async () => {
  const posts = await start();
  await click("Enviar kit");
  await submit(form());
  expect(text(dialog())).toContain("autorize o envio");
  await change(find("select", form()), "aso");
  await click(find("[type=checkbox]", form()));
  await submit(form());
  expect(text(dialog())).toContain("Confira o documento e o destinatário");
  expect(posts).toHaveLength(0);
});
it("bloqueia o submit do ASO mesmo com aceite se o envio ao cliente estiver desativado", async () => {
  const posts = await start({
    permissions: { ...capabilities, clientEmailSend: false },
    cards: [{ ...card, status: "reviewed", aso: { fileName: "aso.pdf" } }],
  });
  await click("Teste 1");
  await action("Enviar e-mail");
  await click(find("[type=checkbox]", form()));
  expect(find("button[type=submit]", form()).disabled).toBe(true);
  await submit(form());
  expect(find('[role="alert"]', dialog()).textContent).toContain("Envio ao cliente desativado");
  expect(posts).toHaveLength(0);
});
it("preserva o bloqueio durante a conferência de uma tentativa anterior mesmo com submit direto", async () => {
  const posts = await start({
    cards: [
      {
        ...card,
        mailLock: {
          kind: "kit",
          outboxId: "pending",
          documentHash: "h",
          version: 1,
          recipient: clinic.email,
          startedAt: "2026-10-02T12:00:00Z",
        },
      },
    ],
  });
  await click("Enviar kit");
  await click(find("[type=checkbox]", form()));
  expect(find("button[type=submit]", form()).disabled).toBe(true);
  await submit(form());
  expect(posts).toHaveLength(0);
  expect(text(dialog())).toContain("Verificar envio");
});
it("encaminha o ASO conferido ao cliente selecionado após aceite explícito", async () => {
  const posts = await start({
    cards: [{ ...card, status: "reviewed", aso: { fileName: "aso.pdf" } }],
  });
  await click("Enviar ASO");
  await click(find("[type=checkbox]", form()));
  await submit(form());
  expect(posts).toEqual([
    expect.objectContaining({
      action: "send",
      id: card.id,
      recipient: card.clientEmail,
      confirmed: true,
      kind: "aso",
    }),
  ]);
});
it("reinicia o aceite ao trocar o documento e recarrega após falha de envio do kit", async () => {
  let fail = true;
  const posts = await start({
    intercept: (path, body) => {
      if (body?.action === "send" && fail) {
        fail = false;
        return json({ error: "Caixa indisponível" }, 503);
      }
    },
  });
  await click("Enviar kit");
  expect(text(dialog())).toContain("Recibo: r1");
  expect(text(dialog())).toContain("versão 1");
  const check = find("[type=checkbox]", form());
  await click(check);
  await change(find("select", form()), "aso");
  expect(check.checked).toBe(false);
  await change(find("select", form()), "kit");
  await click(check);
  await submit(form());
  expect(text()).toContain("Caixa indisponível");
  expect(fetch.mock.calls.filter(([path]) => path.includes("/companies"))).toHaveLength(2);
  await submit(form());
  expect(text()).toContain("Kit enviado à clínica");
  expect(posts[1]).toMatchObject({
    action: "send",
    confirmed: true,
    recipient: clinic.email,
    kind: "kit",
  });
});
it("separa os dois downloads e registra uma entrega externa com fuso explícito", async () => {
  const names = downloads();
  const posts = await start({
    cards: [
      {
        ...card,
        status: "reviewed",
        aso: { fileName: "aso.pdf", hash: "abc" },
        review: { hash: "abc" },
      },
    ],
  });
  await click("Modelo");
  await click("Teste 1");
  await action("Kit SOC");
  await action("ASO recebido");
  expect(names).toEqual(["Modelo_Solicitacoes_ASO.csv", "kit.pdf", "aso.pdf"]);
  await action("Entrega externa");
  await change("[name=sentAt]", "2026-11-10T09:00:10");
  await submit(form());
  expect(text()).toContain("data e o horário");
  await change("[name=sentAt]", "2026-11-10T09:00");
  await change("[name=reference]", "REF-1");
  await click(find("[type=checkbox]", form()));
  await submit(form());
  expect(posts[0]).toMatchObject({
    action: "record_delivery",
    deliveredAt: "2026-11-10T12:00:00.000Z",
    reference: "REF-1",
    confirmed: true,
  });
  await action("Falta / cancelar");
  await change("[name=outcome]", "cancelled");
  await change("[name=reason]", "Sem retorno");
  await submit(form());
  expect(posts[1]).toMatchObject({ action: "cancel", outcome: "cancelled", reason: "Sem retorno" });
});
it.each([
  ["Anexar kit SOC", "record_soc_kit", "socOrder", "123"],
  ["Receber ASO", "receive_aso", "examDate", "2026-11-01"],
])("exige o PDF em %s e vincula os metadados ao card", async (label, op, name, value) => {
  const posts = await start();
  await click("Teste 1");
  await action(label);
  await submit(form());
  expect(text()).toContain("Selecione o PDF");
  const file = new File(["test"], "test.pdf", { type: "application/pdf" });
  vi.stubGlobal(
    "FormData",
    class extends FormData {
      constructor(form) {
        super(form);
        if (form) this.set("file", file);
      }
    }
  );
  await change('[name="' + name + '"]', value);
  await click(find("[type=checkbox]", form()));
  await submit(form());
  expect(posts[0].get("file").name).toBe("test.pdf");
  expect(JSON.parse(posts[0].get("metadata"))).toMatchObject({
    action: op,
    id: "one",
    identityConfirmed: true,
    [name]: value,
  });
});
it("detecta ciclo de paginação, sincroniza e baixa retornos sem vinculação automática", async () => {
  const names = downloads();
  let mode = "loop";
  const posts = await start({
    intercept: (path, body) => {
      if (body?.action === "sync") {
        mode = "next";
        return json({ result: { saved: 2, examined: 3, hasMore: true } });
      }
      if (path.includes("/email?") && !path.includes("download=")) {
        const status = { configured: true, monitoringConfigured: true, mailbox: clinic.email };
        if (mode === "loop") return json({ status, candidates: [], nextCursor: "same" });
        if (path.includes("cursor"))
          return json({ status, candidates: [{ ...candidate, id: "b", fileName: "b.pdf" }] });
        return json({ status, candidates: Array(500).fill(candidate), nextCursor: "page2" });
      }
    },
  });
  await click("Teste 1");
  await action("Retornos por e-mail");
  expect(text()).toContain("consulta de retornos repetiu");
  mode = "next";
  await click("Atualizar lista");
  await click("Buscar novos anexos");
  expect(text()).toContain("2 anexos novos");
  await click("Conferir anexo");
  expect(names).toEqual(["retorno.pdf"]);
  await click("Carregar mais retornos");
  expect(text()).toContain("b.pdf");
  expect(posts).toEqual([{ action: "sync", id: "one" }]);
});
it("pagina a prévia e evita marcar o lote como criado após interrupção", async () => {
  const rows = Array.from({ length: 51 }, (_, i) => ({
    sourceRow: i + 2,
    companyCnpj: "00000000000000",
    employeeCpf: "00000000000",
    employeeName: "Teste " + i,
    examType: "periodico",
    cycle: "2026-12",
    city: "Curitiba",
    state: "PR",
    unit: "teste",
  }));
  ctx.read.mockResolvedValueOnce(rows);
  await start({
    cards: [],
    intercept: (_, body) => {
      if (body?.action === "preview")
        return json({
          preview: {
            rows: rows.map((row, index) => ({
              row,
              index: row.sourceRow,
              companyId: "c",
              employeeId: "person-" + index,
              id: index.toString(16).padStart(64, "0"),
              state: "ready",
              errors: [],
              companyName: "Empresa",
            })),
            ready: 51,
            blocked: 0,
            existing: 0,
          },
        });
      if (body) return json({ error: "offline" }, 503);
    },
  });
  await click("Importar arquivo");
  await change('[aria-label="Planilha de solicitações ASO"]', new File(["mock"], "test.csv"));
  await click(find('[aria-label="Próxima página da prévia"]'));
  expect(text(dialog())).toContain("Teste 50");
  await click(find('[aria-label="Página anterior da prévia"]'));
  await click(/Criar 51 cards/);
  expect(text()).toContain("Reimporte o arquivo");
  await action("Close");
  expect(dialog()).toBeNull();
});
