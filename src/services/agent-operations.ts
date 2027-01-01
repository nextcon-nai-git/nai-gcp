import "server-only";
import { z } from "zod/v3";
import type { AuthContext } from "@/lib/auth/auth-context";
import { canAccessAvpEvidence, requireAvpAccess } from "@/lib/auth/avp-access";
import { canReadDossierTask, isBritaniaFapAdmin } from "@/lib/auth/britania-fap-access";
import { forbidden } from "@/lib/auth/errors";
import { isProviderStaff } from "@/lib/auth/provider-staff";
import { requireFinancialAccess } from "@/lib/auth/financial-access";
import { ASO_FLOW_STATUSES, type AsoFlowCard } from "@/lib/aso-flow";
import { asoWorkspaceHref } from "@/lib/aso-workspace-navigation";
import { AVP_PERIODIC_INTERVAL_MS } from "@/lib/avp-periodic-status";
import { fapDossierSchema } from "@/lib/britania-dossier";
import { prospectKey } from "@/lib/commercial/prospect-import";
import { dateOnly, saoPauloDay, summarizeTasks } from "@/lib/executive-dashboard";
import { adminDb } from "@/lib/firebase-admin";
import { COMMERCIAL_STATUS_VALUES, parseTaskStatus } from "@/types/kanban";
import { requireAsoFlowAccess } from "./aso-flow";
import { getSuppliers } from "./supplier-qualification";

type Evidence = { facts: string[]; source: string; href: string; partial?: boolean };
const limit = 500;
const clean = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const validEmail = (value: unknown) => z.string().max(254).email().safeParse(clean(value)).success;

// Only fixed labels, counts and validated dates leave these readers. No task text,
// names, coordinates, contact data, medical details or document IDs enter the model.
function result(source: string, href: string, facts: string[], partial = false): Evidence {
  return {
    source: source + (!facts.length ? " · sem dados utilizáveis no recorte" : ""),
    href,
    facts,
    ...(partial ? { partial: true } : {}),
  };
}

async function tasks(id: string, user: AuthContext): Promise<Evidence> {
  const executive = id === "diretor-executivo";
  const base = adminDb.collectionGroup("tasks");
  const query = executive
    ? base.orderBy("createdAt", "desc")
    : base.where("status", "in", COMMERCIAL_STATUS_VALUES);
  const fields = ["status", "type", "dueDate", "priority", "isDeleted", "deletedAt", "restricted"];
  if (!executive) fields.push("contactEmail", "emailThreadUrl", "companyName", "responsibleName");
  const snapshot = await query
    .select(...fields)
    .limit(limit + 1)
    .get();
  const partial = snapshot.size > limit;
  const scope = partial ? " · recorte dos primeiros 500 registros da consulta" : "";
  const cards = snapshot.docs.slice(0, limit).flatMap((doc) => {
    const path = doc.ref.path.split("/");
    if (
      path.length !== 4 ||
      path[0] !== "companies" ||
      path[2] !== "tasks" ||
      !canReadDossierTask(user, path[1], doc.id)
    )
      return [];
    const data = doc.data();
    if (
      data.isDeleted ||
      data.deletedAt ||
      data.restricted ||
      (!executive && data.type && data.type !== "comercial")
    )
      return [];
    return [{ id: doc.id, data }];
  });
  if (executive) {
    const summary = summarizeTasks(cards, { id: "", name: "" });
    return result(
      "Quadros internos · tarefas com data de criação, por ordem de recência" + scope,
      "/",
      cards.length
        ? [
            `Tarefas visíveis: ${summary.total}. Em aberto: ${summary.open}. Concluídas: ${summary.completed}.`,
            `Pendências vencidas: ${summary.overdue}. Vencimento entre hoje e os próximos 7 dias: ${summary.dueSoon}.`,
            `Em aberto sem prazo válido: ${summary.undated}. Situação desconhecida: ${summary.unknownStatus}.`,
          ]
        : [],
      partial
    );
  }

  const rows = cards.map(({ data }) => ({
    stage: parseTaskStatus(data.status),
    due: dateOnly(data.dueDate),
    email: validEmail(data.contactEmail),
    thread:
      /^https:\/\/(mail\.google\.com|outlook\.office\.com|outlook\.office365\.com|outlook\.live\.com)\//i.test(
        clean(data.emailThreadUrl)
      ),
    name: prospectKey(clean(data.companyName)),
    owner: !!clean(data.responsibleName),
  }));
  const leads = rows.filter((r) => r.stage === "prospecting");
  const sent = rows.filter((r) => r.stage === "sent");
  const today = saoPauloDay();
  const source = "Funil comercial · cards sem restrição" + scope;
  const href = "/comercial?aba=funil";
  if (id === "cacador-clientes") {
    const names = leads.map((r) => r.name).filter(Boolean);
    return result(
      source,
      href,
      leads.length
        ? [
            `Prospecção: ${leads.length} cards. Com e-mail em formato válido e sem conversa vinculada: ${leads.filter((r) => r.email && !r.thread).length}. Confirmar contatos prévios antes de abordar.`,
            `Sem empresa informada: ${leads.length - names.length}. Repetições de nome normalizado a conferir: ${names.length - new Set(names).size}.`,
            `Sem responsável nominal: ${leads.filter((r) => !r.owner).length}. Com prazo vencido: ${leads.filter((r) => r.due && r.due < today).length}.`,
          ]
        : [],
      partial
    );
  }
  if (id === "investigador-comercial") {
    const focus = [...leads, ...sent];
    return result(
      source,
      href,
      focus.length
        ? [
            `Prospecções e propostas enviadas: ${focus.length}. Sem e-mail em formato válido: ${focus.filter((r) => !r.email).length}.`,
            `Sem e-mail válido, mas com link de conversa para investigar: ${focus.filter((r) => !r.email && r.thread).length}.`,
            `Sem e-mail válido e sem vínculo de conversa reconhecido: ${focus.filter((r) => !r.email && !r.thread).length}. Pesquisar o canal oficial antes de enviar.`,
          ]
        : [],
      partial
    );
  }
  return result(
    source,
    href,
    rows.length
      ? [
          `Funil: ${rows.length} cards. Prospecção: ${leads.length}. A revisar: ${rows.filter((r) => r.stage === "to_review").length}. Enviados: ${sent.length}.`,
          `Aprovados: ${rows.filter((r) => r.stage === "approved").length}. Em implantação: ${rows.filter((r) => r.stage === "implementation").length}.`,
          `Enviados com prazo vencido: ${sent.filter((r) => r.due && r.due < today).length}. Enviados sem prazo válido: ${sent.filter((r) => !r.due).length}.`,
        ]
      : [],
    partial
  );
}

async function providers(user: AuthContext, clinics = false) {
  if (!isProviderStaff(user.role, user.tenantId)) throw forbidden();
  const snapshot = await adminDb
    .collection("providers")
    .where(
      "type",
      "in",
      clinics ? ["CLINIC", "HOSPITAL"] : ["DOCTOR", "NURSE", "TECH_NURSE", "ENGINEER"]
    )
    .select(
      "active",
      "isDeleted",
      "city",
      "state",
      "email",
      "phone",
      clinics ? "servedCompanies" : "councilNumber",
      "type"
    )
    .limit(limit + 1)
    .get();
  const partial = snapshot.size > limit;
  const rows = snapshot.docs
    .slice(0, limit)
    .map((d) => d.data())
    .filter((p) => !p.isDeleted);
  const active = rows.filter((p) => p.active === true);
  if (clinics) {
    const linked = active.filter(
      (p) =>
        Array.isArray(p.servedCompanies) && p.servedCompanies.some((entry: unknown) => clean(entry))
    );
    return result(
      "Rede clínica" + (partial ? " · primeiros 500 cadastros da consulta" : ""),
      "/providers",
      rows.length
        ? [
            `Clínicas e hospitais ativos: ${active.length} de ${rows.length}. Sem vínculo informado com cliente: ${active.length - linked.length}. Com vínculo e sem e-mail em formato válido: ${linked.filter((p) => !validEmail(p.email)).length}.`,
            `Cadastros ativos sem cidade ou UF: ${active.filter((p) => !clean(p.city) || !clean(p.state)).length}. Confirmar disponibilidade e escopo antes de agendar.`,
          ]
        : [],
      partial
    );
  }
  return result(
    "Prestadores individuais" + (partial ? " · primeiros 500 cadastros da consulta" : ""),
    "/providers",
    rows.length
      ? [
          `Cadastros: ${rows.length}. Ativos: ${active.length}. Disponibilidade e habilitação exigem confirmação.`,
          `Ativos em medicina: ${active.filter((p) => p.type === "DOCTOR").length}. Enfermagem e técnicos: ${active.filter((p) => ["NURSE", "TECH_NURSE"].includes(p.type)).length}. Engenharia: ${active.filter((p) => p.type === "ENGINEER").length}.`,
          `Ativos sem cidade ou UF: ${active.filter((p) => !clean(p.city) || !clean(p.state)).length}. Sem registro no campo de conselho: ${active.filter((p) => !clean(p.councilNumber)).length}.`,
          `Ativos sem telefone informado e sem e-mail em formato válido: ${active.filter((p) => !clean(p.phone) && !validEmail(p.email)).length}.`,
        ]
      : [],
    partial
  );
}

async function qualification(user: AuthContext) {
  const [{ applications: rows }, network] = await Promise.all([
    getSuppliers(user),
    providers(user, true),
  ]);
  if (!rows.length && network.facts.length) return network;
  const submitted = rows.filter((r) => r.status === "submitted");
  return result(
    network.source + " · homologação interna de fornecedores",
    "/suppliers/qualification",
    rows.length
      ? [
          ...network.facts,
          `Total de processos: ${rows.length}. Vigentes: ${rows.filter((r) => r.current).length}. Aprovados sem validade atual: ${rows.filter((r) => r.status === "approved" && !r.current).length}.`,
          `Submetidos para análise: ${submitted.length}. Submetidos com pendências de requisitos: ${submitted.filter((r) => r.issues.length).length}. Devolvidos para ajustes: ${rows.filter((r) => r.status === "changes").length}.`,
          "A fonte registra a homologação de fornecedores internos. O cadastro da empresa em portais externos exige comprovação separada.",
        ]
      : [],
    network.partial
  );
}

// The regular map reader can write a synchronization lease. Read only the
// published, versioned city aggregates, never the people or provider chunks.
const count = z.number().int().min(0).max(100000);
const city = z.object({
  contracted: count,
  listed: count,
  review: count,
  minClinicalCents: z.number().int().positive().nullable(),
});
async function costs(user: AuthContext): Promise<Evidence> {
  requireAvpAccess(user);
  if (!canAccessAvpEvidence(user)) throw forbidden();
  const href = "/clients/grupo-avp";
  const root = adminDb.collection("clinic_portal_private").doc("avp_periodic_control");
  const meta = (await root.get()).data();
  if (!meta?.sourceVersion)
    return result("Campanha de periódicos ainda sem sincronização", href, []);
  if (typeof meta.sourceVersion !== "string" || !/^[a-f0-9]{64}$/.test(meta.sourceVersion))
    throw new Error("Versão inválida.");
  const version = root.collection("versions").doc(meta.sourceVersion);
  const manifest = (await version.get()).data();
  const size = count.parse(manifest?.sizes?.cities);
  const parts = z.number().int().min(0).max(100).parse(manifest?.parts?.cities);
  if (Math.ceil(size / 100) !== parts) throw new Error("Contagem de municípios divergente.");
  const blocks = await Promise.all(
    Array.from({ length: parts }, async (_, index) => {
      const part = await version
        .collection("parts")
        .doc("cities-" + index)
        .get();
      return z.array(city).max(100).parse(part.data()?.items);
    })
  );
  const rows = blocks.flat();
  if (rows.length !== size) throw new Error("Cobertura de municípios incompleta.");
  const checked = Date.parse(clean(meta.checkedAt));
  const age = Date.now() - checked;
  const stale =
    !Number.isFinite(age) ||
    age < 0 ||
    age > AVP_PERIODIC_INTERVAL_MS ||
    meta.status !== "CONNECTED";
  const pending = rows.filter((r) => r.listed + r.review > 0);
  const over = pending.filter((r) => r.minClinicalCents !== null && r.minClinicalCents > 4000);
  return result(
    "Mapa de periódicos" +
      (stale ? " · leitura desatualizada ou não confirmada" : " · última sincronização"),
    href,
    rows.length
      ? [
          `Municípios: ${rows.length}. Com registros listados ou em revisão: ${pending.length}. Nesse grupo, sem contrato informado ou com conflito: ${pending.filter((r) => r.contracted === 0).length}.`,
          `Municípios desse grupo sem valor clínico: ${pending.filter((r) => r.minClinicalCents === null).length}. Com menor valor registrado até R$ 30: ${pending.filter((r) => r.minClinicalCents !== null && r.minClinicalCents <= 3000).length}. Acima de R$ 40: ${over.length}.`,
          `Registros listados nesses municípios acima de R$ 40: ${over.reduce((sum, r) => sum + r.listed, 0)}. Pode haver preços históricos. Confirmar escopo, vigência e teto antes de negociar.`,
        ]
      : [],
    stale
  );
}

async function aso(id: string, user: AuthContext): Promise<Evidence> {
  requireAsoFlowAccess(user);
  const fields =
    id === "telefonista"
      ? ["appointment.date", "clinic.id", "status"]
      : [
          "status",
          "aso.hash",
          "aso.examDate",
          "attendedDate",
          "review.hash",
          "review.identityConfirmed",
          "review.documentChecked",
          "archive.hash",
          "delivery.hash",
          "kit.hash",
          "kitDelivery.hash",
          "mailLock.kind",
        ];
  const snapshot = await adminDb
    .collection("clinic_portal_private")
    .doc("aso-flow")
    .collection("cases")
    .select(...fields)
    .limit(limit + 1)
    .get();
  const rows = snapshot.docs.slice(0, limit).map((d) => d.data() as Partial<AsoFlowCard>);
  const partial = snapshot.size > limit;
  const href = asoWorkspaceHref("esteira");
  const source = "Esteira de ASOs · metadados" + (partial ? " · primeiros 500 cards por ID" : "");
  if (!rows.length) return result(source, href, []);
  const n = (status: AsoFlowCard["status"]) => rows.filter((r) => r.status === status).length;
  if (id === "telefonista") {
    const today = saoPauloDay();
    const scheduled = rows.filter((r) => r.status === "scheduled" || r.status === "kit_sent");
    return result(
      source,
      href,
      [
        `Cards: ${rows.length}. A preparar: ${n("pending")}. Faltas registradas: ${n("no_show")}.`,
        `Agendado ou com kit enviado: ${scheduled.length}. Para hoje: ${scheduled.filter((r) => r.appointment?.date === today).length}. Anteriores a hoje, a conferir: ${scheduled.filter((r) => (dateOnly(r.appointment?.date) ?? "9999") < today).length}.`,
        `Agendas sem clínica ou data válida: ${scheduled.filter((r) => !clean(r.clinic?.id) || !dateOnly(r.appointment?.date)).length}. Validar destinatários antes do contato. Nenhuma ligação realizada.`,
      ],
      partial
    );
  }
  const validHash = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
  const inconsistent = rows.filter((r) => {
    const hash = r.aso?.hash;
    if (r.status === "received") return !validHash(hash);
    if (r.status !== "reviewed" && r.status !== "delivered") return false;
    return (
      !validHash(hash) ||
      hash !== r.review?.hash ||
      r.review?.documentChecked !== true ||
      r.review?.identityConfirmed !== true ||
      hash !== r.archive?.hash ||
      (r.status === "delivered" && hash !== r.delivery?.hash)
    );
  }).length;
  const checks = [
    `Cards consultados: ${rows.length}. ASOs recebidos, conferidos ou entregues com referência documental ausente ou divergente: ${inconsistent}.`,
    `A preparar: ${n("pending")}. Agendados: ${n("scheduled")}. Destes, ${rows.filter((r) => r.status === "scheduled" && !validHash(r.kit?.hash)).length} sem referência válida de kit. Na etapa de kit enviado: ${n("kit_sent")}.`,
    `ASOs aguardados: ${n("waiting_aso")}. Recebidos em fila de conferência: ${n("received")}. Conferidos em fila de entrega: ${n("reviewed")}.`,
  ];
  if (id === "auditor-asos") {
    const withDocument = rows.filter(
      (r) => r.status === "received" || r.status === "reviewed" || r.status === "delivered"
    );
    const today = saoPauloDay();
    const mismatches = withDocument.filter((r) => {
      const exam = dateOnly(r.aso?.examDate);
      const attended = dateOnly(r.attendedDate);
      return !exam || exam > today || (!!attended && attended !== exam);
    });
    checks.push(
      `Cards a partir do recebimento: ${withDocument.length}. Com data de exame ausente, inválida, futura ou divergente do comparecimento informado: ${mismatches.length}. Conferir no PDF original.`,
      `Entregas registradas: ${n("delivered")}. Faltas: ${n("no_show")}. Cancelamentos: ${n("cancelled")}.`
    );
  }
  if (id === "auditor-qualidade")
    checks.push(
      `Kits com envio registrado sem correspondência documental: ${rows.filter((r) => (r.status === "kit_sent" || r.kitDelivery) && (!validHash(r.kit?.hash) || r.kit?.hash !== r.kitDelivery?.hash)).length}.`,
      `Envios reservados a verificar antes de repetir: ${rows.filter((r) => r.mailLock).length}. Situação não reconhecida: ${rows.filter((r) => !Object.hasOwn(ASO_FLOW_STATUSES, clean(r.status))).length}.`
    );
  return result(source, href, checks, partial);
}

async function fap(user: AuthContext) {
  if (!isBritaniaFapAdmin(user)) throw forbidden();
  const doc = await adminDb
    .collection("clinic_portal_private")
    .doc("britania_group_fap_2027")
    .get();
  const href = "/clients/grupo-britania";
  if (!doc.exists) return result("Dossiê FAP ainda não importado", href, []);
  const { cases } = fapDossierSchema.parse(doc.data()?.dossier);
  return result("Dossiê FAP · conferência de vínculos e custos", href, [
    `Casos: ${cases.length}. Sem ficha de registro: ${cases.filter((c) => !c.hasRegistration).length}. Sem custo numérico: ${cases.filter((c) => c.cost === null).length}.`,
    `Com CNPJ registrado sem correspondência na origem: ${cases.filter((c) => c.reportedCnpjs.length && !c.reportedCnpjs.includes(c.sourceCnpj)).length}. Sem CNPJ na ficha: ${cases.filter((c) => c.hasRegistration && !c.reportedCnpjs.length).length}.`,
    `Com data de desligamento anterior à admissão: ${cases.filter((c) => c.admission && c.termination && c.termination < c.admission).length}. Validar no dossiê com o responsável técnico.`,
  ]);
}

export async function operationsEvidence(id: string, user: AuthContext): Promise<Evidence> {
  requireFinancialAccess(user);
  switch (id) {
    case "diretor-comercial":
    case "cacador-clientes":
    case "investigador-comercial":
    case "diretor-executivo":
      return tasks(id, user);
    case "credenciamento":
      return qualification(user);
    case "negociador":
      return costs(user);
    case "recrutador":
      return providers(user);
    case "telefonista":
    case "auditor-asos":
    case "auditor-qualidade":
      return aso(id, user);
    case "investigador-fap":
      return fap(user);
    default:
      return result("Nenhuma fonte interna vinculada", "/agentes-ia", []);
  }
}
