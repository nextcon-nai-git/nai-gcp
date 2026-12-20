"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { doc, runTransaction, serverTimestamp } from "firebase/firestore";
import { useFirestore, useUser } from "@/firebase";
import { parseProspects, prospectKey } from "@/lib/commercial/prospect-import";
import { notifyTaskUpdated } from "@/lib/task-updates";
import { Button } from "@/components/ui/button";
import type { OpsTask } from "@/types/schema";

export function ProspectImport({ tasks, ready }: { tasks: OpsTask[]; ready: boolean }) {
  const db = useFirestore();
  const { user } = useUser();
  const input = useRef<HTMLInputElement>(null);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState("");

  const active = useRef<AbortController | null>(null);
  const session = useRef(false);
  useLayoutEffect(() => {
    session.current = true;
    return () => {
      session.current = false;
      active.current?.abort();
      active.current = null;
    };
  }, []);
  useLayoutEffect(() => () => active.current?.abort(), [db, user?.uid, ready]);

  function stop() {
    active.current?.abort();
    setResult("Interrompendo a importação. Aguardando a confirmação do lote em andamento…");
  }

  async function importFile(file: File) {
    if (!db || !user || !ready || active.current || !session.current) return;
    const controller = new AbortController();
    const signal = controller.signal;
    active.current = controller;
    setResult("Lendo o arquivo de prospecções…");
    const createdBy = user.uid;
    setRunning(true);
    let created = 0;
    let existing = 0;
    try {
      const csv = await file.text();
      signal.throwIfAborted();
      const { prospects, pending } = parseProspects(csv);
      const known = new Set(tasks.map((task) => prospectKey(task.companyName || task.title)));
      const candidates = prospects.filter(({ key }) => {
        if (known.has(key)) {
          existing++;
          return false;
        }
        known.add(key);
        return true;
      });
      for (let i = 0; i < candidates.length; i += 20) {
        signal.throwIfAborted();
        setResult(`Importando empresas (${i} de ${candidates.length})…`);
        const batch = candidates.slice(i, i + 20);
        const refs = batch.map((p) =>
          doc(db, "companies", "leads", "tasks", "prospect-" + p.key.replaceAll(" ", "-"))
        );
        const count = await runTransaction(db, async (tx) => {
          // Firestore may retry the callback. Never queue writes on a cancelled attempt.
          signal.throwIfAborted();
          const snapshots = await Promise.all(refs.map((ref) => tx.get(ref)));
          signal.throwIfAborted();
          let added = 0;
          snapshots.forEach((snap, j) => {
            if (snap.exists()) return;
            const { name, description, contactEmail, emailThreadUrl, location } = batch[j];
            tx.set(refs[j], {
              title: name,
              companyName: name,
              companyId: "leads",
              type: "comercial",
              status: "prospecting",
              priority: "medium",
              description,
              location,
              contactEmail,
              emailThreadUrl,
              createdBy,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
              progress: 0,
              checklist: [],
              isDeleted: false,
              version: "1",
            });
            added++;
          });
          return added;
        });
        created += count;
        existing += batch.length - count;
        signal.throwIfAborted();
      }
      setResult(
        `Importação concluída. ${created} criadas, ${existing} já registradas e ${pending} pendentes sem recibo.`
      );
    } catch (error) {
      if (active.current !== controller) return;
      const message = signal.aborted
        ? "Para continuar, selecione o mesmo arquivo. Os registros confirmados serão ignorados."
        : error instanceof Error && error.message.startsWith("Confira ")
          ? error.message
          : "Confira o arquivo, o acesso e a conexão antes de tentar novamente.";
      setResult(`Importação interrompida. ${created} criações confirmadas. ${message}`);
    } finally {
      if (active.current === controller) {
        active.current = null;
        if (input.current) input.current.value = "";
        setRunning(false);
        if (created) notifyTaskUpdated();
      }
    }
  }

  return (
    <div className="mb-4 flex flex-wrap items-center gap-3">
      <input
        ref={input}
        aria-label="Arquivo CSV de prospecção"
        type="file"
        accept=".csv,text/csv"
        className="sr-only"
        disabled={running || !ready || !user || !db}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void importFile(file);
        }}
      />
      <Button
        type="button"
        variant="outline"
        disabled={running || !ready || !user || !db}
        onClick={() => input.current?.click()}
      >
        Importar prospecções (CSV)
      </Button>
      {running && (
        <Button type="button" variant="outline" onClick={stop}>
          Interromper importação
        </Button>
      )}
      {result && (
        <p role="status" className="text-sm">
          {result}
        </p>
      )}
    </div>
  );
}
