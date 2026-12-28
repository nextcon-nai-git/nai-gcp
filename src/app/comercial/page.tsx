"use client";

import { parseClaims } from "@/lib/auth/claims";
import { useOperationalTaskList } from "@/hooks/use-pgr-workspace";
import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Calculator,
  ShoppingCart,
  Plus,
  Minus,
  FileText,
  Loader2,
  Sparkles,
  Briefcase,
  Brain,
  LayoutGrid,
  TrendingUp,
  Globe,
  ExternalLink,
  Search,
  Building2,
  Calendar,
  AlertTriangle,
  ArrowRight,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useUser, useFirestore, useDoc, useMemoFirebase } from "@/firebase";
import { doc } from "firebase/firestore";
import { SST_CATALOG } from "@/lib/services-data";
import { serviceQuantity, summarizeScope } from "@/lib/commercial/quote-review";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { NaiQuoteComponent } from "@/components/commercial/nai-quote-component";
import { TaskWorkspace } from "@/components/kanban/task-workspace";
import { ProspectImport } from "@/components/commercial/prospect-import";
import { OpsTask } from "@/types/schema";
import { cn } from "@/lib/utils";

type Oportunidade = {
  numeroContratacao?: string;
  orgaoEntidade?: { razaoSocial?: string };
  objetoCompra?: string;
  dataPublicacaoPncp?: string;
  valorTotalEstimado?: number;
  linkSistemaOrigem?: string;
};

function textoDoEdital(valor: unknown) {
  return typeof valor === "string" ? valor.trim() : "";
}

function dataDoEdital(data?: string) {
  const iso = textoDoEdital(data).match(/^(\d{4})-(\d{2})-(\d{2})(?:T| |$)/);
  if (!iso) return "Não informada";
  const dia = iso[1] + "-" + iso[2] + "-" + iso[3];
  const valor = new Date(dia + "T00:00:00Z");
  return Number.isFinite(valor.getTime()) && valor.toISOString().startsWith(dia)
    ? [iso[3], iso[2], iso[1]].join("/")
    : "Não informada";
}

function linkDoEdital(link?: string) {
  if (typeof link !== "string" || !link.trim()) return null;
  try {
    const destino = new URL(link);
    return destino.protocol === "https:" && !destino.username && !destino.password
      ? destino.href
      : null;
  } catch {
    return null;
  }
}

export default function ComercialPortal() {
  const { user, role, tenantId, companyId, servedCompanies, isUserLoading, userError } = useUser();
  return user && !isUserLoading && !userError ? (
    <React.Suspense fallback={<p role="status">Abrindo o Comercial…</p>}>
      <ComercialSession
        key={JSON.stringify([
          user.uid,
          role,
          tenantId,
          companyId,
          [...new Set(servedCompanies || [])].sort(),
        ])}
      />
    </React.Suspense>
  ) : null;
}

function ComercialSession() {
  const { user } = useUser();
  const db = useFirestore();

  const requestedTab = useSearchParams()?.get("aba");
  const [chosenTab, selectTab] = React.useState("ai");
  const activeTab = requestedTab === "funil" ? "cards" : chosenTab === "cards" ? "ai" : chosenTab;
  function setActiveTab(tab: string) {
    selectTab(tab);
    const url = new URL(window.location.href);
    if (tab === "cards") url.searchParams.set("aba", "funil");
    else if (url.searchParams.get("aba") === "funil") url.searchParams.delete("aba");
    if (url.href !== window.location.href) window.history.replaceState(null, "", url);
  }
  const [selectedServices, setSelectedServices] = React.useState<Record<string, string>>({});

  const [licitacoes, setLicitacoes] = React.useState<Oportunidade[]>([]);
  const [loadingRadar, setLoadingRadar] = React.useState(false);
  const [resumoRadar, setResumoRadar] = React.useState("");
  const [erroRadar, setErroRadar] = React.useState("");

  const profileRef = useMemoFirebase(() => {
    if (!db || !user) return null;
    return doc(db, "users", user.uid);
  }, [db, user]);
  const { data: profile, error: profileError, isLoading: profileLoading } = useDoc(profileRef);

  const isGlobalAdmin = React.useMemo(() => {
    if (!profile) return false;
    const role = (profile.role || "").toUpperCase();
    return (
      role === "SUPER_ADMIN" ||
      (["ADMIN", "OPERATIONS"].includes(role) &&
        !profile.tenantId &&
        (!profile.companyId || profile.companyId === "nextcon"))
    );
  }, [profile]);

  const ownCompany = profile ? parseClaims(profile).tenantId : undefined;
  const scope =
    activeTab === "cards" && profile ? (isGlobalAdmin ? "all" : ownCompany || null) : null;
  const {
    data: commercialTasks,
    error: listError,
    loading: listLoading,
    retry,
  } = useOperationalTaskList<OpsTask>(scope, true, "commercial");

  const loadingTasks = profileLoading || listLoading;
  const taskError =
    profileError?.message ||
    listError ||
    (activeTab === "cards" && !loadingTasks && !scope
      ? "Nenhuma carteira comercial vinculada ao seu perfil."
      : "");

  const quoteScope = React.useMemo(
    () =>
      summarizeScope(
        SST_CATALOG.flatMap((category) => category.services),
        selectedServices
      ),
    [selectedServices]
  );

  const handleUpdateQty = (serviceId: string, delta: number) => {
    setSelectedServices((prev) => {
      const current = serviceQuantity(prev[serviceId]);
      if (current === null) return prev;
      const next = Math.max(0, current + delta);
      if (!Number.isSafeInteger(next)) return prev;
      return { ...prev, [serviceId]: String(next) };
    });
  };

  const buscarLicitacoes = async () => {
    setLoadingRadar(true);
    setErroRadar("");
    setResumoRadar("");
    setLicitacoes([]);

    try {
      const res = await fetch("/api/licitacoes", { signal: AbortSignal.timeout(25000) });
      const json = await res.json();

      if (res.ok && json?.sucesso && Array.isArray(json.oportunidades)) {
        const oportunidades = json.oportunidades.filter(
          (item: unknown) => item && typeof item === "object" && !Array.isArray(item)
        );
        setLicitacoes(oportunidades);
        if (Number.isSafeInteger(json.consultados)) {
          const cobertura = json.parcial ? "Consulta parcial" : "Consulta concluída";
          const aviso = json.indisponivel ? " Algumas páginas do PNCP ficaram indisponíveis." : "";
          setResumoRadar(
            json.fonte === "compras-gov"
              ? `Consulta parcial pelo Compras.gov.br. PNCP indisponível. Publicações dos últimos sete dias consultadas (${json.consultados}). Editais de SST exibidos (${oportunidades.length}). Confira o prazo na origem.`
              : `${cobertura}. Registros consultados no PNCP (${json.consultados}). Editais de SST exibidos (${oportunidades.length}).${aviso}`
          );
        }
        if (oportunidades.length === 0 && json.oportunidades.length > 0) {
          setErroRadar("O portal retornou dados inválidos. Tente novamente.");
        } else if (oportunidades.length === 0 && !Number.isSafeInteger(json.consultados)) {
          setErroRadar("A consulta não encontrou editais de SST nas páginas verificadas.");
        }
      } else {
        setErroRadar(
          typeof json?.erro === "string"
            ? json.erro
            : "Não foi possível consultar os editais. Tente novamente."
        );
      }
    } catch {
      setErroRadar("Não foi possível consultar os editais. Tente novamente.");
    } finally {
      setLoadingRadar(false);
    }
  };

  return (
    <div className="space-y-8 animate-in fade-in duration-500 pb-20">
      <header className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-3xl font-headline font-black text-primary tracking-tight uppercase leading-none">
            Inteligência Comercial
          </h1>
          <p className="text-muted-foreground font-medium uppercase text-[9px] tracking-widest mt-2 flex items-center gap-2">
            <Sparkles className="size-3 text-accent" /> Gestão de oportunidades e vendas de SST
          </p>
        </div>
        <Badge className="bg-primary text-white font-black uppercase text-[10px] tracking-widest h-10 px-4 border border-white/10 shadow-lg">
          MÓDULO VENDAS
        </Badge>
      </header>

      {/* PROPOSTAS ESTRATÉGICAS EM DESTAQUE */}
      <div
        className={cn(
          "grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5",
          activeTab === "cards" && "hidden"
        )}
      >
        <Link href="/comercial/infobip-sipat" className="group">
          <Card className="rounded-3xl border-2 border-orange-200/80 bg-linear-to-br from-white via-orange-50/20 to-orange-100/30 p-6 shadow-md hover:shadow-xl hover:scale-[1.02] transition-all relative overflow-hidden h-full flex flex-col justify-between">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <Badge className="bg-orange-500 text-white font-black text-[9px] uppercase tracking-wider px-3 h-6">
                  PREVENÇÃO
                </Badge>
              </div>
              <h3 className="font-black text-base text-primary uppercase leading-snug group-hover:text-orange-600 transition-colors">
                Semana de prevenção de acidentes
              </h3>
              <p className="text-xs text-slate-600 font-medium">
                Consulte as atividades e a programação da SIPAT.
              </p>
            </div>
            <div className="pt-4 mt-2 border-t border-orange-100 flex items-center justify-between text-xs font-black text-orange-600 uppercase tracking-wider">
              <span>Abrir Proposta Executiva</span>
              <ArrowRight size={14} className="group-hover:translate-x-1 transition-transform" />
            </div>
          </Card>
        </Link>

        <Link href="/comercial/middleware-integrations" className="group">
          <Card className="rounded-3xl border-2 border-emerald-200/80 bg-linear-to-br from-white via-emerald-50/20 to-emerald-100/30 p-6 shadow-md hover:shadow-xl hover:scale-[1.02] transition-all relative overflow-hidden h-full flex flex-col justify-between">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <Badge className="bg-emerald-600 text-white font-black text-[9px] uppercase tracking-wider px-3 h-6">
                  MIDDLEWARE NAI
                </Badge>
              </div>
              <h3 className="font-black text-base text-primary uppercase leading-snug group-hover:text-emerald-700 transition-colors">
                Integrações com o ERP
              </h3>
              <p className="text-xs text-slate-600 font-medium">
                Veja como integrar o cadastro de funcionários e os documentos de SST.
              </p>
            </div>
            <div className="pt-4 mt-2 border-t border-emerald-100 flex items-center justify-between text-xs font-black text-emerald-700 uppercase tracking-wider">
              <span>Ver Proposta & Simulador</span>
              <ArrowRight size={14} className="group-hover:translate-x-1 transition-transform" />
            </div>
          </Card>
        </Link>

        <Link href="/comercial/multidisciplinary-proposal" className="group">
          <Card className="rounded-3xl border-2 border-blue-100 bg-linear-to-br from-white via-blue-50/20 to-blue-100/30 p-6 shadow-md hover:shadow-xl hover:scale-[1.02] transition-all relative overflow-hidden h-full flex flex-col justify-between">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <Badge className="bg-blue-600 text-white font-black text-[9px] uppercase tracking-wider px-3 h-6">
                  IN COMPANY
                </Badge>
              </div>
              <h3 className="font-black text-base text-primary uppercase leading-snug group-hover:text-blue-600 transition-colors">
                Gestão Multidisciplinar Corporativa
              </h3>
              <p className="text-xs text-slate-600 font-medium">
                Consulte as especialidades e a escala de atendimento na empresa.
              </p>
            </div>
            <div className="pt-4 mt-2 border-t border-blue-100 flex items-center justify-between text-xs font-black text-blue-600 uppercase tracking-wider">
              <span>Ver Proposta & Escala</span>
              <ArrowRight size={14} className="group-hover:translate-x-1 transition-transform" />
            </div>
          </Card>
        </Link>

        <Link href="/comercial/construction-proposal" className="group">
          <Card className="rounded-3xl border-2 border-slate-200 bg-linear-to-br from-white via-slate-50 to-slate-100/50 p-6 shadow-md hover:shadow-xl hover:scale-[1.02] transition-all relative overflow-hidden h-full flex flex-col justify-between">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <Badge className="bg-slate-900 text-white font-black text-[9px] uppercase tracking-wider px-3 h-6">
                  OBRAS & ENGENHARIA
                </Badge>
              </div>
              <h3 className="font-black text-base text-primary uppercase leading-snug group-hover:text-slate-900 transition-colors">
                SESMT e ambulatório em obras
              </h3>
              <p className="text-xs text-slate-600 font-medium">
                Planeje a equipe e a estrutura de atendimento do canteiro de obras.
              </p>
            </div>
            <div className="pt-4 mt-2 border-t border-slate-100 flex items-center justify-between text-xs font-black text-slate-700 uppercase tracking-wider">
              <span>Simular Dimensionamento</span>
              <ArrowRight size={14} className="group-hover:translate-x-1 transition-transform" />
            </div>
          </Card>
        </Link>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
        <div className="overflow-x-auto pb-4 scrollbar-thin">
          <TabsList className="flex w-fit bg-muted/50 p-1.5 rounded-2xl h-16">
            <TabsTrigger
              value="ai"
              className="rounded-xl gap-2 text-[10px] font-black uppercase tracking-widest px-6"
            >
              <Brain className="size-4" /> Consultoria NAI (IA)
            </TabsTrigger>
            <TabsTrigger
              value="manual"
              className="rounded-xl gap-2 text-[10px] font-black uppercase tracking-widest px-6"
            >
              <Calculator className="size-4" /> Gerador de Escopo
            </TabsTrigger>
            <TabsTrigger
              value="cards"
              className="rounded-xl gap-2 text-[10px] font-black uppercase tracking-widest px-6"
            >
              <LayoutGrid className="size-4" /> Funil de Vendas
            </TabsTrigger>
            <TabsTrigger
              value="radar"
              className="rounded-xl gap-2 text-[10px] font-black uppercase tracking-widest px-6 text-accent"
            >
              <Globe className="size-4" /> Radar PNCP
            </TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="manual" className="mt-8">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
            <div className="lg:col-span-2 space-y-6">
              <Card className="card-shadow border-none bg-white rounded-[2.5rem] overflow-hidden">
                <CardHeader className="bg-primary/5 border-b pb-6 p-8">
                  <CardTitle className="text-lg font-black text-primary uppercase">
                    Definição de Escopo Técnico
                  </CardTitle>
                  <CardDescription
                    id="quantity-format"
                    className="text-[10px] font-bold uppercase tracking-widest"
                  >
                    Digite números inteiros sem separadores ou use os botões de ajuste.
                  </CardDescription>
                </CardHeader>
                <CardContent className="p-4 sm:p-8">
                  <Accordion type="multiple" className="w-full">
                    {SST_CATALOG.map((category) => (
                      <AccordionItem
                        key={category.id}
                        value={category.id}
                        className="border-b last:border-none"
                      >
                        <AccordionTrigger className="hover:no-underline py-6 group">
                          <div className="flex items-center gap-4 text-left">
                            <div className="p-3 bg-slate-50 rounded-2xl text-primary group-data-[state=open]:bg-primary group-data-[state=open]:text-white transition-all shadow-inner">
                              <Briefcase className="size-5" />
                            </div>
                            <div>
                              <h3 className="font-black text-primary uppercase text-sm">
                                {category.title}
                              </h3>
                              <p className="text-[10px] text-muted-foreground uppercase font-bold tracking-widest">
                                Clique para expandir
                              </p>
                            </div>
                          </div>
                        </AccordionTrigger>
                        <AccordionContent className="pb-6">
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 px-2">
                            {category.services.map((svc) => {
                              const quantity = serviceQuantity(selectedServices[svc.id]);
                              return (
                                <div
                                  key={svc.id}
                                  className="flex flex-wrap gap-y-3 items-center justify-between p-5 bg-slate-50 rounded-3xl border border-slate-100 group hover:border-primary/20 transition-all shadow-xs"
                                >
                                  <div className="flex-1 min-w-28 mr-4">
                                    <p className="font-black text-xs text-primary uppercase leading-tight">
                                      {svc.name}
                                    </p>
                                    <p className="text-[9px] font-black text-slate-400 mt-1 uppercase tracking-tighter">
                                      Unidade: {svc.unit}
                                    </p>
                                  </div>
                                  <div className="flex items-center gap-1 bg-white p-1 rounded-2xl shadow-inner border">
                                    <button
                                      aria-label={`Diminuir quantidade de ${svc.name}`}
                                      disabled={!quantity}
                                      onClick={() => handleUpdateQty(svc.id, -1)}
                                      className="size-9 rounded-xl hover:bg-slate-50 flex items-center justify-center text-slate-500 disabled:opacity-40"
                                    >
                                      <Minus className="size-4" />
                                    </button>
                                    <input
                                      aria-label={`Quantidade de ${svc.name}`}
                                      aria-invalid={quantity === null}
                                      aria-describedby="quantity-format"
                                      inputMode="numeric"
                                      placeholder="0"
                                      className="h-9 w-20 rounded-lg border text-center font-bold text-primary focus-visible:ring-2 focus-visible:ring-primary aria-invalid:border-red-600"
                                      value={selectedServices[svc.id] ?? ""}
                                      onFocus={(event) => event.currentTarget.select()}
                                      onChange={(event) => {
                                        const value = event.currentTarget.value;
                                        setSelectedServices((prev) => ({
                                          ...prev,
                                          [svc.id]: value,
                                        }));
                                      }}
                                    />
                                    <button
                                      aria-label={`Aumentar quantidade de ${svc.name}`}
                                      disabled={
                                        quantity === null || quantity === Number.MAX_SAFE_INTEGER
                                      }
                                      onClick={() => handleUpdateQty(svc.id, 1)}
                                      className="size-9 rounded-xl bg-primary text-white flex items-center justify-center transition-transform active:scale-95 shadow-lg disabled:opacity-40"
                                    >
                                      <Plus className="size-4" />
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </AccordionContent>
                      </AccordionItem>
                    ))}
                  </Accordion>
                </CardContent>
              </Card>
            </div>
            <div className="space-y-6">
              <Card className="card-shadow border-none bg-[#090e24] text-white rounded-[2.5rem] sticky top-24 overflow-hidden shadow-2xl">
                <div className="absolute top-0 right-0 p-6 opacity-5 rotate-12">
                  <ShoppingCart className="size-32" />
                </div>
                <CardHeader className="border-b border-white/5 pb-6 p-8 relative z-10">
                  <CardTitle className="text-xs font-black uppercase text-accent tracking-[0.2em] flex items-center gap-2">
                    <ShoppingCart className="size-4" /> Resumo do Escopo
                  </CardTitle>
                </CardHeader>
                <CardContent className="p-8 space-y-6 relative z-10">
                  <div className="space-y-4">
                    <div className="flex justify-between items-end">
                      <p className="text-[10px] font-black uppercase text-white/40">
                        Itens Selecionados:
                      </p>
                      <h2 className="text-4xl font-black text-accent font-headline tabular-nums">
                        {quoteScope.count ?? "—"}
                      </h2>
                    </div>
                    {quoteScope.error && (
                      <p role="alert" className="text-sm font-medium text-amber-200">
                        {quoteScope.error}
                      </p>
                    )}
                    <div className="p-4 bg-white/5 rounded-2xl border border-white/10">
                      <p className="text-[10px] leading-relaxed text-slate-300 font-medium italic">
                        O NAI usa os serviços selecionados e o perfil da unidade para calcular a
                        proposta.
                      </p>
                    </div>
                  </div>
                  <Button
                    disabled={!quoteScope.count}
                    onClick={() => setActiveTab("ai")}
                    className="w-full h-16 bg-accent text-primary font-black uppercase text-[10px] tracking-widest rounded-2xl shadow-2xl gap-3"
                  >
                    <FileText className="size-5" />
                    Configurar Proposta Final
                  </Button>
                </CardContent>
              </Card>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="ai" forceMount className="mt-8 data-[state=inactive]:hidden">
          <NaiQuoteComponent
            selectedScope={quoteScope.scope}
            onAdjustScope={() => setActiveTab("manual")}
          />
        </TabsContent>

        <TabsContent value="cards" className="mt-8">
          <div className="min-h-[600px] min-w-0 glass-panel rounded-2xl p-3 md:p-6 relative">
            {isGlobalAdmin && (
              <ProspectImport tasks={commercialTasks} ready={!taskError && !loadingTasks} />
            )}
            {taskError ? (
              <div role="alert" className="p-6 text-destructive">
                Não foi possível carregar os cards. {taskError}
                {listError && (
                  <Button type="button" variant="outline" className="ml-3" onClick={retry}>
                    Tentar novamente
                  </Button>
                )}
              </div>
            ) : loadingTasks && !commercialTasks.length ? (
              <div className="flex flex-col items-center justify-center gap-6 py-24">
                <Loader2 className="size-12 animate-spin text-primary opacity-20" />
                <p className="text-[10px] font-black uppercase tracking-widest text-primary/40">
                  Sincronizando Funil Comercial...
                </p>
              </div>
            ) : (
              <>
                {commercialTasks.filter((task) => task.status !== "prospecting").length === 50 && (
                  <p className="mb-3 text-sm">Exibindo as 50 propostas mais recentes.</p>
                )}
                <TaskWorkspace key={scope} tasks={commercialTasks} boardType="commercial" />
              </>
            )}
          </div>
        </TabsContent>

        <TabsContent
          value="radar"
          className="mt-8 space-y-8 animate-in slide-in-from-bottom-4 duration-500"
        >
          <Card className="card-shadow border-none bg-white rounded-[2.5rem] overflow-hidden">
            <CardHeader className="bg-slate-50 border-b p-8 md:p-10 flex flex-col md:flex-row justify-between items-start md:items-center gap-6">
              <div className="space-y-2">
                <div className="flex items-center gap-3">
                  <div className="p-3 bg-primary text-white rounded-2xl shadow-xl shadow-primary/20">
                    <Globe className="size-6" />
                  </div>
                  <CardTitle className="text-2xl font-headline font-black text-primary uppercase tracking-tight">
                    Radar de Editais SST
                  </CardTitle>
                </div>
                <CardDescription className="text-sm font-medium text-slate-400">
                  Pregões eletrônicos, dispensas e credenciamentos do PNCP. Até três páginas por
                  modalidade e 15 resultados por consulta.
                </CardDescription>
              </div>
              <Button
                onClick={buscarLicitacoes}
                disabled={loadingRadar}
                className="gradient-nextcon text-white h-14 px-8 rounded-2xl font-black uppercase text-[10px] tracking-widest shadow-xl gap-3"
              >
                {loadingRadar ? (
                  <Loader2 className="size-5 animate-spin" />
                ) : (
                  <Search className="size-5" />
                )}
                Capturar Oportunidades
              </Button>
            </CardHeader>
            <CardContent className="p-8 md:p-10 min-h-[400px]">
              {resumoRadar && (
                <p role="status" className="mb-4 text-sm text-slate-700">
                  {resumoRadar}
                </p>
              )}
              {erroRadar && (
                <div className="p-6 bg-red-50 border border-red-100 rounded-3xl flex items-center gap-4 text-red-700 mb-8 shadow-inner">
                  <AlertTriangle className="size-6 shrink-0" />
                  <p className="text-sm font-bold italic">{erroRadar}</p>
                </div>
              )}

              {(erroRadar || resumoRadar) && (
                <nav
                  aria-label="Buscas diretas no PNCP"
                  className="mb-6 flex flex-wrap items-center gap-2 text-sm text-slate-700"
                >
                  <span>Pesquisar diretamente no PNCP</span>
                  {["Saúde ocupacional", "Segurança do trabalho", "PCMSO", "LTCAT", "PGR"].map(
                    (q) => (
                      <a
                        key={q}
                        href={`https://pncp.gov.br/app/editais?q=${encodeURIComponent(q)}&status=recebendo_proposta&pagina=1`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="rounded-full border border-slate-300 px-3 py-2 font-semibold text-blue-800 hover:underline"
                      >
                        {q}
                      </a>
                    )
                  )}
                </nav>
              )}
              {licitacoes.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
                  {licitacoes.map((item, index) => {
                    const destino = linkDoEdital(item.linkSistemaOrigem);
                    return (
                      <div
                        key={index}
                        className="p-6 bg-white rounded-[2.5rem] border border-slate-100 hover:border-primary/20 transition-all flex flex-col group shadow-xs"
                      >
                        <div className="flex justify-between items-start mb-4">
                          <Badge
                            variant="outline"
                            className="bg-slate-50 border-primary/10 text-primary/60 text-[8px] font-black uppercase h-6 px-3"
                          >
                            ID:{" "}
                            {typeof item.numeroContratacao === "number"
                              ? item.numeroContratacao
                              : textoDoEdital(item.numeroContratacao) || "PNCP"}
                          </Badge>
                          <Badge className="bg-emerald-100 text-emerald-700 border-none text-[8px] font-black uppercase h-6 px-3">
                            Conferir prazo
                          </Badge>
                        </div>

                        <div className="flex items-center gap-3 mb-4">
                          <Building2 className="size-4 text-slate-400" />
                          <h3 className="font-black text-primary uppercase text-[11px] leading-tight line-clamp-2">
                            {textoDoEdital(item.orgaoEntidade?.razaoSocial) || "Órgão Público"}
                          </h3>
                        </div>

                        <p className="text-xs text-slate-500 font-medium italic leading-relaxed line-clamp-3 mb-8 bg-slate-50 p-4 rounded-2xl border-2 border-dashed">
                          {textoDoEdital(item.objetoCompra) || "Objeto não informado"}
                        </p>

                        <div className="mt-auto space-y-4 pt-4 border-t border-dashed">
                          <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-1">
                              <p className="text-[8px] font-black text-slate-400 uppercase flex items-center gap-1">
                                <Calendar size={10} /> Publicação
                              </p>
                              <p className="text-[10px] font-bold text-primary">
                                {dataDoEdital(item.dataPublicacaoPncp)}
                              </p>
                            </div>
                            <div className="space-y-1 text-right">
                              <p className="text-[8px] font-black text-slate-400 uppercase flex items-center gap-1 justify-end">
                                <TrendingUp size={10} /> Estimado
                              </p>
                              <p className="text-[10px] font-bold text-accent">
                                {typeof item.valorTotalEstimado === "number" &&
                                Number.isFinite(item.valorTotalEstimado) &&
                                item.valorTotalEstimado > 0
                                  ? item.valorTotalEstimado.toLocaleString("pt-BR", {
                                      style: "currency",
                                      currency: "BRL",
                                    })
                                  : "A consultar"}
                              </p>
                            </div>
                          </div>
                          {destino ? (
                            <Button
                              variant="ghost"
                              className="w-full h-11 bg-primary/5 hover:bg-primary hover:text-white rounded-xl font-black uppercase text-[9px] tracking-widest transition-all gap-2"
                              asChild
                            >
                              <a href={destino} target="_blank" rel="noopener noreferrer">
                                Ver Edital Completo <ExternalLink className="size-3" />
                              </a>
                            </Button>
                          ) : (
                            <p className="text-xs text-slate-600">
                              Consulte o número do edital no PNCP para confirmar o prazo.
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : resumoRadar && !erroRadar ? (
                <p className="py-4 text-slate-700">
                  Nenhum edital de SST no recorte consultado. Amplie a busca pelos termos acima.
                </p>
              ) : !loadingRadar && !erroRadar ? (
                <div className="flex flex-col items-center justify-center py-24 opacity-20 text-center space-y-6">
                  <div className="p-8 bg-slate-50 rounded-full shadow-inner">
                    <Globe size={64} className="text-primary" />
                  </div>
                  <div className="max-w-xs">
                    <p className="text-xl font-black uppercase tracking-[0.2em] text-primary leading-tight">
                      Radar em Standby
                    </p>
                    <p className="text-xs font-bold mt-2">
                      Clique no botão superior para escanear oportunidades no setor público.
                    </p>
                  </div>
                </div>
              ) : null}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
