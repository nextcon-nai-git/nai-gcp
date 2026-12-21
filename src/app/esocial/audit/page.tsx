"use client";

import Link from "next/link";
import { useSgi } from "@/contexts/sgi-context";
import { useUser, useFirestore } from "@/firebase";
import { useCompanyDirectory } from "@/hooks/use-company-directory";
import { Button } from "@/components/ui/button";
import { SourcePanel } from "./source-panel";

export default function EsocialAuditPage() {
  const { user, role, isUserLoading, userError } = useUser();
  const db = useFirestore();
  const {
    activeClientId,
    canBrowseAllCompanies,
    authorizedCompanies,
    isLoading: scopeLoading,
  } = useSgi();
  const {
    data: companies,
    isLoading,
    error,
  } = useCompanyDirectory(db, user?.uid, canBrowseAllCompanies, authorizedCompanies);
  const company =
    activeClientId !== "all" && activeClientId !== "unauthorized"
      ? companies.find((item) => item.id === activeClientId)
      : undefined;
  return (
    <div className="space-y-5 p-6">
      <h1 className="text-3xl font-bold">Superauditoria eSocial</h1>
      {error || userError ? (
        <p role="alert">Consulta da empresa indisponível. Nenhuma auditoria foi realizada.</p>
      ) : isLoading || scopeLoading || isUserLoading ? (
        <p role="status">Consultando cadastro autorizado...</p>
      ) : company && user?.uid ? (
        <div className="space-y-2">
          <h2 className="text-lg font-medium">{company.name}</h2>
          <p>CNPJ: {company.cnpj || "não informado no cadastro"}</p>
          <SourcePanel
            key={JSON.stringify([
              user.uid,
              role,
              company.id,
              company.cnpj,
              canBrowseAllCompanies,
              authorizedCompanies,
            ])}
          />
        </div>
      ) : (
        <p role="status">Selecione uma empresa autorizada no cabeçalho.</p>
      )}
      <section className="space-y-2">
        <h2 className="font-semibold">Auditoria integrada</h2>
        <p role="status">
          Auditoria não realizada. O cruzamento automático de PGR, PCMSO, exames e folha continua
          pendente. A conferência local verifica apenas as chaves informadas. Não há validação do
          conteúdo, conclusão de conformidade, cálculo de multas ou transmissão de eventos.
        </p>
        <Button disabled className="h-auto whitespace-normal py-2">
          Reprocessar Auditoria — fontes pendentes
        </Button>
      </section>
      <div className="flex flex-wrap gap-5">
        <Link href="/nai-importa">Importar documentos de origem</Link>
        <Link href="/esocial-audit">Consultar fila de eventos eSocial</Link>
      </div>
    </div>
  );
}
