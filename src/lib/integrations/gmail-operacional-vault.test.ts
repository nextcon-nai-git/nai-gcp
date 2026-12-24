// @vitest-environment node
import { expect, it, vi } from "vitest";
import { mailboxVault } from "./gmail-operacional-vault";
const api = vi.hoisted(() => ({ addVersion: vi.fn(), versions: { access: vi.fn() } }));
vi.mock("googleapis/build/src/apis/secretmanager", () => ({
  auth: { GoogleAuth: class {} },
  secretmanager: () => ({ projects: { secrets: api } }),
}));
it("writes only to the dedicated secret and reads its latest version", async () => {
  const parent = "projects/test-project/secrets/nai-operacional-gmail-readonly";
  const vault = mailboxVault("test-project");
  await vault.save("fake-value");
  const payload = { data: Buffer.from("fake-value").toString("base64") };
  expect(api.addVersion).toHaveBeenCalledWith(
    { parent, requestBody: { payload } },
    { timeout: 10000, retry: false }
  );
  api.versions.access.mockResolvedValueOnce({ data: { payload } });
  expect(await vault.load()).toBe("fake-value");
  expect(api.versions.access).toHaveBeenCalledWith(
    { name: parent + "/versions/latest" },
    { timeout: 10000 }
  );
});
it("does not fall back to credentials from a different integration", async () => {
  api.versions.access.mockResolvedValueOnce({ data: {} });
  await expect(mailboxVault("test-project").load()).rejects.toThrow("missing");
});
