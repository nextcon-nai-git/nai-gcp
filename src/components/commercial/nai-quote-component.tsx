"use client";
import { getActionIdToken } from "@/lib/auth/action-token";

import * as React from "react";
import {
  Bot,
  CheckCircle2,
  Loader2,
  Sparkles,
  Zap,
  Download,
  ChevronRight,
  LayoutGrid,
  TrendingDown,
  Scale,
  Calendar,
  ShieldCheck,
} from "lucide-react";
import { gerarOrcamentoComNai } from "@/actions/nai-quote";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { useUser, useFirestore, useDoc, useMemoFirebase } from "@/firebase";
import { collection, doc, addDoc } from "firebase/firestore";
import { cn } from "@/lib/utils";
import { parseClaims } from "@/lib/auth/claims";
import { notifyTaskUpdated } from "@/lib/task-updates";
import { createQuotePdf, quoteActivities } from "@/lib/commercial/quote-pdf";
import { normalizePackagePrices } from "@/lib/commercial/quote-review";
import type { OrcamentoOutput } from "@/ai/flows/nai-quote-flow";
import { NaiSalesPitch } from "./nai-sales-pitch";

type ReviewedQuote = OrcamentoOutput & { company: string; scope: string };
const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

export function NaiQuoteComponent({
  selectedScope,
  onAdjustScope,
}: {
  selectedScope: string | null;
  onAdjustScope: () => void;
}) {
  const { toast } = useToast();
  const { user } = useUser();
  const db = useFirestore();

  const [formData, setFormData] = React.useState({
    nomeEmpresa: "",
    nomeSolicitante: "",
    setor: "",
    cidade: "",
    estado: "",
    telefone: "",
    quantidadeFuncionarios: "",
    grauDeRisco: "1",
    necessidades: "",
  });

  const [loading, setLoading] = React.useState(false);
  const submitting = React.useRef(false);
  const revision = React.useRef(0);
  const waiting = React.useRef<AbortController | null>(null);
  const [generating, setGenerating] = React.useState(false);
  const [notice, setNotice] = React.useState("");
  // A previous request must not create a card or finish exporting after any edit.
  React.useLayoutEffect(
    () => () => {
      revision.current += 1;
      waiting.current?.abort();
    },
    [formData, selectedScope]
  );
  const mounted = React.useRef(false);
  React.useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [generated, setOrcamento] = React.useState<{
    input: typeof formData;
    quote: ReviewedQuote;
  } | null>(null);
  const [changed, setChanged] = React.useState(false);
  const orcamento =
    generated?.input === formData && generated.quote.scope === selectedScope
      ? generated.quote
      : null;

  const profileRef = useMemoFirebase(() => {
    if (!db || !user) return null;
    return doc(db, "users", user.uid);
  }, [db, user]);
  const { data: profile } = useDoc(profileRef);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!user || submitting.current || selectedScope === null) return;
    submitting.current = true;
    setLoading(true);
    setOrcamento(null);
    setChanged(false);
    setNotice("");
    // A new generation can change prices even when the form and scope have not changed.
    revision.current += 1;
    const submitted = revision.current;
    const outdated = () => submitted !== revision.current;

    // The server action cannot be revoked. Only stop waiting before a card write starts.
    const controller = new AbortController();
    waiting.current = controller;
    setGenerating(true);
    const { signal } = controller;
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 90000);
    const stopped = new Promise<never>((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
    try {
      const token = await Promise.race([getActionIdToken(), stopped]);
      signal.throwIfAborted();
      if (outdated()) return;
      const res = await Promise.race([
        gerarOrcamentoComNai(
          {
            ...formData,
            servicosDesejados: selectedScope || undefined,
            quantidadeFuncionarios: Number(formData.quantidadeFuncionarios),
            grauDeRisco: Number(formData.grauDeRisco) as 1 | 2 | 3 | 4,
          },
          token
        ),
        stopped,
      ]);
      signal.throwIfAborted();
      clearTimeout(timeout);
      waiting.current = null;
      if (mounted.current) setGenerating(false);
      if (outdated()) return;
      if (res.sucesso && res.orcamento) {
        const pacotes = normalizePackagePrices(res.orcamento.pacotes);
        if (!pacotes) {
          setNotice(
            "A proposta contém um preço inválido. Nenhum card foi criado. Gere outra proposta para conferir os valores."
          );
          return;
        }
        setOrcamento({
          input: formData,
          quote: { ...res.orcamento, pacotes, company: formData.nomeEmpresa, scope: selectedScope },
        });

        if (db && profile) {
          const companyId = parseClaims(profile).tenantId || "leads";
          const reference = pacotes[1] ?? pacotes[0];
          const taskData = {
            title: `Proposta de Elite: ${formData.nomeEmpresa}`,
            companyId,
            companyName: formData.nomeEmpresa,
            type: "comercial",
            status: "to_review",
            priority: "high",
            origin: "commercial_ai",
            createdAt: new Date().toISOString(),
            createdBy: user.uid,
            description: [
              formData.setor,
              formData.quantidadeFuncionarios && formData.quantidadeFuncionarios + " vidas",
              "Grau de risco " + formData.grauDeRisco,
              selectedScope,
              reference &&
                `Implementação de referência do pacote ${reference.nome} por ${currency.format(reference.valorImplementacao)}.`,
              reference?.valorMensal != null &&
                `Mensalidade de referência de ${currency.format(reference.valorMensal)}.`,
              reference ? "Confirmar valores e escopo antes do envio." : "Valores a conferir.",
            ]
              .filter(Boolean)
              .join("\n"),
            ...(reference ? { totalValue: reference.valorImplementacao } : {}),
          };

          const tasksRef = collection(db, "companies", companyId, "tasks");
          try {
            await addDoc(tasksRef, taskData);
            if (!mounted.current) return;
            notifyTaskUpdated();
            if (outdated()) return;
          } catch {
            if (outdated()) return;
            toast({
              variant: "destructive",
              title: "Proposta gerada",
              description: "O card não foi salvo no funil. A proposta está disponível nesta tela.",
            });
            return;
          }

          toast({
            title: "Dossiê Gerado!",
            description: "A NAI estruturou a proposta e criou o card no Funil de Vendas.",
          });
        } else {
          toast({
            variant: "destructive",
            title: "Proposta gerada",
            description:
              "O card não foi salvo no funil. Confira a sessão e o acesso à carteira comercial.",
          });
        }
      } else {
        toast({ variant: "destructive", title: "Falha na NAI", description: res.mensagem });
      }
    } catch {
      if (!outdated())
        setNotice(
          signal.aborted
            ? timedOut
              ? "Tempo limite de 90 segundos atingido. Nenhum card criado. Tente novamente."
              : "Espera interrompida. Nenhum card criado nesta tentativa."
            : "Não foi possível gerar a proposta. Confira sua conexão e seu acesso e tente novamente."
        );
    } finally {
      clearTimeout(timeout);
      waiting.current = null;
      submitting.current = false;
      if (mounted.current) {
        setGenerating(false);
        setLoading(false);
        setChanged(outdated());
      }
    }
  }

  return (
    <div className="space-y-12 pb-20">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-12 animate-in fade-in duration-500">
        <div className="lg:col-span-1 space-y-8">
          <NaiSalesPitch />
          <Card className="border-none shadow-xl bg-white rounded-[2.5rem] overflow-hidden h-fit">
            <div className="p-8 bg-primary text-white">
              <div className="flex items-center gap-3 mb-2">
                <div className="p-2 bg-white/10 rounded-lg">
                  <Sparkles className="size-5 text-accent" />
                </div>
                <h3 className="text-xl font-headline font-black uppercase">Ficha Prospect</h3>
              </div>
              <p className="text-white/60 text-[10px] font-bold uppercase tracking-widest leading-tight">
                Configuração de Proposta Comercial.
              </p>
            </div>
            <CardContent className="p-8">
              <form onSubmit={handleSubmit} className="space-y-5">
                <fieldset className="space-y-4" disabled={loading && !generating}>
                  <div className="space-y-1">
                    <label className="text-[9px] font-black uppercase text-slate-400 tracking-widest ml-1">
                      Razão Social
                    </label>
                    <Input
                      required
                      className="h-11 bg-slate-50 border-none rounded-xl font-bold shadow-inner"
                      aria-label="Razão Social"
                      value={formData.nomeEmpresa}
                      onChange={(e) => setFormData({ ...formData, nomeEmpresa: e.target.value })}
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-[9px] font-black uppercase text-slate-400 tracking-widest ml-1">
                      Setor / Atividade
                    </label>
                    <Input
                      required
                      placeholder="Ex: Construção Civil"
                      className="h-11 bg-slate-50 border-none rounded-xl font-bold shadow-inner"
                      aria-label="Setor / Atividade"
                      value={formData.setor}
                      onChange={(e) => setFormData({ ...formData, setor: e.target.value })}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-[9px] font-black uppercase text-slate-400 tracking-widest ml-1">
                        Vidas
                      </label>
                      <Input
                        required
                        type="number"
                        min={1}
                        step={1}
                        className="h-11 bg-slate-50 border-none rounded-xl font-bold shadow-inner"
                        aria-label="Vidas"
                        value={formData.quantidadeFuncionarios}
                        onChange={(e) =>
                          setFormData({ ...formData, quantidadeFuncionarios: e.target.value })
                        }
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[9px] font-black uppercase text-slate-400 tracking-widest ml-1">
                        Grau de Risco
                      </label>
                      <select
                        className="w-full h-11 bg-slate-50 border-none rounded-xl px-4 text-[11px] font-bold shadow-inner"
                        aria-label="Grau de Risco"
                        value={formData.grauDeRisco}
                        onChange={(e) => setFormData({ ...formData, grauDeRisco: e.target.value })}
                      >
                        <option value="1">Grau 1</option>
                        <option value="2">Grau 2</option>
                        <option value="3">Grau 3</option>
                        <option value="4">Grau 4</option>
                      </select>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[9px] font-black uppercase text-slate-400 tracking-widest ml-1">
                      Necessidades / Dores
                    </label>
                    {selectedScope && (
                      <p
                        className="whitespace-pre-line text-sm"
                        aria-label="Escopo selecionado no catálogo"
                      >
                        {selectedScope}
                      </p>
                    )}
                    <Textarea
                      required
                      placeholder="Ex: Auditoria eSocial pendente, renovação PGR..."
                      className="min-h-[80px] bg-slate-50 border-none rounded-xl p-3 text-xs font-medium shadow-inner"
                      aria-label="Necessidades / Dores"
                      value={formData.necessidades}
                      onChange={(e) => setFormData({ ...formData, necessidades: e.target.value })}
                    />
                  </div>
                </fieldset>

                {selectedScope === null && (
                  <div role="alert" className="space-y-2 text-sm text-red-800">
                    <p>Corrija as quantidades no Gerador de Escopo para gerar a proposta.</p>
                    <Button type="button" variant="outline" onClick={onAdjustScope}>
                      Ajustar Escopo
                    </Button>
                  </div>
                )}
                <Button
                  type="submit"
                  disabled={loading || selectedScope === null}
                  className="w-full h-14 bg-primary text-white font-black uppercase text-xs tracking-widest rounded-2xl shadow-xl gap-3"
                >
                  {loading ? (
                    <Loader2 className="size-5 animate-spin" />
                  ) : (
                    <Zap className="size-5 text-accent" />
                  )}
                  Gerar Proposta de Elite
                </Button>
                {generating && (
                  <Button type="button" variant="outline" onClick={() => waiting.current?.abort()}>
                    Interromper espera
                  </Button>
                )}
                {notice && (
                  <p role="status" className="text-sm text-slate-800">
                    {notice}
                  </p>
                )}
              </form>
            </CardContent>
          </Card>
        </div>

        <div className="lg:col-span-2">
          {!orcamento && !loading && (generated || changed) && (
            <p
              role="status"
              className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
            >
              Os dados da proposta mudaram. Gere uma nova versão para exportar o PDF. Os cards
              anteriores permanecem no funil.
            </p>
          )}
          {!orcamento && !loading && (
            <div className="h-full min-h-[600px] flex flex-col items-center justify-center text-center space-y-6 border-2 border-dashed rounded-[3rem] p-20 bg-white shadow-inner">
              <Bot className="size-32 text-primary mb-4" />
              <div className="space-y-2 max-w-sm">
                <p className="text-2xl font-black uppercase text-primary tracking-widest leading-tight">
                  Configurador de Propostas
                </p>
                <p className="text-sm font-bold text-slate-400">
                  Preencha a ficha da empresa para gerar uma proposta. O NAI cria um card para
                  revisão no funil de vendas.
                </p>
              </div>
            </div>
          )}

          {loading && (
            <div className="h-full min-h-[600px] flex flex-col items-center justify-center text-center space-y-8 bg-white rounded-[3rem] shadow-inner border">
              <Loader2 className="size-24 animate-spin text-primary opacity-20" />
              <div className="space-y-2">
                <p className="text-sm font-black uppercase tracking-[0.3em] text-primary animate-pulse">
                  {generating ? "Elaborando proposta e cronograma…" : "Salvando o card no funil…"}
                </p>
              </div>
            </div>
          )}

          {orcamento && !loading && (
            <div className="space-y-8 animate-in slide-in-from-right-4 duration-500">
              <Card className="p-8 space-y-3">
                <CardTitle>Proposta para {orcamento.company}</CardTitle>
                <p>{orcamento.propostaExecutiva.apresentacao}</p>
                <p>{orcamento.propostaExecutiva.justificativaNormativa}</p>
                <p>{orcamento.propostaExecutiva.analiseImpactoFinanceiro}</p>
              </Card>
              {/* ROI & ECONOMIA */}
              <Card className="border-none shadow-2xl bg-[#090e24] text-white rounded-[2.5rem] p-10 relative overflow-hidden group">
                <div className="absolute top-0 right-0 p-8 opacity-10 group-hover:scale-110 transition-transform duration-1000">
                  <TrendingDown className="size-48 text-accent" />
                </div>
                <div className="relative z-10 space-y-6">
                  <div className="flex items-center gap-3">
                    <div className="p-3 bg-accent rounded-2xl text-primary shadow-xl shadow-accent/20">
                      <Scale className="size-6" />
                    </div>
                    <h3 className="text-xl font-black uppercase tracking-tight text-accent font-headline">
                      Impacto e ROI Estimado
                    </h3>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-8 items-center">
                    <div className="p-6 bg-white/5 rounded-4xl border border-white/10 backdrop-blur-xs">
                      <p className="text-[10px] font-black uppercase text-white/40 mb-2">
                        Economia anual estimada
                      </p>
                      <h2 className="text-4xl font-black text-emerald-400 font-headline">
                        {currency.format(orcamento.roiEstimado.valorEconomiaAnual)}
                      </h2>
                      <div className="flex items-center gap-2 mt-3">
                        <ShieldCheck className="size-3 text-emerald-400" />
                        <span className="text-[9px] font-bold uppercase text-white/60">
                          Estimativa sujeita a revisão comercial
                        </span>
                      </div>
                    </div>
                    <p className="text-sm italic text-slate-300 leading-relaxed font-medium">
                      {orcamento.roiEstimado.descricaoBeneficio}
                    </p>
                  </div>
                </div>
              </Card>

              {/* PACOTES DE SERVIÇO */}
              <div className="space-y-4">
                <h3 className="text-[10px] font-black uppercase text-slate-400 tracking-widest ml-4 flex items-center gap-2">
                  <LayoutGrid className="size-3" /> Opções de Investimento
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {orcamento.pacotes.map((pacote, i) => (
                    <Card
                      key={i}
                      className={cn(
                        "border-none shadow-xs rounded-4xl overflow-hidden transition-all hover:scale-[1.02]",
                        i === 1
                          ? "ring-2 ring-primary bg-white shadow-xl"
                          : "bg-slate-50 opacity-90"
                      )}
                    >
                      <CardHeader
                        className={cn(
                          "p-6 text-center",
                          i === 1 ? "bg-primary text-white" : "bg-slate-100"
                        )}
                      >
                        <CardTitle className="text-xs font-black uppercase tracking-widest">
                          {pacote.nome}
                        </CardTitle>
                        <p className="text-[10px] font-bold mt-1 opacity-70">{pacote.destaque}</p>
                      </CardHeader>
                      <CardContent className="p-6 space-y-6">
                        <div className="space-y-2 min-h-[120px]">
                          {pacote.servicosInclusos.map((s, idx) => (
                            <div
                              key={idx}
                              className="flex gap-2 items-start text-[10px] font-bold text-slate-600"
                            >
                              <CheckCircle2 className="size-3 text-emerald-500 shrink-0 mt-0.5" />
                              <span>{s}</span>
                            </div>
                          ))}
                        </div>
                        <div className="pt-4 border-t border-dashed text-center">
                          <p className="text-[8px] font-black text-slate-400 uppercase mb-1">
                            Implementação
                          </p>
                          <h4 className="text-xl font-black text-primary">
                            {currency.format(pacote.valorImplementacao)}
                          </h4>
                          {pacote.valorMensal != null && (
                            <Badge className="bg-accent text-primary font-black text-[8px] mt-2">
                              + {currency.format(pacote.valorMensal)} / mês
                            </Badge>
                          )}
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              </div>

              {/* CRONOGRAMA */}
              <Card className="card-shadow border-none bg-white rounded-[2.5rem] overflow-hidden">
                <CardHeader className="bg-slate-50 border-b p-8 flex flex-row items-center justify-between">
                  <div className="flex items-center gap-3">
                    <Calendar className="size-5 text-primary" />
                    <CardTitle className="text-sm font-black uppercase text-primary">
                      Fluxo de Implantação 2026
                    </CardTitle>
                  </div>
                </CardHeader>
                <CardContent className="p-8">
                  <div className="space-y-6">
                    {orcamento.cronograma.map((item, i) => (
                      <div key={i} className="flex gap-6 group">
                        <div className="flex flex-col items-center">
                          <div className="size-8 rounded-full bg-primary text-white flex items-center justify-center font-black text-[10px] shadow-lg group-hover:scale-110 transition-transform">
                            {i + 1}
                          </div>
                          {i < orcamento.cronograma.length - 1 && (
                            <div className="w-0.5 flex-1 bg-slate-100 my-2" />
                          )}
                        </div>
                        <div className="pb-8">
                          <div className="flex items-center gap-3 mb-2">
                            <h4 className="font-black text-primary uppercase text-sm">
                              {item.fase}
                            </h4>
                            <Badge
                              variant="outline"
                              className="text-[8px] font-black border-slate-200"
                            >
                              {item.prazo}
                            </Badge>
                          </div>
                          <ul className="space-y-2">
                            {quoteActivities(item).map((act: string, idx: number) => (
                              <li
                                key={idx}
                                className="text-[11px] text-slate-500 font-medium flex items-center gap-2"
                              >
                                <ChevronRight className="size-3 text-accent" /> {act}
                              </li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>

              {/* INSIGHT ESTRATÉGICO */}
              <div className="p-6 bg-accent text-primary rounded-4xl border-2 border-primary/5 flex gap-4 items-start shadow-xl">
                <Sparkles className="size-6 shrink-0 mt-1" />
                <div className="space-y-1">
                  <h4 className="font-black uppercase text-xs tracking-widest">
                    Dica Estratégica NAI:
                  </h4>
                  <p className="text-sm italic font-medium leading-relaxed">
                    {orcamento.dicaEstrategica}
                  </p>
                </div>
              </div>

              <div className="flex gap-3 pt-4">
                <Button
                  variant="outline"
                  onClick={onAdjustScope}
                  className="flex-1 h-14 rounded-2xl font-black uppercase text-[10px] border-primary text-primary"
                >
                  Ajustar Escopo
                </Button>
                <Button
                  onClick={async () => {
                    const requested = revision.current;
                    try {
                      const pdf = await createQuotePdf(
                        orcamento.company,
                        orcamento.scope,
                        orcamento
                      );
                      if (requested === revision.current) pdf.save("Proposta-NEXTCON.pdf");
                    } catch {
                      if (requested !== revision.current) return;
                      toast({
                        variant: "destructive",
                        title: "Não foi possível exportar a proposta",
                      });
                    }
                  }}
                  className="flex-1 h-14 rounded-2xl bg-primary text-white font-black uppercase text-[10px] shadow-2xl gap-2"
                >
                  <Download className="size-4 text-accent" /> Exportar Dossiê PDF
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
