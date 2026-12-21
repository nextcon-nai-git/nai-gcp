// @vitest-environment node
import { createHash } from "node:crypto";
import { it, expect, vi } from "vitest";
import JSZip from "jszip";
import { emptyContractFields } from "../lib/clinic-contract";
import { generateClinicContract } from "../lib/clinic-contract-docx";
const fixture = vi.hoisted(() => ({ hash: "" }));
vi.mock("../lib/clinic-contract", async (original) => ({
  ...(await original()),
  get CLINIC_CONTRACT_HASH() {
    return fixture.hash;
  },
}));
it("accepts only the registered template, escapes names and retains pending draft fields", async () => {
  const source = new JSZip();
  source.file(
    "word/document.xml",
    "<w:document><w:body><w:p><w:r><w:t>[RAZ&#195;O SOCIAL DA CLÍNICA] - [endereço completo]</w:t></w:r></w:p></w:body></w:document>"
  );
  const bytes = await source.generateAsync({ type: "nodebuffer" });
  const fields = { ...emptyContractFields(), legalName: "Demo & Exemplo" };
  await expect(generateClinicContract(bytes, fields)).rejects.toThrow(/modelo/);
  fixture.hash = createHash("sha256").update(bytes).digest("hex");
  const result = await generateClinicContract(bytes, fields);
  expect(result.pending).toEqual(["[endereço completo]"]);
  expect(result.text).toContain("Demo & Exemplo");
  const doc = await JSZip.loadAsync(result.bytes);
  const xml = await doc.file("word/document.xml").async("string");
  expect(xml).toContain("MINUTA PARA REVISÃO");
  expect(xml).toContain("Demo &amp; Exemplo");
});
