"use client";
import { dateOnly, saoPauloDay } from "@/lib/executive-dashboard";
import {
  EmployeeCreateDialog,
  type EmployeeDraftValues,
} from "@/components/employees/employee-create-dialog";
import { getActionIdToken } from "@/lib/auth/action-token";
import {
  EmployeeEditDialog,
  type EmployeeEditTarget,
} from "@/components/employees/employee-edit-dialog";

import * as React from "react";
import {
  UserPlus,
  Search,
  Loader2,
  Trash2,
  CheckCircle2,
  Sparkles,
  Stethoscope,
  AlertTriangle,
  HeartPulse,
  ChevronRight,
  ClipboardList,
  FileText,
  Clock,
  TrendingUp,
  BarChart3,
  Plus,
  Save,
  Paperclip,
} from "lucide-react";
import {
  DocumentUploadField,
  type EmployeeDocument,
} from "@/components/documents/document-upload-field";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
  SheetFooter,
} from "@/components/ui/sheet";
import { useCollection, useUser, useMemoFirebase, useFirestore } from "@/firebase";
import {
  collection,
  query,
  orderBy,
  doc,
  addDoc,
  updateDoc,
  arrayUnion,
  arrayRemove,
  serverTimestamp,
} from "firebase/firestore";
import { useToast } from "@/hooks/use-toast";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { extractDocumentAutofillData } from "@/ai/flows/document-ocr-autofill-flow";
import { useSearchParams } from "next/navigation";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useSgi } from "@/contexts/sgi-context";
import { ExamHistoryChart } from "@/components/medical/exam-history-chart";
import { EXAM_REFERENCES } from "@/lib/exams-reference";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

type Employee = EmployeeEditTarget & {
  isArchived?: boolean;
  nextAsoDate?: unknown;
  fitnessStatus?: string;
  jobRole?: string;
  cargo?: string;
  role?: string;
  documents?: EmployeeDocument[];
};
function normalized(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR")
    .trim()
    .replace(/\s+/g, " ");
}
function employeeTitle(emp: Employee) {
  return (
    [emp.job_role?.title, emp.jobTitle, emp.jobRole, emp.cargo, emp.role]
      .find((v) => typeof v === "string" && v.trim())
      ?.trim() || "Não definido"
  );
}
function employeeKey(emp: Employee) {
  return JSON.stringify([emp.companyId, emp.id]);
}
const statusDisplay = {
  overdue: { label: "Vencido", color: "text-red-700 bg-red-100", icon: AlertTriangle },
  soon: { label: "A vencer", color: "text-amber-800 bg-amber-100", icon: Clock },
  regular: { label: "Regular", color: "text-emerald-700 bg-emerald-100", icon: CheckCircle2 },
  pending: { label: "Pendente", color: "text-slate-600 bg-slate-100", icon: null },
};
function asoStatus(nextAsoDate: unknown, today: string): keyof typeof statusDisplay {
  const due = dateOnly(nextAsoDate);
  if (!due) return "pending";
  const diffDays = (Date.parse(due + "T12:00:00Z") - Date.parse(today + "T12:00:00Z")) / 86400000;
  return diffDays < 0 ? "overdue" : diffDays <= 30 ? "soon" : "regular";
}
function blankExam() {
  return { code: "GLI", value: "", date: saoPauloDay() };
}
function EmployeesList() {
  const { user, role, tenantId, companyId: userCompanyId, servedCompanies } = useUser();
  const db = useFirestore();
  const { toast } = useToast();
  const { activeClientId, isGlobalStaff, canBrowseAllCompanies } = useSgi();
  const searchParams = useSearchParams();
  const queryFromUrl = searchParams.get("q") || "";
  const active = React.useRef(true);
  const extractionGeneration = React.useRef(0);
  const extractionPending = React.useRef(false);
  const examMutationPending = React.useRef(false);
  React.useLayoutEffect(() => {
    const generation = extractionGeneration;
    active.current = true;
    return () => {
      active.current = false;
      generation.current++;
    };
  }, []);

  const [statusFilter, setStatusFilter] = React.useState("all");
  const [searchTerm, setSearchTerm] = React.useState(queryFromUrl);
  const [isCreateOpen, setIsCreateOpen] = React.useState(false);
  const [employeeDraft, setEmployeeDraft] = React.useState<EmployeeDraftValues | null>(null);
  const [isAiImportOpen, setIsAiImportOpen] = React.useState(false);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [aiRawText, setAiRawText] = React.useState("");
  const [openEmployeeKey, setOpenEmployeeKey] = React.useState<string | null>(null);
  const [isAttachmentBusy, setIsAttachmentBusy] = React.useState(false);
  const [selectedEmployee, setSelectedEmployee] = React.useState<Employee | null>(null);
  const [editingEmployee, setEditingEmployee] = React.useState<EmployeeEditTarget | null>(null);
  const [optimisticDeletedIds, setOptimisticDeletedIds] = React.useState<string[]>([]);

  const [isAddExamOpen, setIsAddExamOpen] = React.useState(false);
  const [isSavingExam, setIsSavingExam] = React.useState(false);

  const [newExam, setNewExam] = React.useState(blankExam);
  const [employeeReload, setEmployeeReload] = React.useState(0);
  const archivePending = React.useRef(false);
  const [isArchiving, setIsArchiving] = React.useState(false);
  // Only internal staff can create an employee. Other profiles do not need the unit directory.
  const companiesQuery = useMemoFirebase(() => {
    if (!db || !role || !isGlobalStaff) return null;
    return query(collection(db, "companies"), orderBy("name", "asc"));
  }, [db, role, isGlobalStaff]);
  const { data: companies } = useCollection<{ name?: string }>(companiesQuery);
  const employeesQuery = useMemoFirebase(() => {
    if (!db || !role || !activeClientId || ["all", "unauthorized"].includes(activeClientId))
      return null;
    return query(collection(db, "companies", activeClientId, "employees"), orderBy("name", "asc"));
  }, [db, activeClientId, role, employeeReload]);
  const {
    data: scopedEmployees,
    isLoading: loadingScopedEmployees,
    error: scopedError,
  } = useCollection<Employee>(employeesQuery, { permissionErrors: "local" });
  const [globalResult, setGlobalResult] = React.useState<{
    rows: Employee[];
    truncated: boolean;
    error: boolean;
    generation: number;
  } | null>(null);
  React.useEffect(() => {
    if (!user || activeClientId !== "all" || !isGlobalStaff) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const token = await user.getIdToken();
        if (controller.signal.aborted) return;
        const response = await fetch("/api/employees?company=all", {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("unavailable");
        const data = await response.json();

        if (
          !Array.isArray(data?.employees) ||
          data.employees.some(
            (row: Employee | null) =>
              !row ||
              typeof row.id !== "string" ||
              !row.id ||
              typeof row.companyId !== "string" ||
              !row.companyId ||
              ["all", "unauthorized"].includes(row.companyId)
          )
        )
          throw new Error("invalid");
        if (!controller.signal.aborted) {
          setGlobalResult({
            rows: data.employees,
            truncated: data.truncated === true,
            error: false,
            generation: employeeReload,
          });
        }
      } catch {
        if (!controller.signal.aborted)
          setGlobalResult({ rows: [], truncated: false, error: true, generation: employeeReload });
      }
    })();
    return () => controller.abort();
  }, [user, activeClientId, isGlobalStaff, employeeReload]);
  const globalView = activeClientId === "all";
  const current = globalResult?.generation === employeeReload ? globalResult : null;
  const noSelection = globalView ? !isGlobalStaff : !employeesQuery;
  const failed = globalView ? current?.error : !!scopedError;
  const employees = globalView ? current?.rows : scopedEmployees;
  const loadingEmployees = globalView ? !current && isGlobalStaff : loadingScopedEmployees;
  const examCompany = selectedEmployee?.companyId;
  const profileCompany = tenantId?.trim() ? tenantId : userCompanyId;
  const canEditEmployee = (companyId: string) =>
    !!user &&
    !!companyId &&
    !["all", "unauthorized"].includes(companyId) &&
    (canBrowseAllCompanies ||
      isGlobalStaff ||
      (["SUPER_ADMIN", "ADMIN", "CLIENT_ADMIN"].includes(role || "") &&
        profileCompany === companyId));
  const canAccessExams =
    !!examCompany &&
    (role === "SUPER_ADMIN" ||
      (role === "ADMIN" && isGlobalStaff) ||
      (["ADMIN", "DOCTOR", "NURSE", "HEALTH_PROFESSIONAL"].includes(role || "") &&
        (examCompany === profileCompany || servedCompanies.includes(examCompany))));

  // Query para buscar exames do funcionário selecionado
  const examsQuery = useMemoFirebase(() => {
    if (!db || !selectedEmployee || !canAccessExams) return null;
    return query(
      collection(
        db,
        "companies",
        selectedEmployee.companyId,
        "employees",
        selectedEmployee.id,
        "exams"
      ),
      orderBy("date", "desc")
    );
  }, [db, selectedEmployee, canAccessExams]);
  const {
    data: employeeExams,
    isLoading: loadingExams,
    error: examsError,
  } = useCollection(examsQuery, { permissionErrors: "local" });

  const handleAddExam = async () => {
    if (
      !db ||
      !user ||
      !canAccessExams ||
      archivePending.current ||
      loadingExams ||
      !!examsError ||
      !selectedEmployee ||
      !newExam.value.trim() ||
      examMutationPending.current
    )
      return;

    examMutationPending.current = true;
    setIsSavingExam(true);
    try {
      const ref = EXAM_REFERENCES[newExam.code];
      const val = Number(newExam.value);
      if (!ref || !Number.isFinite(val) || !dateOnly(newExam.date))
        throw new Error("Informe um resultado numérico e uma data de coleta válida.");
      const isAbnormal = val < ref.min || val > ref.max;

      const examsRef = collection(
        db,
        "companies",
        selectedEmployee.companyId,
        "employees",
        selectedEmployee.id,
        "exams"
      );
      await addDoc(examsRef, {
        examCode: newExam.code,
        examName: ref.name,
        value: val,
        unit: ref.unit,
        date: newExam.date,
        isAbnormal,
        referenceMin: ref.min,
        referenceMax: ref.max,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
      });

      if (!active.current) return;
      toast({ title: "Exame Registrado", description: `${ref.name} salvo no histórico.` });
      setIsAddExamOpen(false);
      setNewExam(blankExam());
    } catch (e) {
      if (active.current)
        toast({
          variant: "destructive",
          title: "Erro ao salvar",
          description: e instanceof Error ? e.message : "Confira os dados e tente novamente.",
        });
    } finally {
      examMutationPending.current = false;
      if (active.current) setIsSavingExam(false);
    }
  };

  const invalidateExtraction = () => {
    extractionGeneration.current++;
    extractionPending.current = false;
    setIsSubmitting(false);
  };
  const handleExtractEmployee = async () => {
    if (!aiRawText.trim() || !db || !isGlobalStaff || extractionPending.current) return;
    const generation = ++extractionGeneration.current;
    const isCurrent = () => active.current && generation === extractionGeneration.current;
    extractionPending.current = true;
    setIsSubmitting(true);
    try {
      const token = await getActionIdToken();
      if (!isCurrent()) return;
      const result = await extractDocumentAutofillData(aiRawText, "CNH", token);
      if (!isCurrent()) return;
      if (result.nomeCompleto) {
        setEmployeeDraft({
          name: result.nomeCompleto,
          cpf: result.cpfCnpj,
          jobTitle: result.cargoOuServico,
          birthDate: result.dataNascimentoOuEmissao,
          cnhCategory: result.categoriaCnh,
          cnhExpiration: result.dataValidade,
        });
        setIsCreateOpen(true);
        toast({
          title: "Dados extraídos para revisão",
          description: "Confira os campos e selecione a unidade antes de salvar o colaborador.",
        });
        setIsAiImportOpen(false);
        setAiRawText("");
      } else {
        toast({
          variant: "destructive",
          title: "Falha na Extração",
          description: "Não foram encontrados dados de colaborador no texto.",
        });
      }
    } catch (error) {
      if (isCurrent())
        toast({
          variant: "destructive",
          title: "Erro no Pré-cadastro",
          description:
            error instanceof Error ? error.message : "Não foi possível extrair os dados.",
        });
    } finally {
      if (isCurrent()) {
        extractionPending.current = false;
        setIsSubmitting(false);
      }
    }
  };

  const handleDeleteEmployee = async (emp: Employee, e: React.MouseEvent) => {
    e.stopPropagation();
    const companyId = emp.companyId;
    if (
      !db ||
      !canEditEmployee(companyId) ||
      !emp.id ||
      archivePending.current ||
      isAttachmentBusy ||
      examMutationPending.current ||
      (!globalView && activeClientId !== companyId)
    )
      return;
    if (
      !window.confirm(
        `Arquivar o colaborador ${emp.name || "sem nome"}? O histórico será preservado e o registro sairá do quadro ativo.`
      )
    )
      return;
    archivePending.current = true;
    setIsArchiving(true);
    try {
      const empRef = doc(db, "companies", companyId, "employees", emp.id);
      await updateDoc(empRef, { isArchived: true, archivedAt: serverTimestamp() });
      if (!active.current) return;
      setOptimisticDeletedIds((prev) => [...prev, employeeKey(emp)]);
      if (selectedEmployee && employeeKey(selectedEmployee) === employeeKey(emp)) {
        setSelectedEmployee(null);
        setOpenEmployeeKey(null);
      }
      toast({
        title: "Colaborador arquivado",
        description: "O histórico do colaborador foi preservado.",
      });
    } catch {
      if (active.current)
        toast({
          variant: "destructive",
          title: "Erro ao arquivar",
          description: "Não foi possível arquivar o colaborador.",
        });
    } finally {
      archivePending.current = false;
      if (active.current) setIsArchiving(false);
    }
  };
  const today = saoPauloDay();
  const activeRows = React.useMemo(() => {
    if (failed || noSelection || !employees) return [];
    const removed = new Set(optimisticDeletedIds);
    return employees
      .flatMap((row) => {
        // Older unit records may omit the company field. The scoped path determines the unit.
        if (
          row.isArchived ||
          !row.id ||
          (!globalView && row.companyId && row.companyId !== activeClientId)
        )
          return [];
        const emp = globalView ? row : { ...row, companyId: activeClientId };
        if (removed.has(employeeKey(emp))) return [];
        const name = typeof emp.name === "string" ? emp.name : "";
        const cpf = typeof emp.cpf === "string" ? emp.cpf : "";
        return [
          {
            emp: { ...emp, name, cpf },
            status: asoStatus(emp.nextAsoDate, today),
            search: normalized(name),
            digits: cpf.replace(/\D/g, ""),
          },
        ];
      })
      .sort((a, b) => a.search.localeCompare(b.search, "pt-BR"));
  }, [failed, noSelection, employees, optimisticDeletedIds, activeClientId, globalView, today]);
  const filteredEmployees = React.useMemo(() => {
    const term = normalized(searchTerm);
    const cpf = /^[\d.\s-]+$/.test(term) ? term.replace(/\D/g, "") : "";
    return activeRows.filter(
      (row) =>
        (statusFilter === "all" || row.status === statusFilter) &&
        (row.search.includes(term) || (!!cpf && row.digits.includes(cpf)))
    );
  }, [activeRows, searchTerm, statusFilter]);
  return (
    <div className="space-y-8 text-left">
      {noSelection && (
        <p role="status">Selecione uma unidade autorizada para consultar os colaboradores.</p>
      )}
      {failed && (
        <div role="alert">
          Não foi possível consultar os colaboradores. Confira seu acesso e tente novamente.
          <Button variant="outline" onClick={() => setEmployeeReload((value) => value + 1)}>
            Tentar novamente
          </Button>
        </div>
      )}
      {globalView && current?.truncated && (
        <p role="status">
          Exibindo até 1.000 colaboradores. Selecione uma unidade para consultar os demais.
        </p>
      )}
      <EmployeeCreateDialog
        open={isCreateOpen}
        onOpenChange={(value) => {
          setIsCreateOpen(value);
          if (!value) setEmployeeDraft(null);
        }}
        initialValues={employeeDraft}
        db={db}
        companies={companies || []}
        selectedCompany={activeClientId}
        onSaved={() => {
          setEmployeeReload((value) => value + 1);
          toast({ title: "Colaborador salvo" });
        }}
      />
      {editingEmployee && (
        <EmployeeEditDialog
          employee={editingEmployee}
          db={db}
          canEdit={canEditEmployee(editingEmployee.companyId)}
          onClose={() => setEditingEmployee(null)}
          onSaved={() => {
            setEmployeeReload((value) => value + 1);
            toast({ title: "Cadastro atualizado" });
          }}
        />
      )}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-3xl font-headline font-black text-primary tracking-tight uppercase leading-none">
            Quadro de Vidas
          </h1>
          <p className="text-muted-foreground font-medium uppercase text-[9px] tracking-widest mt-2 flex items-center gap-2">
            <Stethoscope className="size-3 text-accent" /> Vigilância Médica e eSocial Compliance.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {isGlobalStaff && (
            <>
              <Button
                variant="outline"
                onClick={() => setIsAiImportOpen(true)}
                className="border-primary text-primary font-black uppercase text-[10px] tracking-widest h-12 px-6 rounded-xl gap-2"
              >
                <Sparkles className="size-4 text-accent" /> Captura NAI (CNH/RG/ASO)
              </Button>
              <Button
                onClick={() => {
                  setEmployeeDraft(null);
                  setIsCreateOpen(true);
                }}
                className="bg-primary text-white font-black uppercase text-[10px] tracking-widest h-12 px-8 rounded-xl shadow-lg gap-2"
              >
                <UserPlus className="size-4 text-accent" /> Novo Colaborador
              </Button>
            </>
          )}
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-[minmax(12rem,1fr)_auto_auto] items-center">
        <div className="relative group">
          <Search className="absolute left-4 top-3.5 size-4 text-slate-300 group-focus-within:text-primary transition-colors" />
          <Input
            aria-label="Pesquisar por nome ou CPF"
            placeholder="Pesquisar por nome ou CPF..."
            className="pl-12 h-12 bg-white border-none shadow-xs rounded-xl font-medium"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </div>

        <select
          aria-label="Vencimento do ASO"
          className="h-12 rounded-xl border border-slate-200 px-3 bg-white text-sm text-slate-800"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
        >
          <option value="all">Todos os vencimentos</option>
          <option value="overdue">ASO vencido</option>
          <option value="soon">Vence hoje ou em até 30 dias</option>
          <option value="regular">Vence em mais de 30 dias</option>
          <option value="pending">Sem data válida</option>
        </select>
        <Button
          variant="outline"
          disabled={!searchTerm && statusFilter === "all"}
          onClick={() => {
            setSearchTerm("");
            setStatusFilter("all");
          }}
        >
          Limpar filtros
        </Button>
        {!loadingEmployees && !failed && !noSelection && (
          <p role="status" className="text-sm text-muted-foreground md:col-span-full">
            {filteredEmployees.length} de {activeRows.length} colaboradores não arquivados na
            consulta
          </p>
        )}
      </div>
      <Card className="card-shadow border-none bg-white rounded-4xl overflow-hidden">
        <CardContent className="p-0">
          <Table>
            <TableHeader className="bg-slate-50/50">
              <TableRow>
                <TableHead className="text-[10px] font-black uppercase py-5 pl-8 text-left">
                  Colaborador
                </TableHead>
                <TableHead className="text-[10px] font-black uppercase text-left">
                  Vencimento ASO
                </TableHead>
                <TableHead className="text-[10px] font-black uppercase text-center">
                  Status Saúde
                </TableHead>
                <TableHead className="text-[10px] font-black uppercase text-center">
                  Aptidão
                </TableHead>
                <TableHead className="text-right pr-8"></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loadingEmployees ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <TableRow key={i}>
                    <TableCell colSpan={5} className="pl-8 py-6">
                      <Skeleton className="h-8 w-full" />
                    </TableCell>
                  </TableRow>
                ))
              ) : filteredEmployees.length > 0 ? (
                filteredEmployees.map(({ emp, status }) => {
                  const healthStatus = statusDisplay[status];
                  const StatusIcon = healthStatus.icon;
                  const employeeCompany = emp.companyId;

                  return (
                    <Sheet
                      key={employeeKey(emp)}
                      open={openEmployeeKey === employeeKey(emp)}
                      onOpenChange={(open) => {
                        if (isAttachmentBusy || isArchiving || examMutationPending.current) return;
                        setOpenEmployeeKey(open ? employeeKey(emp) : null);
                        setSelectedEmployee(open ? emp : null);
                        setNewExam(blankExam());
                        setIsAddExamOpen(false);
                      }}
                    >
                      <SheetTrigger asChild>
                        <TableRow className="hover:bg-slate-50/50 transition-colors group cursor-pointer border-b last:border-none">
                          <TableCell className="pl-8 py-5">
                            <div className="flex items-center gap-4">
                              <div className="size-11 rounded-2xl bg-primary/5 flex items-center justify-center text-primary font-black text-sm shadow-inner shrink-0 group-hover:bg-primary group-hover:text-white transition-all">
                                {emp.name?.substring(0, 2).toUpperCase()}
                              </div>
                              <div>
                                <p className="font-black text-xs text-primary uppercase leading-tight">
                                  {emp.name}
                                </p>
                                <p className="text-[9px] text-slate-400 font-bold uppercase mt-1">
                                  Cargo: {employeeTitle(emp)}
                                </p>
                              </div>
                            </div>
                          </TableCell>
                          <TableCell>
                            <p className="text-xs font-black text-primary">
                              {emp.nextAsoDate
                                ? dateOnly(emp.nextAsoDate)?.split("-").reverse().join("/") ||
                                  "Pendente"
                                : "---"}
                            </p>
                          </TableCell>
                          <TableCell className="text-center">
                            <Badge
                              className={cn(
                                "text-[9px] font-black uppercase border-none px-3 h-6",
                                healthStatus.color
                              )}
                            >
                              {StatusIcon && <StatusIcon className="size-2.5 mr-1" />}
                              {healthStatus.label}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-center">
                            <Badge
                              className={cn(
                                "text-[9px] font-black uppercase border-none px-3 h-6",
                                emp.fitnessStatus === "Apto"
                                  ? "bg-emerald-100 text-emerald-700"
                                  : emp.fitnessStatus === "Inapto"
                                    ? "bg-red-100 text-red-700"
                                    : "bg-slate-100 text-slate-400"
                              )}
                            >
                              {(typeof emp.fitnessStatus === "string" && emp.fitnessStatus) ||
                                "PENDENTE"}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right pr-8">
                            <div className="flex items-center justify-end gap-2">
                              <Button
                                variant="ghost"
                                size="icon"
                                disabled={
                                  isArchiving ||
                                  isSavingExam ||
                                  isAttachmentBusy ||
                                  !canEditEmployee(employeeCompany)
                                }
                                onClick={(e) => handleDeleteEmployee(emp, e)}
                                aria-label={`Arquivar Colaborador ${emp.name}`}
                                title="Arquivar Colaborador"
                                className="size-8 text-slate-500 hover:text-red-600 hover:bg-red-50 rounded-lg transition-all"
                              >
                                <Trash2 className="size-4" />
                              </Button>
                              <ChevronRight className="size-5 text-slate-200 group-hover:text-primary transition-colors" />
                            </div>
                          </TableCell>
                        </TableRow>
                      </SheetTrigger>

                      <SheetContent className="sm:max-w-2xl p-0 border-none shadow-2xl flex flex-col bg-white">
                        {emp && (
                          <>
                            <SheetHeader className="p-10 bg-primary text-white relative shrink-0">
                              <div className="absolute top-0 right-0 p-8 opacity-10">
                                <HeartPulse className="size-32 text-accent" />
                              </div>
                              <div className="relative z-10 text-left space-y-4">
                                <div className="flex items-center justify-between">
                                  <Badge className="bg-accent text-primary border-none text-[8px] font-black uppercase tracking-[0.3em]">
                                    Prontuário Digital v2.8
                                  </Badge>
                                  <Button
                                    variant="destructive"
                                    size="sm"
                                    disabled={
                                      isArchiving ||
                                      isSavingExam ||
                                      isAttachmentBusy ||
                                      !canEditEmployee(employeeCompany)
                                    }
                                    onClick={(e) => handleDeleteEmployee(emp, e)}
                                    className="h-7 text-[9px] font-black uppercase tracking-widest gap-1 bg-red-600 hover:bg-red-700 text-white rounded-lg shadow-md"
                                  >
                                    <Trash2 className="size-3" /> Arquivar Colaborador
                                  </Button>
                                </div>
                                <div className="flex items-center gap-5">
                                  <div className="size-16 rounded-3xl bg-white/10 flex items-center justify-center text-3xl font-black border border-white/20 shadow-2xl">
                                    {emp.name?.substring(0, 2).toUpperCase()}
                                  </div>
                                  <div>
                                    <SheetTitle className="text-2xl font-headline font-black uppercase tracking-tight text-white">
                                      {emp.name}
                                    </SheetTitle>
                                    <SheetDescription className="text-white/60 font-bold uppercase text-[10px] mt-1 tracking-widest">
                                      {employeeTitle(emp)} | CPF: {emp.cpf}
                                    </SheetDescription>
                                  </div>
                                </div>
                              </div>
                            </SheetHeader>

                            <Tabs
                              defaultValue="clinical"
                              className="flex-1 flex flex-col overflow-hidden"
                            >
                              <div className="px-10 pt-4 bg-slate-50/50 border-b">
                                <TabsList className="grid w-full grid-cols-3 h-12 bg-muted/50 rounded-xl p-1">
                                  <TabsTrigger
                                    disabled={isAttachmentBusy}
                                    value="clinical"
                                    className="rounded-lg text-[10px] font-black uppercase tracking-widest"
                                  >
                                    Checklist Clínico
                                  </TabsTrigger>
                                  <TabsTrigger
                                    disabled={isAttachmentBusy || !canAccessExams}
                                    value="analytics"
                                    className="rounded-lg text-[10px] font-black uppercase tracking-widest gap-2"
                                  >
                                    <TrendingUp className="size-3" /> Histórico
                                  </TabsTrigger>
                                  <TabsTrigger
                                    disabled={isAttachmentBusy}
                                    value="docs"
                                    className="rounded-lg text-[10px] font-black uppercase tracking-widest gap-1.5"
                                  >
                                    <Paperclip className="size-3" /> Documentos CLT
                                  </TabsTrigger>
                                </TabsList>
                              </div>

                              <ScrollArea className="flex-1 p-10 text-left">
                                <TabsContent value="clinical" className="m-0 space-y-10 pb-20">
                                  <div className="space-y-4">
                                    <h4 className="text-[10px] font-black uppercase text-primary tracking-[0.2em] flex items-center gap-2">
                                      <ClipboardList className="size-4 text-accent" /> Protocolo de
                                      Exame
                                    </h4>
                                    <div className="p-6 bg-slate-50 rounded-4xl border border-slate-100 space-y-4 shadow-inner">
                                      {/* ... Checklist existente ... */}
                                      <p className="text-[9px] text-slate-400 italic">
                                        Mapeamento de riscos e condutas clínicas.
                                      </p>
                                    </div>
                                  </div>
                                </TabsContent>

                                {canAccessExams && (
                                  <TabsContent value="analytics" className="m-0 space-y-10 pb-20">
                                    <div className="flex justify-between items-center">
                                      <h4 className="text-[10px] font-black uppercase text-primary tracking-[0.2em] flex items-center gap-2">
                                        <BarChart3 className="size-4 text-accent" /> Vigilância
                                        Analítica
                                      </h4>
                                      <Button
                                        size="sm"
                                        disabled={isArchiving || !!examsError || loadingExams}
                                        onClick={() => setIsAddExamOpen(true)}
                                        className="h-8 rounded-lg bg-primary text-white font-black uppercase text-[8px] gap-1.5"
                                      >
                                        <Plus className="size-3" /> Lançar Exame
                                      </Button>
                                    </div>

                                    {examsError ? (
                                      <p role="alert">
                                        Não foi possível consultar o histórico. Feche o cadastro e
                                        abra novamente para tentar outra vez.
                                      </p>
                                    ) : loadingExams ? (
                                      <div className="py-10 text-center opacity-20">
                                        <Loader2 className="animate-spin mx-auto" />
                                      </div>
                                    ) : employeeExams && employeeExams.length > 0 ? (
                                      <div className="space-y-12">
                                        {/* Gráficos Agrupados por Tipo */}
                                        {Array.from(
                                          new Set(employeeExams.map((e) => e.examCode))
                                        ).map((code) => (
                                          <ExamHistoryChart
                                            key={code}
                                            examCode={code}
                                            data={employeeExams.filter((e) => e.examCode === code)}
                                          />
                                        ))}
                                      </div>
                                    ) : (
                                      <div className="py-20 text-center opacity-20 border-2 border-dashed rounded-3xl">
                                        <HeartPulse size={48} className="mx-auto mb-2" />
                                        <p className="text-[10px] font-black uppercase tracking-widest">
                                          Nenhum dado analítico protocolado
                                        </p>
                                      </div>
                                    )}
                                  </TabsContent>
                                )}

                                <TabsContent value="docs" className="m-0 space-y-6 pb-20">
                                  <div className="p-2">
                                    <DocumentUploadField
                                      employeeId={emp.id}
                                      onBusyChange={setIsAttachmentBusy}
                                      documents={
                                        Array.isArray(emp.documents) ? emp.documents : undefined
                                      }
                                      companyId={
                                        activeClientId === "all" ? emp.companyId : activeClientId
                                      }
                                      onDocumentsChange={async (_updatedDocs, change) => {
                                        const companyId =
                                          activeClientId === "all" ? emp.companyId : activeClientId;
                                        if (
                                          !db ||
                                          !emp.id ||
                                          !companyId ||
                                          ["all", "unauthorized"].includes(companyId)
                                        ) {
                                          throw new Error(
                                            "Empresa ou colaborador indisponível para gravação."
                                          );
                                        }
                                        await updateDoc(
                                          doc(db, "companies", companyId, "employees", emp.id),
                                          {
                                            documents:
                                              change.type === "add"
                                                ? arrayUnion(change.document)
                                                : arrayRemove(change.document),
                                          }
                                        );
                                      }}
                                    />
                                  </div>
                                </TabsContent>
                              </ScrollArea>
                            </Tabs>

                            <SheetFooter className="p-10 bg-slate-50 border-t shrink-0 sm:flex-col gap-3">
                              <div className="flex gap-3 w-full">
                                <Button
                                  variant="outline"
                                  disabled={
                                    isArchiving ||
                                    isAttachmentBusy ||
                                    !canEditEmployee(employeeCompany)
                                  }
                                  onClick={() => {
                                    setOpenEmployeeKey(null);
                                    setEditingEmployee({ ...emp, companyId: employeeCompany });
                                  }}
                                  className="flex-1 h-14 rounded-2xl font-black uppercase text-[10px] border-primary text-primary"
                                >
                                  Editar Cadastro
                                </Button>
                                <Button
                                  disabled
                                  aria-describedby={`aso-unavailable-${emp.companyId}-${emp.id}`}
                                  className="flex-1 h-14 bg-primary text-white font-black uppercase text-[10px] rounded-2xl shadow-xl gap-2"
                                >
                                  <FileText className="size-4 text-accent" /> Abrir ASO Atual
                                </Button>
                              </div>
                              {!canEditEmployee(employeeCompany) && (
                                <p className="text-xs text-muted-foreground">
                                  Seu perfil tem acesso de consulta ao cadastro administrativo.
                                </p>
                              )}
                              <p
                                id={`aso-unavailable-${emp.companyId}-${emp.id}`}
                                className="text-xs text-muted-foreground"
                              >
                                O ASO original não está vinculado a este cadastro. Solicite o
                                documento ao responsável pelo atendimento.
                              </p>
                            </SheetFooter>
                          </>
                        )}
                      </SheetContent>
                    </Sheet>
                  );
                })
              ) : (
                <TableRow>
                  <TableCell
                    colSpan={5}
                    className="py-24 text-center opacity-30 font-black uppercase text-[10px] tracking-widest"
                  >
                    {failed
                      ? "Consulta indisponível"
                      : noSelection
                        ? "Aguardando seleção de unidade"
                        : "Nenhum registro localizado"}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* DIALOG DE LANÇAMENTO DE EXAME */}
      <Dialog
        open={isAddExamOpen}
        onOpenChange={(open) => {
          if (!examMutationPending.current) {
            setIsAddExamOpen(open);
            if (!open) setNewExam(blankExam());
          }
        }}
      >
        <DialogContent className="sm:max-w-[450px] rounded-[2.5rem] border-none shadow-2xl p-0 overflow-hidden bg-white">
          <DialogHeader className="p-8 bg-primary text-white">
            <DialogTitle className="text-xl font-headline font-black uppercase">
              Lançar Resultado
            </DialogTitle>
            <DialogDescription className="text-white/60 font-medium italic">
              Insira os valores técnicos do laudo recebido.
            </DialogDescription>
          </DialogHeader>
          <fieldset disabled={isSavingExam} className="p-8 space-y-6 text-left">
            <div className="space-y-2">
              <label className="text-[10px] font-black uppercase text-slate-400 ml-1">
                Tipo de Exame
              </label>
              <Select
                value={newExam.code}
                onValueChange={(v) => setNewExam((prev) => ({ ...prev, code: v }))}
              >
                <SelectTrigger className="h-12 bg-slate-50 border-none rounded-xl font-bold">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.values(EXAM_REFERENCES).map((ref) => (
                    <SelectItem
                      key={ref.code}
                      value={ref.code}
                      className="text-xs font-bold uppercase"
                    >
                      {ref.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <label className="text-[10px] font-black uppercase text-slate-400 ml-1">
                  Resultado ({EXAM_REFERENCES[newExam.code]?.unit})
                </label>
                <Input
                  type="number"
                  step="0.01"
                  value={newExam.value}
                  onChange={(e) => setNewExam((prev) => ({ ...prev, value: e.target.value }))}
                  className="h-12 bg-slate-50 border-none rounded-xl font-black text-lg text-center shadow-inner"
                />
              </div>
              <div className="space-y-2">
                <label className="text-[10px] font-black uppercase text-slate-400 ml-1">
                  Data da Coleta
                </label>
                <Input
                  type="date"
                  value={newExam.date}
                  onChange={(e) => setNewExam((prev) => ({ ...prev, date: e.target.value }))}
                  className="h-12 bg-slate-50 border-none rounded-xl font-bold"
                />
              </div>
            </div>

            <Button
              onClick={handleAddExam}
              disabled={!newExam.value || isSavingExam}
              aria-busy={isSavingExam}
              className="w-full h-14 bg-primary text-white font-black uppercase text-xs tracking-widest rounded-2xl shadow-xl gap-3"
            >
              {isSavingExam ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Save className="size-4 text-accent" />
              )}{" "}
              Salvar no Histórico Analítico
            </Button>
          </fieldset>
        </DialogContent>
      </Dialog>

      {/* DIALOG CAPTURA NAI CNH / RG / DOCUMENTOS */}
      <Dialog
        open={isAiImportOpen}
        onOpenChange={(open) => {
          if (!open) invalidateExtraction();
          setIsAiImportOpen(open);
        }}
      >
        <DialogContent className="sm:max-w-[650px] rounded-[3rem] border-none shadow-2xl p-0 overflow-hidden bg-white text-left">
          <DialogHeader className="p-8 bg-primary text-white relative">
            <div className="flex items-center gap-3">
              <div className="p-3 bg-white/10 rounded-2xl text-accent">
                <Sparkles className="size-6" />
              </div>
              <div>
                <DialogTitle className="text-2xl font-headline font-black uppercase">
                  Extrair dados de CNH ou RG
                </DialogTitle>
                <DialogDescription className="text-white/60 text-xs mt-1">
                  Cole ou envie o texto/dados do documento para extração automática via IA.
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          <div className="p-8 space-y-6">
            <div className="space-y-2">
              <label className="text-[10px] font-black uppercase text-slate-400 ml-1">
                Conteúdo do Documento / CNH / RG
              </label>
              <Textarea
                placeholder="Cole o texto da CNH, RG ou Ficha de Registro aqui (Nome, CPF, CNH, Cargo, Validade...)..."
                className="min-h-[160px] bg-slate-50 border-none rounded-2xl p-4 font-mono text-xs shadow-inner"
                value={aiRawText}
                onChange={(e) => {
                  invalidateExtraction();
                  setAiRawText(e.target.value);
                }}
              />
            </div>

            <Button
              disabled={isSubmitting || !aiRawText.trim()}
              onClick={() => void handleExtractEmployee()}
              className="w-full h-16 bg-primary text-white font-black uppercase text-xs tracking-widest rounded-2xl shadow-xl gap-3"
            >
              {isSubmitting ? (
                <Loader2 className="size-5 animate-spin" />
              ) : (
                <Sparkles className="size-5 text-accent" />
              )}
              Executar Pré-cadastro com Inteligência Artificial
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function EmployeesPage() {
  const { user, role, tenantId, companyId, servedCompanies, isUserLoading, userError } = useUser();
  const { activeClientId } = useSgi();
  if (userError) return <p role="alert">Não foi possível validar o acesso ao quadro de vidas.</p>;
  if (!user || isUserLoading) return null;
  return (
    <React.Suspense
      fallback={
        <div className="p-20 text-center">
          <Loader2 className="animate-spin mx-auto opacity-20" />
        </div>
      }
    >
      <div className="pb-20 animate-in fade-in duration-500">
        <EmployeesList
          key={JSON.stringify([
            user.uid,
            role,
            tenantId,
            companyId,
            servedCompanies,
            activeClientId,
          ])}
        />
      </div>
    </React.Suspense>
  );
}
