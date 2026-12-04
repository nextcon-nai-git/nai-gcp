"use client";

import { useRef, useState } from "react";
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

  async function importFile(file: File) {
    if (!db || !user || !ready || running) return;
    const createdBy = user.uid;
    setRunning(true);
    let created = 0;
    let existing = 0;
    try {
      const { prospects, pending } = parseProspects(await file.text());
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
        setResult(`Importando empresas (${i} de ${candidates.length})…`);
        const batch = candidates.slice(i, i + 20);
        const refs = batch.map((p) =>
          doc(db, "companies", "leads", "tasks", "prospect-" + p.key.replaceAll(" ", "-"))
        );
        const count = await runTransaction(db, async (tx) => {
          const snapshots = await Promise.all(refs.map((ref) => tx.get(ref)));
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
      }
      setResult(
        `Importação concluída. ${created} criadas, ${existing} já registradas e ${pending} pendentes sem recibo.`
      );
    } catch (error) {
      setResult(
        `Importação interrompida. ${created} criações confirmadas. ${error instanceof Error ? error.message : "Confira a conexão e tente novamente."}`
      );
    } finally {
      if (input.current) input.current.value = "";
      setRunning(false);
      if (created) notifyTaskUpdated();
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
        disabled={running || !ready}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void importFile(file);
        }}
      />
      <Button
        type="button"
        variant="outline"
        disabled={running || !ready}
        onClick={() => input.current?.click()}
      >
        Importar prospecções (CSV)
      </Button>
      {result && (
        <p role="status" className="text-sm">
          {result}
        </p>
      )}
    </div>
  );
}
