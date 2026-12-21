import { it, expect, vi, afterEach, beforeEach } from "vitest";
import { currentEventFixture } from "../../tests/fixtures/esocial/current-events";
import { EsocialEventInputSchema } from "../lib/esocial-events";
import { esocialTableOptions } from "../lib/esocial-codes";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-21T12:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});
function messages(event, ...patterns) {
  const result = EsocialEventInputSchema.safeParse(event);
  expect(result.success).toBe(false);
  const text = result.error.issues.map((i) => i.message).join("\n");
  for (const pattern of patterns) expect(text).toMatch(pattern);
}
it("rejects a future toxicology exam and incomplete doctor registration", () => {
  const e = currentEventFixture("S2221");
  e.toxicologico.dtExame = "2027-11-01";
  delete e.toxicologico.ufCRM;
  messages(e, /realizado/, /Informe CRM/, /em conjunto/);
});
it("requires the accident time, last day, place and issuer details on a typical CAT", () => {
  const e = currentEventFixture("S2210");
  const { cat: c } = e;
  delete c.hrAcid;
  delete c.hrsTrabAntesAcid;
  delete c.ultDiaTrab;
  delete c.localAcidente.cep;
  delete c.localAcidente.uf;
  delete c.localAcidente.ideLocalAcid;
  delete c.atestado.emitente.ufOC;
  c.atestado.dtAtendimento = "2026-10-01";
  messages(
    e,
    /hora do acidente/,
    /horas trabalhadas/,
    /último dia/,
    /CEP/,
    /município/,
    /estabelecimento/,
    /entre o acidente/,
    /UF do CRM/
  );
});
it("checks death chronology and validates fields specific to the accident type", () => {
  const e = currentEventFixture("S2210");
  Object.assign(e.cat, {
    tpAcid: 2,
    indCatObito: "S",
    dtObito: "2026-10-15",
    ultDiaTrab: "2027-01-01",
  });
  messages(e, /Doença profissional/, /óbito fora/, /não pode ser futuro/, /CAT com óbito/);
  e.cat.tpAcid = 1;
  e.cat.agenteCausador.codAgntCausador = esocialTableOptions("15")[0].value;
  messages(e, /tabela 14/);
});
it("requires appropriate periods, environments and responsible professional on S2240", () => {
  const e = currentEventFixture("S2240"),
    r = e.infoExpRisco;
  r.dtIniCondicao = "2027-04-01";
  r.dtFimCondicao = "2027-01-01";
  r.infoAmb.push({ ...r.infoAmb[0] });
  r.agNoc[0].dscAgNoc = "Não se aplica";
  messages(
    e,
    /30 dias/,
    /anterior ao início/,
    /Mais de um ambiente/,
    /exclusiva do trabalhador/,
    /não admite descrição/
  );
  delete r.dtFimCondicao;
  r.agNoc = [{ codAgNoc: "01.01.001" }];
  e.context = { workerCategory: 201 };
  messages(e, /avulso exige/, /Exposição exige conselho/);
});
it("checks holiday acquisition periods and leave correction evidence", () => {
  const e = currentEventFixture("S2230"),
    a = e.infoAfastamento,
    s = a.iniAfastamento;
  e.context = { celetista: true };
  s.codMotAfast = "15";
  a.infoRetif = { origRetif: 2 };
  messages(e, /período aquisitivo/, /evento retificador/, /tipo e número/);
  a.infoRetif = { origRetif: 3, tpProc: 2, nrProc: "1234567890" };
  Object.assign(s, {
    codMotAfast: "21",
    dtIniAfast: "2027-07-01",
    tpAcidTransito: 1,
    perAquis: { dtInicio: "2026-01-01", dtFim: "2026-01-01" },
    infoMandElet: { cnpjMandElet: "12345678000195" },
  });
  messages(
    e,
    /antecipação/,
    /restritos/,
    /observação/,
    /exclusivo de férias/,
    /posterior ao início/,
    /Mandato eletivo/,
    /anterior ao início/,
    /Comprimento incompatível/
  );
  a.fimAfastamento.dtTermAfast = "9999-12-31";
  messages(e, /data real do término/);
});

it("blocks a new transmission with an unrecognized target environment", async () => {
  const { esocialEventBlockers } = await import("../lib/esocial-readiness");
  const blockers = esocialEventBlockers(
    { status: "approved", environment: "unknown", eventType: "S2220" },
    { transmissionEnabled: true, certificate: { vaultConfigured: false } }
  );
  expect(blockers.join(" ")).toMatch(/Ambiente inválido/);
});
