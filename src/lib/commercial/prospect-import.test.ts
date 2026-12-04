import { describe, expect, it } from "vitest";
import { parseProspects, prospectKey } from "./prospect-import";
import { COMMERCIAL_COLUMNS, normalizeTaskStatus } from "@/types/kanban";

const header =
  "Situação para o NAI;Empresa ou unidade;Histórico do contato;Evidências;E-mails usados";

describe("prospecção comercial", () => {
  it("preserva campos entre aspas e mantém tentativas sem recibo fora do funil", () => {
    const result = parseProspects(
      [
        header,
        'Prospecção;"Empresa; A";E-mail enviado;Registro interno;compras@example.org',
        "Verificar recebimento do formulário;Empresa B;Sem confirmação;Formulário;",
      ].join("\r\n")
    );
    expect(result.pending).toBe(1);
    expect(result.prospects).toHaveLength(1);
    expect(result.prospects[0]).toMatchObject({
      name: "Empresa; A",
      contactEmail: "compras@example.org",
    });
  });
  it("rejeita uma linha sem evidência antes da gravação", () => {
    expect(() => parseProspects(header + "\nProspecção;Empresa C;Contato;;")).toThrow(/linha 2/);
  });
  it("conserva a identidade em reenvios e a etapa ao recarregar o funil", () => {
    expect(prospectKey("São José S.A.")).toBe(prospectKey("SAO JOSE S.A."));
    expect(COMMERCIAL_COLUMNS[0].id).toBe(normalizeTaskStatus("prospecting"));
  });
});
