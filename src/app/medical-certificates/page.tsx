"use client";

import * as React from "react";
import {
  FileSearch,
  UploadCloud,
  ShieldAlert,
  Loader2,
  AlertTriangle,
  FileText,
  User,
  Stethoscope,
  Calendar,
  Building2,
  CheckCircle2,
  XCircle,
  Sparkles,
  ExternalLink,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import {
  validateMedicalCertificate,
  type ValidatorOutput,
} from "@/ai/flows/medical-certificate-validator-flow";
import { cn } from "@/lib/utils";
import { useAuth, useUser } from "@/firebase";
import { useSgi } from "@/contexts/sgi-context";

const fileTypes = new Map([
  ["application/pdf", "PDF"],
  ["image/png", "PNG"],
  ["image/jpeg", "JPEG"],
  ["image/webp", "WebP"],
]);

// Only check the header locally. A matching header says nothing about authenticity.
async function matchesFormat(file: File) {
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const bytes = String.fromCharCode(...head);
  switch (file.type) {
    case "application/pdf":
      return /^%PDF-\d\.\d/.test(bytes);
    case "image/png":
      return bytes.startsWith("\x89PNG\r\n\x1a\n");
    case "image/jpeg":
      return bytes.startsWith("\xff\xd8\xff");
    case "image/webp":
      return bytes.startsWith("RIFF") && /^WEBPVP8[ LX]/.test(bytes.slice(8));
    default:
      return false;
  }
}

export default function MedicalCertificatesPage() {
  const { user, role, companyId, tenantId, servedCompanies, isUserLoading, userError } = useUser();
  const { activeClientId } = useSgi();
  if (isUserLoading) return <p role="status">Verificando o acesso aos atestados…</p>;
  // Mirror the validator's role check. Its server-side authorization remains mandatory.
  if (
    !user?.uid ||
    userError ||
    !["SUPER_ADMIN", "ADMIN", "DOCTOR", "NURSE", "HEALTH_PROFESSIONAL", "PROVIDER"].includes(
      role ?? ""
    )
  )
    return <p role="alert">Seu perfil não pode analisar atestados nesta sessão.</p>;
  return (
    <MedicalCertificatesSession
      key={JSON.stringify([user.uid, role, companyId, tenantId, servedCompanies, activeClientId])}
    />
  );
}

type Selection = { file: File; ticket: number; checked: boolean };

function MedicalCertificatesSession() {
  const { toast } = useToast();
  const { user } = useUser();
  const auth = useAuth();
  const input = React.useRef<HTMLInputElement>(null);
  const ticket = React.useRef(0);
  const pending = React.useRef(false);
  React.useLayoutEffect(() => {
    return () => {
      ticket.current++;
    };
  }, []);
  const [selection, setSelection] = React.useState<Selection | null>(null);
  const [errorText, setErrorText] = React.useState("");
  const [isAnalyzing, setIsAnalyzing] = React.useState(false);
  const [result, setResult] = React.useState<ValidatorOutput | null>(null);
  const [dragActive, setDragActive] = React.useState(false);

  function current(id: number) {
    return ticket.current === id && !!user && auth.currentUser === user;
  }

  function clear() {
    ticket.current++;
    setResult(null);
    setSelection(null);
    setErrorText("");
    if (input.current) input.current.value = "";
  }

  async function selectFiles(files: FileList | null) {
    if (!files?.length || pending.current || !user || auth.currentUser !== user) return;
    const file = files[0];
    const count = files.length;
    clear();
    const id = ticket.current;
    function reject(title: string) {
      if (!current(id)) return;
      setSelection(null);
      setErrorText(title);
      toast({ variant: "destructive", title });
    }
    if (count !== 1) return reject("Selecione apenas um atestado por vez.");
    if (!file.size) return reject("Arquivo vazio");
    if (file.size > 10 * 1024 * 1024) return reject("Arquivo acima de 10 MB");
    if (!fileTypes.has(file.type)) return reject("Formato inválido");
    setSelection({ file, ticket: id, checked: false });
    try {
      if (!(await matchesFormat(file)))
        return reject("O conteúdo não corresponde ao formato informado. Confira o arquivo.");
      if (current(id)) setSelection({ file, ticket: id, checked: true });
    } catch {
      reject("Não foi possível ler o arquivo. Selecione-o novamente.");
    }
  }

  async function analyze() {
    if (!user || !selection?.checked || pending.current || !current(selection.ticket)) return;
    const { file, ticket: id } = selection;
    pending.current = true;
    setIsAnalyzing(true);
    setErrorText("");
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () =>
          typeof reader.result === "string" ? resolve(reader.result) : reject();
        reader.onerror = reader.onabort = () => reject();
        reader.readAsDataURL(file);
      });
      if (!current(id)) return;
      const token = await user.getIdToken();
      if (!current(id)) return;
      const analysis = await validateMedicalCertificate({
        fileDataUri: base64,
        fileName: file.name,
        idToken: token,
      });
      if (!current(id)) return;
      setSelection(null);
      setResult(analysis);

      if (analysis.authenticity === "forged") {
        toast({
          variant: "destructive",
          title: "Indícios para revisão",
          description:
            "A análise visual apontou possíveis sinais de adulteração. Confirme com revisão humana.",
        });
      } else {
        toast({
          title:
            analysis.authenticity === "inconclusive" ? "Análise inconclusiva" : "Triagem concluída",
          description: "O resultado exige revisão humana antes de qualquer decisão.",
        });
      }
    } catch {
      if (!current(id)) return;
      const title = "Não foi possível analisar o atestado. Confira sua conexão e tente novamente.";
      setErrorText(title);
      toast({ variant: "destructive", title });
    } finally {
      pending.current = false;
      if (current(id)) setIsAnalyzing(false);
    }
  }

  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === "dragenter" || e.type === "dragover") {
      setDragActive(true);
    } else if (e.type === "dragleave") {
      setDragActive(false);
    }
  };

  return (
    <div className="space-y-8 animate-in fade-in duration-500 pb-20">
      <header className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-headline font-black text-primary tracking-tight uppercase">
            Validador Forense de Atestados
          </h1>
          <p className="text-muted-foreground font-medium uppercase text-xs tracking-widest">
            Triagem inteligente para detecção de fraudes e montagens digitais.
          </p>
        </div>
        <div className="flex gap-3">
          <Button
            variant="outline"
            className="h-10 text-[10px] font-black uppercase tracking-widest gap-2 bg-white"
            asChild
          >
            <a href="https://atestacfm.org.br/" target="_blank" rel="noopener noreferrer">
              <ExternalLink className="size-3.5 text-blue-600" /> Atesta CFM (Oficial)
            </a>
          </Button>
          <Badge
            variant="outline"
            className="border-primary text-primary px-4 h-10 flex items-center gap-2 font-black uppercase text-[10px] bg-white"
          >
            <Sparkles className="size-4 text-accent" /> NAI Forensic Engine 2026
          </Badge>
        </div>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        <div className="space-y-6">
          <Card
            className={cn(
              "border-2 border-dashed min-h-80 flex flex-col items-center justify-center text-center p-5 sm:p-8 gap-5 transition-colors",
              dragActive ? "border-accent bg-accent/5" : "border-primary/20 bg-white"
            )}
            onDragEnter={handleDrag}
            onDragLeave={handleDrag}
            onDragOver={handleDrag}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setDragActive(false);
              void selectFiles(e.dataTransfer.files);
            }}
          >
            <input
              id="file-upload"
              ref={input}
              type="file"
              className="hidden"
              aria-label="Arquivo do atestado"
              accept={Array.from(fileTypes.keys()).join(",")}
              disabled={isAnalyzing}
              onChange={(e) => void selectFiles(e.currentTarget.files)}
            />
            <div className="space-y-3 max-w-full" role="status">
              {isAnalyzing ? (
                <>
                  <Loader2
                    aria-hidden="true"
                    className="size-10 mx-auto animate-spin text-primary"
                  />
                  <p>Enviando o arquivo para triagem por IA…</p>
                </>
              ) : selection ? (
                <>
                  <FileText aria-hidden="true" className="size-10 mx-auto text-primary" />
                  <h2 className="font-bold text-primary break-all">{selection.file.name}</h2>
                  <p className="text-sm">
                    {fileTypes.get(selection.file.type)} ·{" "}
                    {selection.file.size.toLocaleString("pt-BR")} bytes
                  </p>
                  <p className="text-sm font-semibold">
                    {selection.checked
                      ? "Formato e tamanho conferidos no dispositivo."
                      : "Conferindo o arquivo no dispositivo…"}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    Confira o documento antes de enviar para triagem por IA.
                  </p>
                </>
              ) : (
                <>
                  <UploadCloud aria-hidden="true" className="size-10 mx-auto text-primary" />
                  <h2 className="text-xl font-bold text-primary">Arraste um atestado aqui</h2>
                  <p className="text-sm text-muted-foreground">
                    PDF, PNG, JPEG ou WebP de até 10 MB.
                  </p>
                  <p className="text-sm">
                    A seleção só confere o formato e o tamanho no dispositivo.
                  </p>
                </>
              )}
            </div>
            {errorText && (
              <p role="alert" className="text-sm text-red-700">
                {errorText}
              </p>
            )}
            {!isAnalyzing && (
              <div className="flex flex-wrap justify-center gap-2">
                <Button
                  type="button"
                  variant={selection ? "outline" : "default"}
                  onClick={() => input.current?.click()}
                >
                  {selection ? "Trocar arquivo" : "Selecionar Arquivo"}
                </Button>
                {selection && (
                  <>
                    <Button type="button" variant="ghost" onClick={clear}>
                      Limpar
                    </Button>
                    <Button type="button" disabled={!selection.checked} onClick={analyze}>
                      Enviar para análise com IA
                    </Button>
                  </>
                )}
              </div>
            )}
          </Card>

          <Card className="bg-[#090e24] text-white border-none p-6 rounded-4xl shadow-2xl">
            <CardHeader className="p-0 mb-4">
              <CardTitle className="text-xs font-black uppercase text-accent tracking-widest flex items-center gap-2">
                <ShieldAlert className="size-4" /> Importante: Validação Legal
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0 space-y-4">
              <p className="text-xs leading-relaxed opacity-70">
                A análise da NAI é uma triagem forense digital. Para uma consulta definitiva da
                autenticidade e evitar fraudes, utilize sempre a plataforma oficial{" "}
                <strong>Atesta CFM</strong>.
              </p>
              <Button
                className="w-full h-12 bg-white/10 hover:bg-white/20 text-accent font-black uppercase text-[10px] border border-accent/20"
                asChild
              >
                <a href="https://atestacfm.org.br/" target="_blank" rel="noopener noreferrer">
                  Acessar Plataforma Oficial CFM <ExternalLink className="size-3 ml-2" />
                </a>
              </Button>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          {result ? (
            <div className="space-y-6 animate-in slide-in-from-right-4 duration-500">
              <Card
                className={cn(
                  "border-none shadow-2xl overflow-hidden rounded-[2.5rem]",
                  result.authenticity === "legitimate"
                    ? "bg-emerald-50"
                    : result.authenticity === "suspicious"
                      ? "bg-amber-50"
                      : result.authenticity === "forged"
                        ? "bg-red-50"
                        : "bg-slate-50"
                )}
              >
                <CardHeader className="pb-4">
                  <div className="flex justify-between items-start">
                    <div className="space-y-1">
                      <p className="text-[10px] font-black uppercase tracking-widest opacity-50">
                        Status de Autenticidade
                      </p>
                      <h2 className="text-3xl font-black uppercase flex items-center gap-3">
                        {result.authenticity === "legitimate" && (
                          <CheckCircle2 className="size-8 text-emerald-600" />
                        )}
                        {result.authenticity === "suspicious" && (
                          <AlertTriangle className="size-8 text-amber-600" />
                        )}
                        {result.authenticity === "forged" && (
                          <XCircle className="size-8 text-red-600" />
                        )}
                        {result.authenticity === "legitimate"
                          ? "Sem sinais aparentes de adulteração"
                          : result.authenticity === "suspicious"
                            ? "Suspeito"
                            : result.authenticity === "forged"
                              ? "Sinais de adulteração"
                              : "Inconclusivo"}
                      </h2>
                    </div>
                    <Badge
                      className={cn(
                        "h-10 px-4 font-black border-none text-[10px]",
                        result.authenticity === "legitimate"
                          ? "bg-emerald-600"
                          : result.authenticity === "suspicious"
                            ? "bg-amber-600"
                            : result.authenticity === "forged"
                              ? "bg-red-600"
                              : "bg-slate-600"
                      )}
                    >
                      {result.confidence}% Confiança
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-6">
                  <div className="grid grid-cols-2 gap-4">
                    <DataField
                      icon={User}
                      label="Paciente"
                      value={result.extractedData.patientName}
                    />
                    <DataField
                      icon={Stethoscope}
                      label="Médico / CRM"
                      value={
                        [result.extractedData.doctorName, result.extractedData.crm]
                          .filter(Boolean)
                          .join(" · ") || "Não identificado"
                      }
                    />
                    <DataField icon={Calendar} label="Data" value={result.extractedData.date} />
                    <DataField
                      icon={Building2}
                      label="Clínica"
                      value={result.extractedData.clinicName}
                    />
                  </div>

                  <div className="bg-white/50 p-6 rounded-4xl border-2 border-white">
                    <p className="text-[10px] font-black uppercase text-primary tracking-widest mb-3 flex items-center gap-2">
                      <FileSearch className="size-3" /> Diagnóstico NAI Forensic
                    </p>
                    <p className="text-sm leading-relaxed text-primary/80 italic">
                      "{result.reasoning}"
                    </p>
                  </div>

                  {result.redFlags.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-[10px] font-black uppercase text-red-600 tracking-widest ml-1">
                        Pontos de Atenção (Red Flags)
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {result.redFlags.map((flag, i) => (
                          <Badge
                            key={i}
                            variant="destructive"
                            className="bg-red-100 text-red-700 border-none text-[9px] font-bold"
                          >
                            {flag}
                          </Badge>
                        ))}
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>

              <div className="flex gap-3">
                <Button
                  variant="outline"
                  className="flex-1 h-14 rounded-2xl font-black uppercase text-[10px] tracking-widest"
                  onClick={clear}
                >
                  Nova Análise
                </Button>
              </div>
              {result.authenticity !== "legitimate" && (
                <p
                  role="status"
                  className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-2xl p-4"
                >
                  <strong>Revisão humana necessária.</strong> Esta tela não altera pagamentos.
                  Encaminhe o resultado para avaliação do responsável antes de qualquer decisão.
                </p>
              )}
            </div>
          ) : (
            <div className="h-full flex flex-col items-center justify-center text-center space-y-6 opacity-30 border-2 border-dashed rounded-[3rem] p-20">
              <FileSearch className="size-24 text-primary" />
              <div className="space-y-2">
                <p className="text-xl font-black uppercase text-primary tracking-widest">
                  {isAnalyzing
                    ? "Em análise"
                    : selection
                      ? "Aguardando envio"
                      : "Aguardando Documento"}
                </p>
                <p className="text-sm">O resultado da triagem será exibido aqui.</p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function DataField({ icon: Icon, label, value }: any) {
  return (
    <div className="space-y-1">
      <p className="text-[9px] font-black uppercase text-slate-400 flex items-center gap-1">
        <Icon className="size-2.5" /> {label}
      </p>
      <p className="text-[11px] font-bold text-primary leading-tight truncate">
        {value || "Não identificado"}
      </p>
    </div>
  );
}
