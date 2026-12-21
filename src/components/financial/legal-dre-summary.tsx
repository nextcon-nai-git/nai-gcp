import { FileSpreadsheet, ArrowUpRight, ArrowDownRight, PieChart, Sparkles } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { DreFinancialStatement } from "@/actions/dre-excel-parser";

export function LegalDreSummary({ dreData }: { dreData: DreFinancialStatement | null }) {
  if (!dreData) return null;
  return (
    <Card className="card-shadow border-none rounded-[2.5rem] bg-white overflow-hidden text-left">
      <CardHeader className="bg-slate-900 text-white p-8 relative overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 relative z-10">
          <div className="space-y-1">
            <Badge className="bg-emerald-500 text-slate-950 border-none text-[8px] font-black uppercase tracking-widest px-3 h-5 mb-1">
              <Sparkles size={12} className="mr-1" /> DRE GERENCIAL IA SGI
            </Badge>
            <CardTitle className="text-2xl font-headline font-black uppercase tracking-tight">
              Demonstrativo do Resultado do Exercício (DRE)
            </CardTitle>
            <CardDescription className="text-slate-300 text-xs font-medium">
              {dreData.periodo} • Análise Gerencial Ocupacional Nextcon
            </CardDescription>
          </div>

          <div className="p-4 bg-white/10 rounded-2xl border border-white/10 flex items-center gap-4">
            <div>
              <p className="text-[8px] font-black text-slate-400 uppercase">Margem EBITDA</p>
              <p className="text-2xl font-black text-emerald-400">
                {dreData.margemEbitdaPercentual}%
              </p>
            </div>
            <PieChart className="size-8 text-accent opacity-80" />
          </div>
        </div>
      </CardHeader>

      <CardContent className="p-8 space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div className="p-5 bg-slate-50 border rounded-3xl space-y-1">
            <span className="text-[9px] font-black uppercase text-slate-400 flex items-center justify-between">
              Receita Bruta <ArrowUpRight size={14} className="text-emerald-500" />
            </span>
            <p className="text-xl font-black text-primary">
              R$ {dreData.receitaBrutaSst.toLocaleString("pt-BR")}
            </p>
            <p className="text-[9px] text-slate-400">
              Deduções ISS: R$ {dreData.deducoesImpostos.toLocaleString("pt-BR")}
            </p>
          </div>

          <div className="p-5 bg-slate-50 border rounded-3xl space-y-1">
            <span className="text-[9px] font-black uppercase text-slate-400 flex items-center justify-between">
              Custos Serviços (CSP) <ArrowDownRight size={14} className="text-red-500" />
            </span>
            <p className="text-xl font-black text-red-600">
              R$ {dreData.custosServicosPrestados.totalCustos.toLocaleString("pt-BR")}
            </p>
            <p className="text-[9px] text-slate-400">Exames + Laudos + Redes</p>
          </div>

          <div className="p-5 bg-slate-50 border rounded-3xl space-y-1">
            <span className="text-[9px] font-black uppercase text-slate-400">
              Lucro Bruto Operacional
            </span>
            <p className="text-xl font-black text-slate-800">
              R$ {dreData.lucroBruto.toLocaleString("pt-BR")}
            </p>
            <p className="text-[9px] text-slate-400">Após custos diretos</p>
          </div>

          <div className="p-5 bg-emerald-50/60 border border-emerald-200 rounded-3xl space-y-1">
            <span className="text-[9px] font-black uppercase text-emerald-800">
              EBITDA / Resultado Líquido
            </span>
            <p className="text-2xl font-black text-emerald-700">
              R$ {dreData.ebitda.toLocaleString("pt-BR")}
            </p>
            <p className="text-[9px] text-emerald-600 font-bold">Lucratividade Gerencial SST</p>
          </div>
        </div>

        <div className="p-6 bg-slate-50 rounded-3xl border border-slate-100 space-y-3">
          <h4 className="text-xs font-black uppercase tracking-wider text-primary flex items-center gap-2">
            <FileSpreadsheet size={16} className="text-accent" /> Lançamentos Analisados
          </h4>
          <div className="divide-y divide-slate-200">
            {dreData.lançamentosSugeridos.map((item, idx) => (
              <div key={idx} className="py-2.5 flex justify-between items-center text-xs">
                <div>
                  <p className="font-bold text-slate-800">{item.descricao}</p>
                  <p className="text-[9px] text-slate-400 uppercase font-mono">{item.categoria}</p>
                </div>
                <span
                  className={cn(
                    "font-mono font-black",
                    item.tipo === "RECEITA" ? "text-emerald-600" : "text-slate-700"
                  )}
                >
                  {item.tipo === "RECEITA" ? "+" : "-"} R$ {item.valor.toLocaleString("pt-BR")}
                </span>
              </div>
            ))}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
