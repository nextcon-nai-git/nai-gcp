"use client";

import { getActionIdToken } from "@/lib/auth/action-token";
import React, { useEffect, useRef, useState } from "react";
import { useUser } from "@/firebase";
import {
  FileText,
  Sparkles,
  Upload,
  Download,
  Copy,
  CheckCircle2,
  AlertTriangle,
  Clock,
  Plus,
  Trash2,
  ExternalLink,
  ShieldCheck,
  Stethoscope,
  Building2,
  Layers,
  FileSpreadsheet,
  HelpCircle,
} from "lucide-react";
import { Card, CardHeader, CardTitle, CardContent, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import {
  CASSI_COMMON_PROCEDURES,
  CassiGuideData,
  CassiProcedureItem,
  CassiExpenseItem,
  CassiAttachmentItem,
  generateCassiRpaScript,
} from "@/lib/cassi-automation";
import { REAL_PROVIDERS } from "@/lib/real-data";

function procedureTotal(quantity: number, unitValue: number) {
  const cents = Math.round(unitValue * 100);
  if (
    !Number.isSafeInteger(quantity) ||
    quantity < 1 ||
    !Number.isFinite(unitValue) ||
    unitValue < 0 ||
    !Number.isSafeInteger(cents * quantity) ||
    Math.abs(unitValue - cents / 100) > Number.EPSILON * Math.max(1, Math.abs(unitValue)) * 4
  )
    return Number.NaN;
  return (cents * quantity) / 100;
}
const displayMoney = (value: number) => (Number.isFinite(value) ? value.toFixed(2) : "—");

async function abortable<T>(task: Promise<T>, signal: AbortSignal): Promise<T> {
  let cancel = () => {};
  const cancellation = new Promise<never>((_resolve, reject) => {
    cancel = () => reject(signal.reason);
    if (signal.aborted) cancel();
    else signal.addEventListener("abort", cancel, { once: true });
  });
  try {
    return await Promise.race([task, cancellation]);
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

export default function CassiBillingPage() {
  const { user, role, companyId, tenantId, isUserLoading, userError } = useUser();
  if (isUserLoading) return <p role="status">Verificando acesso ao faturamento CASSI…</p>;
  if (userError) return <p role="alert">Não foi possível verificar o acesso. Atualize a página.</p>;
  if (!user) return <p>Entre no NAI para preparar a guia CASSI.</p>;
  return <CassiBillingSession key={JSON.stringify([user.uid, role, companyId, tenantId])} />;
}

function CassiBillingSession() {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState("preenchimento");
  const active = useRef(true);
  const pendingXml = useRef<AbortController | null>(null);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      pendingXml.current?.abort();
      pendingXml.current = null;
    };
  }, []);

  // Formulário da Guia CASSI
  const [guideType, setGuideType] = useState<"SP_SADT" | "INTERNACAO" | "HONORARIOS">("SP_SADT");
  const [authNumber, setAuthNumber] = useState("");
  const [authDate, setAuthDate] = useState("");
  const [providerGuideNumber, setProviderGuideNumber] = useState("");
  const [passwordValidity, setPasswordValidity] = useState("");

  // Beneficiário
  const [cardNumber, setCardNumber] = useState("");
  const [cardValidity, setCardValidity] = useState("");
  const [beneficiaryName, setBeneficiaryName] = useState("");
  const [cns, setCns] = useState("");
  const [isNewborn, setIsNewborn] = useState(false);
  const [xmlFields, setXmlFields] = useState<Record<string, string>>({});
  const [exporting, setExporting] = useState(false);

  // Executante & Solicitante
  const [selectedProviderId, setSelectedProviderId] = useState("");
  const [operatorCode, setOperatorCode] = useState("");
  const [cnesCode, setCnesCode] = useState("");
  const [contractedName] = useState("NXC SAÚDE EMPRESARIAL LTDA");

  const [doctorName, setDoctorName] = useState("");
  const [councilType, setCouncilType] = useState("CRM");
  const [councilNumber, setCouncilNumber] = useState("");
  const [councilUf, setCouncilUf] = useState("");
  const [cboCode, setCboCode] = useState("");

  // Atendimento & CID
  const [attendanceType, setAttendanceType] = useState("01 - Consulta");
  const [careCharacter, setCareCharacter] = useState<"1" | "2">("1");
  const [consultationType] = useState("1 - Primeira Consulta");
  const [accidentIndication] = useState("0 - Não Acidente");
  const [primaryCid, setPrimaryCid] = useState("");
  const [secondaryCid, setSecondaryCid] = useState("");

  // Procedimentos
  const [procedures, setProcedures] = useState<CassiProcedureItem[]>([]);
  const nextProcedureId = useRef(0);

  // Despesas adicionais
  const [expenses] = useState<CassiExpenseItem[]>([]);

  // Anexos
  const [attachments] = useState<CassiAttachmentItem[]>([]);

  // Lista de guias em acompanhamento (Workflow CASSI)
  const [trackedGuides] = useState<
    Array<{
      id: string;
      providerGuideNumber: string;
      beneficiaryName: string;
      guideType: string;
      authNumber: string;
      status: string;
      daysRemaining: number;
      total: number;
      date: string;
      hasPendingDocs: boolean;
    }>
  >([]);

  const handleSelectProvider = (provId: string) => {
    setSelectedProviderId(provId);
    const prov = REAL_PROVIDERS.find((p) => p.id === provId);
    if (prov) {
      setDoctorName(prov.displayName || prov.name);
      setCouncilNumber(prov.councilNumber?.replace(/\D/g, "") || "");
      setCouncilUf(prov.ufCouncil || "");
      if (prov.profession?.includes("Fisioterap")) {
        setCouncilType("CREFITO");
        setCboCode("223605");
      } else if (prov.profession?.includes("Psicól")) {
        setCouncilType("CRP");
        setCboCode("251510");
      } else if (prov.profession?.includes("Enferm")) {
        setCouncilType("COREN");
        setCboCode("223505");
      } else {
        setCouncilType("CRM");
        setCboCode("225125");
      }
    }
  };

  const handleAddProcedure = (proc: (typeof CASSI_COMMON_PROCEDURES)[0]) => {
    const newItem: CassiProcedureItem = {
      id: `proc_${++nextProcedureId.current}`,
      code: proc.code,
      description: proc.description,
      isPackage: false,
      date: "",
      quantity: 1,
      unitValue: proc.defaultPrice,
      totalValue: proc.defaultPrice,
    };
    setProcedures((list) => [...list, newItem]);
    toast({
      title: "Procedimento Adicionado!",
      description: `${proc.code} - ${proc.description}`,
    });
  };

  const handleRemoveProcedure = (id: string) => {
    setProcedures((list) => list.filter((p) => p.id !== id));
  };

  const handleQuantityChange = (id: string, qty: number) => {
    setProcedures((list) =>
      list.map((p) => {
        if (p.id === id) {
          const total = procedureTotal(qty, p.unitValue);
          return { ...p, quantity: qty, totalValue: total };
        }
        return p;
      })
    );
  };

  const totalValue =
    procedures.reduce((acc, p) => acc + p.totalValue, 0) +
    expenses.reduce((acc, e) => acc + e.totalValue, 0);

  const guidePayload: CassiGuideData = {
    id: `cassi_${Date.now()}`,
    guideType,
    authorizationNumber: authNumber,
    authorizationDate: authDate,
    passwordValidity,
    providerGuideNumber,
    beneficiaryCardNumber: cardNumber,
    beneficiaryCardValidity: cardValidity,
    beneficiaryName,
    beneficiaryCns: cns,
    isNewbornCare: isNewborn,
    operatorCode,
    cnesCode,
    contractedName,
    attendanceType,
    accidentIndication,
    consultationType,
    careCharacter,
    attendanceEndReason: "1 - Alta / Concluído",
    requesterName: doctorName,
    requesterCouncilType: councilType,
    requesterCouncilNumber: councilNumber,
    requesterCouncilUf: councilUf,
    requesterCbo: cboCode,
    primaryCid,
    secondaryCid,
    procedures,
    otherExpenses: expenses,
    attachments,
    status: "PENDENTE_DIGITACAO",
    createdAt: new Date().toISOString(),
    totalGuideValue: totalValue,
  };
  // The generated id and timestamp are not form edits. All actual guide fields are.
  const xmlSnapshot = JSON.stringify({
    guide: { ...guidePayload, id: undefined, createdAt: undefined },
    fields: xmlFields,
  });
  useEffect(() => {
    const previous = pendingXml.current;
    pendingXml.current = null;
    previous?.abort();
    setExporting(false);
  }, [xmlSnapshot]);

  const guideReady =
    [
      authNumber,
      authDate,
      providerGuideNumber,
      cardNumber,
      beneficiaryName,
      operatorCode,
      cnesCode,
      doctorName,
      councilNumber,
      councilUf,
      cboCode,
    ].every((value) => value.trim()) &&
    procedures.length > 0 &&
    procedures.every(
      (item) =>
        item.code &&
        item.date &&
        Number.isSafeInteger(item.quantity) &&
        item.quantity > 0 &&
        Number.isFinite(item.unitValue) &&
        item.unitValue >= 0 &&
        Number.isFinite(item.totalValue)
    );
  const rpaScript = guideReady ? generateCassiRpaScript(guidePayload) : "";

  const copyRpaToClipboard = async () => {
    if (!guideReady) return;
    try {
      await navigator.clipboard.writeText(rpaScript);
    } catch {
      if (active.current) toast({ variant: "destructive", title: "Não foi possível copiar." });
      return;
    }
    if (!active.current) return;
    toast({
      title: "Script RPA Copiado! 🚀",
      description:
        "Abra a aba do Portal CASSI, abra o Console (F12) e cole o script para preencher a guia instantaneamente.",
    });
  };

  const copyBookmarklet = async () => {
    if (!guideReady) return;
    const bookmarkletCode = `javascript:${encodeURIComponent(rpaScript)}`;
    try {
      await navigator.clipboard.writeText(bookmarkletCode);
    } catch {
      if (active.current) toast({ variant: "destructive", title: "Não foi possível copiar." });
      return;
    }
    if (!active.current) return;
    toast({
      title: "Bookmarklet Copiado! 🔖",
      description:
        "Crie um favorito no seu navegador e cole como URL para autopreencher com 1 clique.",
    });
  };

  const downloadXml = async () => {
    if (!guideReady || pendingXml.current || !active.current) return;
    const controller = new AbortController();
    pendingXml.current = controller;
    const timer = setTimeout(
      () => controller.abort(new Error("Tempo limite para gerar o XML excedido. Tente novamente.")),
      45000
    );
    const { signal } = controller;
    setExporting(true);
    try {
      const token = await abortable(getActionIdToken(), signal);
      signal.throwIfAborted();
      const res = await abortable(
        fetch("/api/financial/cassi-xml", {
          method: "POST",
          headers: {
            Authorization: "Bearer " + token,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ guide: guidePayload, fields: xmlFields }),
          signal,
          cache: "no-store",
        }),
        signal
      );
      if (!res.ok) {
        const error = await abortable(
          res.json().catch(() => ({})),
          signal
        );
        throw Error(error.error || "Falha na validação do XML.");
      }
      const blob = await abortable(res.blob(), signal);
      signal.throwIfAborted();
      if (!active.current || pendingXml.current !== controller) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `TISS_CASSI_${providerGuideNumber}.xml`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast({ title: "XML TISS validado e pronto para download" });
    } catch (e) {
      if (active.current && pendingXml.current === controller)
        toast({
          variant: "destructive",
          title: "XML não exportado",
          description: e instanceof Error ? e.message : "Falha de validação.",
        });
    } finally {
      clearTimeout(timer);
      if (active.current && pendingXml.current === controller) {
        pendingXml.current = null;
        setExporting(false);
      }
    }
  };
  const commonXml =
    guideType === "SP_SADT"
      ? ["regime", "requesterCode", "requesterUnit", "accident"]
      : guideType === "INTERNACAO"
        ? [
            "admissionGuide",
            "billing",
            "start",
            "end",
            "startTime",
            "endTime",
            "admissionType",
            "admissionRegime",
            "endReason",
            "accident",
          ]
        : [
            "admissionGuide",
            "start",
            "end",
            "participation",
            "professionalCode",
            "siteCode",
            "siteName",
            "siteCnes",
            "issued",
          ];
  const xmlLabels: Record<string, string> = {
    regime: "Regime de atendimento (código TISS)",
    requesterCode: "Código do contratado solicitante",
    requesterUnit: "Nome do contratado solicitante",
    accident: "Indicador de acidente (código TISS)",
    admissionGuide: "Número da guia de solicitação de internação",
    billing: "Tipo de faturamento (código TISS)",
    start: "Início do faturamento",
    end: "Fim do faturamento",
    startTime: "Hora inicial (HH:MM:SS)",
    endTime: "Hora final (HH:MM:SS)",
    admissionType: "Tipo de internação (código TISS)",
    admissionRegime: "Regime de internação (código TISS)",
    endReason: "Motivo de saída (código TISS)",
    participation: "Grau de participação do profissional",
    professionalCode: "Código do profissional na operadora",
    siteCode: "Código do local na operadora",
    siteName: "Nome do local executante",
    siteCnes: "CNES do local executante",
    issued: "Emissão da guia",
  };
  return (
    <div className="container mx-auto p-4 sm:p-6 space-y-6 max-w-7xl animate-in fade-in duration-300">
      {/* Top Banner */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b pb-4">
        <div>
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-blue-600/10 text-blue-600 dark:bg-blue-500/20 dark:text-blue-400 rounded-xl">
              <Stethoscope className="w-7 h-7" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
                  Automação & Digitação no Portal CASSI
                </h1>
                <Badge
                  variant="outline"
                  className="bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300"
                >
                  Manual GCM V.01
                </Badge>
              </div>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Gerador inteligente de Guias TISS (SP/SADT, Internação e Honorários), preenchimento
                em rascunho para conferência. Nenhuma guia foi transmitida nem validada pela
                operadora.
              </p>
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-2 flex-wrap">
          <Button
            variant="outline"
            disabled={!guideReady}
            onClick={copyBookmarklet}
            className="border-slate-300 hover:bg-slate-100 dark:border-slate-700"
          >
            <Copy className="w-4 h-4 mr-1.5 text-blue-600" />
            Copiar Bookmarklet
          </Button>

          <Button
            disabled={!guideReady}
            onClick={copyRpaToClipboard}
            className="bg-blue-600 hover:bg-blue-700 text-white font-semibold shadow-xs shadow-blue-500/20"
          >
            <Sparkles className="w-4 h-4 mr-2" />
            Copiar Script RPA (1-Clique)
          </Button>

          <Button
            variant="secondary"
            disabled={!guideReady || exporting || commonXml.some((k) => !xmlFields[k]?.trim())}
            onClick={downloadXml}
            className="bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-300 dark:border-emerald-800"
          >
            <Download className="w-4 h-4 mr-1.5" />
            Baixar TISS XML
          </Button>

          <Button
            variant="outline"
            asChild
            className="text-slate-600 hover:text-slate-900 dark:text-slate-400"
          >
            <a href="https://www.cassi.com.br" target="_blank" rel="noreferrer">
              <ExternalLink className="w-4 h-4 mr-1.5" />
              Abrir Portal CASSI
            </a>
          </Button>
        </div>
      </div>

      {/* Main Tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <TabsList className="grid grid-cols-3 md:w-[480px]">
          <TabsTrigger value="preenchimento" className="text-xs sm:text-sm">
            <FileText className="w-4 h-4 mr-1.5" />
            Criador de Guia
          </TabsTrigger>
          <TabsTrigger value="workflow" className="text-xs sm:text-sm">
            <Clock className="w-4 h-4 mr-1.5" />
            Acompanhamento CASSI
          </TabsTrigger>
          <TabsTrigger value="manual" className="text-xs sm:text-sm">
            <HelpCircle className="w-4 h-4 mr-1.5" />
            Guia Rápido (Manual)
          </TabsTrigger>
        </TabsList>

        {/* TAB 1: FORMULÁRIO E AUTOMAÇÃO */}
        <TabsContent value="preenchimento" className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* COLUNA ESQUERDA & CENTRO: FORMULÁRIO COMPLETO */}
            <div className="lg:col-span-2 space-y-6">
              {/* Card 1: Tipo de Guia & Autorização */}
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <CardTitle className="text-base flex items-center gap-2">
                        <Layers className="w-4 h-4 text-blue-600" />
                        1. Dados da Guia & Tipo de Faturamento
                      </CardTitle>
                      <CardDescription>
                        Conforme Item 06 do Manual: Insira o número de autorização e selecione o
                        tipo de guia.
                      </CardDescription>
                    </div>
                    <Badge variant="outline" className="font-mono text-xs">
                      ANS: 34665-9 (CASSI)
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <details className="rounded-lg border p-3">
                    <summary>Dados complementares para o XML TISS 04.01.00</summary>
                    <label className="block">
                      <input
                        type="checkbox"
                        checked={isNewborn}
                        onChange={(ev) => setIsNewborn(ev.target.checked)}
                      />{" "}
                      Atendimento a recém-nascido
                    </label>
                    {commonXml.map((k) => (
                      <label className="block" key={k}>
                        {xmlLabels[k]}
                        <Input
                          type={["start", "end", "issued"].includes(k) ? "date" : "text"}
                          value={xmlFields[k] || ""}
                          onChange={(ev) => setXmlFields({ ...xmlFields, [k]: ev.target.value })}
                        />
                      </label>
                    ))}
                  </details>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="space-y-1.5">
                      <Label className="text-xs text-red-500 font-semibold">* Tipo de Guia</Label>
                      <Select value={guideType} onValueChange={(val: any) => setGuideType(val)}>
                        <SelectTrigger>
                          <SelectValue placeholder="Selecione..." />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="SP_SADT">
                            Guia de SP/SADT (Consultas/Exames)
                          </SelectItem>
                          <SelectItem value="INTERNACAO">Guia de Internação</SelectItem>
                          <SelectItem value="HONORARIOS">Guia de Honorários Individuais</SelectItem>
                        </SelectContent>
                      </Select>
                      <p className="text-[10px] text-muted-foreground">
                        Nota: Consultas eletivas (1.01.01.012) usam SP/SADT.
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs text-red-500 font-semibold">
                        * Nº da Autorização / Senha
                      </Label>
                      <Input
                        value={authNumber}
                        onChange={(e) => setAuthNumber(e.target.value)}
                        placeholder="Ex: 9847291034"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs text-red-500 font-semibold">
                        * Nº Guia no Prestador
                      </Label>
                      <Input
                        value={providerGuideNumber}
                        onChange={(e) => setProviderGuideNumber(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                    <div className="space-y-1.5">
                      <Label className="text-xs">Data da Autorização</Label>
                      <Input
                        type="date"
                        value={authDate}
                        onChange={(e) => setAuthDate(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">Validade da Senha</Label>
                      <Input
                        type="date"
                        value={passwordValidity}
                        onChange={(e) => setPasswordValidity(e.target.value)}
                      />
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Card 2: Beneficiário & Atendimento */}
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-blue-600" />
                    2. Dados do Beneficiário & Detalhes do Atendimento
                  </CardTitle>
                  <CardDescription>
                    Campos obrigatórios sinalizados no Manual CASSI (Pág. 6/23).
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="space-y-1.5">
                      <Label className="text-xs text-red-500 font-semibold">
                        * Nº da Carteira (Participante)
                      </Label>
                      <Input
                        value={cardNumber}
                        onChange={(e) => setCardNumber(e.target.value)}
                        placeholder="Ex: 1029384756001"
                      />
                    </div>
                    <div className="space-y-1.5 sm:col-span-2">
                      <Label className="text-xs text-red-500 font-semibold">
                        * Nome do Beneficiário
                      </Label>
                      <Input
                        value={beneficiaryName}
                        onChange={(e) => setBeneficiaryName(e.target.value)}
                        placeholder="Nome completo do paciente"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="space-y-1.5">
                      <Label className="text-xs">Cartão Nacional de Saúde (CNS)</Label>
                      <Input
                        value={cns}
                        onChange={(e) => setCns(e.target.value)}
                        placeholder="700000000000000"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs text-red-500 font-semibold">
                        * Caráter de Atendimento
                      </Label>
                      <Select
                        value={careCharacter}
                        onValueChange={(val: any) => setCareCharacter(val)}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Selecione..." />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="1">1 - Eletivo</SelectItem>
                          <SelectItem value="2">2 - Urgência / Emergência</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs text-red-500 font-semibold">
                        * Tipo de Atendimento
                      </Label>
                      <Select value={attendanceType} onValueChange={setAttendanceType}>
                        <SelectTrigger>
                          <SelectValue placeholder="Selecione..." />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="01 - Consulta">01 - Consulta</SelectItem>
                          <SelectItem value="04 - Exames">04 - Exames Complementares</SelectItem>
                          <SelectItem value="07 - Pequena Cirurgia">
                            07 - Pequena Cirurgia / Procedimento
                          </SelectItem>
                          <SelectItem value="08 - Terapia">08 - Sessão Terapêutica</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label className="text-xs text-red-500 font-semibold">
                        * Diagnóstico Principal (CID-10)
                      </Label>
                      <Input
                        value={primaryCid}
                        onChange={(e) => setPrimaryCid(e.target.value)}
                        placeholder="Ex: Z10.0 ou M54.5"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">Diagnóstico Secundário (CID-10 Opcional)</Label>
                      <Input
                        value={secondaryCid}
                        onChange={(e) => setSecondaryCid(e.target.value)}
                        placeholder="Ex: F41.1"
                      />
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Card 3: Prestador & Responsável Técnico */}
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <CardTitle className="text-base flex items-center gap-2">
                        <Stethoscope className="w-4 h-4 text-blue-600" />
                        3. Corpo Clínico & Profissional Executante
                      </CardTitle>
                      <CardDescription>
                        Preencha automaticamente usando a base de profissionais credenciados da
                        plataforma.
                      </CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-1.5">
                    <Label className="text-xs font-semibold text-blue-600 dark:text-blue-400">
                      ⚡ Selecionar Prestador Cadastrado no NAI (Auto-Preenchimento):
                    </Label>
                    <Select value={selectedProviderId} onValueChange={handleSelectProvider}>
                      <SelectTrigger className="border-blue-300 dark:border-blue-700 bg-blue-50/50 dark:bg-blue-950/20">
                        <SelectValue placeholder="Selecione um profissional..." />
                      </SelectTrigger>
                      <SelectContent>
                        {REAL_PROVIDERS.map((p) => (
                          <SelectItem key={p.id} value={p.id}>
                            {p.displayName || p.name} — {p.profession || p.specialty} (
                            {p.councilNumber || "SST"})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                    <div className="sm:col-span-2 space-y-1.5">
                      <Label className="text-xs text-red-500 font-semibold">
                        * Nome do profissional{" "}
                        {guideType === "SP_SADT" ? "solicitante" : "executante"}
                      </Label>
                      <Input value={doctorName} onChange={(e) => setDoctorName(e.target.value)} />
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs text-red-500 font-semibold">* Conselho</Label>
                      <Select value={councilType} onValueChange={setCouncilType}>
                        <SelectTrigger>
                          <SelectValue placeholder="Conselho" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="CRM">CRM (Medicina)</SelectItem>
                          <SelectItem value="CREFITO">CREFITO (Fisioterapia)</SelectItem>
                          <SelectItem value="CRP">CRP (Psicologia)</SelectItem>
                          <SelectItem value="COREN">COREN (Enfermagem)</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-1.5">
                      <Label className="text-xs text-red-500 font-semibold">
                        * Nº / UF Conselho
                      </Label>
                      <div className="flex gap-1.5">
                        <Input
                          value={councilNumber}
                          onChange={(e) => setCouncilNumber(e.target.value)}
                          placeholder="Número"
                        />
                        <Input
                          value={councilUf}
                          onChange={(e) => setCouncilUf(e.target.value)}
                          className="w-16"
                          placeholder="UF"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="space-y-1.5">
                      <Label className="text-xs text-red-500 font-semibold">* Código CBO</Label>
                      <Input
                        value={cboCode}
                        onChange={(e) => setCboCode(e.target.value)}
                        placeholder="Ex: 225125"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs text-red-500 font-semibold">* Código CNES</Label>
                      <Input
                        value={cnesCode}
                        onChange={(e) => setCnesCode(e.target.value)}
                        placeholder="Ex: 9384721"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs text-red-500 font-semibold">
                        * CNPJ / Código Operadora
                      </Label>
                      <Input
                        value={operatorCode}
                        onChange={(e) => setOperatorCode(e.target.value)}
                      />
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Card 4: Procedimentos e Exames (TUSS / CASSI) */}
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <CardTitle className="text-base flex items-center gap-2">
                        <FileSpreadsheet className="w-4 h-4 text-blue-600" />
                        4. Procedimentos e Exames Realizados (Aba Procedimentos)
                      </CardTitle>
                      <CardDescription>
                        Itens cobrados na guia com seus respectivos códigos TUSS, quantidades e
                        valores.
                      </CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div>
                    <Label className="text-xs text-slate-500 mb-2 block">
                      + Inserir Procedimentos Frequentes CASSI / Ocupacionais:
                    </Label>
                    <div className="flex flex-wrap gap-2">
                      {CASSI_COMMON_PROCEDURES.slice(0, 6).map((item) => (
                        <Button
                          key={item.code}
                          size="sm"
                          variant="outline"
                          onClick={() => handleAddProcedure(item)}
                          className="text-xs h-8 bg-slate-50 hover:bg-blue-50 hover:border-blue-300 dark:bg-slate-900"
                        >
                          <Plus className="w-3 h-3 mr-1 text-blue-600" />
                          {item.code} ({item.description.split(" ")[0]}...)
                        </Button>
                      ))}
                    </div>
                  </div>

                  <div className="border rounded-lg overflow-hidden">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-b">
                        <tr>
                          <th className="p-2.5 text-left font-semibold">Código TUSS</th>
                          <th className="p-2.5 text-left font-semibold">
                            Descrição do Procedimento
                          </th>
                          <th className="p-2.5">Data de execução</th>
                          <th className="p-2.5 text-center font-semibold w-20">Qtd</th>
                          <th className="p-2.5 text-right font-semibold w-28">Valor Unit.</th>
                          <th className="p-2.5 text-right font-semibold w-28">Total</th>
                          <th className="p-2.5 text-center w-12">Ação</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {procedures.map((proc) => (
                          <tr
                            key={proc.id}
                            className="hover:bg-slate-50 dark:hover:bg-slate-900/50"
                          >
                            <td className="p-2.5 font-mono font-medium text-blue-600 dark:text-blue-400">
                              {proc.code}
                            </td>
                            <td className="p-2.5 text-slate-800 dark:text-slate-200">
                              {proc.description}
                            </td>
                            <td>
                              <Input
                                aria-label={`Data de execução de ${proc.code}`}
                                type="date"
                                value={proc.date}
                                onChange={(ev) =>
                                  setProcedures((list) =>
                                    list.map((item) =>
                                      item.id === proc.id
                                        ? { ...item, date: ev.target.value }
                                        : item
                                    )
                                  )
                                }
                              />
                            </td>

                            <td className="p-2.5 text-center">
                              <Input
                                aria-label={`Quantidade de ${proc.code}`}
                                type="number"
                                min={1}
                                step={1}
                                value={Number.isFinite(proc.quantity) ? proc.quantity : ""}
                                onChange={(e) =>
                                  handleQuantityChange(proc.id, e.target.valueAsNumber)
                                }
                                className="w-16 h-7 text-center mx-auto text-xs"
                              />
                            </td>
                            <td className="p-2.5 text-right font-mono">
                              <Input
                                aria-label={`Valor unitário de ${proc.code}`}
                                type="number"
                                min="0"
                                step="0.01"
                                value={Number.isFinite(proc.unitValue) ? proc.unitValue : ""}
                                onChange={(e) => {
                                  const value = e.target.valueAsNumber;
                                  setProcedures((list) =>
                                    list.map((p) =>
                                      p.id === proc.id
                                        ? {
                                            ...p,
                                            unitValue: value,
                                            totalValue: procedureTotal(p.quantity, value),
                                          }
                                        : p
                                    )
                                  );
                                }}
                              />
                            </td>
                            <td className="p-2.5 text-right font-mono font-bold text-slate-900 dark:text-slate-100">
                              R$ {displayMoney(proc.totalValue)}
                            </td>
                            <td className="p-2.5 text-center">
                              <Button
                                aria-label={`Remover procedimento ${proc.code}`}
                                variant="ghost"
                                size="icon"
                                onClick={() => handleRemoveProcedure(proc.id)}
                                className="h-7 w-7 text-red-500 hover:text-red-700 hover:bg-red-50"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {procedures.some((item) => !Number.isFinite(item.totalValue)) && (
                    <p role="alert" className="text-sm text-amber-700 dark:text-amber-300">
                      Confira as quantidades e os valores: use quantidades inteiras maiores que zero
                      e valores não negativos com até duas casas decimais.
                    </p>
                  )}

                  <div className="flex justify-between items-center pt-2 px-2">
                    <span className="text-xs text-slate-500">
                      Total de procedimentos adicionados: <strong>{procedures.length}</strong>
                    </span>
                    <div className="text-right">
                      <span className="text-xs text-slate-500 block">Subtotal Procedimentos:</span>
                      <span className="text-lg font-bold text-slate-900 dark:text-slate-100 font-mono">
                        R$ {displayMoney(procedures.reduce((acc, p) => acc + p.totalValue, 0))}
                      </span>
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Card 5: Anexos e Documentos Digitalizados */}
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <CardTitle className="text-base flex items-center gap-2">
                        <Upload className="w-4 h-4 text-blue-600" />
                        5. Gestão de Anexos Obrigatórios & Opcionais (Aba Upload)
                      </CardTitle>
                      <CardDescription>
                        Manual CASSI Pág. 13-15: Laudos, Notas Fiscais e Relatórios (JPEG, PNG, GIF,
                        PDF, TIFF até 5MB).
                      </CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {attachments.map((att) => (
                      <div
                        key={att.id}
                        className="p-3 border rounded-lg bg-slate-50 dark:bg-slate-900 flex items-start justify-between"
                      >
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <Badge variant="secondary" className="text-[10px]">
                              {att.docType}
                            </Badge>
                            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate max-w-[150px]">
                              {att.fileName}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500">
                            {att.description} ({att.fileSize})
                          </p>
                        </div>
                        <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* COLUNA DIREITA: RESUMO, RPA E CONTROLE DE PRAZOS */}
            <div className="space-y-6">
              {/* Card Resumo Financeiro */}
              <Card className="border-blue-200 dark:border-blue-900/50 bg-linear-to-b from-blue-50/50 to-transparent dark:from-blue-950/20">
                <CardHeader className="pb-2">
                  <CardTitle className="text-base flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-blue-600" />
                    Resumo do Lote de Faturamento
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-2 text-xs">
                    <div className="flex justify-between py-1 border-b">
                      <span className="text-muted-foreground">Operadora:</span>
                      <span className="font-semibold">CASSI (ANS 34665-9)</span>
                    </div>
                    <div className="flex justify-between py-1 border-b">
                      <span className="text-muted-foreground">Tipo de Guia:</span>
                      <span className="font-semibold">{guideType}</span>
                    </div>
                    <div className="flex justify-between py-1 border-b">
                      <span className="text-muted-foreground">Beneficiário:</span>
                      <span className="font-semibold truncate max-w-[140px]">
                        {beneficiaryName}
                      </span>
                    </div>
                    <div className="flex justify-between py-1 border-b">
                      <span className="text-muted-foreground">Profissional:</span>
                      <span className="font-semibold truncate max-w-[140px]">{doctorName}</span>
                    </div>
                    <div className="flex justify-between py-1 border-b">
                      <span className="text-muted-foreground">Total de Procedimentos:</span>
                      <span className="font-semibold">{procedures.length} item(ns)</span>
                    </div>
                  </div>

                  <div className="p-3.5 bg-white dark:bg-slate-900 rounded-xl border shadow-xs">
                    <span className="text-xs text-muted-foreground block">
                      Valor Total da Guia:
                    </span>
                    <span className="text-2xl font-extrabold text-blue-600 dark:text-blue-400 font-mono">
                      R$ {displayMoney(totalValue)}
                    </span>
                  </div>

                  <div className="space-y-2 pt-2">
                    <Button
                      disabled={!guideReady}
                      onClick={copyRpaToClipboard}
                      className="w-full bg-blue-600 hover:bg-blue-700 text-white font-semibold py-5 shadow-xs"
                    >
                      <Sparkles className="w-4 h-4 mr-2" />
                      Copiar Script RPA (Portal CASSI)
                    </Button>
                    <Button
                      variant="outline"
                      disabled={!guideReady}
                      onClick={copyBookmarklet}
                      className="w-full border-blue-200 hover:bg-blue-50 text-blue-700 dark:border-blue-800 dark:text-blue-300"
                    >
                      <Copy className="w-4 h-4 mr-2" />
                      Copiar Código Bookmarklet
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={
                        !guideReady || exporting || commonXml.some((k) => !xmlFields[k]?.trim())
                      }
                      onClick={downloadXml}
                      className="w-full bg-emerald-600 hover:bg-emerald-700 text-white"
                    >
                      <Download className="w-4 h-4 mr-2" />
                      Exportar XML TISS Oficial
                    </Button>
                  </div>
                </CardContent>
              </Card>

              {/* Card Como Funciona a Automação */}
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-semibold flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-amber-500" />
                    Como usar a Automação em 3 Passos:
                  </CardTitle>
                </CardHeader>
                <CardContent className="text-xs space-y-3 text-slate-600 dark:text-slate-400">
                  <div className="flex gap-2.5">
                    <span className="w-5 h-5 rounded-full bg-blue-100 text-blue-700 font-bold flex items-center justify-center shrink-0">
                      1
                    </span>
                    <p>
                      Clique em <strong>Copiar Script RPA</strong> acima.
                    </p>
                  </div>
                  <div className="flex gap-2.5">
                    <span className="w-5 h-5 rounded-full bg-blue-100 text-blue-700 font-bold flex items-center justify-center shrink-0">
                      2
                    </span>
                    <p>
                      Acesse o <strong>Portal CASSI</strong> &gt;{" "}
                      <em>Gestão de Documentos Eletrônicos</em> &gt; <em>Nova Guia</em>.
                    </p>
                  </div>
                  <div className="flex gap-2.5">
                    <span className="w-5 h-5 rounded-full bg-blue-100 text-blue-700 font-bold flex items-center justify-center shrink-0">
                      3
                    </span>
                    <p>
                      Pressione <strong>F12</strong> (Console do navegador) e cole (
                      <strong>Ctrl+V / Cmd+V</strong>) e tecle Enter. A guia é preenchida
                      instantaneamente!
                    </p>
                  </div>
                </CardContent>
              </Card>

              {/* Card Alerta de Prazos CASSI (10 dias) */}
              <Card className="border-amber-200 dark:border-amber-900/50 bg-amber-50/50 dark:bg-amber-950/20">
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-semibold flex items-center gap-2 text-amber-800 dark:text-amber-300">
                    <AlertTriangle className="w-4 h-4 text-amber-600" />
                    Regra Crítica de Prazos CASSI
                  </CardTitle>
                </CardHeader>
                <CardContent className="text-xs space-y-2 text-amber-900/80 dark:text-amber-200/80">
                  <p>
                    <strong>Atenção (Item 29 do Manual):</strong> Guias em{" "}
                    <em>"Pendentes Transmissão"</em> devem ser enviadas em até{" "}
                    <strong>10 dias corridos</strong>.
                  </p>
                  <p>
                    Após este prazo, a plataforma da CASSI <strong>exclui automaticamente</strong> o
                    registro, exigindo nova digitação e autorização.
                  </p>
                </CardContent>
              </Card>
            </div>
          </div>
        </TabsContent>

        {/* TAB 2: ACOMPANHAMENTO E WORKFLOW CASSI */}
        <TabsContent value="workflow" className="space-y-4">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-base flex items-center gap-2">
                    <Clock className="w-4 h-4 text-blue-600" />
                    Painel de Monitoramento de Guias CASSI (Item 25-30 do Manual)
                  </CardTitle>
                  <CardDescription>
                    Monitore guias em regularização, pendentes de transmissão e enviadas para evitar
                    perda do prazo de 10 dias.
                  </CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="border rounded-lg overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-b">
                    <tr>
                      <th className="p-2.5 text-left font-semibold">Nº Guia Prestador</th>
                      <th className="p-2.5 text-left font-semibold">Beneficiário</th>
                      <th className="p-2.5 text-left font-semibold">Tipo</th>
                      <th className="p-2.5 text-left font-semibold">Autorização</th>
                      <th className="p-2.5 text-center font-semibold">Status CASSI</th>
                      <th className="p-2.5 text-center font-semibold">Prazo Limite</th>
                      <th className="p-2.5 text-right font-semibold">Valor Total</th>
                      <th className="p-2.5 text-center">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {trackedGuides.map((g) => (
                      <tr key={g.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/50">
                        <td className="p-2.5 font-mono font-medium text-blue-600">
                          {g.providerGuideNumber}
                        </td>
                        <td className="p-2.5 font-semibold text-slate-800 dark:text-slate-200">
                          {g.beneficiaryName}
                        </td>
                        <td className="p-2.5">{g.guideType}</td>
                        <td className="p-2.5 font-mono text-slate-500">{g.authNumber}</td>
                        <td className="p-2.5 text-center">
                          {g.status === "TRANSMITIDO" ? (
                            <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100 border-emerald-200">
                              Transmitido
                            </Badge>
                          ) : g.status === "PENDENTE_REGULARIZACAO" ? (
                            <Badge className="bg-red-100 text-red-800 hover:bg-red-100 border-red-200">
                              Doc. Pendente
                            </Badge>
                          ) : (
                            <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100 border-amber-200">
                              Pendente Envio
                            </Badge>
                          )}
                        </td>
                        <td className="p-2.5 text-center">
                          {g.status === "TRANSMITIDO" ? (
                            <span className="text-slate-400">—</span>
                          ) : (
                            <span className="font-bold text-amber-600">
                              {g.daysRemaining} dias restantes
                            </span>
                          )}
                        </td>
                        <td className="p-2.5 text-right font-mono font-bold">
                          R$ {g.total.toFixed(2)}
                        </td>
                        <td className="p-2.5 text-center">
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-xs h-7 text-blue-600 hover:text-blue-800"
                            onClick={() => {
                              setBeneficiaryName(g.beneficiaryName);
                              setAuthNumber(g.authNumber);
                              setProviderGuideNumber(g.providerGuideNumber);
                              setActiveTab("preenchimento");
                              toast({
                                title: "Guia Carregada no Editor",
                                description: `Guia ${g.providerGuideNumber} pronta para automação.`,
                              });
                            }}
                          >
                            Carregar RPA
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* TAB 3: RESUMO E FLUXO DO MANUAL CASSI */}
        <TabsContent value="manual" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <HelpCircle className="w-4 h-4 text-blue-600" />
                Estrutura & Fluxo Oficial do Manual CASSI (GCM - 23 Páginas)
              </CardTitle>
              <CardDescription>
                Mapeamento das 10 etapas oficiais do Manual de Digitação de Contas Médicas.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-3.5 border rounded-lg bg-slate-50 dark:bg-slate-900 space-y-1.5">
                  <h4 className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    <span className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center text-[10px]">
                      1
                    </span>
                    Acesso e Login (Págs. 3-4)
                  </h4>
                  <p>
                    Acesso ao portal CASSI &gt; "Prestador" &gt; "Gestão de Documentos Eletrônicos
                    de Prestador" com CPF/CNPJ e Senha.
                  </p>
                </div>

                <div className="p-3.5 border rounded-lg bg-slate-50 dark:bg-slate-900 space-y-1.5">
                  <h4 className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    <span className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center text-[10px]">
                      2
                    </span>
                    Seleção e Nova Guia (Págs. 5-8)
                  </h4>
                  <p>
                    Inserção do número de autorização e escolha entre Guia SP/SADT, Internação ou
                    Honorários (consultas eletivas termo 1.01.01.012 usam SP/SADT).
                  </p>
                </div>

                <div className="p-3.5 border rounded-lg bg-slate-50 dark:bg-slate-900 space-y-1.5">
                  <h4 className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    <span className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center text-[10px]">
                      3
                    </span>
                    Digitação de Procedimentos & Pacotes (Págs. 9-11)
                  </h4>
                  <p>
                    Inclusão por código/descrição TUSS, quantidade, valor unitário, fator de
                    redução/acréscimo e grau de participação cirúrgica.
                  </p>
                </div>

                <div className="p-3.5 border rounded-lg bg-slate-50 dark:bg-slate-900 space-y-1.5">
                  <h4 className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    <span className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center text-[10px]">
                      4
                    </span>
                    Outras Despesas e Insumos (Pág. 12)
                  </h4>
                  <p>
                    Lançamento de medicamentos, diárias, taxas, gases e materiais com código de
                    tabela, registro ANVISA e referência de fabricante.
                  </p>
                </div>

                <div className="p-3.5 border rounded-lg bg-slate-50 dark:bg-slate-900 space-y-1.5">
                  <h4 className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    <span className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center text-[10px]">
                      5
                    </span>
                    Upload de Documentos Obrigatórios (Págs. 13-15)
                  </h4>
                  <p>
                    Envio de laudos médicos e notas fiscais com descrição (JPEG, PNG, GIF, PDF, TIFF
                    até 5MB por arquivo).
                  </p>
                </div>

                <div className="p-3.5 border rounded-lg bg-slate-50 dark:bg-slate-900 space-y-1.5">
                  <h4 className="font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    <span className="w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center text-[10px]">
                      6
                    </span>
                    Revisão, Transmissão & 10 Dias (Págs. 16-21)
                  </h4>
                  <p>
                    Aba "Resumo" &gt; "Confirmar Revisão" &gt; "Enviar Guias". Monitoramento na aba
                    Pendentes de Transmissão (limite de 10 dias).
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
