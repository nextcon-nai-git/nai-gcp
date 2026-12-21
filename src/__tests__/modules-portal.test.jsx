import { beforeEach, expect, it, vi } from "vitest";
import { find, all, text, by, click, change, submit, render, json, downloads } from "./modules-dom";
import Portal from "../app/portal-clinica/[id]/page";
import { ClinicPortalInvite } from "../components/aso/clinic-portal-invite";

const ctx = vi.hoisted(() => ({
  auth: {},
  user: null,
  login: vi.fn(),
  create: vi.fn(),
  verify: vi.fn(),
  reset: vi.fn(),
  logout: vi.fn(),
  pdf: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useParams: () => ({ id: "portal1" }) }));
vi.mock("../firebase", () => ({ useAuth: () => ctx.auth, useUser: () => ctx }));
vi.mock("firebase/auth", () => ({
  onAuthStateChanged: (_, listener) => {
    listener(ctx.user);
    return () => {};
  },
  signInWithEmailAndPassword: ctx.login,
  createUserWithEmailAndPassword: ctx.create,
  sendEmailVerification: ctx.verify,
  sendPasswordResetEmail: ctx.reset,
  signOut: ctx.logout,
}));
vi.mock("../lib/clinic-portal/aso-pdf", () => ({ downloadAsoForSignature: ctx.pdf }));
const email = "doctor@example.invalid";
beforeEach(() => {
  vi.clearAllMocks();
  ctx.user = {
    email,
    uid: "doctor",
    emailVerified: false,
    getIdToken: async () => "session",
    reload: vi.fn(),
  };
});
it("explica credencial inválida, limpa senha e solicita confirmações só para o endereço digitado", async () => {
  ctx.user = null;
  ctx.login.mockRejectedValueOnce({ code: "auth/invalid-credential" });
  ctx.create.mockResolvedValueOnce({ user: { email } });
  await render(<Portal />);
  await change('[type="email"]', email);
  await change('[type="password"]', "synthetic");
  await submit();
  expect(text()).toContain("E-mail ou senha não conferem");
  expect(find('[type="password"]').value).toBe("");
  await click("Recuperar senha");
  expect(ctx.reset).toHaveBeenCalledWith(ctx.auth, email);
  await change('[type="password"]', "synthetic");
  await click("Criar conta");
  expect(ctx.verify).toHaveBeenCalledWith({ email });
  expect(text()).toContain("Conta criada");
  expect(fetch).not.toHaveBeenCalled();
});
it("exige a declaração do médico para anexar e permite reenviar após falha", async () => {
  const identity = { employeeName: "Pessoa teste" };
  const clinical = {
    attendanceDate: "2026-10-01",
    history: "",
    occupationalHistory: "",
    medications: "",
    complaints: "",
    vitalSigns: "",
    physicalExam: "",
    results: "",
    conduct: "",
    observations: "",
    conclusion: "apto",
  };
  const view = {
    identity,
    role: "doctor",
    version: 1,
    state: "awaiting_signature",
    doctorName: "Teste",
    crm: "000",
    uf: "PR",
    clinical,
    risks: ["Exemplo"],
    exams: [{ name: "Exame" }],
  };
  ctx.verify.mockRejectedValueOnce(Error("offline"));
  fetch
    .mockResolvedValueOnce(json({ error: "Verifique a conta" }, 403))
    .mockResolvedValueOnce(json(view))
    .mockResolvedValueOnce(json({ error: "Arquivo recusado" }, 422))
    .mockResolvedValueOnce(json({ message: "Arquivo registrado" }));
  await render(<Portal />);
  await click(/Reenviar/);
  expect(text()).toContain("Não foi possível enviar");
  await click(/Reenviar/);
  expect(text()).toContain("Confirmação enviada");
  await click("Abrir atendimento");
  expect(text()).toContain("Verifique a conta");
  await click(/Atualizar confirmação/);
  await click(/Baixar ASO/);
  await vi.waitFor(() => expect(ctx.pdf).toHaveBeenCalledWith(view, clinical));
  await change('input[type="file"]', new File(["mock"], "aso.pdf", { type: "application/pdf" }));
  expect(by(/Devolver ASO/).disabled).toBe(true);
  await click(find('input[type="checkbox"]'));
  await click(/Devolver ASO/);
  expect(text()).toContain("Arquivo recusado");
  await click(/Devolver ASO/);
  const [url, { body }] = fetch.mock.calls.at(-1);
  expect(url).toBe("/api/clinic-portal/document");
  expect(body.get("file").name).toBe("aso.pdf");
  expect(body.get("attestation")).toBe("true");
  expect(text()).toContain("ASO recebido para conferência");
  expect(find("[type=file]")).toBeNull();
  await click("Sair");
  expect(ctx.logout).toHaveBeenCalled();
  expect(text()).not.toContain("Pessoa teste");
});
it("limpa a revisão após editar e entrega a versão salva para conclusão", async () => {
  const view = {
    role: "doctor",
    state: "draft",
    version: 1,
    identity: { employeeName: "Pessoa teste" },
  };
  fetch
    .mockResolvedValueOnce(json(view))
    .mockResolvedValueOnce(json({ ...view, version: 2 }))
    .mockResolvedValueOnce(json({ ...view, state: "awaiting_signature" }));
  await render(<Portal />);
  await click("Abrir atendimento");
  await change("input[type=date]", "2026-10-01");
  await change("textarea", "Simulação");
  await click(find("input[type=checkbox]"));
  await change("select", "apto");
  expect(by(/Concluir preenchimento/).disabled).toBe(true);
  await submit();
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({
    action: "save",
    payload: { history: "Simulação", conclusion: "apto" },
  });
  await click(find("input[type=checkbox]"));
  await click(/Concluir preenchimento/);
  expect(JSON.parse(fetch.mock.calls[2][1].body)).toMatchObject({
    action: "submit",
    version: 2,
    reviewed: true,
  });
});
it("cria convite revisado, valida cópia, consulta o andamento, baixa e revoga", async () => {
  const names = downloads(),
    writeText = vi.fn().mockRejectedValueOnce(Error("negado"));
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  fetch
    .mockResolvedValueOnce(json({ error: "Convite negado" }, 403))
    .mockResolvedValueOnce(json({ id: "portal2", state: "invited" }))
    .mockResolvedValueOnce(json({ state: "confirmed" }))
    .mockResolvedValueOnce(json({}, 404))
    .mockResolvedValueOnce(new Response("PDF"))
    .mockResolvedValueOnce(json({ state: "confirmed", revoked: true }));
  await render(<ClinicPortalInvite requestId="req" />);
  expect(by("Criar link restrito").disabled).toBe(true);
  const inputs = all("input");
  for (const [i, value] of ["Clínica", "", email, "Nome", "000", "sp", "6"].entries())
    await change(inputs[i], value);
  await click(find("input[type=checkbox]"));
  await submit();
  expect(text()).toContain("Convite negado");
  await submit();
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({
    action: "invite",
    payload: { requestId: "req", reviewed: true, days: 6, uf: "SP" },
  });
  await click(/Copiar/);
  expect(text()).toContain("Não foi possível copiar");
  await click(/Copiar/);
  expect(writeText).toHaveBeenCalledWith(location.origin + "/portal-clinica/portal2");
  await click(/Consultar/);
  expect(text()).toContain("Recebimento confirmado");
  await click(/Baixar/);
  expect(text()).toContain("ASO ainda não recebido");
  await click(/Baixar/);
  expect(names).toEqual(["ASO-NAI.pdf"]);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:document");
  await click(/Revogar/);
  expect(text()).toContain("Acesso revogado");
});
it("registra o recebimento da recepção sem exibir a ficha clínica", async () => {
  const view = {
    role: "reception",
    identity: { employeeName: "Exemplo" },
    state: "invited",
    version: 3,
  };
  fetch
    .mockResolvedValueOnce(json(view))
    .mockResolvedValueOnce(json({ ...view, state: "confirmed" }));
  await render(<Portal />);
  await click("Abrir atendimento");
  await click("Confirmar recebimento");
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({
    action: "confirm",
    version: 3,
    id: "portal1",
  });
  expect(text()).toContain("Recebimento confirmado");
  expect(find("textarea")).toBeNull();
});
