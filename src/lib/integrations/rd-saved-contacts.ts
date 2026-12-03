import ExcelJS, { type CellValue } from "exceljs";
import { assertSafeAsoXlsx } from "@/lib/aso-flow-xlsx";
import { rdWhatsAppLink } from "@/lib/whatsapp-utils";

export type SavedContact = {
  row: number;
  name: string;
  phone: string;
  tags: string;
  email: string;
  whatsapp: string | null;
};

const headers = ["Cliente", "Contato", "Tags", "Email", "Canal"] as const;

function value(cell: CellValue) {
  const text = typeof cell === "number" || typeof cell === "string" ? String(cell).trim() : "";
  return text === "..." || text === "…" ? "" : text;
}

export async function parseSavedContacts(bytes: ArrayBuffer): Promise<SavedContact[]> {
  await assertSafeAsoXlsx(bytes);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes);
  const sheets = workbook.worksheets.filter((sheet) => sheet.actualRowCount > 0);
  if (sheets.length !== 1) throw Error("A exportação deve conter uma aba de contatos.");
  const sheet = sheets[0];
  if (sheet.rowCount > 10001 || sheet.columnCount > 50) throw Error("Exportação acima do limite.");
  const columns = new Map<string, number>();
  sheet.getRow(1).eachCell((cell, column) => {
    const label = value(cell.value);
    if (columns.has(label)) throw Error("Cabeçalho duplicado no relatório.");
    columns.set(label, column);
  });
  if (!headers.every((h) => columns.has(h))) throw Error("Cabeçalhos do RD ausentes.");
  const contacts: SavedContact[] = [];
  sheet.eachRow((row, index) => {
    if (index === 1) return;
    const read = (label: (typeof headers)[number]) => value(row.getCell(columns.get(label)!).value);
    const phone = read("Contato");
    contacts.push({
      row: index,
      name: read("Cliente"),
      phone,
      tags: read("Tags"),
      email: read("Email"),
      whatsapp: /^whatsapp(?:\s*\||$)/i.test(read("Canal")) ? rdWhatsAppLink(phone) : null,
    });
  });
  return contacts;
}
