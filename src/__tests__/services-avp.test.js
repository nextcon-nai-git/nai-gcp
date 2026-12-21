// @vitest-environment node
import { expect, it, vi } from "vitest";
import { readAvpMapClinicSource } from "../services/avp-map-clinics";
import { readAvpQueueCampaign, getAvpPeriodicSettings } from "../services/avp-periodic-sync";
import { getAvpReaderEmail } from "../services/avp-periodic-control";
import { AVP_MAP_CLINIC_HEADERS } from "../lib/avp-map-clinics";
const m = vi.hoisted(() => ({ get: vi.fn(), metadata: vi.fn(), credentials: vi.fn() }));
vi.mock("googleapis/build/src/apis/sheets", () => ({
  auth: {
    GoogleAuth: class {
      getCredentials = m.credentials;
    },
  },
  sheets: () => ({ spreadsheets: { get: m.metadata, values: { get: m.get } } }),
}));
vi.mock("../lib/firebase-admin", () => ({
  adminDb: {
    collection: () => ({ doc: () => ({ get: async () => ({ data: () => undefined }) }) }),
  },
}));
it("prioriza as fontes configuradas e reconhece e-mail do leitor quando disponível", async () => {
  m.credentials
    .mockResolvedValueOnce({ client_email: "reader@example.test" })
    .mockRejectedValueOnce(Error("offline"));
  expect(await getAvpReaderEmail()).toBe("reader@example.test");
  expect(await getAvpPeriodicSettings()).toMatchObject({ readerEmail: null, configured: false });
  m.get.mockResolvedValueOnce({ data: { values: [AVP_MAP_CLINIC_HEADERS] } });
  expect((await readAvpMapClinicSource()).clinics).toEqual([]);
  expect(m.get.mock.calls[0][0].range).toContain("Mapa de Custos AVP");
  m.metadata.mockRejectedValueOnce(Error("offline"));
  await expect(readAvpQueueCampaign()).rejects.toThrow("offline");
});
