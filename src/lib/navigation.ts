export function normalizeNavigationSearch(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/** The most specific route owns the highlight, including its nested detail pages. */
export function getActiveNavigationHref(pathname: string, hrefs: string[]): string | null {
  return (
    hrefs
      .filter((href) => pathname === href || (href !== "/" && pathname.startsWith(href + "/")))
      .sort((a, b) => b.length - a.length)[0] ?? null
  );
}

// Complete the internal staff search without changing the restricted catalog.
export const additionalStaffShortcuts: [string, string][] = [
  ["/client-center", "Central do cliente"],
  ["/integrations/whatsapp-meta", "WhatsApp do NAI"],
  ["/integrations/rd-conversas", "RD Conversas · Tallos"],
  ["/providers/home-care", "Home Care · Regularização e protocolos RDC 917"],
  ["/accredited-network", "Rede credenciada"],
  ["/suppliers/qualification", "Homologação de fornecedores"],
  ["/medical/health-management", "Prontuário médico"],
  ["/absenteeism", "Sentinela NTEP"],
  ["/medical/biomechanics", "Biomecânica"],
  ["/risk-management/pgr-analysis", "Importações de documentos"],
  ["/governance/compliance-audit", "Auditoria de NRs"],
  ["/trainings", "Academia NRs"],
  ["/field-inspection", "Inspeção de campo"],
  ["/audits", "Hub ISO"],
  ["/agentes-ia", "Agentes SST"],
  ["/nxc-team", "Colaboradores NXC"],
  ["/time-tracking", "Ponto eletrônico"],
  ["/integrations/soc", "Painel SOC"],
  ["/esocial-audit", "Inteligência fiscal"],
  ["/legal-financial", "ROI Jurídico"],
  ["/legal-financial/ntep-contestation", "Contestação FAP e NTEP"],
  ["/compliance", "Canal de ética"],
  ["/governance", "Segurança ISO 27001"],
  ["/cassi-billing", "Faturamento CASSI · TISS"],
  ["/financial", "Financeiro"],
  ["/financial/actions", "Ações financeiras"],
  ["/financial/omie/conectores", "Conectores Omie"],
  ["/financial/balanco", "Balanço 2025"],
  ["/financial/livro-diario", "Livro Diário"],
];

const taskTerms: Record<string, string> = {
  "/health-control": "agendar marcar reagendar exame exames periodico admissional aso atendimento",
  "/financial/notas-fiscais":
    "emitir gerar consultar nota fiscal nf nfs nfse iss retencao retido rps omie",
  "/financial/faturamento":
    "cobrar boleto receber pagamento faturar dre historica comparar omie medicao",
  "/esocial/messaging": "auditar validar enviar evento aso s2220 s-2220 mensageria esocial",
  "/assistente": "buscar clinica gerar kit kits assistente ia",
  "/nai-importa": "importar arquivo documento laudo pgr pcmso aso ltcat aet ocr pdf planilha",
  "/contracts": "assinar contrato aditivo vigencia renovacao",
  "/production":
    "implantacao ciclo prazos vencimentos atrasos agenda tarefa pendencias responsavel medicao contrato",
  "/providers/home-care":
    "homecare atendimento domiciliar rdc917 anvisa cnae cnaes licenca sanitaria cnes manual protocolos regimento pop pad pgrss pcpiea formularios indicadores enfermagem",
  "/providers":
    "home care homecare atendimento domiciliar sessoes frequencia profissional custo por sessao escala plantao",
  "/financial": "omie contas a pagar a receber titulos vencidos pagamentos caixa",
  "/financial/omie/dre": "receita despesas resultado lancamentos",
  "/financial/operacoes": "omie financeiro extrato conciliacao bancaria",
  "/financial/monthly-billing": "cobranca recorrente competencia grupo",
  "/financial/balanco": "patrimonial contabilidade",
  "/financial/livro-diario": "contabilidade escrituracao",
  "/cassi-billing": "guias glosas tiss lotes",
  "/clients/grupo-avp": "fila mapa asos periodicos clinicas campanha pagamento divergencias",
  "/accredited-network": "localizar clinica cidade credenciamento",
  "/crm": "prospectar prospeccao leads funil oportunidades clientes",
  "/integrations/rd-conversas": "chat whatsapp atendimento",
  "/integrations/soc": "socnet importacao",
  "/medical-certificates": "atestados afastamentos",
  "/time-tracking": "bater ponto jornada horas",
  "/trainings": "treinamento treinamentos cursos certificados",
  "/agentes-ia": "especialistas ia agentes",
  "/simulator": "calcular simular fap rat economia",
  "/legal-financial": "pericia pericias economia passivo",
  "/medical/biomechanics": "ergonomia aet",
  "/reports": "gerar emitir relatorio laudo pgr ltcat pcmso",
  "/employees": "funcionarios trabalhador colaboradores cadastro",
  "/action-plans": "pendencias tarefas kanban prazos",
  "/risk-management/pgr-analysis": "importar laudos arquivo pgr analise",

  "/comercial":
    "criar orcamento enviar proposta cotacao preco precificacao licitacao licitacoes edital pncp",
};
const stopWords = new Set([
  "a",
  "o",
  "as",
  "os",
  "de",
  "do",
  "da",
  "um",
  "uma",
  "quero",
  "preciso",
  "para",
  "no",
  "na",
  "nos",
  "nas",
  "em",
  "e",
  "ao",
  "como",
  "com",
  "ver",
  "abrir",
]);
export function matchesNavigationTask(query: string, label: string, href: string) {
  const searchable = (text: string) =>
    normalizeNavigationSearch(text)
      .replace(/\bnfs[ -]?e\b/g, "nfse")
      .replace(/\bs[ -]?(\d{4})\b/g, "s$1")
      .replace(/[^a-z0-9]+/g, " ");
  const words = searchable(query)
    .split(/\s+/)
    .filter((word) => word && !stopWords.has(word));
  const haystack = searchable(label + " " + (taskTerms[href.split(/[?#]/)[0]] || ""));
  return words.length > 0 && words.every((word) => haystack.includes(word));
}
