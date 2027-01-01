export type OperationsAgent = {
  id: string;
  name: string;
  priority: number;
  group: string;
  mission: string;
  hint: string;
  href: string;
  visual?: boolean;
  auto?: boolean;
};

export type AgentReport = {
  id: string;
  status: "analisado" | "parcial" | "pendente";
  at: string;
  source: string;
  href: string;
  facts: string[];
  summary: string;
  actions: string[];
  gaps: string[];
  reviewer: string;
  traceId: string;
  model: string;
};

const groups = [
  "Faturamento e margem",
  "Prospecção comercial",
  "Credenciamento e negociação",
  "Operação dos exames",
  "Licitações",
  "Inspeção e ergonomia",
  "Diretoria e qualidade",
] as const;

function agent(
  priority: number,
  id: string,
  name: string,
  mission: string,
  hint: string,
  href: string
): OperationsAgent {
  return {
    id,
    name,
    priority,
    group: groups[priority - 1],
    mission,
    hint,
    href,
    visual: priority === 6,
    auto: true,
  };
}

// Order is shared by the daily run and the individual agent selector.
export const operationsAgents: readonly OperationsAgent[] = [
  agent(
    1,
    "auditor-financeiro",
    "Auditor financeiro",
    "Cruza entregas, medições e títulos para localizar pendências de faturamento.",
    "Informe a competência e os totais a conferir, sem dados bancários.",
    "/production"
  ),
  agent(
    1,
    "controlador-margem",
    "Controlador de margem",
    "Compara receitas e custos, separando o que já foi aprovado de estimativas.",
    "Informe volume, receita e custos de prestação e deslocamento.",
    "/financial/operacoes"
  ),
  agent(
    1,
    "gestor-contratos",
    "Gestor de contratos",
    "Aponta vigências, obrigações em atraso e critérios de reajuste a verificar.",
    "Cole o trecho de vigência ou reajuste, retirando nomes e assinaturas.",
    "/contracts"
  ),
  agent(
    2,
    "diretor-comercial",
    "Diretor comercial",
    "Prioriza oportunidades e propõe ações para cada etapa do funil.",
    "Descreva regiões, segmentos, capacidade de atendimento e metas.",
    "/crm"
  ),
  agent(
    2,
    "cacador-clientes",
    "Caçador de clientes",
    "Busca sinais de demanda em compras públicas e no funil comercial.",
    "Indique segmento, cidade, volume ou anúncio de expansão.",
    "/crm"
  ),
  agent(
    2,
    "investigador-comercial",
    "Investigador comercial",
    "Identifica canais institucionais de compras e lacunas na qualificação.",
    "Informe o canal público ou cole a orientação de cadastro recebida.",
    "/crm"
  ),
  agent(
    2,
    "inteligencia-competitiva",
    "Inteligência competitiva",
    "Compara objetos, fornecedores e valores de contratos públicos de SST.",
    "Indique os escopos e preços que deseja comparar.",
    "/comercial"
  ),
  agent(
    3,
    "credenciamento",
    "Credenciamento",
    "Confronta cobertura de prestadores e requisitos de homologação.",
    "Indique cidades, especialidades, exigências do portal e documentos disponíveis.",
    "/suppliers/qualification"
  ),
  agent(
    3,
    "negociador",
    "Negociador",
    "Compara cotações e elabora uma contraproposta dentro do teto informado.",
    "Descreva propostas, volume, teto, mínimos, custo de deslocamento e prazo.",
    "/accredited-network"
  ),
  agent(
    3,
    "telefonista",
    "Telefonista",
    "Prepara um roteiro de ligação e organiza os retornos registrados pela equipe.",
    "Informe o objetivo, cidade e horários ou cole um relato sem dados pessoais.",
    "/aso-scheduler"
  ),
  agent(
    3,
    "recrutador",
    "Recrutador de prestadores",
    "Localiza lacunas na rede profissional por especialidade e disponibilidade.",
    "Indique o município, qualificação exigida, turnos e capacidade.",
    "/providers"
  ),
  agent(
    4,
    "auditor-asos",
    "Auditor de ASOs",
    "Confere filas, vínculos e pendências documentais de exames.",
    "Informe contagens de pedidos, agendamentos, anexos e devoluções. Não inclua casos clínicos.",
    "/aso-scheduler"
  ),
  agent(
    4,
    "investigador-fap",
    "Investigador de FAP",
    "Identifica lacunas nos registros e prepara conferências por período.",
    "Informe indicadores agregados por período, sem pessoas ou diagnósticos.",
    "/legal-financial/ntep-contestation"
  ),
  agent(
    5,
    "licitacoes",
    "Licitações",
    "Consulta o radar de editais de SST e prepara uma análise de participação.",
    "Cole o objeto, prazos e critérios do edital para análise específica.",
    "/comercial"
  ),
  agent(
    6,
    "inspetor-virtual",
    "Inspetor virtual",
    "Sinaliza condições visíveis em fotos ou quadros de vídeo para inspeção de campo.",
    "Envie imagens sem pessoas identificáveis e descreva o local e a atividade.",
    "/field-inspection"
  ),
  agent(
    6,
    "engenheiro-assistente",
    "Engenheiro assistente",
    "Estrutura uma minuta de inventário de perigos e controles para revisão.",
    "Informe tarefa, ambiente, exposição e controles. Imagens são opcionais.",
    "/risk-management/pgr-analysis"
  ),
  agent(
    6,
    "ergonomista-assistente",
    "Ergonomista assistente",
    "Analisa tarefas e posturas observáveis e indica o que medir no local.",
    "Descreva ciclos, duração, pausas e cargas ou envie quadros anonimizados.",
    "/medical/biomechanics"
  ),
  agent(
    7,
    "desenvolvedor",
    "Desenvolvedor",
    "Verifica o estado das validações do NAI e propõe correções e testes.",
    "Descreva a falha e as etapas para reproduzi-la, sem chaves nem dados reais.",
    "/developer"
  ),
  agent(
    7,
    "auditor-qualidade",
    "Auditor de qualidade",
    "Cruza os resultados da rodada e encontra evidências faltantes ou contraditórias.",
    "Descreva o procedimento e os critérios de aceite para a revisão.",
    "/audits"
  ),
  agent(
    7,
    "diretor-executivo",
    "Diretor executivo",
    "Consolida achados do dia, divergências e decisões que dependem da direção.",
    "Informe restrições, objetivo da decisão ou proposta em análise.",
    "/production"
  ),
];
export function findOperationsAgent(id: string) {
  return operationsAgents.find((entry) => entry.id === id);
}
