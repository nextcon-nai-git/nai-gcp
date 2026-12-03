// @vitest-environment node
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { rdWhatsAppLink } from "@/lib/whatsapp-utils";
import { parseSavedContacts } from "./rd-saved-contacts";

describe("contatos da exportação RD", () => {
  it.each([
    ["5541990010001", "5541990010001"],
    ["554188001001", "554188001001"],
    ["(41) 99001-0001", "5541990010001"],
    ["+351 912 345 678", "351912345678"],
    ["00351 912 345 678", "351912345678"],
    ["41990010001", null],
    ["5500990010001", null],
    ["...", null],
    ["+55 41 99001-0001 ramal 2", null],
  ])("confere o formato de %s", (source, number) => {
    expect(rdWhatsAppLink(source!)).toBe(number ? "https://wa.me/" + number : null);
  });

  it("lê as colunas pelo nome, preserva homônimos e restringe os botões ao canal WhatsApp", async () => {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet("Dados");
    sheet.addRows([
      ["Canal", "Tags", "Contato", "Cliente", "Email"],
      ["WhatsApp | integração", "sintético", 5541990010001, "Contato A", "..."],
      ["WhatsApp | integração", "", "...", "Contato A", "..."],
      ["Outro", "", "5541990010002", "Contato B", "..."],
    ]);
    const rows = await parseSavedContacts(
      Uint8Array.from(new Uint8Array(await book.xlsx.writeBuffer())).buffer
    );
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.whatsapp)).toEqual(["https://wa.me/5541990010001", null, null]);
    expect(rows[1]).toMatchObject({ row: 3, name: "Contato A", phone: "", email: "" });
  });
});
