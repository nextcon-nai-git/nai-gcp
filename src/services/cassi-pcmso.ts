import "server-only";
import { getStorage } from "firebase-admin/storage";
import { z } from "zod/v3";
import { firebaseConfig } from "@/firebase/config";
import type { AuthContext } from "@/lib/auth/auth-context";
import { AuthError, badRequest } from "@/lib/auth/errors";
import { requireFinancialAccess } from "@/lib/auth/financial-access";
import { CassiPcmsoPrices, CassiPcmsoReference } from "@/lib/financial/cassi-pcmso";

const stored = CassiPcmsoReference.extend({ createdBy: z.string().min(1).max(128) });
const path = "financial-operations/v1/cassi-pcmso-2026.json";
const bucket = () => getStorage().bucket(firebaseConfig.storageBucket);
const code = (error: unknown) =>
  error && typeof error === "object" && "code" in error ? Number(error.code) : 0;
const limit = 4096;

export async function getCassiPcmso(user: AuthContext): Promise<CassiPcmsoReference | null> {
  requireFinancialAccess(user);
  const ref = bucket();
  let metadata;
  try {
    [metadata] = await ref.file(path).getMetadata();
  } catch (error) {
    if (code(error) === 404) return null;
    throw error;
  }
  const generation = String(metadata.generation || "");
  const size = Number(metadata.size);
  if (!/^[1-9]\d*$/.test(generation) || !Number.isSafeInteger(size) || size < 1 || size > limit)
    throw new Error("Invalid reference metadata");
  const [bytes] = await ref.file(path, { generation }).download();
  if (bytes.length !== size) throw new Error("Invalid reference size");
  return CassiPcmsoReference.strip().parse(stored.parse(JSON.parse(bytes.toString("utf8"))));
}

export async function createCassiPcmso(
  user: AuthContext,
  input: unknown
): Promise<CassiPcmsoReference> {
  requireFinancialAccess(user);
  const prices = CassiPcmsoPrices.safeParse(input);
  if (!prices.success) throw badRequest("Informe os dois preços positivos em centavos.");
  const reference = stored.parse({
    ...prices.data,
    version: 1,
    validFrom: "2026-05-01",
    validThrough: "2027-04-30",
    createdBy: user.uid,
    createdAt: new Date().toISOString(),
  });
  try {
    await bucket()
      .file(path)
      .save(JSON.stringify(reference), {
        resumable: false,
        preconditionOpts: { ifGenerationMatch: 0 },
        metadata: { contentType: "application/json", cacheControl: "private, no-store" },
      });
  } catch (error) {
    if (code(error) === 412)
      throw new AuthError("Preços já cadastrados. Consulte novamente para conferir.", 409);
    throw error;
  }
  return CassiPcmsoReference.strip().parse(reference);
}
