// @vitest-environment node
import JSZip from "jszip";
import { it, expect } from "vitest";
import { parseRegistration, readBritaniaDossier, fapDossierSchema } from "../lib/britania-dossier";
const folder = "Group/76492701-0011-29/0011-29_123.456.789-09/";
const cpf = "12345678909";
const header = "CNPJ;Site;Nome do Colaborador;Registro;CPF;Ref;Benefícios;DIB;DDB;Custo\n";
const control = (row) => new TextEncoder().encode(header + ";;;;;;;;;\n" + row).buffer;
const line = "76492701001129;;Teste;1;" + cpf + ";;;;;R$ (1.234,56)";
async function archive(two = false) {
  const zip = new JSZip();
  zip.file(
    folder + "01_Ficha_de_registro/registro.txt",
    "C.P.F.: 123.456.789-09\nCargo/Nível: 123 1 Operador |"
  );
  if (two) zip.file(folder.replace("0011-29", "0014-71") + "outro.txt", "pendente");
  return zip.generateAsync({ type: "arraybuffer" });
}
it("joins the registration to the control and parses an accounting credit once", async () => {
  const bytes = await archive();
  const result = await readBritaniaDossier(bytes, "sample.zip", control(line), "controle.csv");
  expect(result.cases).toMatchObject([
    { name: "Teste", jobTitles: ["Operador"], hasRegistration: true, cost: -1234.56 },
  ]);
  expect(
    fapDossierSchema.safeParse({ ...result, cases: [...result.cases, ...result.cases] }).success
  ).toBe(false);
  const unknown = await readBritaniaDossier(
    bytes,
    "sample.zip",
    control(line.replace("R$ (1.234,56)", "incerto"))
  );
  expect(unknown.cases[0].cost).toBeNull();
});
it("rejects a divergent control, repeated profiles and unrelated employers", async () => {
  const bytes = await archive();
  const read = (control) => readBritaniaDossier(bytes, "sample.zip", control);
  await expect(read(new Uint8Array([0xff]).buffer)).rejects.toThrow(/Cabeçalho/);
  await expect(read(control(line + "\n" + line))).rejects.toThrow(/duplicado/);
  await expect(read(control(line.replace(cpf, "98765432100")))).rejects.toThrow(
    /mesmos colaboradores/
  );
  await expect(readBritaniaDossier(await archive(true), "sample.zip")).rejects.toThrow(
    /múltiplas sedes/
  );
  expect(() => parseRegistration("C.N.P.J.: 12.345.678/0001-95")).toThrow(/fora do grupo/);
});
it("refuses a truncated or oversized file before attempting to import rows", async () => {
  await expect(readBritaniaDossier(new ArrayBuffer(2), "sample.zip")).rejects.toThrow(
    /ZIP inválido/
  );
  await expect(readBritaniaDossier(new ArrayBuffer(10485761), "sample.zip")).rejects.toThrow(
    /limite/
  );
});
