import "server-only";
import JSZip from "jszip";
import { createHash } from "node:crypto";
import { AuthError, badRequest } from "@/lib/auth/errors";
import { privateBucket } from "@/services/private-json-store";

// Only the reviewed, blank edition is eligible. The documents live exclusively in Storage.
export const homeCarePackage = {
  size: 913466,
  sha256: "51579c8d5f30fc7302f1f270d90e374c55525af947c0ddac5251cde90faf5460",
} as const;
export const homeCareEdition = [
  {
    key: "pdf",
    name: "NXC_Home_Care_RDC917.pdf",
    type: "application/pdf",
    size: 781119,
    sha256: "b589bb30b5c10cfa3580654ee4857fdedea01fe6433911cf2c3b05220e09164c",
  },
  {
    key: "editaveis",
    name: "NXC_Home_Care_Editaveis.zip",
    type: "application/zip",
    size: 200367,
    sha256: "d33901754db0c2d0fd306514deae0cac9bc2decb977ad033b97c6602871d8e00",
  },
  {
    key: "indicadores",
    name: "NXC_Indicadores_RDC917.xlsx",
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    size: 8851,
    sha256: "47f3546b8a3b0b6aa42c195b8e338b10b2f875ec3ee424073d225aa805717beb",
  },
  {
    key: "guia",
    name: "guia.json",
    type: "application/json; charset=utf-8",
    size: 118886,
    sha256: "8fef52d6da2f3f0214c442ec5c718ed30a9fd847e15bb9aeb463df2a7867e0c7",
  },
] as const;
type Material = (typeof homeCareEdition)[number];

function objectFor(file: Material) {
  return privateBucket().file(`private-home-care/rdc917/v1/${file.name}`);
}

function matches(file: { size: number; sha256: string }, bytes: Buffer) {
  return (
    bytes.length === file.size && createHash("sha256").update(bytes).digest("hex") === file.sha256
  );
}

function hasCode(error: unknown, code: number) {
  return error instanceof Object && "code" in error && Number(error.code) === code;
}

export async function readHomeCare(file: Material) {
  try {
    const [bytes] = await objectFor(file).download();
    if (!matches(file, bytes))
      throw new AuthError(
        "O material armazenado diverge da edição validada. Avise a administração.",
        409
      );
    return bytes;
  } catch (error) {
    if (hasCode(error, 404)) return null;
    throw error;
  }
}

export async function initializeHomeCare(form: FormData, uid: string) {
  const uploads = form.getAll("files");
  if (
    Array.from(form.keys()).length !== uploads.length ||
    (uploads.length !== homeCareEdition.length && uploads.length !== 1)
  )
    throw badRequest("Envie o ZIP original ou os quatro arquivos da edição validada.");

  let archive: JSZip | undefined;
  if (uploads.length === 1) {
    const entry = uploads[0];
    if (typeof entry === "string" || entry.size !== homeCarePackage.size)
      throw badRequest("Selecione o ZIP original da edição validada.");
    const bytes = Buffer.from(await entry.arrayBuffer());
    // Never decompress arbitrary uploads. Accept only the exact, reviewed archive.
    if (!matches(homeCarePackage, bytes)) throw badRequest("O pacote difere da edição validada.");
    archive = await JSZip.loadAsync(bytes);
  }
  // Validate the whole set before writing. Reject duplicates, unknown names and changed content.
  const prepared = await Promise.all(
    homeCareEdition.map(async (file) => {
      let bytes: Buffer;
      if (archive) {
        const member = archive.file(file.name);
        if (!member) throw badRequest("Arquivo ausente no pacote.");
        bytes = await member.async("nodebuffer");
      } else {
        const entry = uploads.find((item) => typeof item !== "string" && item.name === file.name);
        if (!entry || typeof entry === "string" || entry.size !== file.size)
          throw badRequest("Confira os nomes e tamanhos dos quatro arquivos.");
        bytes = Buffer.from(await entry.arrayBuffer());
      }
      if (!matches(file, bytes)) throw badRequest("O conteúdo difere da edição validada.");
      return { file, bytes };
    })
  );

  // Publish the guide last. Interrupted uploads can resume without overwriting existing files.
  for (const { file, bytes } of prepared) {
    try {
      await objectFor(file).save(bytes, {
        resumable: false,
        contentType: file.type,
        metadata: { cacheControl: "private, no-store", metadata: { uploadedBy: uid } },
        preconditionOpts: { ifGenerationMatch: 0 },
      });
    } catch (error) {
      if (!hasCode(error, 412)) throw error;
    }
    if (!(await readHomeCare(file))) throw new Error("Storage verification failed");
  }
}
