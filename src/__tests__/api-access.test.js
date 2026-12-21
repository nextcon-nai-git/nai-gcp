// @vitest-environment node
import { it, expect, vi } from "vitest";
import { NextRequest } from "next/server";
import { forbidden } from "../lib/auth/errors";
const { actor, auth } = vi.hoisted(() => {
  const actor = { uid: "demo", role: "ADMIN" };
  return { actor, auth: vi.fn(async () => actor) };
});
vi.mock("../lib/auth/require-auth", () => ({ requireAuth: auth, extractBearerToken: () => null }));
const req = (query = "", init) => new NextRequest("https://nai.test/?" + query, init);
const post = (data) =>
  req("", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
const multipart = (fields) => {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return req("", { method: "POST", body: form });
};
const source = new File(["%PDF"], "demo.pdf", { type: "application/pdf" });

import * as experts from "../app/api/admin/expert-accounts/route";
import * as users from "../app/api/admin/user-access/route";
import * as clients from "../app/api/client-center/route";
import * as workspace from "../app/api/expert/workspace/route";
import * as permits from "../app/api/pt-apr/route";
import * as check from "../app/api/checklists/route";
import * as grant from "../app/api/esocial/grants/route";
import * as messaging from "../app/api/esocial/messaging/route";
import * as companies from "../app/api/esocial/messaging/companies/route";
import * as kits from "../app/api/work-assistant/kits/route";
import { POST as suggest } from "../app/api/suggest-exams/route";
import { POST as save } from "../app/api/pgr/save/route";
import { POST as analyze } from "../app/api/pgr/analyze/route";
const { view, mutate, permit } = vi.hoisted(() => ({
  view: vi.fn(async (_, ...args) => ({ args })),
  mutate: vi.fn(async (_, data) => ({ saved: data })),
  permit: vi.fn(async (_, data) => ({ saved: data })),
}));
vi.mock("../services/expert-accounts", () => ({
  createExpertAccount: mutate,
  previewExpertAccount: view,
  listExpertAccounts: async () => [{ uid: "first" }],
}));
vi.mock("../services/user-access", () => ({ previewUserAccess: view, manageUserAccess: mutate }));
vi.mock("../services/client-center", () => ({ getClientCenter: view }));
vi.mock("../services/expert-workspace", () => ({ readExpertWorkspace: view }));
vi.mock("../services/pt-apr", () => ({
  permitEmployees: view,
  getPermits: view,
  savePermit: permit,
}));
vi.mock("../services/checklist-protocol", () => ({ finalizeChecklist: mutate }));
vi.mock("../services/operational-kits", () => ({ getKitCatalog: view }));
vi.mock("../services/esocial/access", () => ({
  requireEsocialAdministrator: vi.fn(),
  requireEsocialMessagingAccess: vi.fn(),
}));
vi.mock("../services/esocial/records", () => ({
  getEsocialGrant: view,
  saveEsocialGrant: mutate,
  saveEsocialEmployeeLink: mutate,
  listEsocialEmployeeLinks: async () => [],
  esocialCompany: () => ({ get: async () => ({ exists: false, data: () => null }) }),
  listEsocialCompanies: async () => ["A"],
}));
vi.mock("../services/esocial/events", () => ({
  EsocialXmlValidationError: class extends Error {},
}));
vi.mock("../services/esocial/messaging", () => ({
  mutateEsocialMessage: mutate,
  getEsocialWorkspace: view,
}));
vi.mock("../lib/auth/require-pgr-app-check", () => ({ requirePgrAppCheck: vi.fn() }));
vi.mock("../lib/auth/require-pgr-access", () => ({ requirePgrRole: vi.fn() }));
vi.mock("../services/pgr-workspace", () => ({
  savePgrDraft: vi.fn().mockRejectedValue(new Error("indisponível")),
}));
vi.mock("../ai/flows/suggest-exams-flow", () => ({
  suggestExams: vi.fn().mockRejectedValue(new Error("indisponível")),
}));

it.each([
  ["peritos", experts, "provider=p", ["p"]],
  ["acesso", users, "kind=staff&id=x", ["staff", "x"]],
  ["clientes", clients, "", ["all"]],
  ["espaço do perito", workspace, "company=a", ["a"]],
  ["permissões", permits, "company=a&after=t", ["a", "t"]],
  ["funcionários", permits, "directory=1&company=a", ["a"]],
  ["kits", kits, "companyId=a", ["a"]],
])("consulta privada de %s encaminha o escopo e respeita acesso", async (_, route, query, args) => {
  const result = await route.GET(req(query));
  expect(result.headers.get("cache-control")).toContain("no-store");
  expect(await result.json()).toEqual({ args });
  expect(view).toHaveBeenLastCalledWith(actor, ...args);
  auth.mockRejectedValueOnce(forbidden());
  expect((await route.GET(req(query))).status).toBe(403);
});
it("lista peritos quando não há filtro", async () => {
  expect(await (await experts.GET(req())).json()).toEqual([{ uid: "first" }]);
});
it.each([
  ["perito", experts],
  ["usuário", users],
  ["PT-APR", permits],
  ["checklist", check],
])("exige corpo JSON na alteração de %s", async (_, route) => {
  const data = { companyId: "A" };
  const request = post(data);
  expect(await (await route.POST(request)).json()).toEqual({ saved: data });
  if (route === permits) expect(permit).toHaveBeenCalledWith(actor, data, request.signal);
  else expect(mutate).toHaveBeenLastCalledWith(route === check ? actor.uid : actor, data);
  expect((await route.POST(req())).status).toBe(400);
});
it("autorizações eSocial são por cliente e exigem seleção", async () => {
  expect((await grant.GET(req())).status).toBe(400);
  expect(await (await grant.GET(req("companyId=A"))).json()).toEqual({ grant: { args: ["A"] } });
  expect(await (await grant.POST(post({ companyId: "A" }))).json()).toEqual({
    grant: { saved: { companyId: "A" } },
  });
  expect(await (await companies.GET(req())).json()).toEqual({ companies: ["A"] });
  expect((await messaging.GET(req("summary=1"))).status).toBe(400);
  expect((await messaging.POST(post([]))).status).toBe(400);
});
it.each([save, analyze])("exige original e respeita limite do PGR", async (route) => {
  expect((await route(multipart({}))).status).toBe(413);
  expect((await route(req("", { headers: { "Content-Length": "20000000" } }))).status).toBe(413);
});
it("informa indisponibilidade ao falhar a gravação", async () => {
  expect((await save(multipart({ file: source }))).status).toBe(503);
});
it("sugestões de exames diferenciam JSON truncado de erro da IA", async () => {
  expect((await suggest(req("", { method: "POST", body: "{" }))).status).toBe(400);
  expect(
    (await suggest(post({ jobTitle: "Técnico", companyRisks: ["Ruído"], age: 32 }))).status
  ).toBe(503);
});
vi.mock("../services/esocial/vault", () => ({
  retireEsocialCertificate: async () => ({ active: false }),
}));
it("confere vínculos de clientes e confirmação da desativação do certificado", async () => {
  const links = await import("../app/api/esocial/links/route");
  const cert = await import("../app/api/esocial/certificates/route");
  expect((await links.GET(req("companyId=missing"))).status).toBe(400);
  expect(await (await links.POST(post({ id: "link" }))).json()).toEqual({
    link: { saved: { id: "link" } },
  });
  expect((await cert.POST(multipart({ file: source }))).status).toBe(400);
  expect(await (await cert.DELETE(post({ confirmed: true }))).json()).toMatchObject({
    certificate: { active: false },
  });
});
