import "server-only";
import { auth as googleAuth, sheets as googleSheets } from "googleapis/build/src/apis/sheets";
import { createHash, randomUUID } from "node:crypto";
import { adminDb } from "@/lib/firebase-admin";
import { reviewAvpQueue, type AvpQueueDispute, type AvpResolution } from "@/lib/avp-queue-review";
import { AVP_SOURCE } from "@/lib/avp-source-config";
import {
  avpSourceRowId,
  parseAvpSourceValues,
  preserveAvpSourceIds,
} from "@/lib/avp-source-parser";
import type { GrupoAvpAso } from "@/lib/grupo-avp-asos-data";
import { normalizeCnpj } from "@/lib/cnpj";
import {
  avpRequestIdentity,
  avpCanonicalRequestIdentity,
  normalizeAvpText,
  avpCalendarDay,
  AVP_STATUSES,
  AVP_EDITABLE_FIELDS,
} from "@/lib/grupo-avp-asos-data";

const metaRef = () => adminDb.collection("integrations").doc("grupo-avp");
const editable = new Set<string>(AVP_EDITABLE_FIELDS);
type EditFields = Record<string, string>;
type Override = {
  fields: EditFields;
  baseFields: EditFields;
  clinicsByField?: EditFields;
  updatedBy: string;
  updatedAt: string;
};

function sourceClinic(row: GrupoAvpAso) {
  return JSON.stringify([
    normalizeCnpj(row.cnpjClinica || ""),
    normalizeAvpText(row.nomeClinica || ""),
  ]);
}

function conflictReason(row: GrupoAvpAso, change: Override, field: string, duplicate: boolean) {
  if (row.sourceIdentityAmbiguous || duplicate) return "identity";
  const clinic = change.clinicsByField?.[field];
  if (clinic !== undefined && clinic !== sourceClinic(row)) return "clinic";
  const current = String(row[field as keyof GrupoAvpAso] ?? "");
  if (current !== change.baseFields[field] && current !== change.fields[field]) return "value";
}

function reviewValue(field: string, value: string) {
  if (field === "chavePix" && value) return value.length > 4 ? "••••" + value.slice(-4) : "••••";
  return value;
}

export function applyAvpOverrides(
  rows: GrupoAvpAso[],
  overrides: Map<string, Override>,
  disputes?: AvpQueueDispute[]
) {
  const conflicts: Array<{ id: string; field: string }> = [];
  const seen = new Set<string>();
  const ambiguous = new Set<string>();
  for (const row of rows) {
    const identity = avpCanonicalRequestIdentity(row);
    if (seen.has(identity)) ambiguous.add(identity);
    seen.add(identity);
  }
  const items = rows.map((row) => {
    const override = overrides.get(row.id);
    // As primeiras versões podem ter apenas o texto ou apenas a data ISO.
    const result = {
      ...row,
      dataAgendadaIso: avpCalendarDay(row.dataAgendada || row.dataAgendadaIso || ""),
      dataPedidoIso: avpCalendarDay(row.dataPedido || row.dataPedidoIso || ""),
    };
    if (!override) return result;
    for (const [field, value] of Object.entries(override.fields || {})) {
      if (!editable.has(field)) continue;
      const reason = conflictReason(
        row,
        override,
        field,
        ambiguous.has(avpCanonicalRequestIdentity(row))
      );
      if (reason) {
        conflicts.push({ id: row.id, field });
        if (disputes && row.sourceRow && row.sourceRow >= 2) {
          const source = String(row[field as keyof GrupoAvpAso] ?? "");
          disputes.push({
            id: row.id,
            field,
            line: row.sourceRow,
            reason,
            source: reviewValue(field, source),
            local: reason === "identity" ? "" : reviewValue(field, value),
          });
        }
        continue;
      }
      (result as unknown as Record<string, unknown>)[field] = value;
      if (field === "dataAgendada") result.dataAgendadaIso = avpCalendarDay(value);
    }
    return result;
  });
  const ids = new Set(rows.map((row) => row.id));
  const orphanedOverrides = [...overrides].filter(
    ([id, change]) => !ids.has(id) && Object.keys(change.fields || {}).length > 0
  ).length;
  return { items, conflicts, orphanedOverrides };
}

/** ADC utiliza a identidade do App Hosting; a planilha continua privada. */
export async function readPrivateAvpSheet() {
  const auth = new googleAuth.GoogleAuth({
    scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"],
  });
  const sheets = googleSheets({ version: "v4", auth });
  const metadata = await sheets.spreadsheets.get(
    { spreadsheetId: AVP_SOURCE.spreadsheetId, fields: "sheets.properties" },
    { timeout: 20000 }
  );
  const sheet = metadata.data.sheets?.find(
    (item) => item.properties?.sheetId === AVP_SOURCE.sheetId
  )?.properties;
  if (!sheet || sheet.title !== AVP_SOURCE.sheetTitle)
    throw new Error("A aba configurada da fila AVP não foi encontrada. Confira a fonte.");
  const grid = sheet.gridProperties;
  if (!grid?.rowCount || grid.rowCount > 10001 || (grid.columnCount || 0) < 22)
    throw new Error(
      "A estrutura da planilha excede o limite ou não contém os 22 campos esperados."
    );
  const title = AVP_SOURCE.sheetTitle.replace(/'/g, "''");
  const result = await sheets.spreadsheets.values.get(
    {
      spreadsheetId: AVP_SOURCE.spreadsheetId,
      range: `'${title}'!A1:V${grid.rowCount}`,
      valueRenderOption: "FORMATTED_VALUE",
    },
    { timeout: 20000 }
  );
  return parseAvpSourceValues(result.data.values || []);
}

export async function syncAvpSource(
  force: boolean | "financial-review" = false,
  actor = "scheduler"
) {
  const ref = metaRef();
  const lease = randomUUID();
  const now = Date.now();
  const acquired = await adminDb.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.data() || {};
    if (
      Number(data.leaseUntil) > now ||
      (force !== "financial-review" &&
        now - Number(data.lastAttemptMs || 0) < (force ? 30000 : AVP_SOURCE.intervalSeconds * 1000))
    )
      return false;
    tx.set(ref, { lease, leaseUntil: now + 120000, lastAttemptMs: now }, { merge: true });
    return true;
  });
  if (!acquired) return { started: false };
  try {
    const { rows: parsedRows, warnings } = await readPrivateAvpSheet();
    const previous = (await ref.get()).data() || {};
    const previousRows = previous.sourceVersion
      ? (
          await ref.collection("versions").doc(previous.sourceVersion).collection("rows").get()
        ).docs.map((doc) => doc.data() as GrupoAvpAso)
      : [];
    const rows = preserveAvpSourceIds(parsedRows, previousRows);
    const digest = createHash("sha256").update(JSON.stringify(rows)).digest("hex");
    const version = ref.collection("versions").doc(digest);
    const storedCount =
      previous.sourceVersion === digest
        ? (await version.collection("rows").count().get()).data().count
        : 0;
    if (storedCount > rows.length)
      throw new Error("A versão armazenada contém linhas inesperadas.");
    if (storedCount < rows.length) {
      for (let offset = 0; offset < rows.length; offset += 400) {
        const batch = adminDb.batch();
        for (const row of rows.slice(offset, offset + 400))
          batch.set(version.collection("rows").doc(row.id), row);
        await batch.commit();
      }
      await version.set({ createdAt: new Date().toISOString(), rowCount: rows.length });
    }
    await adminDb.runTransaction(async (tx) => {
      const current = await tx.get(ref);
      if (current.data()?.lease !== lease)
        throw new Error(
          "Outra sincronização assumiu a execução. A versão anterior foi preservada."
        );
      tx.set(
        ref,
        {
          sourceVersion: digest,
          checkedAt: new Date().toISOString(),
          rowCount: rows.length,
          warnings: warnings.slice(0, 200),
          status: "CONNECTED",
          lastError: null,
          lease: null,
          leaseUntil: 0,
        },
        { merge: true }
      );
      tx.set(ref.collection("audit").doc(randomUUID()), {
        action: "SOURCE_SYNC",
        actor,
        sourceVersion: digest,
        rowCount: rows.length,
        createdAt: new Date().toISOString(),
      });
    });
    return { started: true, rowCount: rows.length };
  } catch (error) {
    const code = (error as { code?: number }).code;
    const message =
      code === 403 || code === 404
        ? "A identidade do NAI não tem permissão de leitura na planilha ou a API Google Sheets não está habilitada."
        : "Não foi possível atualizar a fonte Google. A última fila válida foi preservada.";
    await adminDb.runTransaction(async (tx) => {
      const current = await tx.get(ref);
      if (current.data()?.lease === lease)
        tx.set(
          ref,
          { status: "ERROR", lastError: message, lease: null, leaseUntil: 0 },
          { merge: true }
        );
    });
    return { started: true, error: message };
  }
}

export async function getAvpSnapshot(includeReview = false) {
  const ref = metaRef();
  return adminDb.runTransaction(
    async (tx) => {
      const data = (await tx.get(ref)).data() || {};
      const refreshInProgress = Boolean(data.lease && Number(data.leaseUntil) > Date.now());
      if (!data.sourceVersion)
        return {
          items: [] as GrupoAvpAso[],
          review: undefined,
          conflicts: [],
          orphanedOverrides: 0,
          revision: "",
          refreshInProgress,
          source: AVP_SOURCE,
          checkedAt: null,
          status: data.status || "CONFIGURATION_REQUIRED",
          error: data.lastError || "A primeira leitura da planilha ainda não foi concluída.",
          warnings: [],
        };
      const [rows, overrideDocs] = await Promise.all([
        tx.get(ref.collection("versions").doc(data.sourceVersion).collection("rows")),
        tx.get(ref.collection("overrides")),
      ]);
      if (data.rowCount !== undefined && rows.docs.length !== data.rowCount)
        throw new Error(
          "A versão da fila AVP está incompleta. Atualize a origem antes de continuar."
        );
      const items = rows.docs
        .map((doc) => doc.data() as GrupoAvpAso)
        .sort((a, b) => (a.sourceRow || 0) - (b.sourceRow || 0));
      const overrides = new Map(overrideDocs.docs.map((doc) => [doc.id, doc.data() as Override]));
      const disputes: AvpQueueDispute[] = [];
      const applied = applyAvpOverrides(items, overrides, includeReview ? disputes : undefined);
      const revision = `${data.sourceVersion}:${data.manualRevision || "0"}`;
      return {
        ...applied,
        review: includeReview
          ? { ...reviewAvpQueue(items, applied.items, applied.conflicts), disputes, revision }
          : undefined,
        refreshInProgress,
        revision,
        source: AVP_SOURCE,
        checkedAt: data.checkedAt,
        status: data.status,
        error: data.lastError,
        warnings: data.warnings || [],
      };
    },
    { readOnly: true }
  );
}

export async function patchAvpQueue(
  revision: string,
  changes: Array<{ id: string; fields: EditFields }>,
  actor: string
) {
  if (!revision || !Array.isArray(changes) || changes.length < 1 || changes.length > 100)
    throw new Error("Envie de 1 a 100 alterações com a versão da fila.");
  if (new Set(changes.map((change) => change?.id)).size !== changes.length)
    throw new Error("Cada solicitação deve aparecer uma única vez por atualização.");
  for (const change of changes) {
    if (
      !change ||
      !/^avp_[a-f0-9]{32}$/.test(change.id) ||
      !change.fields ||
      typeof change.fields !== "object" ||
      Array.isArray(change.fields) ||
      !Object.keys(change.fields).length ||
      Object.entries(change.fields).some(
        ([k, v]) => !editable.has(k) || typeof v !== "string" || v.length > 5000
      )
    )
      throw new Error("Alteração de fila inválida.");
    if (
      change.fields.status !== undefined &&
      !AVP_STATUSES.includes(change.fields.status as GrupoAvpAso["status"])
    )
      throw new Error("Status inválido.");
    if (
      change.fields.urgencia !== undefined &&
      !["URGENTE", "NORMAL", "E-MAIL"].includes(change.fields.urgencia)
    )
      throw new Error("Urgência inválida.");
  }
  const ref = metaRef();
  return adminDb.runTransaction(async (tx) => {
    const meta = await tx.get(ref);
    const data = meta.data() || {};
    if (revision !== `${data.sourceVersion}:${data.manualRevision || "0"}`)
      throw new Error("CONFLICT");
    const rowRefs = changes.map((c) =>
      ref.collection("versions").doc(data.sourceVersion).collection("rows").doc(c.id)
    );
    const overrideRefs = changes.map((c) => ref.collection("overrides").doc(c.id));
    const snapshots = await tx.getAll(...rowRefs, ...overrideRefs);
    // Occurrence 1 exists exactly when the source identity is duplicated.
    // This also works for rows stored before duplicate checks were introduced.
    const rowsCollection = ref.collection("versions").doc(data.sourceVersion).collection("rows");
    const peerIds = new Set<string>();
    for (const snap of snapshots.slice(0, changes.length)) {
      if (!snap.exists) throw new Error("Solicitação não encontrada na versão atual.");
      if (snap.data()?.sourceIdentityAmbiguous === true) throw new Error("AMBIGUOUS_IDENTITY");
      peerIds.add(avpSourceRowId(avpRequestIdentity(snap.data() as GrupoAvpAso), 1));
    }
    const peers = await tx.getAll(...[...peerIds].map((id) => rowsCollection.doc(id)));
    if (peers.some((snap) => snap.exists)) throw new Error("AMBIGUOUS_IDENTITY");
    for (let i = 0; i < changes.length; i++) {
      const source = snapshots[i].data() as Record<string, unknown>;
      const previous = snapshots[i + changes.length].data() as Override | undefined;
      const fields = { ...previous?.fields, ...changes[i].fields };
      const baseFields = { ...previous?.baseFields };
      const clinicsByField = { ...previous?.clinicsByField };
      for (const field of Object.keys(changes[i].fields)) {
        if (
          previous &&
          Object.hasOwn(previous.fields, field) &&
          conflictReason(snapshots[i].data() as GrupoAvpAso, previous, field, false)
        )
          throw new Error("REVIEW_REQUIRED");
        baseFields[field] = String(source[field] ?? "");
        clinicsByField[field] = sourceClinic(snapshots[i].data() as GrupoAvpAso);
      }
      tx.set(overrideRefs[i], {
        fields,
        baseFields,
        clinicsByField,
        updatedBy: actor,
        updatedAt: new Date().toISOString(),
      });
    }
    const manualRevision = randomUUID();
    tx.set(ref, { manualRevision }, { merge: true });
    tx.set(ref.collection("audit").doc(randomUUID()), {
      action: "QUEUE_EDIT",
      actor,
      changes: changes.map((c) => ({ id: c.id, fields: Object.keys(c.fields) })),
      createdAt: new Date().toISOString(),
    });
    return `${data.sourceVersion}:${manualRevision}`;
  });
}

// One reviewed field per transaction. All values come from this revision of
// the private source and overlay. A regular edit cannot resolve a dispute.
export async function resolveAvpConflict(
  revision: string,
  resolution: AvpResolution,
  actor: string
) {
  const { id, field, choice } = resolution;
  if (
    !actor ||
    !revision ||
    !/^avp_[a-f0-9]{32}$/.test(id) ||
    !editable.has(field) ||
    (choice !== "source" && choice !== "local")
  )
    throw new Error("INVALID_RESOLUTION");
  const ref = metaRef();
  return adminDb.runTransaction(async (tx) => {
    const data = (await tx.get(ref)).data() || {};
    if (
      !data.sourceVersion ||
      data.status !== "CONNECTED" ||
      Number(data.leaseUntil) > Date.now() ||
      revision !== `${data.sourceVersion}:${data.manualRevision || "0"}`
    )
      throw new Error("CONFLICT");
    const overrideRef = ref.collection("overrides").doc(id);
    const previous = (await tx.get(overrideRef)).data() as Override | undefined;
    if (!previous || !Object.hasOwn(previous.fields, field)) throw new Error("CONFLICT");
    // Legacy snapshots may have duplicate identities with different date formats.
    const docs = await tx.get(
      ref.collection("versions").doc(data.sourceVersion).collection("rows")
    );
    if (data.rowCount !== undefined && docs.docs.length !== data.rowCount)
      throw new Error("CONFLICT");
    const row = docs.docs.find((d) => d.id === id)?.data() as GrupoAvpAso | undefined;
    if (!row || row.id !== id) throw new Error("CONFLICT");
    const identity = avpCanonicalRequestIdentity(row);
    const duplicate = docs.docs.some(
      (d) => d.id !== id && avpCanonicalRequestIdentity(d.data() as GrupoAvpAso) === identity
    );
    const reason = conflictReason(row, previous, field, duplicate);
    if (!reason) throw new Error("CONFLICT");
    if (reason === "identity") throw new Error("AMBIGUOUS_IDENTITY");
    if (reason === "clinic" && choice === "local") throw new Error("CLINIC_CHANGED");
    const fields = { ...previous.fields },
      baseFields = { ...previous.baseFields },
      clinicsByField = { ...previous.clinicsByField };
    if (choice === "source") {
      delete fields[field];
      delete baseFields[field];
      delete clinicsByField[field];
    } else {
      const local = fields[field];
      if (
        typeof local !== "string" ||
        local.length > 5000 ||
        (field === "status" && !AVP_STATUSES.includes(local as GrupoAvpAso["status"])) ||
        (field === "urgencia" && !["URGENTE", "NORMAL", "E-MAIL"].includes(local))
      )
        throw new Error("INVALID_RESOLUTION");
      baseFields[field] = String(row[field as keyof GrupoAvpAso] ?? "");
      clinicsByField[field] = sourceClinic(row);
    }
    const manualRevision = randomUUID();
    const now = new Date().toISOString();
    tx.set(overrideRef, {
      ...previous,
      fields,
      baseFields,
      clinicsByField,
      updatedBy: actor,
      updatedAt: now,
    });
    tx.set(ref, { manualRevision }, { merge: true });
    tx.set(ref.collection("audit").doc(randomUUID()), {
      action: "QUEUE_CONFLICT_RESOLVED",
      actor,
      id,
      field,
      choice,
      reason,
      revision,
      manualRevision,
      createdAt: now,
    });
    return `${data.sourceVersion}:${manualRevision}`;
  });
}
