"use client";

import * as React from "react";
import Link from "next/link";
import {
  UserCheck,
  Scale,
  Building2,
  FileText,
  TrendingUp,
  Stethoscope,
  Activity,
  HeartPulse,
  MoreVertical,
  Loader2,
  Database,
  CloudLightning,
  Zap,
  ArrowRight,
  ChevronRight,
  CheckCircle2,
  CreditCard,
  FileSpreadsheet,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useUser, useFirestore, useMemoFirebase, useDoc } from "@/firebase";
import { doc } from "firebase/firestore";
import { cn } from "@/lib/utils";
import { CETESB_SESMT_TEAM, CETESB_JULY_2026_BILLING } from "@/lib/real-data";
import { FiscalIntelligenceTab } from "@/components/financial/fiscal-intelligence-tab";
import { BankStatementConciliation } from "@/components/financial/bank-statement-conciliation";
import { DRE_PERIOD_2026, DreStatementTab } from "@/components/financial/dre-statement-tab";
import { DreHistoryComparison } from "./dre-history-comparison";
import { useSgi } from "@/contexts/sgi-context";
import { normalizeNavigationSearch } from "@/lib/navigation";
import { useFinancialContracts } from "@/hooks/use-financial-contracts";
import { canViewContracts, isGlobalAdministrator } from "@/lib/auth/view-access";

export default function FinancialModule() {
  const profile = useUser();
  const { user, role, companyId, tenantId, isUserLoading, userError } = profile;
  const { activeClientId, isGlobalStaff: globalScope } = useSgi();
  const isGlobalStaff = globalScope && isGlobalAdministrator(profile);
  if (isUserLoading) return <p role="status">Verificando acesso ao faturamento…</p>;
  if (
    !user?.uid ||
    userError ||
    !canViewContracts(profile, activeClientId) ||
    (activeClientId === "all" && !isGlobalStaff)
  )
    return <p role="alert">Selecione uma empresa autorizada para consultar o faturamento.</p>;

  // Reset tabs, subscriptions and in-flight comparisons in the same render as a scope change.
  return (
    <BillingSession
      key={JSON.stringify([user.uid, role, companyId, tenantId, activeClientId, isGlobalStaff])}
      activeClientId={activeClientId}
      isGlobalStaff={isGlobalStaff}
      canManageMonthlyBilling={role === "SUPER_ADMIN"}
    />
  );
}

function BillingSession({
  activeClientId,
  isGlobalStaff,
  canManageMonthlyBilling,
}: {
  activeClientId: string;
  isGlobalStaff: boolean;
  canManageMonthlyBilling: boolean;
}) {
  const db = useFirestore();
  const isCorporate = isGlobalStaff && activeClientId === "all";
  const isCetesb = isGlobalStaff && activeClientId === "CETESB_080680";
  const showCetesb = isCorporate || isCetesb;
  const [activeTab, setActiveTab] = React.useState(isCetesb ? "overview" : "contracts");

  const activeCompanyRef = useMemoFirebase(
    () => (!db || activeClientId === "all" ? null : doc(db, "companies", activeClientId)),
    [db, activeClientId]
  );
  const { data: activeCompany } = useDoc(activeCompanyRef);

  const {
    data: contracts,
    isLoading: loadingContracts,
    error: contractsError,
    refresh: refreshContracts,
  } = useFinancialContracts(activeClientId);

  const [term, setTerm] = React.useState("");
  const [pendingOnly, setPendingOnly] = React.useState(false);
  const catalog = contracts ?? [];
  const missing = (c: (typeof catalog)[number]) =>
    typeof c.value !== "number" || !Number.isFinite(c.value) || !c.statusLabel;
  const search = normalizeNavigationSearch(term);
  const visible = catalog.filter(
    (c) =>
      (!pendingOnly || missing(c)) &&
      (!search ||
        normalizeNavigationSearch([c.companyName, c.title, c.statusLabel].join(" ")).includes(
          search
        ))
  );
  const incomplete = catalog.filter(missing).length;
  return (
    <div className="space-y-8 animate-in fade-in duration-700 pb-20 text-left">
      <Link href="/financial" className="inline-flex text-sm text-cyan-200 hover:underline">
        ← Central financeira
      </Link>
      <header className="flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div className="space-y-1">
          <Badge className="bg-primary text-accent border-none font-black text-[8px] tracking-[0.4em] mb-2 px-3 h-5">
            NEXTCON · FINANCEIRO
          </Badge>
          <h1 className="text-4xl font-headline font-black text-primary tracking-tighter uppercase leading-none">
            Controle de Faturamento
          </h1>
          <p className="text-muted-foreground font-medium uppercase text-[10px] tracking-[0.3em] mt-2 flex items-center gap-2">
            <Building2 className="size-3.5 text-accent" />{" "}
            {activeClientId === "all"
              ? "Consolidação Global Nextcon"
              : activeCompany?.name || "Unidade Técnica"}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canManageMonthlyBilling && (
            <Button asChild variant="outline" className="rounded-2xl h-12">
              <Link href="/financial/monthly-billing">Faturamento mensal por grupo</Link>
            </Button>
          )}
          {showCetesb && (
            <Button
              variant="outline"
              className="gap-2 border-primary text-primary h-12 px-6 rounded-2xl font-black uppercase text-[10px] btn-hover-effect shadow-xs"
              onClick={() => setActiveTab("sesmt")}
            >
              <UserCheck className="size-4" /> Gestão SESMT
            </Button>
          )}
          <Button asChild className="gradient-nextcon text-white h-12 rounded-2xl">
            <Link href="/financial/actions">Acompanhar ações financeiras</Link>
          </Button>
        </div>
      </header>

      {isCorporate ? (
        <div className="space-y-4">
          <Link
            href="/financial/omie/dre"
            className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-violet-200 bg-violet-50 p-5 transition-colors hover:bg-violet-100/70"
          >
            <div className="flex items-center gap-4">
              <FileSpreadsheet className="size-8 text-violet-700" />
              <div>
                <h2 className="font-semibold text-slate-900">DRE pelo Omie</h2>
                <p className="mt-1 text-sm text-slate-600">
                  Dados da Nextcon por emissão ou registro. Para conferir os valores atuais,
                  consulte o período desejado no Omie.
                </p>
              </div>
            </div>
            <span className="flex items-center gap-2 text-sm font-semibold text-violet-800">
              Consultar DRE <ArrowRight size={16} />
            </span>
          </Link>

          <details className="group">
            <summary className="cursor-pointer text-sm font-semibold">
              Outras ferramentas financeiras da Nextcon
            </summary>
            <div className="mt-4 grid gap-4 lg:grid-cols-2">
              <Link
                href="/financial/livro-diario"
                className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-teal-200 bg-teal-50 p-5 transition-colors hover:bg-teal-100/70"
              >
                <div className="flex items-center gap-4">
                  <FileSpreadsheet className="size-8 text-teal-700" />
                  <div>
                    <h2 className="font-semibold text-slate-900">Livro Diário</h2>
                    <p className="mt-1 text-sm text-slate-600">
                      Explore lançamentos, contas e indicadores com rastreabilidade ao PDF original.
                    </p>
                  </div>
                </div>
                <span className="flex items-center gap-2 text-sm font-semibold text-teal-800">
                  Abrir acervo <ArrowRight size={16} />
                </span>
              </Link>
              <Link
                href="/financial/balanco"
                className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-indigo-200 bg-indigo-50 p-5 transition-colors hover:bg-indigo-100/70"
              >
                <div className="flex items-center gap-4">
                  <Scale className="size-8 text-indigo-700" />
                  <div>
                    <h2 className="font-semibold text-slate-900">Balanço 2025</h2>
                    <p className="mt-1 text-sm text-slate-600">
                      Ativo, passivo, patrimônio líquido e consulta ao PDF original.
                    </p>
                  </div>
                </div>
                <span className="flex items-center gap-2 text-sm font-semibold text-indigo-800">
                  Abrir balanço <ArrowRight size={16} />
                </span>
              </Link>
              <Link
                href="/financial/omie"
                className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-indigo-200 bg-indigo-50 p-5"
              >
                <div className="flex items-center gap-4">
                  <CloudLightning className="size-8 text-indigo-700" />
                  <div>
                    <h2 className="font-semibold text-slate-900">Omie · Financeiro NEXTCON</h2>
                    <p className="mt-1 text-sm text-slate-600">
                      Conexão, contas a pagar e a receber, com consulta direta ao Omie.
                    </p>
                  </div>
                </div>
                <span className="flex items-center gap-2 text-sm font-semibold text-indigo-800">
                  Abrir integração <ArrowRight size={16} />
                </span>
              </Link>

              <Link
                href="/financial/clinic-payments"
                className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-5 transition-colors hover:bg-emerald-100/70"
              >
                <div className="flex items-center gap-4">
                  <CreditCard className="size-8 text-emerald-700" />
                  <div>
                    <h2 className="font-semibold text-slate-900">Pagamentos de clínicas · ASOs</h2>
                    <p className="mt-1 text-sm text-slate-600">
                      Prepare solicitações de PIX antecipado ou gere lotes de ASOs concluídos por
                      clínica.
                    </p>
                  </div>
                </div>
                <span className="flex items-center gap-2 text-sm font-semibold text-emerald-800">
                  Abrir pagamentos <ArrowRight size={16} />
                </span>
              </Link>

              <Link
                href="/financial/actions"
                className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-5 transition-colors hover:bg-emerald-100/70"
              >
                <div className="flex items-center gap-4">
                  <CheckCircle2 className="size-8 text-emerald-700" />
                  <div>
                    <h2 className="font-semibold text-slate-900">Ações financeiras</h2>
                    <p className="mt-1 text-sm text-slate-600">
                      Prioridades, responsáveis e checklists para acompanhar as decisões
                      financeiras.
                    </p>
                  </div>
                </div>
                <span className="flex items-center gap-2 text-sm font-semibold text-emerald-800">
                  Abrir ações <ArrowRight size={16} />
                </span>
              </Link>
            </div>
          </details>
        </div>
      ) : (
        <p className="rounded-xl border border-cyan-300/30 p-4 text-sm">
          Faturamento da empresa selecionada. O histórico da DRE e o extrato da Nextcon ficam na
          visão global.
        </p>
      )}

      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
        <div className="overflow-x-auto pb-4 scrollbar-thin">
          <TabsList className="flex w-fit bg-muted/50 p-1.5 rounded-4xl h-16 shadow-inner">
            <TabsTrigger
              value="contracts"
              className="rounded-xl gap-2 text-[10px] font-black uppercase tracking-widest px-8 data-[state=active]:bg-white data-[state=active]:text-primary data-[state=active]:shadow-lg"
            >
              Contratos
            </TabsTrigger>
            <TabsTrigger
              value="overview"
              className="rounded-xl gap-2 text-[10px] font-black uppercase tracking-widest px-8 data-[state=active]:bg-white data-[state=active]:text-primary data-[state=active]:shadow-lg"
            >
              Visão geral
            </TabsTrigger>
            <TabsTrigger
              value="fiscal"
              className="rounded-xl gap-2 text-[10px] font-black uppercase tracking-widest px-8 text-accent data-[state=active]:bg-white data-[state=active]:text-primary data-[state=active]:shadow-lg"
            >
              <Database className="size-4" /> Inteligência Fiscal
            </TabsTrigger>
            {isCorporate && (
              <>
                <TabsTrigger
                  value="dre"
                  className="rounded-xl gap-2 text-[10px] font-black uppercase tracking-widest px-8 text-emerald-700 data-[state=active]:bg-emerald-600 data-[state=active]:text-white data-[state=active]:shadow-lg"
                >
                  <FileSpreadsheet className="size-4" /> DRE histórica · {DRE_PERIOD_2026}
                </TabsTrigger>
                <TabsTrigger
                  value="bank_statement"
                  className="rounded-xl gap-2 text-[10px] font-black uppercase tracking-widest px-8 text-red-600 data-[state=active]:bg-red-600 data-[state=active]:text-white data-[state=active]:shadow-lg"
                >
                  <CreditCard className="size-4" /> Extrato Santander · histórico
                </TabsTrigger>
              </>
            )}
            {showCetesb && (
              <>
                <TabsTrigger
                  value="sesmt"
                  className="rounded-xl gap-2 text-[10px] font-black uppercase tracking-widest px-8 data-[state=active]:bg-white data-[state=active]:text-primary data-[state=active]:shadow-lg"
                >
                  Time SESMT · CETESB
                </TabsTrigger>

                <TabsTrigger
                  value="cetesb_matrix"
                  className="rounded-xl gap-2 text-[10px] font-black uppercase tracking-widest px-8 text-emerald-600 data-[state=active]:bg-white data-[state=active]:text-emerald-700 data-[state=active]:shadow-lg"
                >
                  Medição Técnica (Julho/26)
                </TabsTrigger>
              </>
            )}
          </TabsList>
        </div>

        <TabsContent value="overview" className="mt-10 space-y-8 focus-visible:ring-0">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-10">
            {/* Card de Faturamento Rápido se for Cetesb */}
            {isCetesb && (
              <Card className="lg:col-span-2 border-none bg-emerald-50 rounded-[3rem] p-12 flex flex-col md:flex-row items-center justify-between gap-10 border border-emerald-100 shadow-xl relative overflow-hidden group">
                <div className="absolute top-0 right-0 p-10 opacity-5 group-hover:scale-110 transition-transform duration-1000 group-hover:rotate-12">
                  <TrendingUp size={240} className="text-emerald-600" />
                </div>
                <div className="space-y-8 flex-1 relative z-10">
                  <Badge className="bg-emerald-600 text-white border-none font-black text-[9px] tracking-[0.4em] h-7 px-4 shadow-lg rounded-lg">
                    REFERÊNCIA HISTÓRICA
                  </Badge>
                  <h3 className="text-4xl font-black text-primary uppercase font-headline tracking-tighter">
                    Resumo Executivo Julho/2026
                  </h3>
                  <p className="text-lg font-medium text-emerald-800 leading-relaxed italic max-w-xl">
                    Valor histórico da CETESB de{" "}
                    <strong className="text-emerald-950">R$ 46.603,75</strong>. As rubricas e os
                    documentos de origem ainda precisam de conciliação. Este resumo não autoriza
                    emissão de nota nem comprova recebimento.
                  </p>
                </div>
                <div className="text-center md:text-right shrink-0 relative z-10 bg-white/20 p-8 rounded-[2.5rem] backdrop-blur-md border border-white/30 shadow-2xl">
                  <p className="text-[11px] font-black uppercase text-emerald-700 tracking-widest mb-2">
                    Valor histórico informado
                  </p>
                  <h2 className="text-4xl font-black text-primary font-headline tabular-nums leading-none mb-6">
                    R$ 46.603,75
                  </h2>
                  <Button
                    onClick={() => setActiveTab("cetesb_matrix")}
                    className="w-full bg-primary text-white h-14 px-8 rounded-2xl font-black uppercase text-[11px] tracking-widest shadow-2xl gap-3 btn-hover-effect"
                  >
                    Ver Detalhamento <ArrowRight size={18} className="text-accent" />
                  </Button>
                </div>
              </Card>
            )}

            <Card className="lg:col-span-1 bg-[#090e24] text-white p-10 rounded-[3rem] relative overflow-hidden shadow-2xl border-2 border-white/5 flex flex-col justify-center">
              <div className="absolute top-0 right-0 p-6 opacity-10">
                <Zap className="size-48 text-accent animate-pulse" />
              </div>
              <div className="relative z-10 space-y-8 text-left">
                <Badge className="bg-accent text-primary border-none text-[9px] font-black uppercase tracking-[0.3em] px-4 h-7 flex items-center w-fit shadow-lg">
                  PERSISTÊNCIA ERP
                </Badge>
                <div className="space-y-3">
                  <h4 className="text-2xl font-black uppercase tracking-tight font-headline">
                    Status do Razão
                  </h4>
                  <p className="text-sm text-white/50 leading-relaxed font-medium">
                    O fechamento não é apurado automaticamente neste painel. Confira títulos,
                    rubricas, extratos e pendências no ERP financeiro.
                  </p>
                </div>
                <div className="h-2 w-full bg-white/5 rounded-full overflow-hidden">
                  <div className="h-full bg-accent" style={{ width: "0%" }} />
                </div>
              </div>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="fiscal" className="mt-10 focus-visible:ring-0">
          <FiscalIntelligenceTab />
        </TabsContent>

        {showCetesb && (
          <TabsContent value="cetesb_matrix" className="mt-10 space-y-8 focus-visible:ring-0">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-10">
              <Card className="lg:col-span-2 card-shadow border-none bg-white rounded-[3rem] overflow-hidden border-2 border-slate-50">
                <CardHeader className="bg-emerald-600 text-white p-10 relative overflow-hidden">
                  <div className="absolute top-0 right-0 p-8 opacity-10">
                    <FileText size={180} />
                  </div>
                  <div className="flex justify-between items-center relative z-10">
                    <div className="space-y-2">
                      <CardTitle className="text-3xl font-headline font-black uppercase tracking-tight">
                        Memória de Medição: Jul/26
                      </CardTitle>
                      <CardDescription className="text-emerald-100 font-bold uppercase text-[11px] tracking-[0.3em] mt-1">
                        CETESB · R$ 46.603,75 · referência histórica de julho de 2026
                      </CardDescription>
                    </div>
                    <Badge className="bg-white text-emerald-700 font-black h-10 px-8 rounded-[1.25rem] shadow-xl border-none">
                      STATUS: CONFERÊNCIA PENDENTE
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="p-0">
                  <Table>
                    <TableHeader className="bg-slate-50/80 text-[11px] font-black uppercase">
                      <TableRow className="hover:bg-transparent border-none">
                        <TableHead className="pl-10 py-6">Rubrica de Serviço Prestado</TableHead>
                        <TableHead className="text-right pr-10">Valor Protocolado (R$)</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {CETESB_JULY_2026_BILLING.services.map((svc) => (
                        <TableRow
                          key={svc.id}
                          className="hover:bg-slate-50 transition-all group border-b last:border-none"
                        >
                          <TableCell className="pl-10 py-8">
                            <div className="flex items-center gap-6">
                              <div className="size-14 rounded-2xl bg-emerald-50 flex items-center justify-center text-emerald-600 shadow-inner group-hover:bg-emerald-600 group-hover:text-white transition-all">
                                <CheckCircle2 size={24} />
                              </div>
                              <div className="space-y-1">
                                <span className="font-black text-sm text-primary uppercase block tracking-tight">
                                  {svc.name}
                                </span>
                                <span className="text-[9px] font-bold text-slate-400 uppercase tracking-widest">
                                  Vínculo eSocial não verificado
                                </span>
                              </div>
                            </div>
                          </TableCell>
                          <TableCell className="text-right pr-10">
                            <span className="text-lg font-black text-primary font-headline tabular-nums">
                              {svc.value.toLocaleString("pt-BR", {
                                style: "currency",
                                currency: "BRL",
                              })}
                            </span>
                          </TableCell>
                        </TableRow>
                      ))}
                      <TableRow className="bg-slate-50 shadow-inner">
                        <TableCell className="pl-10 py-12 font-black text-primary text-xl uppercase font-headline tracking-tighter">
                          Faturamento Total do Período
                        </TableCell>
                        <TableCell className="text-right pr-10 py-12 font-black text-emerald-600 text-3xl font-headline tabular-nums">
                          {CETESB_JULY_2026_BILLING.services.length > 0
                            ? CETESB_JULY_2026_BILLING.totalValue.toLocaleString("pt-BR", {
                                style: "currency",
                                currency: "BRL",
                              })
                            : "Não apurado: rubricas indisponíveis"}
                        </TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>

              <div className="space-y-8 text-left">
                <Card className="bg-[#090e24] text-white p-10 rounded-[3rem] relative overflow-hidden shadow-2xl group border-2 border-white/5 h-fit">
                  <div className="absolute top-0 right-0 p-6 opacity-10 group-hover:rotate-12 transition-transform duration-1000">
                    <Zap className="size-48 text-accent" />
                  </div>
                  <div className="relative z-10 space-y-8">
                    <Badge className="bg-accent text-primary border-none text-[9px] font-black uppercase tracking-widest px-4 h-7 flex items-center w-fit shadow-lg">
                      CONFORMIDADE TÉCNICA
                    </Badge>
                    <div className="space-y-4">
                      <h4 className="text-2xl font-black uppercase tracking-tight font-headline">
                        Parecer da Auditoria
                      </h4>
                      <p className="text-base italic text-slate-300 font-medium leading-relaxed">
                        As rubricas e evidências de plantão ainda precisam de conciliação. Este
                        painel não comprova integridade financeira nem recebimento.
                      </p>
                    </div>
                    <div className="pt-6 border-t border-white/10 space-y-4">
                      <div className="flex justify-between items-center text-[10px] font-black uppercase text-white/30">
                        <span>Rastreabilidade</span>
                        <span className="text-emerald-400">Evidências pendentes</span>
                      </div>
                      <Button
                        disabled
                        aria-describedby="fiscal-export-pending"
                        className="w-full h-16 bg-accent hover:opacity-90 text-primary font-black uppercase text-[11px] tracking-widest rounded-2xl shadow-2xl gap-3 btn-hover-effect"
                      >
                        <FileText className="size-5" /> Exportar p/ Fiscalização
                      </Button>
                      <p id="fiscal-export-pending" className="text-sm text-slate-300">
                        Exportação indisponível enquanto as rubricas e os documentos de origem
                        aguardam conciliação.
                      </p>
                    </div>
                  </div>
                </Card>
              </div>
            </div>
          </TabsContent>
        )}

        <TabsContent value="contracts" className="mt-10 focus-visible:ring-0">
          <Card className="card-shadow border-none bg-white rounded-[3rem] overflow-hidden border-2 border-slate-50">
            <CardHeader className="bg-slate-50 border-b p-10 flex flex-col md:flex-row justify-between items-center gap-6">
              <div className="text-left w-full space-y-1">
                <CardTitle className="text-2xl font-black text-primary uppercase font-headline tracking-tighter">
                  {isCorporate ? "Contratos da carteira" : "Contratos da empresa selecionada"}
                </CardTitle>
                <CardDescription className="text-xs font-bold uppercase tracking-[0.3em] text-slate-400">
                  Valores cadastrados no acervo. Consulte as notas para conferir o faturamento
                  efetivo.
                </CardDescription>
              </div>
              <div className="relative w-full md:w-80">
                <Badge className="bg-primary/5 text-primary border-none font-black text-[9px] h-8 px-5 rounded-full">
                  {loadingContracts
                    ? "Consultando…"
                    : contractsError
                      ? "Consulta pendente"
                      : `${catalog.length} registros · ${incomplete} a conferir`}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              {contractsError ? (
                <div role="alert" className="p-8 text-sm text-amber-800">
                  <p>{contractsError}</p>
                  <Button variant="outline" className="mt-3" onClick={refreshContracts}>
                    Tentar novamente
                  </Button>
                </div>
              ) : loadingContracts ? (
                <div className="py-24 text-center flex flex-col items-center gap-4 opacity-20">
                  <Loader2 className="animate-spin size-12 text-primary" />
                  <p className="text-[11px] font-black uppercase tracking-[0.4em]">
                    Cruzando Base de Dados...
                  </p>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-4 border-b px-5 py-4 sm:px-10 text-sm text-slate-800">
                    <label className="flex flex-col gap-1 font-medium">
                      Buscar contrato
                      <input
                        type="search"
                        className="rounded-lg border border-slate-300 px-3 py-2"
                        placeholder="Empresa, título ou situação"
                        value={term}
                        onChange={(e) => setTerm(e.target.value)}
                      />
                    </label>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={pendingOnly}
                        onChange={(e) => setPendingOnly(e.target.checked)}
                      />
                      Conferir valor ou situação
                    </label>
                    <span role="status">
                      {visible.length} de {catalog.length} registros
                    </span>
                    {(term || pendingOnly) && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => {
                          setTerm("");
                          setPendingOnly(false);
                        }}
                      >
                        Limpar filtros
                      </Button>
                    )}
                    <p className="basis-full text-xs text-slate-600">
                      A conferir indica valor ausente ou inconsistente, ou situação não
                      identificada. O zero aparece apenas quando informado no cadastro. Confira o
                      documento e a vigência antes de cobrar.
                    </p>
                  </div>
                  {visible.length === 0 ? (
                    <p className="p-8 text-slate-700">Nenhum contrato encontrado neste recorte.</p>
                  ) : (
                    <Table>
                      <TableHeader className="bg-slate-50/50 text-[10px] font-black uppercase tracking-widest">
                        <TableRow className="hover:bg-transparent border-none">
                          <TableHead className="pl-10 py-6">Empresa / Unidade</TableHead>
                          <TableHead>Título do Acordo</TableHead>
                          <TableHead>Valor cadastrado</TableHead>
                          <TableHead className="text-center">Status SGI</TableHead>
                          <TableHead className="pr-10 text-right"></TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {visible.map((contract) => (
                          <TableRow
                            key={contract.id}
                            className="hover:bg-slate-50 transition-all group border-b last:border-none cursor-pointer"
                          >
                            <TableCell className="pl-10 py-8">
                              <div className="flex items-center gap-5">
                                <div className="size-14 rounded-2xl bg-primary/5 flex items-center justify-center text-primary group-hover:bg-primary group-hover:text-white transition-all shadow-inner group-hover:shadow-2xl group-hover:rotate-6">
                                  <Building2 size={24} />
                                </div>
                                <p className="font-black text-sm text-primary uppercase font-headline tracking-tight">
                                  {contract.companyName}
                                </p>
                              </div>
                            </TableCell>
                            <TableCell className="text-xs font-bold text-slate-500 uppercase tracking-tight">
                              {contract.title || "Sem título"}
                            </TableCell>
                            <TableCell className="text-lg font-black text-primary font-headline tabular-nums">
                              {typeof contract.value === "number" &&
                              Number.isFinite(contract.value) ? (
                                contract.value.toLocaleString("pt-BR", {
                                  style: "currency",
                                  currency: "BRL",
                                })
                              ) : (
                                <span className="text-sm text-amber-800">A conferir</span>
                              )}
                              {contract.fixedMonthly && (
                                <span className="block text-xs text-slate-600">Mensal fixo</span>
                              )}
                            </TableCell>
                            <TableCell className="text-center">
                              <Badge
                                className={
                                  contract.statusLabel === "Ativo"
                                    ? "bg-emerald-100 text-emerald-800"
                                    : "bg-slate-100 text-slate-800"
                                }
                              >
                                {contract.statusLabel || "A conferir"}
                              </Badge>
                            </TableCell>
                            <TableCell className="pr-10 text-right">
                              <Button
                                asChild
                                variant="ghost"
                                size="icon"
                                className="size-12 rounded-2xl text-slate-300 hover:text-primary hover:bg-white hover:shadow-xl transition-all"
                              >
                                <Link
                                  href="/contracts"
                                  aria-label="Abrir acervo de contratos"
                                  title="Abrir acervo de contratos"
                                >
                                  <ChevronRight size={24} />
                                </Link>
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  )}
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {showCetesb && (
          <TabsContent value="sesmt" className="mt-10 focus-visible:ring-0">
            <Card className="card-shadow border-none bg-white rounded-[3rem] overflow-hidden border-2 border-slate-50">
              <CardHeader className="bg-slate-50 border-b p-10 text-left space-y-1">
                <CardTitle className="text-2xl font-black text-primary uppercase font-headline tracking-tighter">
                  Contratos Especialistas (PJ)
                </CardTitle>
                <CardDescription className="text-xs font-bold uppercase tracking-[0.3em] text-slate-400">
                  Time SESMT · CETESB Consolidado 2026 • Alocação e Custos.
                </CardDescription>
              </CardHeader>
              <CardContent className="p-0">
                <Table>
                  <TableHeader className="bg-slate-50/50 text-[10px] uppercase font-black tracking-widest">
                    <TableRow className="hover:bg-transparent border-none">
                      <TableHead className="pl-10 py-6">Profissional / Clínica</TableHead>
                      <TableHead>Contrato ID</TableHead>
                      <TableHead>Carga Horária</TableHead>
                      <TableHead className="pr-10 text-right">Ação</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {CETESB_SESMT_TEAM.map((prof) => (
                      <TableRow
                        key={prof.id}
                        className="hover:bg-slate-50 transition-all border-b last:border-none group"
                      >
                        <TableCell className="pl-10 py-8">
                          <div className="flex items-center gap-6 text-left">
                            <div
                              className={cn(
                                "size-14 rounded-[1.25rem] flex items-center justify-center text-white shadow-2xl transition-all group-hover:scale-110",
                                prof.role === "DOCTOR"
                                  ? "bg-blue-600"
                                  : prof.role === "ENGINEER"
                                    ? "bg-emerald-600"
                                    : "bg-red-600"
                              )}
                            >
                              {prof.role === "DOCTOR" ? (
                                <Stethoscope size={24} />
                              ) : prof.role === "ENGINEER" ? (
                                <Activity size={24} />
                              ) : (
                                <HeartPulse size={24} />
                              )}
                            </div>
                            <div>
                              <p className="font-black text-sm text-primary uppercase font-headline leading-none mb-1.5">
                                {prof.name}
                              </p>
                              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">
                                {prof.specialty}
                              </p>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="font-mono text-sm font-black text-slate-500">
                          {prof.contractId}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant="outline"
                            className="bg-slate-50 border-slate-200 text-slate-700 font-black h-8 px-4 rounded-xl text-[10px] shadow-xs"
                          >
                            {typeof prof.dailyHours === "number"
                              ? `${prof.dailyHours}h / Dia`
                              : prof.dailyHours}
                          </Badge>
                        </TableCell>
                        <TableCell className="pr-10 text-right">
                          <Button
                            asChild
                            variant="ghost"
                            size="icon"
                            className="size-10 rounded-xl text-slate-300 hover:text-primary"
                          >
                            <Link
                              href="/providers"
                              aria-label="Abrir cadastro de prestadores"
                              title="Abrir cadastro de prestadores"
                            >
                              <MoreVertical size={20} />
                            </Link>
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>
        )}
        {isCorporate && (
          <TabsContent value="dre" className="mt-10 focus-visible:ring-0">
            <DreHistoryComparison />
            <DreStatementTab />
          </TabsContent>
        )}
        {isCorporate && (
          <TabsContent value="bank_statement" className="mt-10 focus-visible:ring-0">
            <BankStatementConciliation />
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}
