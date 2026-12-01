"use client";

import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileEdit,
  Link2,
  Activity,
  Plus,
  Loader2,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
} from "@/components/ui/dialog";
import { useUser, useFirestore, useCollection, useMemoFirebase } from "@/firebase";
import { collection, query, orderBy, doc, collectionGroup, setDoc } from "firebase/firestore";
import { cn } from "@/lib/utils";
import { useSgi } from "@/contexts/sgi-context";
import { useBrasiliaDate } from "@/hooks/use-brasilia-date";
import { z } from "zod/v3";

const actionFields = [
  ["what", "O que será feito"],
  ["why", "Por que será feito"],
  ["where", "Onde será feito"],
  ["who", "Responsável"],
  ["when", "Prazo"],
  ["how", "Como será feito"],
  ["howMuch", "Custo previsto ou a confirmar"],
] as const;
const rncSchema = z.object({
  description: z.string().trim().min(5).max(2000),
  priority: z.enum(["low", "medium", "high"]),
  what: z.string().trim().min(1).max(500),
  why: z.string().trim().min(1).max(500),
  where: z.string().trim().min(1).max(500),
  who: z.string().trim().min(1).max(500),
  when: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine((value) => {
      const parsed = new Date(value + "T12:00:00Z");
      return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
    }),
  how: z.string().trim().min(1).max(500),
  howMuch: z.string().trim().min(1).max(500),
});
type RncRecord = {
  id: string;
  companyId?: string;
  description?: string;
  priority?: string;
  origin?: { type?: string };
  efficacy?: { status?: string };
  plan5W2H?: Record<string, string>[];
};

/**
 * @fileOverview Gestão de Não-Conformidades (RNC) - Auditoria Firestore Real.
 */

export default function NonConformitiesDashboard() {
  const { user, role, tenantId, companyId } = useUser();
  const { activeClientId, canBrowseAllCompanies } = useSgi();
  if (!user) return <p>Entre no NAI para consultar as não-conformidades.</p>;
  if (
    !activeClientId ||
    activeClientId === "unauthorized" ||
    (activeClientId === "all" && !canBrowseAllCompanies)
  )
    return <p>Selecione uma empresa autorizada.</p>;
  return (
    <NonConformitiesSession key={[user.uid, role, tenantId, companyId, activeClientId].join("|")} />
  );
}

function NonConformitiesSession() {
  const { user, role, tenantId, companyId } = useUser();
  const db = useFirestore();
  const { activeClientId, canBrowseAllCompanies } = useSgi();
  const [selectedRnc, setSelectedRnc] = React.useState<RncRecord | null>(null);
  const [creating, setCreating] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [saveError, setSaveError] = React.useState("");
  const [notice, setNotice] = React.useState("");
  const pending = React.useRef(false);
  const mounted = React.useRef(true);
  const draft = React.useRef<{ id: string; createdAt: string } | null>(null);
  const today = useBrasiliaDate();
  const canCreate =
    activeClientId !== "all" &&
    (canBrowseAllCompanies ||
      (["SUPER_ADMIN", "ADMIN", "CLIENT_ADMIN"].includes(role || "") &&
        (tenantId || companyId) === activeClientId));
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function saveRnc(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user || !db || !canCreate || pending.current) return;
    const parsed = rncSchema.safeParse(Object.fromEntries(new FormData(event.currentTarget)));
    if (!parsed.success) {
      setSaveError(
        "Preencha a descrição, a criticidade e todos os campos do plano 5W2H com uma data válida."
      );
      return;
    }
    pending.current = true;
    setSaving(true);
    setSaveError("");
    setNotice("");
    draft.current ??= { id: crypto.randomUUID(), createdAt: new Date().toISOString() };
    const { description, priority, ...action } = parsed.data;
    try {
      await setDoc(doc(db, "companies", activeClientId, "non_conformities", draft.current.id), {
        description,
        priority,
        companyId: activeClientId,
        createdBy: user.uid,
        createdAt: draft.current.createdAt,
        origin: { type: "MANUAL" },
        status: "open",
        plan5W2H: [{ ...action, id: draft.current.id + "_action", status: "pending" }],
        efficacy: { status: "pending" },
      });
      if (!mounted.current) return;
      draft.current = null;
      setCreating(false);
      setNotice("RNC registrada. A ação e a verificação de eficácia permanecem pendentes.");
    } catch {
      if (mounted.current)
        setSaveError("Não foi possível registrar a RNC. Confira seu acesso e tente novamente.");
    } finally {
      pending.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  // Query Real-time normalizada para conformidade multi-tenant
  const rncQuery = useMemoFirebase(() => {
    if (!db || activeClientId === "unauthorized" || !activeClientId) return null;
    if (activeClientId === "all") {
      return query(collectionGroup(db, "non_conformities"), orderBy("createdAt", "desc"));
    }
    return query(
      collection(db, "companies", activeClientId, "non_conformities"),
      orderBy("createdAt", "desc")
    );
  }, [db, activeClientId]);

  const {
    data: rncs,
    isLoading: loadingRncs,
    error: rncsError,
  } = useCollection<RncRecord>(rncQuery, { permissionErrors: "local" });

  const stats = React.useMemo(() => {
    if (!rncs) return { total: 0, pending: 0, overdue: 0, effective: 0 };
    return {
      total: rncs.length,
      pending: rncs.filter((r) => r.efficacy?.status === "pending").length,
      overdue: rncs
        .flatMap((r) => r.plan5W2H || [])
        .filter(
          (p) =>
            p.status === "pending" && /^\d{4}-\d{2}-\d{2}$/.test(p.when || "") && p.when < today
        ).length,
      effective: rncs.filter((r) => r.efficacy?.status === "verified").length,
    };
  }, [rncs, today]);

  return (
    <div className="space-y-8 animate-in fade-in duration-500 pb-20">
      <header className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1 text-left">
          <h1 className="text-3xl font-headline font-black text-primary tracking-tight uppercase leading-none">
            Gestão de Não-Conformidades (RNC)
          </h1>
          <p className="text-muted-foreground font-medium uppercase text-[10px] tracking-widest flex items-center gap-2">
            <Activity className="size-3 text-accent" /> Motor PDCA 2026:{" "}
            {activeClientId === "all" ? "Rede Global" : "Unidade Ativa"}.
          </p>
        </div>
        <Dialog
          open={creating}
          onOpenChange={(open) => {
            if (!pending.current) {
              setCreating(open);
              setSaveError("");
              if (!open) draft.current = null;
            }
          }}
        >
          <DialogTrigger asChild>
            <Button
              disabled={!canCreate}
              title={!canCreate ? "Selecione uma empresa com permissão de cadastro." : undefined}
              className="gradient-nextcon text-white h-11 px-8 rounded-xl font-black uppercase text-[10px] tracking-widest shadow-lg gap-2"
            >
              <Plus className="size-4" /> Abrir RNC Digital
            </Button>
          </DialogTrigger>
          <DialogContent className="rounded-[2.5rem] border-none shadow-2xl p-0 overflow-y-auto max-h-[90vh] bg-white max-w-lg">
            <DialogHeader className="p-8 bg-primary text-white">
              <DialogTitle className="text-xl font-black uppercase">Nova RNC</DialogTitle>
              <DialogDescription className="text-white/60 font-bold uppercase text-[10px] mt-1">
                Abertura de desvio para melhoria contínua SGI.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={saveRnc} className="p-8 space-y-4">
              <fieldset disabled={saving} className="grid gap-4">
                <label className="grid gap-1 text-sm">
                  Descrição do desvio
                  <textarea
                    name="description"
                    required
                    minLength={5}
                    maxLength={2000}
                    className="rounded-lg border p-2"
                  />
                </label>
                <label className="grid gap-1 text-sm">
                  Criticidade
                  <select name="priority" defaultValue="medium" className="rounded-lg border p-2">
                    <option value="low">Baixa</option>
                    <option value="medium">Média</option>
                    <option value="high">Alta</option>
                  </select>
                </label>
                {actionFields.map(([name, label]) => (
                  <label key={name} className="grid gap-1 text-sm">
                    {label}
                    <input
                      name={name}
                      type={name === "when" ? "date" : "text"}
                      required
                      maxLength={500}
                      className="rounded-lg border p-2"
                    />
                  </label>
                ))}
                <p className="text-xs text-muted-foreground">
                  O registro inicia com ação pendente e eficácia a verificar.
                </p>
                <Button type="submit">{saving ? "Registrando..." : "Registrar RNC"}</Button>
              </fieldset>
              {saveError && (
                <p role="alert" className="text-sm text-red-700">
                  {saveError}
                </p>
              )}
            </form>
          </DialogContent>
        </Dialog>
      </header>

      {notice && (
        <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">
          {notice}
        </p>
      )}
      {rncsError && (
        <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">
          Não foi possível consultar as não-conformidades. Confira seu acesso ou recarregue para
          tentar novamente.
        </p>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Total RNCs"
          value={loadingRncs || rncsError ? "Não apurado" : stats.total}
          icon={FileEdit}
          color="text-slate-800"
          bg="bg-slate-100"
        />
        <StatCard
          label="Ações em Atraso"
          value={loadingRncs || rncsError ? "Não apurado" : stats.overdue}
          icon={AlertTriangle}
          color="text-rose-600"
          bg="bg-rose-50"
        />
        <StatCard
          label="Eficácia Pendente"
          value={loadingRncs || rncsError ? "Não apurado" : stats.pending}
          icon={Clock}
          color="text-amber-600"
          bg="bg-amber-50"
        />
        <StatCard
          label="Resolvidos"
          value={loadingRncs || rncsError ? "Não apurado" : stats.effective}
          icon={CheckCircle2}
          color="text-emerald-600"
          bg="bg-emerald-50"
        />
      </div>

      <Card className="card-shadow border-none bg-white rounded-[2.5rem] overflow-hidden">
        <CardHeader className="bg-slate-50/60 border-b py-6 px-8">
          <CardTitle className="text-lg font-black text-primary uppercase tracking-tight text-left">
            Rastreabilidade de Desvios & RNCs
          </CardTitle>
          <CardDescription className="text-[10px] font-bold uppercase tracking-widest text-slate-400 mt-1 text-left">
            Plano integrador de melhoria contínua {activeClientId === "all" ? "Consolidado" : ""}.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          {loadingRncs ? (
            <div className="py-24 flex flex-col items-center justify-center gap-4 text-primary">
              <Loader2 className="size-12 animate-spin opacity-20" />
              <p className="text-[10px] font-black uppercase tracking-widest">
                Sincronizando Base SGI...
              </p>
            </div>
          ) : (
            <Table>
              <TableHeader className="bg-slate-50/30 text-[9px] uppercase font-black tracking-wider">
                <TableRow>
                  <TableHead className="pl-8 w-[120px]">Registro ID</TableHead>
                  <TableHead className="w-[180px]">Origem / Vínculo</TableHead>
                  <TableHead>Descrição do Desvio</TableHead>
                  <TableHead className="text-center w-[120px]">Criticidade</TableHead>
                  <TableHead className="pr-8 text-center w-[120px]">Eficácia SGI</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rncs?.map((rnc) => (
                  <TableRow
                    key={`${rnc.companyId}:${rnc.id}`}
                    className="hover:bg-slate-50/60 transition-colors cursor-pointer border-b last:border-0"
                    tabIndex={0}
                    onClick={() => setSelectedRnc(rnc)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        setSelectedRnc(rnc);
                      }
                    }}
                  >
                    <TableCell className="pl-8 py-5 font-black text-xs text-primary">
                      {rnc.id.substring(0, 8)}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase text-slate-500">
                        <Link2 className="size-3 text-slate-400" />
                        <span>{rnc.origin?.type || "AUDITORIA"}</span>
                      </div>
                    </TableCell>
                    <TableCell className="text-[11px] text-slate-600 font-medium max-w-[400px] truncate">
                      {rnc.description}
                    </TableCell>
                    <TableCell className="text-center">
                      <Badge
                        className={cn(
                          "text-[8px] font-black uppercase border-none px-3",
                          rnc.priority === "high"
                            ? "bg-red-100 text-red-700"
                            : "bg-amber-100 text-amber-700"
                        )}
                      >
                        {rnc.priority}
                      </Badge>
                    </TableCell>
                    <TableCell className="pr-8 text-center">
                      <Badge
                        variant="outline"
                        className={cn(
                          "text-[8px] font-black uppercase border-none px-3 h-5",
                          rnc.efficacy?.status === "verified"
                            ? "bg-emerald-100 text-emerald-700"
                            : "bg-slate-100 text-slate-400"
                        )}
                      >
                        {rnc.efficacy?.status || "PENDENTE"}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
                {(!rncs || rncs.length === 0) && !rncsError && (
                  <TableRow>
                    <TableCell
                      colSpan={5}
                      className="py-24 text-center opacity-30 font-black uppercase text-xs tracking-widest"
                    >
                      Nenhuma não-conformidade registrada
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
      <Dialog
        open={!!selectedRnc}
        onOpenChange={(open) => {
          if (!open) setSelectedRnc(null);
        }}
      >
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Detalhes da não-conformidade</DialogTitle>
            <DialogDescription>
              {selectedRnc?.description || "Descrição não informada"}
            </DialogDescription>
          </DialogHeader>
          <p className="text-sm">
            Eficácia:{" "}
            {selectedRnc?.efficacy?.status === "verified" ? "Verificada" : "Verificação pendente"}
          </p>
          {(selectedRnc?.plan5W2H || []).map((action, index) => (
            <section key={action.id || index} className="rounded-lg border p-4 space-y-2">
              <h3 className="font-semibold">Ação {index + 1}</h3>
              <dl className="grid gap-2 text-sm">
                {actionFields.map(([name, label]) => (
                  <div key={name}>
                    <dt className="font-medium">{label}</dt>
                    <dd>{action[name] || "Não informado"}</dd>
                  </div>
                ))}
              </dl>
              <p className="text-sm">Status: {action.status || "Não informado"}</p>
            </section>
          ))}
          {!selectedRnc?.plan5W2H?.length && <p>Plano 5W2H ainda não registrado.</p>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setSelectedRnc(null)}>
              Fechar detalhes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function StatCard({ label, value, icon: Icon, color, bg }: any) {
  return (
    <Card className="border-none bg-white rounded-3xl p-6 shadow-xs border group hover:ring-2 ring-primary/5 transition-all">
      <div className="flex items-center gap-4">
        <div className={cn("p-3 rounded-2xl shadow-inner", bg, color)}>
          <Icon className="size-5" />
        </div>
        <div className="text-left">
          <p className="text-[9px] font-black uppercase text-slate-400 tracking-widest mb-1">
            {label}
          </p>
          <h4 className={cn("text-2xl font-black", color)}>{value}</h4>
        </div>
      </div>
    </Card>
  );
}
