"use client";

import * as React from "react";
import {
  HeartPulse,
  Plus,
  Loader2,
  Save,
  Brain,
  ShieldCheck,
  Accessibility,
  Sparkles,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { useCompanyDirectory } from "@/hooks/use-company-directory";
import { useToast } from "@/hooks/use-toast";
import { useUser, useFirestore, useMemoFirebase, useCollection } from "@/firebase";
import { collection, addDoc, serverTimestamp, query, orderBy } from "firebase/firestore";
import { useSgi } from "@/contexts/sgi-context";
import {
  canViewClinicalCompany,
  hasClinicalRole,
  isGlobalAdministrator,
} from "@/lib/auth/view-access";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Input } from "@/components/ui/input";
import {
  nursingAttendanceSchema,
  buildNursingAttendance,
  type NursingAttendanceValues,
} from "@/lib/medical/nursing-attendance";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";

const CARE_LINE_GROUPS = [
  {
    category: "Ergonomia & NR-17",
    icon: Accessibility,
    items: [
      { id: "ginastica_laboral", label: "Ginástica Laboral" },
      { id: "alongamento", label: "Alongamento Direcionado" },
      { id: "pausa_ativa", label: "Pausa Ativa (10 min)" },
      { id: "ajuste_posto", label: "Ajuste de Mobiliário" },
    ],
  },
  {
    category: "Saúde Mental & Psicossocial",
    icon: Brain,
    items: [
      { id: "escuta_ativa", label: "Escuta Ativa / Acolhimento" },
      { id: "higiene_sono", label: "Orientações Higiene do Sono" },
      { id: "manejo_estresse", label: "Manejo de Estresse" },
    ],
  },
  {
    category: "Higiene Ocupacional",
    icon: ShieldCheck,
    items: [
      { id: "repouso_acustico", label: "Repouso Acústico" },
      { id: "uso_epi", label: "Reforço no uso de EPI" },
      { id: "lavagem_nasal", label: "Lavagem Nasal" },
    ],
  },
] as const;

export function NewAttendanceModal() {
  const profile = useUser();
  const { user, role, isUserLoading, userError, tenantId, companyId, servedCompanies } = profile;
  if (!user?.uid || isUserLoading || userError || !hasClinicalRole(role)) return null;
  return (
    <AttendanceForm
      profile={profile}
      key={JSON.stringify([user.uid, role, tenantId, companyId, servedCompanies])}
    />
  );
}

function AttendanceForm({ profile }: { profile: ReturnType<typeof useUser> }) {
  const { user } = profile;
  const { toast } = useToast();
  const db = useFirestore();
  const { isGlobalStaff, authorizedCompanies } = useSgi();
  const mounted = React.useRef(true);
  const saving = React.useRef(false);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const [isOpen, setIsOpen] = React.useState(false);
  const [isSubmitting, setIsSubmitting] = React.useState(false);

  const form = useForm<NursingAttendanceValues>({
    resolver: zodResolver(nursingAttendanceSchema),
    defaultValues: {
      companyId: "",
      employeeId: "",
      complaint: "",
      care_lines: [],
      conduct: "observation",
      coren: "",
    },
  });

  const directoryIds = React.useMemo(
    () => authorizedCompanies.filter((id) => canViewClinicalCompany(profile, id)),
    [authorizedCompanies, profile]
  );
  const {
    data: companies,
    isLoading: loadingCompanies,
    error: companiesError,
  } = useCompanyDirectory(
    db,
    user?.uid,
    isGlobalStaff && isGlobalAdministrator(profile),
    directoryIds
  );

  const [companyId, conduct, careLines] = useWatch({
    control: form.control,
    name: ["companyId", "conduct", "care_lines"],
  });
  const authorized = canViewClinicalCompany(profile, companyId);
  const employeesQuery = useMemoFirebase(
    () =>
      !db ||
      !authorized ||
      !companies.some((company) => company.id === companyId && !company.isDeleted)
        ? null
        : query(collection(db, "companies", companyId, "employees"), orderBy("name", "asc")),
    [db, companyId, companies, authorized]
  );
  const {
    data: employees,
    isLoading: loadingEmployees,
    error: employeesError,
  } = useCollection(employeesQuery, { permissionErrors: "local" });
  const patients = React.useMemo(
    () =>
      !employeesQuery || employeesError || loadingEmployees
        ? []
        : (employees || []).filter(
            (e) => !e.isDeleted && (!e.companyId || e.companyId === companyId)
          ),
    [employees, employeesQuery, employeesError, loadingEmployees, companyId]
  );

  function resetPatientDetails() {
    form.setValue("complaint", "");
    form.setValue("conduct", "observation");
    form.setValue("care_lines", []);
  }

  async function onFormSubmit(values: NursingAttendanceValues) {
    if (!db || !mounted.current || saving.current) return;
    saving.current = true;
    setIsSubmitting(true);
    try {
      if (
        !authorized ||
        values.companyId !== companyId ||
        values.companyId !== form.getValues("companyId") ||
        values.employeeId !== form.getValues("employeeId") ||
        loadingEmployees ||
        employeesError ||
        companiesError ||
        !companies?.some((c) => c.id === values.companyId && !c.isDeleted)
      )
        throw new Error("Aguarde o carregamento e selecione uma unidade disponível.");
      const emp = patients.find((e) => e.id === values.employeeId);
      const record = buildNursingAttendance(values, emp, user);
      await addDoc(collection(db, "nursing_attendances"), {
        ...record,
        createdAt: serverTimestamp(),
        timestamp: serverTimestamp(),
      });
      if (!mounted.current) return;
      toast({
        title: "Atendimento salvo",
        description: "Registro armazenado. Nenhuma transmissão ao eSocial foi realizada.",
      });
      setIsOpen(false);
      form.reset();
    } catch (error) {
      if (!mounted.current) return;
      toast({
        variant: "destructive",
        title: "Atendimento não salvo",
        description: error instanceof Error ? error.message : "Tente novamente.",
      });
    } finally {
      saving.current = false;
      if (mounted.current) setIsSubmitting(false);
    }
  }

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!saving.current) setIsOpen(open);
      }}
    >
      <DialogTrigger asChild>
        <Button className="gradient-nextcon text-white h-11 px-8 rounded-xl font-black uppercase text-[10px] shadow-lg gap-2">
          <Plus className="size-4" /> Novo Atendimento
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-[950px] rounded-[2.5rem] border-none shadow-2xl p-0 overflow-hidden bg-white text-left">
        <DialogHeader className="p-8 bg-[#001F3F] text-white shrink-0 relative overflow-hidden">
          <div className="absolute top-0 right-0 p-8 opacity-10">
            <Sparkles className="size-32 text-accent" />
          </div>
          <div className="flex items-center gap-4 relative z-10">
            <div className="p-3 bg-white/10 rounded-2xl">
              <HeartPulse className="size-8 text-accent" />
            </div>
            <div>
              <DialogTitle className="text-2xl font-headline font-black uppercase tracking-tight">
                Prontuário & Triagem NAI
              </DialogTitle>
              <DialogDescription className="text-white/60 font-bold uppercase text-[10px] mt-1 tracking-widest">
                Registro de atendimento de enfermagem.
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <Form {...form}>
          <form
            onSubmit={(event) => void form.handleSubmit(onFormSubmit)(event)}
            className="p-8 grid grid-cols-1 lg:grid-cols-12 gap-10"
          >
            {companiesError && (
              <p role="alert" className="lg:col-span-12 text-red-700">
                Não foi possível consultar as unidades autorizadas. Tente novamente.
              </p>
            )}
            {employeesError && (
              <p role="alert" className="lg:col-span-12 text-red-700">
                Não foi possível consultar os pacientes da unidade. Confira o acesso antes de
                prosseguir.
              </p>
            )}
            <div className="lg:col-span-7 space-y-8">
              <div className="grid grid-cols-2 gap-4">
                <FormField
                  control={form.control}
                  name="companyId"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-[10px] font-black uppercase text-slate-400 tracking-widest ml-1">
                        Unidade
                      </FormLabel>
                      <Select
                        onValueChange={(value) => {
                          if (field.value && field.value !== value) resetPatientDetails();
                          field.onChange(value);
                          form.setValue("employeeId", "");
                        }}
                        value={field.value}
                        disabled={isSubmitting}
                      >
                        <FormControl>
                          <SelectTrigger className="h-12 rounded-xl bg-slate-50 border-none font-bold shadow-inner">
                            <SelectValue placeholder="Selecione..." />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {companies
                            ?.filter((c) => !c.isDeleted)
                            .map((c) => (
                              <SelectItem key={c.id} value={c.id}>
                                {c.name}
                              </SelectItem>
                            ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="employeeId"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel className="text-[10px] font-black uppercase text-slate-400 tracking-widest ml-1">
                        Paciente
                      </FormLabel>
                      <Select
                        onValueChange={(value) => {
                          if (field.value && field.value !== value) resetPatientDetails();
                          field.onChange(value);
                        }}
                        value={field.value}
                        disabled={
                          !authorized || loadingEmployees || !!employeesError || isSubmitting
                        }
                      >
                        <FormControl>
                          <SelectTrigger className="h-12 rounded-xl bg-slate-50 border-none font-bold shadow-inner">
                            <SelectValue placeholder="Selecione o paciente..." />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {patients.map((e) => (
                            <SelectItem key={e.id} value={e.id}>
                              {e.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <FormField
                control={form.control}
                name="coren"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>COREN e UF do profissional responsável</FormLabel>
                    <FormControl>
                      <Input {...field} placeholder="Informe seu registro profissional" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="complaint"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-[10px] font-black uppercase text-slate-400 tracking-widest ml-1">
                      Queixa do Paciente
                    </FormLabel>
                    <FormControl>
                      <Textarea
                        placeholder="Relate os sintomas e queixas apresentadas pelo colaborador..."
                        {...field}
                        className="min-h-[180px] bg-slate-50 border-none rounded-4xl p-6 text-sm font-medium shadow-inner"
                      />
                    </FormControl>
                  </FormItem>
                )}
              />

              <div className="space-y-2">
                <label className="text-[10px] font-black uppercase text-slate-400 tracking-widest ml-1">
                  Conduta Inicial
                </label>
                <div className="flex gap-2">
                  {(["observation", "work", "emergency"] as const).map((c) => (
                    <Button
                      key={c}
                      type="button"
                      variant={conduct === c ? "default" : "outline"}
                      onClick={() => form.setValue("conduct", c)}
                      className={cn(
                        "flex-1 h-11 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all",
                        conduct === c ? "bg-primary" : "border-slate-100 bg-slate-50"
                      )}
                    >
                      {c === "observation" ? "Observação" : c === "work" ? "Retorno" : "Emergência"}
                    </Button>
                  ))}
                </div>
              </div>
            </div>

            <div className="lg:col-span-5 space-y-6">
              <div className="p-8 bg-blue-50/50 rounded-[2.5rem] border border-blue-100 flex flex-col h-full">
                <h4 className="text-xs font-black text-primary uppercase mb-6 flex items-center gap-2">
                  <Brain className="size-4 text-accent" /> Linhas de Cuidado NAI
                </h4>
                <ScrollArea className="flex-1 pr-4">
                  <div className="space-y-8">
                    {CARE_LINE_GROUPS.map((group) => (
                      <div key={group.category} className="space-y-3">
                        <div className="flex items-center gap-2 text-primary/40">
                          <group.icon size={12} />
                          <p className="text-[10px] font-black uppercase tracking-widest">
                            {group.category}
                          </p>
                        </div>
                        <div className="grid grid-cols-1 gap-2">
                          {group.items.map((item) => (
                            <label
                              key={item.id}
                              className="flex items-center gap-3 p-4 bg-white rounded-2xl cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                checked={(careLines || []).includes(item.id)}
                                onChange={(event) => {
                                  const current = form.getValues("care_lines") || [];
                                  form.setValue(
                                    "care_lines",
                                    event.target.checked
                                      ? [...new Set([...current, item.id])]
                                      : current.filter((value) => value !== item.id),
                                    { shouldDirty: true }
                                  );
                                }}
                              />
                              <span className="text-xs font-bold text-slate-600">{item.label}</span>
                            </label>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              </div>
            </div>

            <div className="lg:col-span-12 pt-8 border-t flex flex-col items-center gap-4">
              <Button
                type="submit"
                disabled={
                  isSubmitting ||
                  loadingEmployees ||
                  loadingCompanies ||
                  !!companiesError ||
                  !!employeesError
                }
                className="w-full h-16 bg-primary text-white font-black uppercase text-xs tracking-widest rounded-2xl shadow-xl gap-3"
              >
                {isSubmitting ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Save className="size-5 text-accent" />
                )}
                Salvar Atendimento
              </Button>
              <p className="text-[8px] text-slate-300 font-black uppercase tracking-[0.4em]">
                O registro informado deve pertencer ao profissional responsável.
              </p>
            </div>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
