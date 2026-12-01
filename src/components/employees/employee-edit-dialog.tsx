"use client";

import * as React from "react";
import { doc, serverTimestamp, updateDoc, type Firestore } from "firebase/firestore";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export type EmployeeEditTarget = {
  id: string;
  companyId: string;
  name?: string;
  cpf?: string;
  job_role?: { title?: string };
  jobTitle?: string;
  department?: string;
};

export function EmployeeEditDialog({
  employee,
  db,
  canEdit,
  onClose,
  onSaved,
}: {
  employee: EmployeeEditTarget;
  db: Firestore | null;
  canEdit: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const pending = React.useRef(false);
  const mounted = React.useRef(true);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || !mounted.current || !db || !canEdit) return;
    const values = new FormData(event.currentTarget);
    const name = String(values.get("name") || "").trim();
    const jobTitle = String(values.get("jobTitle") || "").trim();
    const department = String(values.get("department") || "").trim();
    if (
      name.length < 3 ||
      name.length > 180 ||
      jobTitle.length < 2 ||
      jobTitle.length > 160 ||
      department.length > 240
    ) {
      setError("Informe nome com 3 a 180 caracteres, cargo com 2 a 160 e setor com até 240.");
      return;
    }
    if (
      !employee.id ||
      !employee.companyId ||
      ["all", "unauthorized"].includes(employee.companyId)
    ) {
      setError("O cadastro precisa estar vinculado a uma unidade autorizada.");
      return;
    }
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await updateDoc(doc(db, "companies", employee.companyId, "employees", employee.id), {
        name,
        "job_role.title": jobTitle,
        jobTitle,
        department,
        updatedAt: serverTimestamp(),
      });
      if (!mounted.current) return;
      onSaved();
      onClose();
    } catch {
      if (mounted.current)
        setError("Não foi possível atualizar o cadastro. Confira seu acesso e tente novamente.");
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending.current) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Editar cadastro do colaborador</DialogTitle>
          <DialogDescription>
            Atualize os dados administrativos deste cadastro. CPF e unidade permanecem vinculados ao
            registro original.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <p className="text-sm text-muted-foreground">CPF: {employee.cpf || "Não informado"}</p>
          <fieldset disabled={busy || !canEdit} className="space-y-4">
            <div>
              <Label htmlFor="employee-edit-name">Nome completo</Label>
              <Input
                id="employee-edit-name"
                name="name"
                defaultValue={employee.name || ""}
                required
                minLength={3}
                maxLength={180}
              />
            </div>
            <div>
              <Label htmlFor="employee-edit-job">Cargo</Label>
              <Input
                id="employee-edit-job"
                name="jobTitle"
                defaultValue={employee.job_role?.title || employee.jobTitle || ""}
                required
                minLength={2}
                maxLength={160}
              />
            </div>
            <div>
              <Label htmlFor="employee-edit-department">Setor</Label>
              <Input
                id="employee-edit-department"
                name="department"
                defaultValue={employee.department || ""}
                maxLength={240}
              />
            </div>
          </fieldset>
          {!canEdit && <p role="alert">Seu perfil tem acesso de consulta a este cadastro.</p>}
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          <div className="flex gap-3">
            <Button type="submit" disabled={busy || !db || !canEdit}>
              {busy ? "Salvando…" : "Salvar alterações"}
            </Button>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              Cancelar
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
