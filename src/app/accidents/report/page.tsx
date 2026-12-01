"use client";

import * as React from "react";
import { Send, Loader2, MapPin, ShieldAlert, ArrowLeft } from "lucide-react";
import { collection, doc, runTransaction, serverTimestamp } from "firebase/firestore";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { useFirestore, useUser } from "@/firebase";
import { useSgi } from "@/contexts/sgi-context";
import { useRouter } from "next/navigation";
import Link from "next/link";

const incidentTypes = ["QUASE_ACIDENTE", "ACIDENTE", "DESVIO_EPI", "RISCO_AMBIENTAL"];

export default function IncidentReportPage() {
  const { user, role, companyId, tenantId, isUserLoading } = useUser();
  const { activeClientId, isGlobalStaff } = useSgi();
  return (
    <IncidentReportSession
      key={JSON.stringify([
        user?.uid,
        role,
        companyId,
        tenantId,
        isUserLoading,
        activeClientId,
        isGlobalStaff,
      ])}
    />
  );
}

function IncidentReportSession() {
  const { toast } = useToast();
  const { user, isUserLoading } = useUser();
  const { activeClientId, isGlobalStaff } = useSgi();
  const db = useFirestore();
  const router = useRouter();
  const active = React.useRef(true);
  const saving = React.useRef(false);
  const receipt = React.useRef<ReturnType<typeof doc> | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [form, setForm] = React.useState({ type: "QUASE_ACIDENTE", description: "", location: "" });
  React.useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const hasCompany =
    !!activeClientId &&
    !["all", "unauthorized", ".", ".."].includes(activeClientId) &&
    !activeClientId.includes("/");
  const canSubmit = !!user && !!db && !isUserLoading && isGlobalStaff && hasCompany;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit || !user || !db || saving.current) return;
    const description = form.description.trim();
    const location = form.location.trim();
    if (
      !incidentTypes.includes(form.type) ||
      description.length < 5 ||
      description.length > 12000 ||
      location.length > 300
    ) {
      toast({
        variant: "destructive",
        title: "Confira os dados da ocorrência",
        description:
          "Informe uma descrição entre 5 e 12.000 caracteres e um local de até 300 caracteres.",
      });
      return;
    }
    saving.current = true;
    setLoading(true);
    // Keep one receipt per draft, including retries after an uncertain network response.
    const ref = (receipt.current ??= doc(collection(db, "incidents")));
    const payload = {
      companyId: activeClientId,
      type: form.type,
      description,
      location,
      reporterId: user.uid,
      source: "NAI_UI",
    };
    try {
      // Existing Firestore rules restrict this register to internal staff. No API key
      // belongs in the browser, and no new role or security-rule exception is needed.
      await runTransaction(db, async (tx) => {
        const previous = await tx.get(ref);
        if (!active.current) throw new Error("O contexto do registro foi alterado.");
        if (previous.exists()) {
          const recorded = previous.data();
          if (Object.entries(payload).some(([field, value]) => recorded[field] !== value)) {
            throw new Error(
              "Este relato já foi recebido com outro conteúdo. Volte à central para conferir o registro antes de iniciar outro."
            );
          }
          return;
        }
        const company = await tx.get(doc(db, "companies", activeClientId));
        if (!active.current) throw new Error("O contexto do registro foi alterado.");
        if (!company.exists() || company.data().isDeleted === true)
          throw new Error("Empresa indisponível. Confira a seleção no topo.");
        tx.set(ref, {
          ...payload,
          status: "PROTOCOLADO",
          analysisStatus: "PENDING_REVIEW",
          createdAt: new Date().toISOString(),
          serverTimestamp: serverTimestamp(),
        });
      });
      if (!active.current) return;
      toast({
        title: "Ocorrência registrada para revisão",
        description:
          "O relato está disponível na Central de Incidentes. A equipe responsável deve conferir os fatos e os próximos passos.",
      });
      router.push("/accidents");
    } catch (error) {
      if (active.current)
        toast({
          variant: "destructive",
          title: "Erro ao registrar ocorrência",
          description:
            error instanceof Error
              ? error.message
              : "Não foi possível confirmar o registro. Seu relato foi preservado para nova tentativa.",
        });
    } finally {
      saving.current = false;
      if (active.current) setLoading(false);
    }
  }

  return (
    <div className="max-w-2xl mx-auto space-y-8 animate-in fade-in duration-500 pb-20 text-left">
      <header className="space-y-4">
        <Button
          asChild
          variant="ghost"
          size="sm"
          className="text-slate-400 hover:text-primary -ml-2 gap-2"
        >
          <Link href="/accidents">
            <ArrowLeft className="size-4" /> Voltar
          </Link>
        </Button>
        <div className="flex items-center gap-3">
          <div className="p-3 bg-red-50 rounded-2xl text-red-600 shadow-inner">
            <ShieldAlert className="size-8" />
          </div>
          <div>
            <h1 className="text-3xl font-headline font-black text-primary uppercase leading-tight">
              Reportar Incidente
            </h1>
            <p className="text-muted-foreground font-medium uppercase text-[10px] tracking-widest">
              Registro interno para revisão da equipe responsável
            </p>
          </div>
        </div>
      </header>
      {!isGlobalStaff ? (
        <p role="alert" className="rounded-xl border p-4">
          Este registro está disponível para a equipe interna autorizada.
        </p>
      ) : !hasCompany ? (
        <p role="alert" className="rounded-xl border p-4">
          Selecione uma empresa específica no topo para registrar a ocorrência.
        </p>
      ) : null}
      <form onSubmit={handleSubmit}>
        <Card className="card-shadow border-none bg-white rounded-[2.5rem] p-8 md:p-10 space-y-8">
          <fieldset disabled={loading || !canSubmit} className="space-y-6">
            <div className="space-y-2">
              <label
                htmlFor="incident-type"
                className="text-[10px] font-black uppercase text-slate-400 ml-1"
              >
                Tipo de Ocorrência
              </label>
              <Select
                disabled={loading || !canSubmit}
                value={form.type}
                onValueChange={(type) => setForm({ ...form, type })}
              >
                <SelectTrigger
                  id="incident-type"
                  className="h-12 bg-slate-50 border-none rounded-xl font-bold shadow-inner"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="QUASE_ACIDENTE">QUASE-ACIDENTE (Near-miss)</SelectItem>
                  <SelectItem value="ACIDENTE">ACIDENTE</SelectItem>
                  <SelectItem value="DESVIO_EPI">NÃO USO DE EPI / DESVIO</SelectItem>
                  <SelectItem value="RISCO_AMBIENTAL">CONDIÇÃO AMBIENTAL INSEGURA</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <label
                htmlFor="incident-location"
                className="text-[10px] font-black uppercase text-slate-400 ml-1"
              >
                Local da Ocorrência
              </label>
              <div className="relative">
                <MapPin className="absolute left-4 top-3.5 size-4 text-slate-300" />
                <Input
                  id="incident-location"
                  maxLength={300}
                  placeholder="Ex: Galpão de Pintura - Linha B"
                  value={form.location}
                  onChange={(e) => setForm({ ...form, location: e.target.value })}
                  className="pl-12 h-12 bg-slate-50 border-none rounded-xl font-bold shadow-inner"
                />
              </div>
            </div>
            <div className="space-y-2">
              <label
                htmlFor="incident-description"
                className="text-[10px] font-black uppercase text-slate-400 ml-1"
              >
                Descrição dos Fatos
              </label>
              <Textarea
                id="incident-description"
                minLength={5}
                maxLength={12000}
                placeholder="Descreva o que ocorreu e quais os riscos imediatos observados..."
                className="min-h-[150px] bg-slate-50 border-none rounded-2xl p-5 text-sm font-medium shadow-inner"
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                required
              />
            </div>
            <p className="text-sm text-muted-foreground">
              O envio registra o relato na central. Análise, comunicação à equipe e eventual emissão
              de CAT ou transmissão ao eSocial exigem as etapas próprias de revisão. Anexos
              fotográficos ainda não estão disponíveis neste formulário.
            </p>
            <Button
              type="submit"
              disabled={loading || !canSubmit}
              className="w-full h-16 bg-primary text-white font-black uppercase text-xs tracking-widest rounded-2xl shadow-xl gap-3"
            >
              {loading ? (
                <Loader2 className="size-5 animate-spin" />
              ) : (
                <Send className="size-5 text-accent" />
              )}
              {loading ? "Registrando ocorrência..." : "Registrar ocorrência para revisão"}
            </Button>
          </fieldset>
        </Card>
      </form>
    </div>
  );
}
