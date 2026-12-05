"use client";

import { useEffect, useState } from "react";
import { useUser } from "@/firebase";
import { Button } from "@/components/ui/button";
import type { readAvpAdmissions } from "@/services/avp-periodic-control";

type Admissions = Awaited<ReturnType<typeof readAvpAdmissions>>;

export function AvpAdmissionsPanel() {
  const { user } = useUser();
  const [data, setData] = useState<{ uid: string; queue: Admissions } | null>(null);
  const [message, setMessage] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [search, setSearch] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    if (!user) return;
    const session = user;
    async function load() {
      try {
        const token = await session.getIdToken();
        const response = await fetch("/api/clients/grupo-avp/admissions", {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
          cache: "no-store",
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Falha na consulta.");
        if (!controller.signal.aborted) setData({ uid: session.uid, queue: result });
      } catch (error) {
        if (!controller.signal.aborted) {
          setData(null);
          setMessage(error instanceof Error ? error.message : "Falha na consulta.");
        }
      }
    }
    void load();
    return () => controller.abort();
  }, [user, refresh]);
  const queue = data && data.uid === user?.uid ? data.queue : null;
  const records = queue?.records || [];
  const pendingSignature = records.filter((r) => r.attended && !r.signed).length;
  const pendingPortal = records.filter(
    (r) => r.signed && !(r.available && r.publicationRef)
  ).length;
  const received = records.filter((r) => r.stage === "Recebimento confirmado").length;
  const query = search.trim().toLocaleLowerCase("pt-BR");
  const matches = records.filter((r) =>
    [r.name, r.unit, r.owner, r.stage].some((value) =>
      value.toLocaleLowerCase("pt-BR").includes(query)
    )
  );
  return (
    <section aria-label="Admissionais RH" className="space-y-4">
      <h2 className="text-2xl font-bold text-primary">Admissionais RH</h2>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="outline"
          onClick={() => {
            setMessage("");
            setData(null);
            setRefresh((n) => n + 1);
          }}
        >
          Atualizar fila
        </Button>
        {queue && (
          <>
            <a className="underline" href={queue.url} target="_blank" rel="noreferrer">
              Editar acompanhamento na planilha
            </a>
            <a className="underline" href={queue.indicatorsUrl} target="_blank" rel="noreferrer">
              Indicadores semanais e rotinas
            </a>
          </>
        )}
      </div>
      {!queue && <p role="status">{message || "Consultando a fila…"}</p>}
      {queue && (
        <>
          <p>
            {records.length} casos · {pendingSignature} realizados aguardando assinatura ·{" "}
            {pendingPortal} assinados aguardando disponibilização · {received} recebimentos
            confirmados
          </p>
          <input
            aria-label="Buscar admissional"
            className="w-full rounded-md border p-2"
            placeholder="Colaborador, unidade, responsável ou etapa"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Controle de admissão e entrega ao RH</caption>
              <thead>
                <tr>
                  {[
                    "Colaborador / unidade",
                    "Admissão prevista",
                    "Etapa",
                    "Responsável / próxima ação",
                    "Disponibilizado",
                    "Recebido",
                  ].map((h) => (
                    <th key={h} scope="col" className="p-2">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {matches.map((r, index) => (
                  <tr className="border-t align-top" key={index}>
                    <td className="p-2">
                      <strong>{r.name}</strong>
                      <div>{r.unit}</div>
                    </td>
                    <td className="p-2">{r.admission}</td>
                    <td className="p-2">{r.stage}</td>
                    <td className="p-2">
                      <strong>{r.owner}</strong>
                      <div>{r.next}</div>
                    </td>
                    <td className="p-2">
                      {r.available || "—"}
                      {r.available && !r.publicationRef && " · sem protocolo"}
                    </td>
                    <td className="p-2">
                      {r.received || "—"}
                      {r.received && !r.receiptRef && " · sem comprovante"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!matches.length && <p>Nenhum caso nesta seleção.</p>}
        </>
      )}
    </section>
  );
}
