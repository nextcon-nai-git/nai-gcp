import { describe, expect, it } from "vitest";
import { reportAttachmentPath } from "./report-attachment-path";

describe("authenticated report download paths", () => {
  const path = "clientes/empresa-a/sst_nrs/pgr/original.pdf";
  const legacy = (value = path, bucket = "synthetic-bucket") =>
    `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(value)}?alt=media&token=legacy-token`;
  it("accepts the selected company's stored report and immutable protocol paths", () => {
    expect(reportAttachmentPath({ storagePath: path }, "empresa-a", "synthetic-bucket")).toBe(path);
    const protocol = "clientes/empresa-a/protocolos_nr/synthetic.pdf";
    expect(reportAttachmentPath({ storagePath: protocol }, "empresa-a", "synthetic-bucket")).toBe(
      protocol
    );
  });
  it("recovers a legacy Firebase URL as a Storage path in the configured bucket", () => {
    expect(reportAttachmentPath({ url: legacy() }, "empresa-a", "synthetic-bucket")).toBe(path);
  });
  it.each([
    "clientes/empresa-ab/sst_nrs/pgr/original.pdf",
    "clientes/empresa-b/sst_nrs/pgr/original.pdf",
    "clientes/empresa-a/colaboradores/pessoa/arquivo.pdf",
    "clientes/empresa-a/sst_nrs/../original.pdf",
    "clientes/empresa-a/sst_nrs//original.pdf",
    "clientes/empresa-a/sst_nrs/pgr\\original.pdf",
  ])("rejects foreign or malformed paths: %s", (candidate) => {
    expect(
      reportAttachmentPath({ storagePath: candidate }, "empresa-a", "synthetic-bucket")
    ).toBeUndefined();
    expect(
      reportAttachmentPath({ url: legacy(candidate) }, "empresa-a", "synthetic-bucket")
    ).toBeUndefined();
  });
  it.each([
    legacy(path, "foreign-bucket"),
    "https://example.com/original.pdf",
    legacy().replace("https://", "http://"),
    legacy().replace("https://", "https://user:password@"),
  ])("does not follow an arbitrary download URL: %s", (url) => {
    expect(reportAttachmentPath({ url }, "empresa-a", "synthetic-bucket")).toBeUndefined();
  });
});
