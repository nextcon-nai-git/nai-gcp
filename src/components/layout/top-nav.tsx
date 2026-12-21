"use client";

import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import {
  Search,
  Settings,
  ChevronDown,
  Building2,
  ShieldCheck,
  WifiOff,
  ShieldAlert,
  Menu,
  Sparkles,
  Command,
  Plus,
  Stethoscope,
  FileText,
  LifeBuoy,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import Image from "next/image";
import { useUser, useAuth, useMemoFirebase, useFirestore, useDoc } from "@/firebase";
import { signOut } from "firebase/auth";
import { useToast } from "@/hooks/use-toast";
import { doc } from "firebase/firestore";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { PlatformFeedback } from "@/components/feedback/platform-feedback";
import { OfflineSyncBadge } from "@/components/layout/offline-sync-badge";
import { useSgi } from "@/contexts/sgi-context";
import { useCompanyDirectory } from "@/hooks/use-company-directory";
import { useSidebar } from "@/components/ui/sidebar";
import { GlobalCommandPalette } from "@/components/layout/global-command-palette";
import { isBritaniaSite, BRITANIA_ANCHOR, BRITANIA_GROUP_NAME } from "@/lib/britania-group";
import { useCompanyInput } from "./top-nav-company-input";

type HeaderMenu = "new" | "account" | "company";
const GLOBAL_OPTION = "Rede Global (Filtro Zero)";

/**
 * TOPNAV v3.1 - GESTÃO MESTRE MULTI-TENANT & CLIENT SELECTION
 * Consulta as unidades cadastradas dentro do escopo autorizado da sessão.
 */
export function TopNav() {
  const { user } = useUser();
  const auth = useAuth();
  const { toast } = useToast();
  const signingOut = React.useRef(false);
  const [isSigningOut, setIsSigningOut] = React.useState(false);
  const handleSignOut = async () => {
    if (!auth || signingOut.current) return;
    signingOut.current = true;
    setIsSigningOut(true);
    try {
      const uid = user?.uid;
      await signOut(auth);
      if (uid) {
        try {
          localStorage.removeItem("nai_grupo_avp_asos_cache:" + uid);
        } catch {
          /* Session is already closed. */
        }
      }
      router.replace("/login");
      router.refresh();
    } catch {
      toast({
        variant: "destructive",
        title: "Não foi possível encerrar a sessão",
        description: "Tente novamente.",
      });
    } finally {
      signingOut.current = false;
      setIsSigningOut(false);
    }
  };
  const db = useFirestore();
  const pathname = usePathname();
  const router = useRouter();
  const {
    activeClientId,
    setActiveClientId,
    isGlobalStaff,
    canBrowseAllCompanies,
    authorizedCompanies,
    isLoading: isSgiLoading,
  } = useSgi();
  const { toggleSidebar } = useSidebar();
  const [commandOpen, setCommandOpen] = React.useState(false);
  const [opened, setOpenMenu] = React.useState<{
    menu: HeaderMenu;
    directory?: string | null;
  } | null>(null);
  const openMenu = opened?.menu;
  const activeMenu = React.useRef<HeaderMenu | null>(null);
  const pendingCommand = React.useRef<HeaderMenu | null>(null);
  const newTrigger = React.useRef<HTMLButtonElement>(null);
  const accountTrigger = React.useRef<HTMLButtonElement>(null);
  const companyTrigger = React.useRef<HTMLButtonElement>(null);
  const companyInput = useCompanyInput();
  const commandReturnFocus = React.useRef<HTMLElement | null>(null);
  const [isOnline, setIsOnline] = React.useState(true);

  const handleMenuOpenChange = (menu: HeaderMenu, open: boolean, directory?: string | null) => {
    if (open) activeMenu.current = menu;
    setOpenMenu((current) =>
      open ? { menu, directory } : current?.menu === menu ? null : current
    );
  };
  const openCommand = React.useCallback((trigger?: HTMLElement) => {
    if (pendingCommand.current) return;
    const menu = activeMenu.current;
    // A popup owned by another page must finish its close lifecycle, including
    // exit animation. Do not interrupt it or queue a dialog for after it closes.
    if (
      !menu &&
      document.querySelector(
        '[role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"]'
      )
    )
      return;
    commandReturnFocus.current =
      menu === "new"
        ? newTrigger.current
        : menu === "account"
          ? accountTrigger.current
          : menu === "company"
            ? companyTrigger.current
            : trigger ||
              (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    if (menu) {
      // Different Radix modal primitives must finish releasing their layer before
      // the command dialog captures pointer/focus state. Its close lifecycle is the gate.
      pendingCommand.current = menu;
      setOpenMenu(null);
    } else {
      setCommandOpen(true);
    }
  }, []);
  const handleMenuCloseAutoFocus = (menu: HeaderMenu, event: Event) => {
    if (menu === "company") companyInput.reset();
    if (activeMenu.current === menu) activeMenu.current = null;
    if (pendingCommand.current !== menu) return;
    pendingCommand.current = null;
    event.preventDefault();
    setCommandOpen(true);
  };
  React.useEffect(
    () => () => {
      pendingCommand.current = null;
      activeMenu.current = null;
    },
    []
  );

  // Atalho de Teclado Global: Cmd + K / Ctrl + K para abrir o Command Palette
  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && pendingCommand.current) {
        e.preventDefault();
        pendingCommand.current = null;
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        if (e.defaultPrevented) return;
        e.preventDefault();
        if (commandOpen || pendingCommand.current) {
          pendingCommand.current = null;
          setCommandOpen(false);
        } else {
          openCommand();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [commandOpen, openCommand]);

  React.useEffect(() => {
    setIsOnline(typeof navigator !== "undefined" ? navigator.onLine : true);
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  const profileRef = useMemoFirebase(() => {
    if (!db || !user) return null;
    return doc(db, "users", user.uid);
  }, [db, user]);
  const { data: profile } = useDoc(profileRef);

  const BRASAO_URL =
    "https://firebasestorage.googleapis.com/v0/b/studio-8439299034-125c7.firebasestorage.app/o/logo%2FBrasa%CC%83o%20Logo%20NXC%20Branco.png?alt=media&token=c47decf6-fa71-4f99-b4fe-0200d3159de7";

  const rawUserName =
    profile?.name || user?.displayName || user?.email?.split("@")[0] || "Usuário NAI";
  const userPhotoUrl = BRASAO_URL;

  const {
    data: companies,
    isLoading: directoryLoading,
    error: directoryError,
  } = useCompanyDirectory(db, user?.uid, canBrowseAllCompanies, authorizedCompanies, !isSgiLoading);
  const filteredCompanies = React.useMemo(
    () =>
      companies.filter(
        (company) =>
          company.active !== false &&
          !company.isDeleted &&
          !!company.id.trim() &&
          company.id !== "all" &&
          company.id !== "unauthorized" &&
          (canBrowseAllCompanies || authorizedCompanies.includes(company.id))
      ),
    [companies, canBrowseAllCompanies, authorizedCompanies]
  );
  const companyOptions = React.useMemo(
    () =>
      filteredCompanies
        .filter((c) => !isGlobalStaff || !isBritaniaSite(c) || c.id === BRITANIA_ANCHOR)
        .map((c) => ({
          id: c.id,
          label:
            isGlobalStaff && c.id === BRITANIA_ANCHOR
              ? BRITANIA_GROUP_NAME
              : c.displayName || c.name || c.razaoSocial || c.id,
          location: c.city ? `(${c.city}/${c.state || "BR"})` : "",
        })),
    [filteredCompanies, isGlobalStaff]
  );

  // Close on a new account, scope or visible row order. Identical Firestore
  // snapshots must leave an in-flight click and the keyboard focus untouched.
  const directoryVersion =
    !user?.uid || isSigningOut || isSgiLoading || directoryLoading || directoryError
      ? null
      : JSON.stringify([
          user.uid,
          activeClientId,
          canBrowseAllCompanies,
          isGlobalStaff,
          companyOptions,
        ]);
  if (openMenu === "company" && opened?.directory !== directoryVersion) setOpenMenu(null);

  const activeCompanyName = React.useMemo(() => {
    if (directoryError) return "Não foi possível carregar unidades";
    if (directoryLoading) return "Carregando unidades...";
    if (activeClientId === "all" && canBrowseAllCompanies) return "Rede Global Nextcon";
    if (activeClientId === "unauthorized") return "Acesso Restrito";
    const found = filteredCompanies?.find((c) => c?.id === activeClientId);
    if (found && isGlobalStaff && isBritaniaSite(found)) return BRITANIA_GROUP_NAME;
    if (found) return found?.displayName || found?.name || found?.razaoSocial || found?.id;
    return "Selecione uma unidade autorizada";
  }, [
    activeClientId,
    filteredCompanies,
    directoryError,
    directoryLoading,
    canBrowseAllCompanies,
    isGlobalStaff,
  ]);

  const handleClientChange = (newClientId: string) => {
    if (!directoryVersion) return;
    if (newClientId === "all") {
      if (!canBrowseAllCompanies) return;
    } else if (!companyOptions.some((company) => company.id === newClientId)) return;
    setActiveClientId(newClientId);

    // Most modules react to SGI context and must keep their current route.
    // The client cockpit is route-bound, so keep its URL and visible data in sync.
    if (/^\/clients\/[^/]+$/.test(pathname)) {
      if (!newClientId || newClientId === "all") {
        router.push("/clients");
        return;
      }
      const lower = newClientId.toLowerCase();
      if (isGlobalStaff && newClientId === BRITANIA_ANCHOR) {
        router.push("/clients/grupo-britania");
      } else if (lower === "cassi_matriz" || lower.includes("cassi")) {
        router.push("/clients/cassi");
      } else if (lower === "grupo_avp" || lower.includes("grupo-avp") || lower.includes("avp")) {
        router.push("/clients/grupo-avp");
      } else {
        router.push(`/clients/${encodeURIComponent(newClientId)}`);
      }
    }
  };

  return (
    <header className="h-16 border-b bg-white flex items-center justify-between px-3 md:px-6 sticky top-0 z-40 gap-2">
      {/* Botão de Menu Lateral (Hamburger no Mobile / Toggle no Desktop) + Breadcrumb */}
      <div className="flex items-center gap-2 shrink-0">
        <Button
          variant="ghost"
          size="icon"
          onClick={() => toggleSidebar()}
          className="size-9 rounded-xl hover:bg-slate-100 flex items-center justify-center border border-slate-200/80 shadow-xs transition-all"
          title="Menu Principal"
          aria-label="Abrir ou recolher Menu Lateral"
        >
          <Menu className="size-6 text-primary" />
        </Button>

        <div className="hidden sm:flex items-center gap-2 text-slate-400 text-xs font-medium">
          <span className="font-black uppercase tracking-widest text-[9px] text-primary/40">
            SGI
          </span>
          <span className="opacity-30">/</span>
          {!isOnline && (
            <Badge
              variant="destructive"
              className="bg-red-600 border-none font-black text-[8px] uppercase px-2 gap-1.5 h-6"
            >
              <WifiOff className="size-3" /> Offline
            </Badge>
          )}
          {isOnline && (
            <span className="text-slate-900 font-bold capitalize">
              {pathname === "/" ? "Dashboard" : pathname.split("/").pop()?.replace(/-/g, " ")}
            </span>
          )}
        </div>
      </div>

      {/* Seletor de Unidades & Barra de Pesquisa Responsiva */}
      <div className="flex-1 max-w-xl mx-1 md:mx-4 flex items-center gap-2 md:gap-4 min-w-0">
        <div className="flex-1 sm:w-72 md:w-80 min-w-0">
          <Select
            value={activeClientId}
            open={openMenu === "company"}
            onOpenChange={(open) => {
              companyInput.reset();
              handleMenuOpenChange("company", open, directoryVersion);
            }}
            onValueChange={handleClientChange}
            disabled={!directoryVersion}
          >
            <SelectTrigger
              ref={companyTrigger}
              aria-label="Selecionar empresa"
              className="h-10 min-w-0 max-w-[280px] bg-slate-50 border border-slate-200/70 rounded-xl font-black uppercase text-[9px] tracking-wider shadow-inner focus:ring-primary/10 flex items-center justify-between w-full"
            >
              <div className="flex items-center gap-2 truncate">
                <Building2 className="size-3.5 text-primary/60 shrink-0" />
                <span className="truncate">{activeCompanyName}</span>
              </div>
            </SelectTrigger>
            <SelectContent
              {...companyInput.pointerEvents}
              onKeyDownCapture={companyInput.onKeyDownCapture}
              onCloseAutoFocus={(event) => handleMenuCloseAutoFocus("company", event)}
              className={`animate-none! rounded-xl border border-slate-200 shadow-2xl max-h-[min(24rem,var(--radix-select-content-available-height))] w-80 max-w-[calc(100vw-1rem)] ${canBrowseAllCompanies ? "[&_[data-radix-select-viewport]]:scroll-pt-12" : ""}`}
            >
              {canBrowseAllCompanies && (
                <SelectItem
                  value="all"
                  textValue={GLOBAL_OPTION}
                  data-company-label={GLOBAL_OPTION}
                  className="sticky top-0 z-10 min-h-11 bg-popover text-[10px] font-black uppercase text-primary border-b border-slate-100 py-2.5 cursor-pointer"
                >
                  🌐 {GLOBAL_OPTION}
                </SelectItem>
              )}
              {companyOptions.map(({ id, label, location }) => (
                <SelectItem
                  key={id}
                  value={id}
                  textValue={label}
                  data-company-label={label}
                  className="text-[9px] font-bold uppercase py-2 cursor-pointer"
                >
                  <div className="flex items-center justify-between w-full gap-2">
                    <span className="truncate">{label}</span>
                    {location && (
                      <span className="text-[8px] font-medium text-slate-400 lowercase shrink-0">
                        {location}
                      </span>
                    )}
                  </div>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Barra de Pesquisa Rápida / Command Palette Trigger (Cmd+K) */}
        <button
          type="button"
          onClick={(event) => openCommand(event.currentTarget)}
          aria-label="Buscar ações e clientes"
          className="relative group flex shrink-0 md:flex-1 md:min-w-0 items-center justify-between gap-2 h-10 px-2 md:px-3.5 bg-slate-50 hover:bg-slate-100/80 border border-slate-200/70 rounded-xl transition-all cursor-pointer text-left shadow-inner"
          title="Abrir busca global e comandos rápidos (⌘K)"
        >
          <div className="flex items-center gap-2.5 text-slate-400 group-hover:text-primary transition-colors min-w-0">
            <Search className="size-4 shrink-0 text-slate-400 group-hover:text-primary" />
            <span className="hidden md:inline text-xs font-medium text-slate-500 group-hover:text-slate-700 truncate">
              Buscar ações, clientes, documentos (ASO, PGR)...
            </span>
          </div>
          <kbd className="hidden 2xl:inline-flex items-center gap-0.5 text-[9px] font-black uppercase tracking-wider text-slate-400 group-hover:text-primary bg-white px-2 py-0.5 rounded-md border border-slate-200 shadow-2xs shrink-0">
            <Command className="size-2.5 mr-0.5" /> K
          </kbd>
        </button>

        {/* Botão de Ação Rápida: Novo Documento */}
        <DropdownMenu
          open={openMenu === "new"}
          onOpenChange={(open) => handleMenuOpenChange("new", open)}
        >
          <DropdownMenuTrigger asChild>
            <Button
              ref={newTrigger}
              size="sm"
              className="hidden sm:inline-flex shrink-0 items-center gap-1.5 h-10 px-3.5 bg-[#001F3F] hover:bg-slate-900 text-white rounded-xl font-bold uppercase text-[10px] tracking-wider shadow-xs transition-all hover:scale-[1.02]"
            >
              <Plus className="size-3.5 text-amber-400" />
              <span>Novo</span>
              <ChevronDown className="size-3 opacity-60 ml-0.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            onCloseAutoFocus={(event) => handleMenuCloseAutoFocus("new", event)}
            className="w-64 rounded-2xl p-2 shadow-2xl border-slate-200 bg-white"
          >
            <div className="px-3 py-2 border-b mb-1">
              <p className="text-[9px] font-black uppercase text-slate-400 tracking-wider">
                Ações de Importação & SST
              </p>
            </div>
            <DropdownMenuItem
              className="gap-2.5 py-2.5 text-xs font-bold uppercase cursor-pointer rounded-xl"
              onClick={() => router.push("/health-control")}
            >
              <Stethoscope className="size-4 text-emerald-600" /> Ingestão de ASO (NR-07)
            </DropdownMenuItem>
            <DropdownMenuItem
              className="gap-2.5 py-2.5 text-xs font-bold uppercase cursor-pointer rounded-xl"
              onClick={() => router.push("/nai-importa")}
            >
              <Sparkles className="size-4 text-amber-500" /> NAI importa
            </DropdownMenuItem>
            <DropdownMenuItem
              className="gap-2.5 py-2.5 text-xs font-bold uppercase cursor-pointer rounded-xl"
              onClick={() => router.push("/reports")}
            >
              <FileText className="size-4 text-blue-600" /> Triagem PCMSO / LTCAT
            </DropdownMenuItem>
            <DropdownMenuItem
              className="gap-2.5 py-2.5 text-xs font-bold uppercase cursor-pointer rounded-xl"
              onClick={() => router.push("/medical-certificates")}
            >
              <ShieldCheck className="size-4 text-purple-600" /> Atestados Médicos (CFM)
            </DropdownMenuItem>
            <DropdownMenuItem
              className="gap-2.5 py-2.5 text-xs font-bold uppercase cursor-pointer rounded-xl"
              onClick={() => router.push("/work-orders")}
            >
              <LifeBuoy className="size-4 text-cyan-600" /> Ordem de Serviço (NR-01)
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="gap-2.5 py-2.5 text-xs font-bold uppercase cursor-pointer rounded-xl text-primary font-black"
              onSelect={() => openCommand()}
            >
              <Command className="size-4" /> Ver Todas as Ações (⌘K)
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="flex items-center gap-1.5 xl:gap-2 shrink-0">
        {isGlobalStaff && (
          <Button
            variant="ghost"
            size="icon"
            className="text-slate-400 hover:text-primary rounded-xl"
            asChild
          >
            <Link href="/audit-setup" title="Auditoria do Motor">
              <ShieldAlert className="size-5" />
            </Link>
          </Button>
        )}

        <OfflineSyncBadge />
        <PlatformFeedback />

        {/* Mensagem de Boas-vindas + Avatar Foto no Canto Superior Direito */}
        <div className="flex items-center gap-3 pl-2 border-l border-slate-100">
          <div className="hidden 2xl:flex flex-col text-right">
            <span className="text-[9px] font-black uppercase text-slate-400 tracking-widest leading-none">
              Bem-vindo(a),
            </span>
            <span className="text-xs font-black text-primary uppercase tracking-tight mt-0.5 truncate max-w-[180px]">
              {rawUserName}
            </span>
          </div>

          <DropdownMenu
            open={openMenu === "account"}
            onOpenChange={(open) => handleMenuOpenChange("account", open)}
          >
            <DropdownMenuTrigger asChild>
              <Button
                ref={accountTrigger}
                variant="ghost"
                aria-label="Abrir menu da conta"
                className="hover:bg-slate-50 gap-2 p-1.5 h-11 rounded-2xl transition-all border border-slate-100 shadow-xs"
              >
                <div className="relative size-8 rounded-xl overflow-hidden bg-[#001F3F] text-white flex items-center justify-center font-black text-xs uppercase shadow-xs shrink-0 border border-primary/10">
                  {userPhotoUrl ? (
                    <Image
                      src={userPhotoUrl}
                      alt={rawUserName}
                      fill
                      className="object-contain p-1"
                      sizes="32px"
                      unoptimized
                    />
                  ) : (
                    <span>{rawUserName.substring(0, 2).toUpperCase()}</span>
                  )}
                </div>
                <ChevronDown className="size-3.5 text-slate-400 mr-1" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              onCloseAutoFocus={(event) => handleMenuCloseAutoFocus("account", event)}
              className="w-56 mt-2 rounded-2xl border-none shadow-2xl p-2"
            >
              <div className="px-3 py-2 border-b mb-1">
                <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                  Sessão Ativa
                </p>
                <p className="text-xs font-black uppercase text-primary truncate mt-0.5">
                  {rawUserName}
                </p>
                <p className="text-[8px] font-bold text-slate-400 uppercase tracking-widest truncate">
                  {user?.email}
                </p>
              </div>
              <DropdownMenuItem
                className="gap-3 py-2.5 text-xs font-bold uppercase cursor-pointer rounded-xl"
                onClick={() => router.push("/settings")}
              >
                <Settings className="size-4 opacity-50" /> Perfil & Config
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                className="text-red-600 font-black uppercase text-[10px] py-2.5 cursor-pointer rounded-xl"
                onClick={handleSignOut}
                disabled={isSigningOut}
              >
                Encerrar Sessão
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Modal de Busca Global e Ações Rápidas (Cmd+K) */}
      <GlobalCommandPalette
        key={user?.uid}
        open={commandOpen}
        onOpenChange={setCommandOpen}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (commandReturnFocus.current?.isConnected) commandReturnFocus.current.focus();
        }}
        companies={directoryLoading || directoryError || isSgiLoading ? [] : filteredCompanies}
      />
    </header>
  );
}
