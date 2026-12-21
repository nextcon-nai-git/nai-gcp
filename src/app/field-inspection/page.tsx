"use client";
import { getActionIdToken } from "@/lib/auth/action-token";

import * as React from "react";
import {
  Camera,
  UploadCloud,
  ShieldAlert,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  Share2,
  BrainCircuit,
  Send,
  Clock,
  User,
  MapPin,
  FileText,
  RefreshCw,
  Building2,
  HardHat,
  ChevronDown,
  ChevronUp,
  Smartphone,
  Image as ImageIcon,
  Compass,
  Check,
  Save,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { useSgi } from "@/contexts/sgi-context";
import { useUser, useFirestore } from "@/firebase";
import { useCompanyDirectory } from "@/hooks/use-company-directory";
import {
  analyzeFieldInspectionPhoto,
  FieldInspectionReport,
} from "@/ai/flows/field-inspection-flow";
import { offlineStorage } from "@/lib/offline-storage";
import { useToast } from "@/hooks/use-toast";

function readPhoto(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Foto ilegível"));
    };
    reader.onerror = reader.onabort = () => reject(new Error("Falha na leitura da foto"));
    reader.readAsDataURL(file);
  });
}

async function preparePhoto(dataUrl: string, fromDraft = false) {
  if (typeof dataUrl !== "string" || !/^data:image\/(jpeg|png|webp);base64,/.test(dataUrl))
    throw new Error("Formato inválido");
  const image = new Image();
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("Imagem ilegível"));
    image.src = dataUrl;
  });
  const { width, height } = image;
  if (!(width > 0 && height > 0)) throw new Error("Foto sem dimensões válidas");
  // Avoid repeatedly recompressing saved previews whenever the user switches clients.
  if (fromDraft) return dataUrl;
  const scale = Math.min(1, 1600 / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Conversão indisponível");
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const preview = canvas.toDataURL("image/jpeg", 0.85);
  if (!/^data:image\/jpeg;base64,.+/.test(preview)) throw new Error("Conversão inválida");
  return preview;
}

export default function FieldInspectionPage() {
  const { user } = useUser();
  const { activeClientId } = useSgi();
  return <FieldInspectionSession key={JSON.stringify([user?.uid, activeClientId])} />;
}
function FieldInspectionSession() {
  const { user } = useUser();
  const db = useFirestore();
  const { activeClientId, canBrowseAllCompanies, authorizedCompanies } = useSgi();
  const { data: companies } = useCompanyDirectory(
    db,
    user?.uid,
    canBrowseAllCompanies,
    authorizedCompanies
  );
  const active = React.useRef(true);
  const pending = React.useRef(false);
  const imageVersion = React.useRef(0);
  const analysisVersion = React.useRef(0);
  const gpsRequest = React.useRef(0);
  React.useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const { toast } = useToast();

  // Referências para Câmera Direta e Galeria (compatibilidade total Android + iOS)
  const cameraInputRef = React.useRef<HTMLInputElement>(null);
  const galleryInputRef = React.useRef<HTMLInputElement>(null);

  const [invalidImage, setInvalidImage] = React.useState(false);
  const [readingImage, setReadingImage] = React.useState(false);
  const [selectedImage, setSelectedImage] = React.useState<string | null>(null);
  const [locationName, setLocationName] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [isAnalyzing, setIsAnalyzing] = React.useState(false);
  const [report, setReport] = React.useState<FieldInspectionReport | null>(null);
  const [expandedPlanId, setExpandedPlanId] = React.useState<string | null>(null);

  // Coordenadas GPS
  const [gpsCoords, setGpsCoords] = React.useState<{
    latitude: number;
    longitude: number;
    accuracy: number;
  } | null>(null);
  const scope = React.useMemo(
    () => ({ userId: user?.uid || "", companyId: activeClientId }),
    [user?.uid, activeClientId]
  );
  const [openingDraft, setOpeningDraft] = React.useState(true);
  const [draftRestored, setDraftRestored] = React.useState(false);
  const [draftStatus, setDraftStatus] = React.useState("");
  React.useEffect(() => {
    if (!scope.userId || ["all", "unauthorized"].includes(scope.companyId)) return;
    let current = true;
    offlineStorage
      .readDraft(scope)
      .then(async (draft) => {
        if (!current) return;
        if (draft) {
          setLocationName(draft.location);
          setNotes(draft.notes);
          setGpsCoords(draft.gps);
          if (draft.image) {
            try {
              const photo = await preparePhoto(draft.image, true);
              if (!current) return;
              setSelectedImage(photo);
            } catch {
              if (!current) return;
              setInvalidImage(true);
            }
          }
        }
        setDraftRestored(true);
      })
      .catch(() => {
        if (current)
          setDraftStatus(
            "Não foi possível abrir o rascunho local. A vistoria pode continuar nesta tela."
          );
      })
      .finally(() => {
        if (current) setOpeningDraft(false);
      });
    return () => {
      current = false;
    };
  }, [scope]);
  React.useEffect(() => {
    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker
        .register("/field-inspection-worker.js", { scope: "/field-inspection" })
        .catch(() => {});
    }
  }, []);
  // Detecção de Dispositivo (Android, iOS ou Desktop)
  const [devicePlatform, setDevicePlatform] = React.useState<"Android" | "iOS" | "Desktop">(
    "Desktop"
  );

  const [reportGps, setReportGps] = React.useState<typeof gpsCoords>(null);
  const [savedLocally, setSavedLocally] = React.useState(false);
  React.useEffect(() => {
    if (!draftRestored || readingImage || invalidImage) return;
    let current = true;
    offlineStorage
      .saveDraft(scope, { location: locationName, notes, image: selectedImage, gps: gpsCoords })
      .then(() => {
        if (current)
          setDraftStatus(
            locationName || notes || selectedImage || gpsCoords
              ? "Rascunho salvo neste dispositivo."
              : ""
          );
      })
      .catch(() => {
        if (current) setDraftStatus("O dispositivo não salvou o rascunho. Mantenha a tela aberta.");
      });
    return () => {
      current = false;
    };
  }, [
    draftRestored,
    scope,
    locationName,
    notes,
    selectedImage,
    gpsCoords,
    readingImage,
    invalidImage,
  ]);
  const [isCapturingGps, setIsCapturingGps] = React.useState(false);

  React.useEffect(() => {
    if (typeof window !== "undefined") {
      const ua = navigator.userAgent || "";
      if (/android/i.test(ua)) {
        setDevicePlatform("Android");
      } else if (/iphone|ipad|ipod/i.test(ua)) {
        setDevicePlatform("iOS");
      } else {
        setDevicePlatform("Desktop");
      }
    }
  }, []);

  const currentCompany = React.useMemo(() => {
    return companies.find((c) => c.id === activeClientId);
  }, [activeClientId, companies]);

  // Capturar coordenadas GPS do dispositivo
  const invalidateReport = () => {
    analysisVersion.current++;
    setReport(null);
    setSavedLocally(false);
  };
  const handleGetGps = () => {
    if (typeof window === "undefined" || !navigator.geolocation) {
      toast({
        variant: "destructive",
        title: "GPS Indisponível",
        description: "Geolocalização não suportada neste dispositivo.",
      });
      return;
    }

    const request = ++gpsRequest.current;
    setIsCapturingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!active.current || gpsRequest.current !== request) return;
        invalidateReport();
        const coords = {
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy),
        };
        setGpsCoords(coords);
        setIsCapturingGps(false);
        toast({
          title: "Coordenadas GPS Vinculadas! 📍",
          description: `Lat: ${coords.latitude.toFixed(5)}, Long: ${coords.longitude.toFixed(5)} (Precisão: ${coords.accuracy}m)`,
        });
      },
      (err) => {
        if (!active.current || gpsRequest.current !== request) return;
        setIsCapturingGps(false);
        toast({
          variant: "destructive",
          title: "Permissão de GPS",
          description:
            "Não foi possível obter a localização. Habilite o GPS no navegador do Android/iPhone.",
        });
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
    );
  };

  const clearPhoto = () => {
    imageVersion.current++;
    gpsRequest.current++;
    setIsCapturingGps(false);
    setGpsCoords(null);
    setReadingImage(false);
    setInvalidImage(false);
    setSelectedImage(null);
    invalidateReport();
  };

  const handleImageCapture = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    const version = ++imageVersion.current;
    gpsRequest.current++;
    setIsCapturingGps(false);
    if (selectedImage || invalidImage) setGpsCoords(null);
    setSelectedImage(null);
    setInvalidImage(false);
    setReadingImage(true);
    invalidateReport();
    try {
      if (
        !file.size ||
        file.size > 10 * 1024 * 1024 ||
        !["image/png", "image/jpeg", "image/webp"].includes(file.type)
      )
        throw new Error("Formato ou tamanho inválido");
      const raw = await readPhoto(file);
      if (!active.current || version !== imageVersion.current) return;
      const photo = await preparePhoto(raw);
      if (!active.current || version !== imageVersion.current) return;
      setSelectedImage(photo);
    } catch {
      if (!active.current || version !== imageVersion.current) return;
      setInvalidImage(true);
      toast({
        variant: "destructive",
        title: "Foto inválida",
        description: "Confira o arquivo e escolha uma imagem PNG, JPEG ou WebP de até 10 MB.",
      });
    } finally {
      if (active.current && version === imageVersion.current) setReadingImage(false);
    }
  };

  // Disparar análise visual pelo Gemini 3.8
  const handleRunAnalysis = async () => {
    if (
      pending.current ||
      readingImage ||
      !user ||
      !currentCompany ||
      !locationName.trim() ||
      invalidImage ||
      (!selectedImage && !notes.trim())
    )
      return;
    const version = analysisVersion.current;
    pending.current = true;
    setIsAnalyzing(true);
    try {
      const token = await getActionIdToken();
      if (!active.current || analysisVersion.current !== version) return;
      const result = await analyzeFieldInspectionPhoto(
        {
          imageBase64: selectedImage || undefined,
          notes,
          location: locationName,
          companyName: currentCompany.name,
          gpsCoordinates: gpsCoords || undefined,
          devicePlatform,
        },
        token
      );
      if (!active.current || analysisVersion.current !== version) return;
      setReport(result);
      setReportGps(gpsCoords);
      setSavedLocally(false);
      if (result.findings.length > 0) {
        setExpandedPlanId(result.findings[0].id);
      }

      // Salvar cópia local no storage offline (resiliência para canteiros sem sinal)
      try {
        await offlineStorage.addItem(
          "FIELD_INSPECTION",
          {
            report: result,
            companyName: currentCompany.name,
            location: locationName,
            gps: gpsCoords,
            device: devicePlatform,
          },
          { userId: user.uid, companyId: activeClientId }
        );
        if (!active.current || analysisVersion.current !== version) return;
        setSavedLocally(true);
      } catch {
        if (!active.current || analysisVersion.current !== version) return;
        toast({
          variant: "destructive",
          title: "Análise concluída; cópia local não salva",
          description:
            "O armazenamento do dispositivo está indisponível. A análise continua visível nesta tela.",
        });
        return;
      }

      toast({
        title: "Vistoria Processada via Gemini 3.8! 📸",
        description: `Índice de Segurança: ${result.safetyIndex}% | ${result.findings.length} itens analisados.`,
      });
    } catch (err: any) {
      if (!active.current || analysisVersion.current !== version) return;
      toast({
        variant: "destructive",
        title: "Erro na vistoria",
        description: err.message || "Não foi possível analisar a imagem.",
      });
    } finally {
      pending.current = false;
      if (active.current) setIsAnalyzing(false);
    }
  };

  // Compartilhar no WhatsApp do Mestre de Obras
  const handleShareWhatsapp = () => {
    if (!report || !currentCompany) return;

    let text = `🚨 *RELATÓRIO TÉCNICO DE INSPEÇÃO DE CAMPO - NAI*\n`;
    text += `🏢 *Empresa:* ${currentCompany.name}\n`;
    text += `📍 *Local:* ${report.locationDetected}\n`;
    if (reportGps) {
      text += `🗺️ *GPS:* ${reportGps.latitude.toFixed(5)}, ${reportGps.longitude.toFixed(5)} (±${reportGps.accuracy}m)\n`;
    }
    text += `📱 *Dispositivo de Campo:* ${devicePlatform}\n`;
    text += `📊 *Índice de Segurança:* ${report.safetyIndex}%\n`;
    text += `⚠️ *Status Geral:* ${report.overallSafetyStatus}\n\n`;
    text += `*NÃO-CONFORMIDADES IDENTIFICADAS:*\n`;

    report.findings.forEach((f, i) => {
      text += `\n${i + 1}. *[${f.severity}]* ${f.title}\n`;
      text += `   • *Norma:* ${f.applicableStandard}\n`;
      text += `   • *Ação (O que):* ${f.actionPlan.what}\n`;
      text += `   • *Prazo (Quando):* ${f.actionPlan.when}\n`;
      text += `   • *Responsável:* ${f.actionPlan.who}\n`;
    });

    text += `\n_Emitido automaticamente pelo Co-piloto Gemini 3.8 Neural (NextCon SST)_`;

    const encoded = encodeURIComponent(text);
    window.open(`https://api.whatsapp.com/send?text=${encoded}`, "_blank", "noopener,noreferrer");
  };

  if (scope.userId && !["all", "unauthorized"].includes(scope.companyId) && openingDraft)
    return <p role="status">Abrindo a vistoria…</p>;
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 p-4 md:p-8 space-y-6 max-w-5xl mx-auto">
      {/* Header */}
      <div className="border-b border-slate-800 pb-5">
        <div className="flex flex-wrap items-center gap-2 mb-2">
          <Badge className="bg-sky-500/10 text-sky-400 border border-sky-500/30 text-xs font-mono">
            <BrainCircuit className="size-3.5 mr-1" /> Visão Multimodal Gemini 3.8
          </Badge>
          <Badge className="bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 text-xs">
            NR-06 • NR-10 • NR-18 • NR-35
          </Badge>
          <Badge
            className={
              devicePlatform === "Android"
                ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40 text-xs font-bold"
                : devicePlatform === "iOS"
                  ? "bg-blue-500/20 text-blue-300 border-blue-500/40 text-xs font-bold"
                  : "bg-slate-800 text-slate-300 border-slate-700 text-xs"
            }
          >
            <Smartphone className="size-3 mr-1" />
            {devicePlatform === "Android"
              ? "Dispositivo Android Conectado 🤖"
              : devicePlatform === "iOS"
                ? "Apple iPhone / iOS Conectado 🍎"
                : "Web / Desktop"}
          </Badge>
        </div>

        <h1 className="text-2xl md:text-3xl font-black text-white flex items-center gap-3">
          <HardHat className="size-8 text-amber-400" />
          Inspeção de Campo (Android & iPhone)
        </h1>
        <p className="text-slate-400 text-xs md:text-sm mt-1">
          Fotografe o local ou escolha uma imagem da galeria. Confira os dados da vistoria antes de
          solicitar a análise.
        </p>
      </div>

      {/* Seletor de Câmera e Captura */}
      <Card className="bg-slate-900 border-slate-800 rounded-3xl overflow-hidden shadow-2xl">
        <CardContent className="p-6 space-y-5">
          {/* Inputs invisíveis: Câmera Nativa (capture) e Galeria de Fotos */}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            capture="environment"
            ref={cameraInputRef}
            onChange={handleImageCapture}
            className="hidden"
          />
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            ref={galleryInputRef}
            onChange={handleImageCapture}
            className="hidden"
          />

          {!selectedImage ? (
            <div className="border-2 border-dashed border-slate-700 rounded-2xl p-6 md:p-8 text-center bg-slate-950/40 space-y-5">
              <div className="size-16 rounded-2xl bg-amber-500/10 text-amber-400 flex items-center justify-center mx-auto border border-amber-500/20">
                <Camera className="size-8" />
              </div>

              <div className="space-y-1">
                <p className="font-bold text-white text-base">Capturar Foto do Canteiro de Obras</p>
                <p className="text-xs text-slate-400">
                  Fotos PNG, JPEG ou WebP de até 10 MB. Se o Android ou iPhone gerar HEIC/HEIF,
                  converta a foto para um dos formatos aceitos antes de selecionar.
                </p>
              </div>

              {/* Botões Duplos: Câmera Direta e Galeria */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-md mx-auto">
                <Button
                  onClick={() => cameraInputRef.current?.click()}
                  className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs h-11 rounded-xl shadow-lg gap-2"
                >
                  <Camera className="size-4" />
                  Abrir Câmera do Celular
                </Button>

                <Button
                  onClick={() => galleryInputRef.current?.click()}
                  variant="outline"
                  className="border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs h-11 rounded-xl shadow-sm gap-2"
                >
                  <ImageIcon className="size-4 text-sky-400" />
                  Galeria de Fotos
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="relative rounded-2xl overflow-hidden border border-slate-800 bg-black aspect-video max-h-80 flex items-center justify-center">
                <img
                  src={selectedImage}
                  alt="Foto capturada do canteiro"
                  className="max-h-full max-w-full object-contain"
                />
                <div className="absolute top-3 right-3 flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => cameraInputRef.current?.click()}
                    className="bg-slate-900/90 text-white border-slate-700 text-xs font-bold rounded-xl shadow-lg gap-1.5"
                  >
                    <Camera className="size-3.5" />
                    Nova Foto
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={clearPhoto}
                    className="text-xs font-bold rounded-xl shadow-lg"
                  >
                    Remover
                  </Button>
                </div>
              </div>
              <section
                aria-label="Prévia da vistoria"
                className="space-y-1 text-sm text-slate-200 break-words"
              >
                <h2 className="font-semibold text-white">Prévia da vistoria</h2>
                <p>{currentCompany?.name || "Selecione uma empresa para analisar."}</p>
                <p>
                  <strong>Local</strong> · {locationName.trim() || "A preencher"}
                </p>
                <p>
                  <strong>Observações</strong> · {notes.trim() || "Sem observações"}
                </p>
                <p>{gpsCoords ? "GPS vinculado" : "Sem coordenadas de GPS"}</p>
              </section>
            </div>
          )}

          <p className="text-xs text-slate-300">
            O GPS é opcional e só é solicitado ao tocar em Obter GPS. A análise só começa ao tocar
            em Auditar Imagem.
          </p>
          {readingImage && <p role="status">Preparando a prévia da foto…</p>}
          {invalidImage && (
            <p role="alert" className="text-sm text-amber-300">
              Não foi possível preparar a foto. Selecione outra imagem ou descarte a seleção para
              continuar.
              {draftRestored && " Até lá, o rascunho salvo não será atualizado."}
            </p>
          )}
          {(readingImage || invalidImage) && (
            <Button variant="outline" onClick={clearPhoto} className="bg-slate-800 text-white">
              Descartar foto
            </Button>
          )}
          {!readingImage && !invalidImage && draftStatus && <p role="status">{draftStatus}</p>}
          {/* Dados do Local, Observação e GPS */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs text-slate-400 font-bold">
                  Local / Frente de Serviço:
                </label>
                <button
                  type="button"
                  onClick={handleGetGps}
                  disabled={isCapturingGps}
                  className="text-[11px] text-emerald-400 hover:text-emerald-300 font-bold flex items-center gap-1 transition"
                >
                  <Compass className={`size-3 ${isCapturingGps ? "animate-spin" : ""}`} />
                  {isCapturingGps
                    ? "Obtendo GPS..."
                    : gpsCoords
                      ? "GPS Atualizado ✓"
                      : "📍 Obter GPS do Celular"}
                </button>
              </div>
              <Input
                value={locationName}
                onChange={(e) => {
                  invalidateReport();
                  gpsRequest.current++;
                  setIsCapturingGps(false);
                  setGpsCoords(null);
                  setLocationName(e.target.value);
                }}
                placeholder="Ex: Torre 2 - Andaime Fachada Norte"
                className="bg-slate-950 border-slate-800 text-white text-xs h-10"
              />
              {gpsCoords && (
                <p className="text-[10px] text-emerald-400 font-mono mt-1 flex items-center gap-1">
                  <Check className="size-3" />
                  GPS: {gpsCoords.latitude.toFixed(5)}, {gpsCoords.longitude.toFixed(5)} (Precisão:{" "}
                  {gpsCoords.accuracy}m)
                </p>
              )}
            </div>

            <div>
              <label className="text-xs text-slate-400 block mb-1 font-bold">
                Anotações do Técnico de Segurança (Opcional):
              </label>
              <Input
                value={notes}
                onChange={(e) => {
                  invalidateReport();
                  setNotes(e.target.value);
                }}
                placeholder="Ex: Colaboradores da empreiteira de pintura sem trava-quedas..."
                className="bg-slate-950 border-slate-800 text-white text-xs h-10"
              />
            </div>
          </div>

          <Button
            onClick={handleRunAnalysis}
            disabled={
              isAnalyzing ||
              readingImage ||
              !user ||
              !currentCompany ||
              !locationName.trim() ||
              invalidImage ||
              (!selectedImage && !notes.trim())
            }
            className="w-full h-12 bg-linear-to-r from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 text-slate-950 font-black text-sm uppercase tracking-wider rounded-xl shadow-lg gap-2"
          >
            <Sparkles className={`size-4 ${isAnalyzing ? "animate-spin" : ""}`} />
            {isAnalyzing
              ? "Gemini 3.8 Analisando Normas Regulamentadoras..."
              : "Auditar Imagem com IA Gemini 3.8"}
          </Button>
        </CardContent>
      </Card>

      {/* Relatório Fotográfico Gerado */}
      {report && (
        <div className="space-y-6">
          {/* Card Resumo do Laudo */}
          <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-6 shadow-xl">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  className={
                    report.overallSafetyStatus === "SEGURO"
                      ? "bg-emerald-500/20 text-emerald-400 border-emerald-500/30"
                      : report.overallSafetyStatus === "ATENCAO"
                        ? "bg-amber-500/20 text-amber-400 border-amber-500/30"
                        : "bg-rose-500/20 text-rose-400 border-rose-500/30"
                  }
                >
                  Status Geral: {report.overallSafetyStatus}
                </Badge>
                <span className="text-xs text-slate-400 font-mono">
                  Data: {report.inspectionDate}
                </span>
                {report.gpsLocation && (
                  <Badge
                    variant="outline"
                    className="border-slate-700 text-slate-300 text-[10px] font-mono"
                  >
                    📍 {report.gpsLocation}
                  </Badge>
                )}
                {report.deviceSource && (
                  <Badge variant="outline" className="border-slate-700 text-slate-300 text-[10px]">
                    📱 {report.deviceSource}
                  </Badge>
                )}
              </div>
              <h2 className="text-xl font-black text-white">{report.inspectionTitle}</h2>
              <p className="text-xs text-slate-300 italic max-w-2xl leading-relaxed">
                "{report.executiveSummary}"
              </p>
              <div className="flex items-center gap-2 text-[11px] text-emerald-400 font-mono pt-1">
                <Save className="size-3.5" />
                {savedLocally
                  ? "Cópia gravada neste dispositivo."
                  : "Análise disponível apenas nesta tela."}
              </div>
            </div>

            <div className="flex flex-row md:flex-col items-center md:items-end justify-between md:justify-center gap-4 border-t md:border-t-0 md:border-l border-slate-800 pt-4 md:pt-0 md:pl-6 shrink-0">
              <div className="text-center md:text-right">
                <div className="text-[10px] text-slate-400 uppercase font-mono">
                  Índice de Segurança
                </div>
                <div
                  className={`text-3xl font-black ${
                    report.safetyIndex >= 85
                      ? "text-emerald-400"
                      : report.safetyIndex >= 70
                        ? "text-amber-400"
                        : "text-rose-400"
                  }`}
                >
                  {report.safetyIndex}%
                </div>
              </div>

              <Button
                onClick={handleShareWhatsapp}
                className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs gap-2 rounded-xl shadow-lg"
              >
                <Share2 className="size-4" />
                Compartilhar no WhatsApp
              </Button>
            </div>
          </div>

          {/* Lista de Não-Conformidades e Planos 5W2H */}
          <div className="space-y-4">
            <h3 className="text-sm font-bold text-slate-300 uppercase tracking-wider flex items-center gap-2">
              <ShieldAlert className="size-4 text-amber-400" />
              Não-Conformidades & Planos de Ação 5W2H
            </h3>

            {report.findings.map((f) => {
              const isExpanded = expandedPlanId === f.id;
              return (
                <Card
                  key={f.id}
                  className="bg-slate-900/80 border-slate-800 rounded-2xl overflow-hidden"
                >
                  <div
                    onClick={() => setExpandedPlanId(isExpanded ? null : f.id)}
                    className="p-5 cursor-pointer hover:bg-slate-800/40 transition-colors flex items-center justify-between gap-4"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <Badge
                          className={
                            f.severity === "RISCO_IMINENTE"
                              ? "bg-rose-500/20 text-rose-400 border border-rose-500/40 animate-pulse"
                              : f.severity === "GRAVE"
                                ? "bg-amber-500/20 text-amber-400 border border-amber-500/40"
                                : "bg-sky-500/20 text-sky-400 border border-sky-500/40"
                          }
                        >
                          {f.severity.replace("_", " ")}
                        </Badge>
                        <span className="text-xs text-slate-400 font-mono">
                          {f.applicableStandard}
                        </span>
                      </div>
                      <h4 className="font-bold text-white text-base">{f.title}</h4>
                      <p className="text-xs text-slate-400 line-clamp-1">{f.description}</p>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <span className="text-xs text-slate-400 hidden sm:inline">Plano 5W2H</span>
                      {isExpanded ? (
                        <ChevronUp className="size-5 text-slate-400" />
                      ) : (
                        <ChevronDown className="size-5 text-slate-400" />
                      )}
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="p-5 pt-0 border-t border-slate-800/80 bg-slate-950/40 space-y-4">
                      <p className="text-xs text-slate-300 pt-3">
                        <strong>Detalhamento Pericial:</strong> {f.description}
                      </p>

                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                        <div className="bg-slate-900 p-3 rounded-xl border border-slate-800">
                          <span className="text-amber-400 font-bold block mb-1">
                            🎯 O que fazer (What):
                          </span>
                          <span className="text-slate-200">{f.actionPlan.what}</span>
                        </div>
                        <div className="bg-slate-900 p-3 rounded-xl border border-slate-800">
                          <span className="text-amber-400 font-bold block mb-1">
                            ⚖️ Por que fazer (Why):
                          </span>
                          <span className="text-slate-200">{f.actionPlan.why}</span>
                        </div>
                        <div className="bg-slate-900 p-3 rounded-xl border border-slate-800">
                          <span className="text-amber-400 font-bold block mb-1">
                            👤 Quem fará (Who):
                          </span>
                          <span className="text-slate-200">{f.actionPlan.who}</span>
                        </div>
                        <div className="bg-slate-900 p-3 rounded-xl border border-slate-800">
                          <span className="text-amber-400 font-bold block mb-1">
                            📍 Onde (Where):
                          </span>
                          <span className="text-slate-200">{f.actionPlan.where}</span>
                        </div>
                        <div className="bg-slate-900 p-3 rounded-xl border border-slate-800">
                          <span className="text-amber-400 font-bold block mb-1">
                            ⏰ Quando (When):
                          </span>
                          <span className="text-rose-400 font-bold">{f.actionPlan.when}</span>
                        </div>
                        <div className="bg-slate-900 p-3 rounded-xl border border-slate-800">
                          <span className="text-amber-400 font-bold block mb-1">
                            🛠️ Como (How):
                          </span>
                          <span className="text-slate-200">{f.actionPlan.how}</span>
                        </div>
                      </div>
                    </div>
                  )}
                </Card>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
