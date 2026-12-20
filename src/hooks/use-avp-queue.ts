"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  avpQueueEditFields,
  GRUPO_AVP_ASO_LIST,
  type GrupoAvpAso,
} from "@/lib/grupo-avp-asos-data";
import { useUser } from "@/firebase";
import { AVP_SOURCE } from "@/lib/avp-source-config";
import type { AvpCampaignCount } from "@/lib/avp-queue-exam-counts";
import type { AvpQueueReview, AvpResolution } from "@/lib/avp-queue-review";
import { avpElapsedDays } from "@/lib/avp-costs";

const stringFields: (keyof GrupoAvpAso)[] = [
  "id",
  "numero",
  "urgencia",
  "urgenciaRaw",
  "dataPedido",
  "dataPedidoIso",
  "cidadeRaw",
  "cidade",
  "uf",
  "colaborador",
  "tipoExame",
  "telefoneGestor",
  "oQueFazer",
  "status",
  "responsavel",
  "dataAgendada",
  "dataAgendadaIso",
  "tipoSolicitacao",
  "nomeClinica",
  "telefoneClinica",
  "emailClinica",
  "valorAso",
  "cnpjClinica",
  "chavePix",
  "pixRealizado",
  "enderecoClinica",
];

function readQueue(userId: string | null, scope: string): GrupoAvpAso[] {
  if (!userId) return GRUPO_AVP_ASO_LIST;
  try {
    const parsed: unknown = JSON.parse(
      localStorage.getItem("nai_grupo_avp_asos_cache:" + userId) || "[]"
    );
    if (
      parsed &&
      typeof parsed === "object" &&
      "scope" in parsed &&
      parsed.scope === scope &&
      "items" in parsed &&
      Array.isArray(parsed.items) &&
      parsed.items.length <= 10_000 &&
      parsed.items.every(
        (item) =>
          item &&
          stringFields.every((field) => typeof item[field] === "string") &&
          typeof item.diasParado === "number" &&
          Number.isFinite(item.diasParado)
      )
    )
      return parsed.items;
  } catch {
    /* A damaged local cache must not prevent a new import. */
  }
  try {
    localStorage.removeItem("nai_grupo_avp_asos_cache:" + userId);
  } catch {
    /* Legacy or mismatched data remains unavailable even if removal is blocked. */
  }
  return GRUPO_AVP_ASO_LIST;
}

export function useAvpQueue(userId: string | null) {
  const { user, role, companyId, tenantId, servedCompanies, isUserLoading, userError } = useUser();
  const scope = JSON.stringify([
    userId,
    role,
    companyId,
    tenantId,
    [...new Set(servedCompanies || [])].sort(),
    Boolean(isUserLoading),
    Boolean(userError),
  ]);
  const ready = !!userId && user?.uid === userId && !isUserLoading && !userError;
  const [queue, setQueue] = useState<{
    owner: string | null;
    items: GrupoAvpAso[];
    review?: AvpQueueReview;
    campaignCount?: AvpCampaignCount | null;
  }>({
    owner: null,
    items: GRUPO_AVP_ASO_LIST,
  });
  const identity = useRef<string | null>(scope);
  const cacheContext = useRef({ userId, scope });
  const current = useRef(queue);
  const identityEpoch = useRef(0);
  const revision = useRef("");
  const pendingWrites = useRef(0);
  const writeChain = useRef<Promise<unknown>>(Promise.resolve());
  const refreshGeneration = useRef(0);
  const [syncState, setSyncState] = useState({
    status: "IDLE",
    checkedAt: null as string | null,
    error: null as string | null,
    conflicts: 0,
    orphanedOverrides: 0,
    saving: false,
  });
  const [clock, setClock] = useState(() => new Date());

  useLayoutEffect(() => {
    if (identity.current !== scope) identityEpoch.current++;
    identity.current = scope;
    current.current = queue;
  }, [scope, queue]);
  useLayoutEffect(
    () => () => {
      identity.current = null;
      identityEpoch.current++;
    },
    []
  );

  useEffect(() => {
    const changedAccess =
      cacheContext.current.userId === userId && cacheContext.current.scope !== scope;
    cacheContext.current = { userId, scope };
    if (changedAccess && userId) {
      try {
        localStorage.removeItem("nai_grupo_avp_asos_cache:" + userId);
      } catch {
        /* The in-memory view is still cleared when access changes. */
      }
    }
    revision.current = "";
    pendingWrites.current = 0;
    writeChain.current = Promise.resolve();
    setSyncState({
      status: "IDLE",
      checkedAt: null,
      error: null,
      conflicts: 0,
      orphanedOverrides: 0,
      saving: false,
    });
    setQueue({ owner: scope, items: ready && !changedAccess ? readQueue(userId, scope) : [] });
  }, [userId, scope, ready]);

  const refresh = useCallback(
    async (force = false) => {
      if (
        !userId ||
        !ready ||
        identity.current !== scope ||
        user?.uid !== userId ||
        typeof user.getIdToken !== "function" ||
        pendingWrites.current
      )
        return;
      const generation = ++refreshGeneration.current;
      const epoch = identityEpoch.current;
      try {
        const token = await user.getIdToken();
        if (
          identity.current !== scope ||
          epoch !== identityEpoch.current ||
          generation !== refreshGeneration.current ||
          pendingWrites.current
        )
          return;
        const response = await fetch(
          "/api/clients/grupo-avp/queue?campaign=1" + (force ? "&force=1" : ""),
          {
            headers: { Authorization: `Bearer ${token}` },
            cache: "no-store",
            signal: AbortSignal.timeout(60000),
          }
        );
        const result = await response.json();
        if (
          identity.current !== scope ||
          epoch !== identityEpoch.current ||
          generation !== refreshGeneration.current ||
          pendingWrites.current
        )
          return;
        if (response.status === 401 || response.status === 403) {
          revision.current = "";
          setSyncState((old) => ({ ...old, checkedAt: null }));
          const empty = { owner: scope, items: [] as GrupoAvpAso[] };
          current.current = empty;
          setQueue(empty);
          try {
            localStorage.removeItem("nai_grupo_avp_asos_cache:" + userId);
          } catch {
            /* Access revoked. */
          }
        }
        if (!response.ok)
          throw new Error(result.error || "A fonte compartilhada está indisponível.");
        setSyncState({
          status: result.status,
          checkedAt: result.checkedAt,
          error: result.error || null,
          conflicts: result.conflicts?.length || 0,
          orphanedOverrides: result.orphanedOverrides || 0,
          saving: false,
        });
        if (result.revision && Array.isArray(result.items)) {
          revision.current = result.revision;
          const next = {
            owner: scope,
            items: result.items as GrupoAvpAso[],
            campaignCount: result.campaignCount ?? null,
            review: result.review,
          };
          current.current = next;
          setQueue(next);
          try {
            localStorage.setItem(
              "nai_grupo_avp_asos_cache:" + userId,
              JSON.stringify({ scope, items: next.items })
            );
          } catch {
            /* Server data remains authoritative. */
          }
        }
      } catch (error) {
        if (
          identity.current === scope &&
          epoch === identityEpoch.current &&
          generation === refreshGeneration.current
        )
          setSyncState((old) => ({
            ...old,
            status: "ERROR",
            error: error instanceof Error ? error.message : "Não foi possível atualizar a fila.",
          }));
      }
    },
    [userId, user, scope, ready]
  );

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      setClock(new Date());
      if (document.visibilityState !== "hidden") void refresh();
    }, AVP_SOURCE.intervalSeconds * 1000);
    const visible = () => {
      if (document.visibilityState !== "hidden") void refresh();
    };
    document.addEventListener("visibilitychange", visible);
    return () => {
      clearInterval(timer);
      refreshGeneration.current++;
      document.removeEventListener("visibilitychange", visible);
    };
  }, [refresh]);

  const resolveConflict = useCallback(
    async (expected: string, resolution: AvpResolution) => {
      if (
        !ready ||
        !userId ||
        user?.uid !== userId ||
        identity.current !== scope ||
        pendingWrites.current ||
        !expected ||
        expected !== revision.current ||
        current.current.review?.revision !== expected ||
        syncState.status !== "CONNECTED"
      )
        return;
      const epoch = identityEpoch.current;
      const active = () => identity.current === scope && epoch === identityEpoch.current;
      pendingWrites.current++;
      refreshGeneration.current++;
      setSyncState((old) => ({ ...old, saving: true, error: null }));
      let failed: string | null = null;
      try {
        const token = await user.getIdToken();
        if (!active()) return;
        const response = await fetch("/api/clients/grupo-avp/queue", {
          method: "PATCH",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ revision: expected, resolution }),
          signal: AbortSignal.timeout(75000),
        });
        if (!active()) return;
        if (response.status === 401 || response.status === 403) {
          revision.current = "";
          const empty = { owner: scope, items: [] };
          current.current = empty;
          setQueue(empty);
          try {
            localStorage.removeItem("nai_grupo_avp_asos_cache:" + userId);
          } catch {
            /* The in-memory data was cleared. */
          }
        }
        const data = await response.json();
        if (!response.ok || !data.success || !data.revision)
          throw new Error(data.error || "Não foi possível confirmar a decisão.");
      } catch (error) {
        failed =
          error instanceof Error ? error.message : "Atualize a fila para conferir a decisão.";
      } finally {
        if (active()) {
          // Never preview the chosen value optimistically. Read the committed version.
          const next = { ...current.current, review: undefined };
          current.current = next;
          setQueue(next);
          pendingWrites.current--;
          setSyncState((old) => ({ ...old, saving: false }));
          await refresh();
          if (active() && failed) setSyncState((old) => ({ ...old, error: failed }));
        }
      }
    },
    [ready, userId, user, scope, syncState.status, refresh]
  );

  const updateAsos = useCallback(
    (update: GrupoAvpAso[] | ((items: GrupoAvpAso[]) => GrupoAvpAso[])) => {
      if (!userId || !ready || identity.current !== scope) return false;
      if (pendingWrites.current) {
        setSyncState((old) => ({
          ...old,
          error: "Aguarde a confirmação da alteração anterior antes de editar novamente.",
        }));
        return false;
      }
      const epoch = identityEpoch.current;
      const campaignCount =
        current.current.owner === scope && revision.current ? current.current.campaignCount : null;
      const existing = current.current.owner === scope ? current.current.items : [];
      const items = typeof update === "function" ? update(existing) : update;
      if (revision.current && user?.uid === userId) {
        const source = new Map(existing.map((item) => [item.id, item]));
        const identities = [
          "numero",
          "colaborador",
          "cidade",
          "uf",
          "cidadeRaw",
          "dataPedido",
          "tipoExame",
        ] as const;
        if (
          items.length !== existing.length ||
          new Set(items.map((item) => item.id)).size !== existing.length ||
          items.some(
            (item) =>
              !source.has(item.id) ||
              identities.some((field) => item[field] !== source.get(item.id)?.[field])
          )
        ) {
          setSyncState((old) => ({
            ...old,
            error:
              "A fila conectada segue a planilha original. Para adicionar ou remover solicitações, edite a fonte Google.",
          }));
          return false;
        }
        const changes = items
          .map((item) => ({
            id: item.id,
            fields: avpQueueEditFields(source.get(item.id)!, item),
          }))
          .filter((item) => Object.keys(item.fields).length);
        const disputes = current.current.review?.disputes;
        if (
          disputes?.length &&
          changes.some((change) =>
            disputes.some(
              (item) => item.id === change.id && Object.hasOwn(change.fields, item.field)
            )
          )
        ) {
          setSyncState((old) => ({
            ...old,
            error:
              "Há um campo em conflito. Abra “Conferir planilha e fila do NAI” e escolha qual valor manter antes de editar.",
          }));
          return false;
        }
        if (changes.length > 100) {
          setSyncState((old) => ({
            ...old,
            error: "Atualize até 100 solicitações de cada vez. Nenhuma alteração foi enviada.",
          }));
          return false;
        }
        if (changes.length) {
          refreshGeneration.current++;
          pendingWrites.current++;
          setSyncState((old) => ({ ...old, saving: true, error: null }));
          writeChain.current = writeChain.current.then(async () => {
            try {
              if (identity.current !== scope || epoch !== identityEpoch.current) return;
              const token = await user.getIdToken();
              if (identity.current !== scope || epoch !== identityEpoch.current) return;
              const response = await fetch("/api/clients/grupo-avp/queue", {
                method: "PATCH",
                headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
                body: JSON.stringify({ revision: revision.current, changes }),
                signal: AbortSignal.timeout(30000),
              });
              const result = await response.json();
              if (identity.current !== scope || epoch !== identityEpoch.current) return;
              if (!response.ok)
                throw new Error(result.error || "Não foi possível salvar na fila compartilhada.");
              revision.current = result.revision;
            } catch (error) {
              if (identity.current === scope && epoch === identityEpoch.current) {
                const rollback = { owner: scope, items: existing, campaignCount };
                current.current = rollback;
                setQueue(rollback);
                try {
                  localStorage.setItem(
                    "nai_grupo_avp_asos_cache:" + userId,
                    JSON.stringify({ scope, items: existing })
                  );
                } catch {
                  /* Server error remains visible. */
                }
                setSyncState((old) => ({
                  ...old,
                  error: error instanceof Error ? error.message : "Não foi possível salvar.",
                }));
              }
            } finally {
              if (identity.current === scope && epoch === identityEpoch.current) {
                pendingWrites.current--;
                setSyncState((old) => ({ ...old, saving: pendingWrites.current > 0 }));
              }
            }
          });
        }
      }
      const next = { owner: scope, items, campaignCount };
      current.current = next;
      setQueue(next);
      try {
        localStorage.setItem(
          "nai_grupo_avp_asos_cache:" + userId,
          JSON.stringify({ scope, items })
        );
        return true;
      } catch {
        return !!revision.current;
      }
    },
    [userId, user, scope, ready]
  );

  const items = ready && queue.owner === scope ? queue.items : GRUPO_AVP_ASO_LIST;
  const visibleItems = useMemo(
    () => items.map((item) => ({ ...item, diasParado: avpElapsedDays(item, clock) })),
    [items, clock]
  );
  return {
    campaignCount: ready && queue.owner === scope ? (queue.campaignCount ?? null) : null,
    review: ready && queue.owner === scope ? queue.review : undefined,
    resolveConflict,
    asosList: visibleItems,
    updateAsos,
    syncState,
    refresh,
    source: AVP_SOURCE,
  };
}
