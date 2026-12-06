import "server-only";
import { avpCalendarDay } from "@/lib/avp-periodic-status";
import { saoPauloDay } from "@/lib/executive-dashboard";
import { auth as googleAuth, sheets as googleSheets } from "googleapis/build/src/apis/sheets";
import { adminDb } from "@/lib/firebase-admin";
import { AVP_SOURCE } from "@/lib/avp-source-config";
import {
  AVP_PERIODIC_TABS,
  buildAvpPeriodicControl,
  readPeriodicCampaignRows,
} from "@/lib/avp-periodic-control";
import { attachPeriodicWorkSource } from "./avp-periodic-work-source";
import {
  columns,
  adaptLiveCampaign,
  adaptLiveAccreditation,
  type PeriodicSources,
} from "@/lib/avp-periodic-live";

export async function getAvpReaderEmail() {
  const auth = new googleAuth.GoogleAuth({
    scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"],
  });
  const credentials = await auth.getCredentials();
  return credentials.client_email || null;
}

async function readLiveTab(
  sheets: ReturnType<typeof googleSheets>,
  spreadsheetId: string,
  title: string,
  width: number,
  expectedSheetId?: number
) {
  const metadata = await sheets.spreadsheets.get(
    { spreadsheetId, fields: "sheets.properties" },
    { timeout: 20000 }
  );
  const sheet = metadata.data.sheets?.find((s) => s.properties?.title === title)?.properties;
  const grid = sheet?.gridProperties;
  const columnCount = grid?.columnCount || 0;
  if (
    (expectedSheetId !== undefined && sheet?.sheetId !== expectedSheetId) ||
    !grid?.rowCount ||
    grid.rowCount > (expectedSheetId === undefined ? 10000 : 10001) ||
    columnCount < width ||
    columnCount > 256
  )
    throw new Error("Aba da campanha ou do credenciamento não encontrada ou fora dos limites.");
  let last = "";
  for (let n = columnCount; n > 0; n = Math.floor((n - 1) / 26))
    last = String.fromCharCode(65 + ((n - 1) % 26)) + last;
  const result = await sheets.spreadsheets.values.get(
    {
      spreadsheetId,
      range: `'${title}'!A1:${last}${grid.rowCount}`,
      valueRenderOption: "FORMATTED_VALUE",
    },
    { timeout: 25000 }
  );
  return result.data.values || [];
}

export async function readAvpCampaignRows(spreadsheetId?: string) {
  const auth = new googleAuth.GoogleAuth({
    scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"],
  });
  const sheets = googleSheets({ version: "v4", auth });
  const values = spreadsheetId
    ? adaptLiveCampaign(await readLiveTab(sheets, spreadsheetId, "Controle", 32))
    : await readLiveTab(
        sheets,
        AVP_SOURCE.spreadsheetId,
        AVP_PERIODIC_TABS.campaign,
        31,
        2026102001
      );
  const rows = readPeriodicCampaignRows(values);
  if (
    !rows.length ||
    rows.some((row) => !row[0] || !row[3] || !row[1] || !/^[A-Z]{2}$/.test(row[2]))
  )
    throw new Error("Participantes da campanha incompletos.");
  return rows;
}

export async function readAvpPeriodicControl(sources?: PeriodicSources) {
  const auth = new googleAuth.GoogleAuth({
    scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"],
  });
  const sheets = googleSheets({ version: "v4", auth });
  const [metadata, providers] = await Promise.all([
    sheets.spreadsheets.get(
      { spreadsheetId: AVP_SOURCE.spreadsheetId, fields: "sheets.properties" },
      { timeout: 20000 }
    ),
    adminDb.collection("providers").limit(5001).get(),
  ]);
  const specs: Array<readonly [string, number, string, number]> = [
    ...(sources ? [] : [[AVP_PERIODIC_TABS.campaign, 2026102001, "AE", 31] as const]),
    [AVP_PERIODIC_TABS.providers, 2026102002, "L", 12],
    [AVP_PERIODIC_TABS.prices, 2026102003, "K", 11],
  ];
  const ranges = specs.map(([title, id, last, width]) => {
    const sheet = metadata.data.sheets?.find((s) => s.properties?.sheetId === id)?.properties;
    const grid = sheet?.gridProperties;
    if (
      sheet?.title !== title ||
      !grid?.rowCount ||
      grid.rowCount > 10001 ||
      (grid.columnCount || 0) < width
    )
      throw new Error("Confira as três abas privadas da campanha AVP.");
    return `'${title}'!A1:${last}${grid.rowCount}`;
  });
  const result = await sheets.spreadsheets.values.batchGet(
    { spreadsheetId: AVP_SOURCE.spreadsheetId, ranges, valueRenderOption: "FORMATTED_VALUE" },
    { timeout: 25000 }
  );
  if (providers.size > 5000) throw new Error("Cadastro de prestadores excede o limite de leitura.");
  const values = result.data.valueRanges;
  if (values?.length !== specs.length) throw new Error("Fontes AVP incompletas.");
  const checkedAt = new Date().toISOString();
  const live = sources
    ? await Promise.all([
        readLiveTab(sheets, sources.campaignSpreadsheetId, "Controle", 32),
        readLiveTab(sheets, sources.accreditationSpreadsheetId, "NAI Credenciamento", 24),
      ])
    : null;
  const accreditation = live ? adaptLiveAccreditation(live[1], checkedAt) : null;
  const offset = sources ? 0 : 1;
  const campaign = live ? adaptLiveCampaign(live[0]) : values[0].values || [];
  const control = buildAvpPeriodicControl(
    campaign,
    [...(values[offset].values || []), ...(accreditation?.providers.slice(1) || [])],
    [...(values[offset + 1].values || []), ...(accreditation?.prices.slice(1) || [])],
    providers.docs.map((d) => {
      const p = d.data();
      return {
        name: typeof p.name === "string" ? p.name : "",
        type: typeof p.type === "string" && p.isDeleted !== true ? p.type : "",
        phone: typeof p.phone === "string" ? p.phone : "",
        email: typeof p.email === "string" ? p.email : "",
        address: typeof p.address === "string" ? p.address : "",
        cnpj: typeof p.cnpj === "string" ? p.cnpj : "",
        city: typeof p.city === "string" ? p.city : "",
        state: typeof p.state === "string" ? p.state : "",
        active: p.active === true && p.isDeleted !== true,
      };
    }),
    checkedAt
  );
  control.people = attachPeriodicWorkSource(control.people, campaign);
  return sources && accreditation
    ? {
        ...control,
        mapClinics: accreditation.clinics,
        sources: {
          campaignUrl: `https://docs.google.com/spreadsheets/d/${sources.campaignSpreadsheetId}/edit`,
          accreditationUrl: `https://docs.google.com/spreadsheets/d/${sources.accreditationSpreadsheetId}/edit`,
        },
      }
    : control;
}

const admissionHeaders = [
  "Colaborador",
  "Unidade informada pelo RH",
  "Admissão prevista pelo RH",
  "Responsável operacional",
  "Próxima ação",
  "Etapa apurada",
  "Comparecimento confirmado",
  "ASO assinado em",
  "Disponibilizado ao RH em",
  "Protocolo de disponibilização",
  "Recebimento pelo RH em",
  "Comprovante de recebimento",
] as const;

type AdmissionMilestones = {
  attended: string;
  signed: string;
  available: string;
  publicationRef: boolean;
  received: string;
  receiptRef: boolean;
};

function checkedAdmissionStage(stage: string, milestones: AdmissionMilestones, today: string) {
  const { attended, signed, available, publicationRef, received, receiptRef } = milestones;
  if (stage.startsWith("Conferir ")) return stage;
  const [attendance, signature, publication, receipt] = [attended, signed, available, received].map(
    avpCalendarDay
  );
  if (
    received &&
    (!receipt || receipt > today || !receiptRef || !publication || receipt < publication)
  )
    return "Conferir recebimento";
  if (
    available &&
    (!publication ||
      publication > today ||
      !publicationRef ||
      !signature ||
      publication < signature)
  )
    return "Conferir disponibilização";
  if (
    (attended && (!attendance || attendance > today)) ||
    (signed && (!signature || signature > today || (attendance && signature < attendance)))
  )
    return "Conferir datas";
  if (stage === "Recebimento confirmado" && (!receipt || !publication))
    return "Conferir recebimento";
  if (stage === "ASO assinado" && !signature) return "Conferir datas";
  if (stage === "Realizado · aguardar ASO" && !attendance) return "Conferir datas";
  return stage;
}

export async function readAvpAdmissions(spreadsheetId: string) {
  const auth = new googleAuth.GoogleAuth({
    scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"],
  });
  const sheets = googleSheets({ version: "v4", auth });
  const tabId = 2026120501;
  const rows = await readLiveTab(
    sheets,
    spreadsheetId,
    "Admissionais RH",
    admissionHeaders.length,
    tabId
  );
  const indexes = columns(rows[0] || [], admissionHeaders);
  const today = saoPauloDay();
  const records = rows.slice(1).flatMap((row) => {
    const [
      name,
      unit,
      admission,
      owner,
      next,
      sheetStage,
      attended,
      signed,
      available,
      protocol,
      received,
      proof,
    ] = indexes.map((index) => String(row[index] ?? "").trim());
    if (!name) return [];
    const milestones = {
      attended,
      signed,
      available,
      publicationRef: !!protocol,
      received,
      receiptRef: !!proof,
    };
    return [
      {
        name,
        unit,
        admission,
        owner,
        next,
        ...milestones,
        stage: checkedAdmissionStage(sheetStage, milestones, today),
      },
    ];
  });
  const summary = {
    pendingSignature: records.filter((row) => row.stage === "Realizado · aguardar ASO").length,
    pendingPortal: records.filter((row) => row.stage === "ASO assinado").length,
    received: records.filter((row) => row.stage === "Recebimento confirmado").length,
  };
  return {
    records,
    summary,
    url: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit#gid=${tabId}`,
    indicatorsUrl: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit#gid=2026120502`,
  };
}
