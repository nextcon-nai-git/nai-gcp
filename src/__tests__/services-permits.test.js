// @vitest-environment node
import { beforeEach, describe, it, expect, vi } from "vitest";
import { permitEmployees, getPermits, savePermit } from "../services/pt-apr";
import { finalizeChecklist } from "../services/checklist-protocol";
import { NR_CHECKLISTS } from "../lib/nr-data";
import { BRITANIA_ANCHOR } from "../lib/britania-group";

const state = vi.hoisted(() => ({
  rows: new Map(),
  save: vi.fn(),
  getMetadata: vi.fn(),
  verify: vi.fn(),
  file: vi.fn(),
}));
vi.mock("../services/client-source-pdf", () => ({ verifiedPdf: state.verify }));
vi.mock("../services/private-json-store", () => ({ privateBucket: () => ({ file: state.file }) }));
vi.mock("../lib/firebase-admin", () => {
  const rows = state.rows;
  function doc(path) {
    return {
      path,
      id: path.split("/").at(-1),
      collection: (key) => collection(path + "/" + key),
      get() {
        const value = rows.get(path);
        return { id: this.id, data: () => value, exists: rows.has(path) };
      },
    };
  }
  function collection(path) {
    return {
      doc: (key) => doc(path + "/" + key),
      select() {
        return this;
      },
      orderBy() {
        return this;
      },
      limit(n) {
        this.take = n;
        return this;
      },
      startAfter(s) {
        this.after = s.id;
        return this;
      },
      get() {
        const docs = [...rows.keys()]
          .filter(
            (p) => p.startsWith(path + "/") && p.split("/").length === path.split("/").length + 1
          )
          .map((p) => doc(p).get())
          .filter((d) => !this.after || d.id < this.after)
          .sort((a, b) => b.id.localeCompare(a.id))
          .slice(0, this.take);
        return { docs, size: docs.length };
      },
    };
  }
  return {
    adminDb: {
      collection,
      runTransaction: (run) =>
        run({
          get: (r) => r.get(),
          getAll: (...refs) => refs.map((r) => r.get()),
          create: (r, data) => {
            if (rows.has(r.path)) throw Error("duplicate");
            rows.set(r.path, data);
          },
          set: (r, data) => rows.set(r.path, data),
          delete: (r) => rows.delete(r.path),
        }),
    },
  };
});
const companyId = "example",
  uid = "op",
  unit = "companies/example",
  profile = "users/op",
  employee = unit + "/employees/u",
  permitId = "7bfd77ba-f434-48a1-bd22-166b3c4e7b00";
const user = { role: "ENGINEER", uid, tenantId: companyId, servedCompanies: [BRITANIA_ANCHOR] };
const create = {
  action: "create",
  employeeId: "u",
  companyId,
  permitId,
  task: "Teste",
  location: "Área",
};
const teamEvidence = "a".repeat(64),
  source = unit + "/sourceDocuments/" + teamEvidence;
const answer = { status: "confirmed", note: "Verificado" };
const evidence = {
  answers: { isolation: answer, equipment: answer, area: answer },
  teamEvidence,
  hazards: "Queda",
  controls: "Barreira",
};
const review = { action: "review", companyId, permitId, confirmed: true, evidence };
const save = (command, actor = user) => savePermit(actor, command, new AbortController().signal);
const { rows } = state;
beforeEach(() => {
  vi.resetAllMocks();
  rows.clear();
  rows.set(profile, user);
  rows.set(unit, { name: "Empresa de teste" });
  rows.set(employee, { name: "Zoe" });
  rows.set(source, { name: "Equipe.pdf", companyId });
  state.file.mockReturnValue({ save: state.save, getMetadata: state.getMetadata });
});
describe("Permissão de trabalho", () => {
  it("filtra empregados da unidade e verifica o perfil", async () => {
    rows.set(unit + "/employees/v", { name: "Ana", companyId });
    rows.set(unit + "/employees/w", { name: "Bob", companyId: "other" });
    rows.set(unit + "/employees/x", { name: "Eva", status: "inativo" });
    expect((await permitEmployees(user, companyId)).employees.map((d) => d.name)).toEqual([
      "Ana",
      "Zoe",
    ]);
    await expect(permitEmployees(user, "all")).rejects.toMatchObject({ status: 400 });
    await expect(getPermits({ ...user, role: "GUEST" }, companyId)).rejects.toMatchObject({
      status: 403,
    });
    await expect(getPermits(user, companyId, "x")).rejects.toThrow("Página");
    await expect(getPermits(user, companyId, permitId)).rejects.toThrow("Atualize");
    rows.delete(unit);
    await expect(getPermits(user, companyId)).rejects.toMatchObject({ status: 404 });
  });
  it("retoma a próxima página pelo documento e conserva a última permissão", async () => {
    for (let n = 0; n < 51; n++)
      await save({ ...create, permitId: permitId.slice(0, -2) + String(n).padStart(2, "0") });
    const page = await getPermits(user, companyId);
    expect(page.items).toHaveLength(50);
    expect(page.next).toBe(page.items.at(-1).id);
    expect(await getPermits(user, companyId, page.next)).toMatchObject({
      next: null,
      canReview: true,
      items: [{ id: permitId }],
    });
  });
  it("só avança à assinatura uma vez e detecta alterações na reapresentação", async () => {
    const created = await save(create);
    expect(created).toMatchObject({ status: "awaiting_review", employeeName: "Zoe" });
    expect(await save(create)).toEqual(created);
    await expect(save({ ...create, task: "Outro" })).rejects.toMatchObject({ status: 409 });
    const reviewed = await save(review);
    expect(reviewed).toMatchObject({
      status: "awaiting_signature",
      evidenceName: "Equipe.pdf",
      reviewerUid: uid,
    });
    expect(await save(review)).toEqual(reviewed);
    await expect(
      save({ ...review, evidence: { ...evidence, hazards: "Outros" } })
    ).rejects.toMatchObject({ status: 409 });
  });
  it("revalida autorização, beneficiário e comprovante dentro da transação", async () => {
    await expect(save({})).rejects.toMatchObject({ status: 400 });
    await expect(save(review)).rejects.toMatchObject({ status: 404 });
    await expect(save({ ...create, employeeId: "other" })).rejects.toThrow("ativo");
    await save(create);
    await expect(save(review, { ...user, role: "ADMIN" })).rejects.toThrow("revisão");
    await expect(save({ ...review, companyId: BRITANIA_ANCHOR })).rejects.toThrow("acervo");
    await expect(
      save({
        ...review,
        evidence: {
          ...evidence,
          answers: { ...evidence.answers, area: { ...answer, status: "pending" } },
        },
      })
    ).rejects.toThrow("itens");
    for (const [key, value, error] of [
      [profile, { ...user, role: "ADMIN" }, "revisão"],
      [profile, { accessEnabled: false }, "proibido"],
      [unit, { active: false }, "inativa"],
      [employee, { name: "Zoe", active: false }, "vínculo"],
      [source, { isDeleted: true }, "localizado"],
    ]) {
      const original = rows.get(key);
      rows.set(key, value);
      await expect(save(review)).rejects.toThrow(error);
      rows.set(key, original);
    }
    state.verify.mockImplementationOnce(() => rows.delete(source));
    await expect(save(review)).rejects.toThrow("mudou");
  });
});
const protocol = {
  companyId,
  protocolId: permitId,
  nr: "nr01",
  responses: Object.fromEntries(NR_CHECKLISTS.nr01.items.map((item) => [item.id, "CONFORME"])),
};
const report = unit + "/reports/checklist_" + permitId,
  held = unit + "/checklist_reservations/" + permitId;
const submit = (overrides = {}) => finalizeChecklist(uid, { ...protocol, ...overrides });
describe("Protocolo de checklist", () => {
  it("exige respostas completas, perfil liberado e unidade ativa", async () => {
    await expect(submit({ companyId: "all" })).rejects.toMatchObject({ status: 400 });
    await expect(submit({ responses: {} })).rejects.toThrow("todos");
    rows.delete(profile);
    await expect(submit()).rejects.toMatchObject({ status: 403 });
    rows.set(profile, { role: "ENGINEER", tenantId: "elsewhere" });
    await expect(submit()).rejects.toMatchObject({ status: 403 });
    rows.set(profile, user);
    rows.delete(unit);
    await expect(submit()).rejects.toThrow("indisponível");
    expect(state.save).not.toHaveBeenCalled();
  });
  it("gera PDF privado sem sobrescrever, remove a reserva e reconhece repetição", async () => {
    rows.set(unit, { name: "Empresa ".repeat(350) });
    expect(await submit()).toEqual({ alreadyRegistered: false });
    expect(state.save.mock.calls[0][0].subarray(0, 5).toString()).toBe("%PDF-");
    expect(state.save.mock.calls[0][1]).toMatchObject({
      preconditionOpts: { ifGenerationMatch: 0 },
      contentType: "application/pdf",
      metadata: { cacheControl: "private, no-store" },
    });
    expect(rows.get(report)).toMatchObject({
      companyId,
      auditData: { auditorId: uid, progress: 100 },
      storagePath: "clientes/example/protocolos_nr/" + permitId + ".pdf",
    });
    expect(rows.has(held)).toBe(false);
    expect(await submit()).toEqual({ alreadyRegistered: true });
    rows.get(report).auditData.auditorId = "other";
    await expect(submit()).rejects.toMatchObject({ status: 409 });
    expect(state.save).toHaveBeenCalledTimes(1);
  });
  it("retoma uma reserva após falha e verifica o digest em conflito de geração", async () => {
    state.save.mockRejectedValueOnce(Error("offline")).mockRejectedValue({ code: 412 });
    await expect(submit()).rejects.toThrow("offline");
    const previous = rows.get(held);
    rows.set(held, {});
    await expect(submit()).rejects.toMatchObject({ status: 409 });
    rows.set(held, previous);
    state.getMetadata
      .mockResolvedValueOnce([{}])
      .mockResolvedValue([state.save.mock.calls[0][1].metadata]);
    await expect(submit()).rejects.toMatchObject({ status: 409 });
    expect(await submit()).toEqual({ alreadyRegistered: false });
    expect(rows.get(report).createdAt).toBe(previous.auditData.timestamp);
  });
  it("reconfere alteração concorrente antes de gravar o laudo", async () => {
    state.save
      .mockImplementationOnce(() => rows.delete(held))
      .mockImplementationOnce(() => rows.set(report, {}));
    await expect(submit()).rejects.toMatchObject({ status: 409 });
    await expect(submit()).rejects.toMatchObject({ status: 409 });
    rows.delete(report);
    state.save.mockImplementationOnce(() => rows.set(report, rows.get(held)));
    expect(await submit()).toEqual({ alreadyRegistered: true });
  });
});
