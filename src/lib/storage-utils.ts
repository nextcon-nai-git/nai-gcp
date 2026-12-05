import { ref, uploadBytes, getDownloadURL, FirebaseStorage } from "firebase/storage";
import { doc, updateDoc, Firestore } from "firebase/firestore";
import { STORAGE_PATHS } from "./storage-paths";

const extensions = new Map([
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/webp", "webp"],
]);

export async function uploadCompanyLogo(
  storage: FirebaseStorage,
  db: Firestore,
  file: File,
  userId: string,
  companyId: string
) {
  const extension = extensions.get(file.type);
  if (!extension) throw new RangeError("Selecione uma imagem PNG, JPEG ou WebP.");
  if (!file.size || file.size > 2 * 1024 * 1024)
    throw new RangeError("Selecione uma imagem de até 2 MB.");

  const hash = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  const digest = Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
  const path = STORAGE_PATHS.CLIENT_BRANDING(companyId, `logo-${digest}.${extension}`);
  const uploaded = await uploadBytes(ref(storage, path), file, {
    contentType: file.type,
    customMetadata: { uploadedBy: userId },
  });
  const logoUrl = await getDownloadURL(uploaded.ref);
  await updateDoc(doc(db, "companies", companyId), {
    logoUrl,
    updatedAt: new Date().toISOString(),
  });
  return logoUrl;
}
