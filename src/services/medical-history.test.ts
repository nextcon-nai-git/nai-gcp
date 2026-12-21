import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthContext } from "@/lib/auth/auth-context";
const mock = vi.hoisted(() => ({
  collection: vi.fn(),
  doc: vi.fn(),
  where: vi.fn(),
  orderBy: vi.fn(),
  select: vi.fn(),
  get: vi.fn(),
}));
vi.mock("@/lib/firebase-admin", () => ({ adminDb: { collection: mock.collection } }));
import { getAuthorizedMedicalHistory } from "./medical-history";
const user: AuthContext = {
  uid: "doctor",
  email: "doctor@example.test",
  role: "DOCTOR",
  tenantId: "tenant-a",
  permissions: [],
  servedCompanies: [],
};
beforeEach(() => {
  vi.clearAllMocks();
  const chain = {
    collection: mock.collection,
    doc: mock.doc,
    where: mock.where,
    orderBy: mock.orderBy,
    select: mock.select,
    get: mock.get,
  };
  for (const fn of [mock.collection, mock.doc, mock.where, mock.orderBy, mock.select])
    fn.mockReturnValue(chain);
  mock.get.mockResolvedValue({ empty: true, docs: [] });
});
describe("authorized clinical history", () => {
  it("denies tenant administrators foreign history before accessing the database", async () => {
    await expect(
      getAuthorizedMedicalHistory({ ...user, role: "ADMIN" }, "tenant-b", "patient")
    ).rejects.toThrow("Empresa não liberada");
    expect(mock.collection).not.toHaveBeenCalled();
  });
  it("uses both authorized company and exact patient identity", async () => {
    const result = await getAuthorizedMedicalHistory(user, "tenant-a", "patient");
    expect(mock.doc).toHaveBeenCalledWith("tenant-a");
    expect(mock.collection).toHaveBeenCalledWith("aso_attendances");
    expect(mock.where).toHaveBeenCalledWith("employeeId", "==", "patient");
    expect(mock.where).toHaveBeenCalledWith("linkedEmployeeId", "==", "patient");
    expect(result.statusConsulta).toBe("SEM_REGISTROS");
    expect(result.aviso).toContain("Não inferir aptidão");
  });
  it("distinguishes a failed query from no records", async () => {
    mock.get.mockRejectedValueOnce(new Error("database offline"));
    expect((await getAuthorizedMedicalHistory(user, "tenant-a", "patient")).statusConsulta).toBe(
      "INDISPONIVEL"
    );
  });
  it("returns only bounded relevant history fields", async () => {
    mock.get.mockResolvedValueOnce({
      empty: false,
      docs: [
        {
          data: () => ({
            data_emissao: "2026-10-18",
            resultado: "Pendente",
            restricoes: [null, 3, ...Array.from({ length: 40 }, (_, i) => `Nota ${i}`)],
            privateUnrelated: "must not leave server",
          }),
        },
      ],
    });
    const result = await getAuthorizedMedicalHistory(user, "tenant-a", "patient");
    expect(result).toMatchObject({ statusConsulta: "CONSULTADO", resultado: "Pendente" });
    if (result.statusConsulta !== "CONSULTADO") throw Error("Histórico ausente");
    expect(result.restricoes).toHaveLength(30);
    expect(result).not.toHaveProperty("privateUnrelated");
  });
  const linked = (day: string) => {
    const hash = "a".repeat(64);
    return {
      id: "import_" + hash,
      data: () => ({
        documentType: "ASO",
        restricted: true,
        companyId: "tenant-a",
        linkedEmployeeId: "patient",
        linkedAppointmentId: "visit",
        linkedAt: { seconds: 1 },
        sourceHash: hash,
        storageGeneration: "123",
        storageSha256: hash,
        clinicalReview: {
          status: "reviewed",
          reviewerUid: "doctor",
          reviewedAt: { seconds: 1 },
          companyId: "tenant-a",
          employeeId: "patient",
          appointmentId: "visit",
          sourceHash: hash,
          storageGeneration: "123",
          identityConfirmedFromOriginal: true,
          appointmentSnapshot: {
            dateTime: day + "T00:15:00",
            appointmentId: "visit",
            employeeId: "patient",
            companyId: "tenant-a",
          },
        },
      }),
    };
  };
  it.each([
    ["2020-01-01", "clinical_records"],
    ["2027-01-01", "aso_attendances"],
    ["2026-11-01", "clinical_records"],
  ])("concilia o legado de %s e o original revisado", async (day, origin) => {
    mock.get
      .mockResolvedValueOnce({
        docs: [{ id: "antigo", data: () => ({ data_emissao: day, resultado: "Apto" }) }],
      })
      .mockResolvedValueOnce({ docs: [linked("2026-11-01")] });
    const result = await getAuthorizedMedicalHistory(user, "tenant-a", "patient");
    if (result.statusConsulta !== "CONSULTADO") throw Error("Histórico ausente");
    expect(result.origem).toBe(origin);
    if (origin === "clinical_records")
      expect(result).toMatchObject({
        data: "2026-11-01",
        resultado: null,
        tipoData: "atendimento",
      });
    if (day === "2026-11-01") expect(result.aviso).toMatch(/mesma data/);
  });
  it("nega todo o histórico clínico ao prestador genérico antes de consultar o banco", async () => {
    await expect(
      getAuthorizedMedicalHistory({ ...user, role: "PROVIDER" }, "tenant-a", "patient")
    ).rejects.toThrow("Seu perfil");
    expect(mock.collection).not.toHaveBeenCalled();
  });
  it("não usa um documento sem revisão e vínculo correspondentes", async () => {
    const dto = linked("2026-11-01");
    mock.get.mockResolvedValueOnce({ docs: [] }).mockResolvedValueOnce({
      docs: [{ ...dto, data: () => ({ ...dto.data(), linkedAppointmentId: "outra" }) }],
    });
    expect((await getAuthorizedMedicalHistory(user, "tenant-a", "patient")).statusConsulta).toBe(
      "SEM_REGISTROS"
    );
  });
  it.each([null, 5, "", " ", "patient/other", "patient\\other", "patient\n", "x".repeat(129)])(
    "rejects malformed patient %j before querying",
    async (patient) => {
      await expect(
        getAuthorizedMedicalHistory(user, "tenant-a", patient as string)
      ).rejects.toThrow("Paciente inválido");
      expect(mock.collection).not.toHaveBeenCalled();
    }
  );
});

it("sinaliza o ASO sem data confirmada e ordena primeiro o registro datado", async () => {
  mock.get.mockResolvedValueOnce({
    docs: [
      { id: "antigo", data: () => ({ resultado: "Indefinido" }) },
      { id: "datado", data: () => ({ data_emissao: "2026-09-01", resultado: "Pendente" }) },
    ],
  });
  const history = await getAuthorizedMedicalHistory(user, "tenant-a", "patient");
  expect(history).toMatchObject({
    statusConsulta: "CONSULTADO",
    data: "2026-09-01",
    resultado: "Pendente",
    aviso: expect.stringContaining("ASO sem data confirmada"),
  });
});
