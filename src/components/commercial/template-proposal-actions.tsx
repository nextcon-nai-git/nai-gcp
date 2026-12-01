"use client";

import * as React from "react";
import { collection, doc, addDoc } from "firebase/firestore";
import { FileText, Loader2, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useSgi } from "@/contexts/sgi-context";
import { useDoc, useFirestore, useMemoFirebase, useUser } from "@/firebase";
import { useToast } from "@/hooks/use-toast";
import { notifyTaskUpdated } from "@/lib/task-updates";

interface ProposalTemplate {
  title: string;
  totalValue: number;
  priority: "high" | "critical";
  metadata: Record<string, string | number>;
  checklist?: { id: string; text: string; checked: boolean; mandatory: boolean }[];
}

export function TemplateProposalActions({ proposal }: { proposal: ProposalTemplate }) {
  const { user, role, tenantId, companyId, isUserLoading } = useUser();
  const { activeClientId, canBrowseAllCompanies, authorizedCompanies, isLoading } = useSgi();
  return (
    <TemplateProposalSession
      key={JSON.stringify([
        user?.uid,
        role,
        tenantId,
        companyId,
        isUserLoading,
        activeClientId,
        canBrowseAllCompanies,
        [...authorizedCompanies].sort(),
        isLoading,
      ])}
      proposal={proposal}
    />
  );
}

function TemplateProposalSession({ proposal }: { proposal: ProposalTemplate }) {
  const { user, role, tenantId, companyId, isUserLoading } = useUser();
  const { activeClientId, canBrowseAllCompanies, authorizedCompanies, isLoading } = useSgi();
  const db = useFirestore();
  const { toast } = useToast();
  const [saving, setSaving] = React.useState(false);
  const pending = React.useRef(false);
  const mounted = React.useRef(true);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const validCompany =
    !!activeClientId &&
    !["all", "unauthorized"].includes(activeClientId) &&
    !activeClientId.includes("/");
  const ownsCompany = (tenantId?.trim() || companyId) === activeClientId;
  const canWrite =
    (canBrowseAllCompanies || authorizedCompanies.includes(activeClientId)) &&
    (canBrowseAllCompanies ||
      (ownsCompany &&
        ["SUPER_ADMIN", "ADMIN", "CLIENT_ADMIN"].includes((role || "").toUpperCase())));
  const ready = !!user && !!db && !isUserLoading && !isLoading && validCompany && canWrite;
  const companyRef = useMemoFirebase(
    () => (ready && db ? doc(db, "companies", activeClientId) : null),
    [db, ready, activeClientId, user?.uid]
  );
  const {
    data: company,
    isLoading: companyLoading,
    error: companyError,
  } = useDoc<{
    name?: string;
    displayName?: string;
    razaoSocial?: string;
    active?: boolean;
    isDeleted?: boolean;
  }>(companyRef);
  const unavailable =
    !user || isUserLoading || isLoading
      ? "Aguarde a confirmação da sessão para salvar a proposta."
      : !validCompany
        ? "Selecione uma unidade no cabeçalho para criar o card da proposta."
        : !db || !canWrite
          ? "Seu perfil não permite salvar propostas nesta unidade."
          : companyLoading
            ? "Carregando a unidade selecionada..."
            : companyError
              ? "Não foi possível carregar a unidade. Atualize a página para tentar novamente."
              : !company || company.active === false || company.isDeleted === true
                ? "A unidade selecionada não está disponível para novas propostas."
                : "";
  const companyName =
    company?.displayName || company?.name || company?.razaoSocial || activeClientId;

  const save = async () => {
    if (unavailable || !ready || !db || !user || pending.current) return;
    pending.current = true;
    setSaving(true);
    try {
      await addDoc(collection(db, "companies", activeClientId, "tasks"), {
        ...proposal,
        companyId: activeClientId,
        companyName,
        type: "comercial",
        status: "to_review",
        origin: "commercial_template",
        createdBy: user.uid,
        createdAt: new Date().toISOString(),
      });
      if (!mounted.current) return;
      notifyTaskUpdated();
      toast({
        title: "Proposta criada para revisão",
        description: `Card de ${companyName} salvo no Funil de Vendas.`,
      });
    } catch {
      if (mounted.current)
        toast({
          variant: "destructive",
          title: "Não foi possível salvar a proposta",
          description: "Confira seu acesso à unidade e tente novamente.",
        });
    } finally {
      pending.current = false;
      if (mounted.current) setSaving(false);
    }
  };

  return (
    <div className="space-y-2 max-w-lg">
      <div className="flex flex-wrap gap-3 print:hidden">
        <Button
          variant="outline"
          onClick={() => window.print()}
          className="border-primary text-primary font-black uppercase text-[10px] h-12 px-6 rounded-xl"
        >
          <FileText className="size-4 mr-2" /> Imprimir / Salvar PDF
        </Button>
        <Button
          onClick={save}
          disabled={saving || !!unavailable}
          aria-describedby="proposal-save-status"
          className="gradient-nextcon text-white font-black uppercase text-[10px] h-12 px-8 rounded-xl shadow-2xl gap-2"
        >
          {saving ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Zap className="size-4 text-accent" />
          )}
          Gerar Proposta
        </Button>
      </div>
      <p id="proposal-save-status" className="text-xs text-muted-foreground">
        {unavailable || `Unidade: ${companyName}. O card será criado para revisão comercial.`}
      </p>
      <p className="text-xs text-muted-foreground">
        Modelo comercial para revisão; confirme escopo e valores antes do envio.
      </p>
    </div>
  );
}
