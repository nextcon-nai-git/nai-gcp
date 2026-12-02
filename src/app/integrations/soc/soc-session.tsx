"use client";

import { Fragment, type ReactNode } from "react";
import { useUser } from "@/firebase";

export function SocSessionBoundary({ children }: { children: ReactNode }) {
  const { user, role, companyId, tenantId, servedCompanies, isUserLoading, userError } = useUser();
  if (isUserLoading) return <p role="status">Verificando acesso ao SOC…</p>;
  if (!user) return <p>Entre no NAI para consultar.</p>;
  if (userError || !role)
    return <p role="alert">Não foi possível verificar seu acesso ao SOC. Atualize a página.</p>;
  // Mirror the existing server policy; the API remains authoritative for every request.
  if (role !== "SUPER_ADMIN" && (tenantId || !["ADMIN", "OPERATIONS"].includes(role)))
    return <p role="alert">A central SOC é restrita à equipe interna autorizada.</p>;
  return (
    <Fragment
      key={JSON.stringify([
        user.uid,
        role,
        companyId,
        tenantId,
        [...(servedCompanies || [])].sort(),
      ])}
    >
      {children}
    </Fragment>
  );
}
