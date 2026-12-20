"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { AlertCircle, ExternalLink, RefreshCcw } from "lucide-react";

/**
 * Error boundary para rotas internas da plataforma.
 * Inclui verificação robusta para a função reset().
 */
export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  React.useEffect(() => {
    if (process.env.NODE_ENV !== "production") {
      console.error("Platform UI Error:", error);
    }
  }, [error]);

  const isPermissionError =
    error?.message?.includes("insufficient permissions") ||
    error?.name === "FirebaseError" ||
    error?.message?.includes("denied");

  // Quando uma versão antiga pede um arquivo removido, remontar a tela repete a falha.
  const isChunkError =
    !isPermissionError &&
    (error?.name === "ChunkLoadError" ||
      /Loading (?:CSS )?chunk .+ failed|Failed to fetch dynamically imported module|Importing a module script failed/i.test(
        error?.message ?? ""
      ));
  const [resetFailed, setResetFailed] = React.useState(false);
  const openInNewTab = isChunkError || resetFailed || typeof reset !== "function";
  const retry = () => {
    if (openInNewTab) {
      window.open(window.location.href, "_blank", "noopener,noreferrer");
      return;
    }
    try {
      reset();
    } catch {
      setResetFailed(true);
    }
  };

  return (
    <div className="flex h-[70vh] w-full flex-col items-center justify-center p-6 text-center space-y-6 animate-in fade-in duration-500">
      <div className="size-20 bg-destructive/10 rounded-full flex items-center justify-center text-destructive shadow-inner">
        <AlertCircle size={40} />
      </div>

      <div className="space-y-2 max-w-md" role="alert">
        <h2 className="text-2xl font-black text-primary uppercase font-headline tracking-tight">
          {isPermissionError
            ? "Bloqueio de Conformidade"
            : isChunkError
              ? "Não foi possível carregar o módulo"
              : "Instabilidade na Interface"}
        </h2>
        <p className="text-muted-foreground text-sm leading-relaxed font-medium">
          {isPermissionError
            ? "Seu perfil está aguardando a sincronização final das permissões multi-tenant ou há uma falha na regra de segurança."
            : isChunkError
              ? "Um arquivo da tela ficou indisponível. Verifique sua conexão e abra a versão atual do módulo em uma nova aba."
              : "Ocorreu um erro inesperado ao processar esta visualização. Tente novamente ou informe o módulo ao suporte."}
        </p>
        {openInNewTab && (
          <p className="text-sm font-medium">
            Esta aba continuará aberta. Atualizar o portal pode descartar alterações ainda não
            salvas.
          </p>
        )}
      </div>

      <div className="flex flex-col sm:flex-row gap-3">
        <Button
          variant="outline"
          onClick={() => window.location.reload()}
          className="gap-2 font-black uppercase text-[10px] tracking-widest h-12 px-6"
        >
          <RefreshCcw size={14} /> Atualizar Portal
        </Button>
        <Button
          onClick={retry}
          className="bg-primary font-black uppercase text-[10px] tracking-widest h-12 px-8 shadow-lg shadow-primary/20 text-white"
        >
          {openInNewTab ? (
            <>
              <ExternalLink size={14} /> Abrir em nova aba
            </>
          ) : (
            "Tentar Recuperação"
          )}
        </Button>
      </div>
    </div>
  );
}
