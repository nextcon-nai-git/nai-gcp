/** Resolve current and legacy report references without opening a public download URL. */
export function reportAttachmentPath(
  report: { storagePath?: unknown; url?: unknown },
  companyId: string,
  bucket: string
): string | undefined {
  let path = typeof report.storagePath === "string" ? report.storagePath : "";
  if (!path && typeof report.url === "string") {
    try {
      const url = new URL(report.url);
      if (url.origin !== "https://firebasestorage.googleapis.com" || url.username || url.password)
        return;
      const match = /^\/v0\/b\/([^/]+)\/o\/(.+)$/.exec(url.pathname);
      if (!bucket || !match || decodeURIComponent(match[1]) !== bucket) return;
      path = decodeURIComponent(match[2]);
    } catch {
      return;
    }
  }
  const segments = path.split("/");
  if (
    segments.length < 4 ||
    segments.some(
      (segment) =>
        !segment || segment === "." || segment === ".." || /[\\\u0000-\u001f]/.test(segment)
    ) ||
    segments[0] !== "clientes" ||
    segments[1] !== companyId ||
    !["sst_nrs", "protocolos_nr"].includes(segments[2])
  )
    return;
  return path;
}
