"use client";

import { CheckCircle2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import type {
  CassiAttachmentItem,
  CassiProcedureItem,
  CassiExpenseItem,
} from "@/lib/cassi-automation";

export type TrackedGuide = {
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
};

export function cassiGuideTotal(procedures: CassiProcedureItem[], expenses: CassiExpenseItem[]) {
  return (
    procedures.reduce((acc, p) => acc + p.totalValue, 0) +
    expenses.reduce((acc, e) => acc + e.totalValue, 0)
  );
}

export function CassiAttachments({ attachments }: { attachments: CassiAttachmentItem[] }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      {!attachments.length && <p className="text-sm text-slate-500">Nenhum anexo nesta guia.</p>}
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
  );
}

export function CassiGuideTable({
  trackedGuides,
  setBeneficiaryName,
  setAuthNumber,
  setProviderGuideNumber,
  setActiveTab,
}: {
  trackedGuides: TrackedGuide[];
  setBeneficiaryName: (name: string) => void;
  setAuthNumber: (auth: string) => void;
  setProviderGuideNumber: (number: string) => void;
  setActiveTab: (tab: "preenchimento") => void;
}) {
  const { toast } = useToast();
  return (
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
          {!trackedGuides.length && (
            <tr>
              <td colSpan={8} className="p-3 text-center text-slate-500">
                Nenhuma guia carregada nesta sessão. Consulte o portal CASSI para conferir os
                prazos.
              </td>
            </tr>
          )}
          {trackedGuides.map((g) => (
            <tr key={g.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/50">
              <td className="p-2.5 font-mono font-medium text-blue-600">{g.providerGuideNumber}</td>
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
                  <span className="font-bold text-amber-600">{g.daysRemaining} dias restantes</span>
                )}
              </td>
              <td className="p-2.5 text-right font-mono font-bold">R$ {g.total.toFixed(2)}</td>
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
                      title: "Identificação carregada no editor",
                      description: `Confira os demais campos da guia ${g.providerGuideNumber} antes de continuar.`,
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
  );
}
