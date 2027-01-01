# Agentes de gestão do NAI

Em **Agentes SST** (`/agentes-ia`), abra **20 agentes de gestão** com uma conta de administração global. O painel usa dados corporativos, mesmo quando há um cliente selecionado. Os agentes do SESMT continuam disponíveis separadamente, com seus próprios perfis.

## Como usar

1. Ao abrir o painel, mantenha a página aberta até o fim da fila. Cada consulta é independente. A primeira abertura no dia de Brasília produz uma rodada ou retoma as consultas que faltam. Fechar interrompe a fila no navegador e uma requisição já enviada pode terminar no servidor.
2. Selecione um agente para conferir a hora, os indicadores, as limitações e o módulo de origem. **Pendente** pede dados ou correção de acesso. **Parcial** identifica recorte limitado, lacunas ou indisponibilidade da IA. **Analisado** identifica uma minuta para revisão.
3. Use **Consultar agente** com texto sem dados pessoais para uma questão isolada. Para inspeção, engenharia e ergonomia, o relato ou a mídia substituem os indicadores corporativos. Revise a prévia antes de enviar. O navegador seleciona até três quadros do vídeo, sem áudio. Uma amostra não demonstra duração, exposição ou ausência de perigo.
4. Use **Executar rodada** para refazer todos após mudanças nas fontes. O auditor de qualidade e a direção leem extratos de relatórios corporativos disponíveis no dia para a mesma conta e perfil. Eles não recebem perguntas nem imagens da consulta individual. Confira as datas se uma nova rodada for interrompida.
5. Confirme os próximos passos no módulo indicado. O NAI conserva as decisões nos fluxos próprios. Nenhum agente envia mensagens, liga, aceita termos, emite documentos, publica código ou movimenta valores por conta própria. Na telefonista, **Ouvir roteiro** usa uma voz local em português quando disponível.

## Cobertura em ordem de execução

| Ordem | Equipe                                                                                    | Evidência usada                                                                                                                                              |
| ----- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1     | Auditor financeiro, controlador de margem e gestor de contratos                           | Central de Produção e ERP interno. Ciclos, medições, títulos, rateios, baixas, custos e vigência. Não implica nova sincronização do Omie.                    |
| 2     | Diretor comercial, caçador de clientes, investigador comercial e inteligência competitiva | Funil do NAI, radar de editais e amostra de contratos publicados no PNCP. Confirmar os contatos e o escopo na fonte.                                         |
| 3     | Credenciamento, negociador, telefonista e recrutador de prestadores                       | Rede e homologações internas, valores do mapa de periódicos, agenda e cobertura de profissionais. Preços são referências e não autorizam negociação externa. |
| 4     | Auditor de ASOs e investigador de FAP                                                     | Estados e vínculos documentais na esteira, datas e indicadores do dossiê disponível. Não avalia aptidão, nexo nem o conteúdo clínico de PDFs.                |
| 5     | Licitações                                                                                | Radar de propostas públicas e consulta complementar ao Compras.gov.br. A amostra não cobre todos os editais.                                                 |
| 6     | Inspetor virtual, engenheiro assistente e ergonomista assistente                          | Fila de PT e APR e inventário de riscos. Análise visual somente por solicitação individual.                                                                  |
| 7     | Desenvolvedor, auditor de qualidade e diretor executivo                                   | Validações públicas do projeto, integridade dos vínculos, tarefas e resultados da rodada. Conferir a implantação separadamente.                              |

## Operação e aceite

O servidor exige autenticação Firebase, autorização global e as restrições da fonte. Verifica App Check de acordo com a configuração existente e revalida o perfil ao finalizar. Até 30 novas consultas por operador a cada janela de um minuto. Requisições repetidas do dia reutilizam a última rodada por agente. Cada reserva expira após dois minutos. A fila depende do navegador aberto, sem execução em segundo plano por agendador externo.

O serviço usa a configuração de IA do NAI e o acesso já provisionado no ambiente. Se faltarem registros, confirme primeiro a sincronização e o perfil. Em falha do provedor, confira a configuração, a autorização do serviço e a cota antes de repetir. O relatório distingue os indicadores calculados da interpretação. A trilha em `ai_audit_logs` guarda metadados de execução, sem perguntas, respostas ou imagens. O último relatório agregado por agente em `workAssistantUsage` fica restrito ao servidor e é substituído por uma nova rodada. Não há gravação do relatório individual nesse histórico.

Para homologar, use dados fictícios e confira a ordem, a repetição sem nova geração no mesmo dia, a troca de operador, o bloqueio de perfis restritos e as falhas parciais. Em produção, compare o primeiro relatório financeiro com a Central, confira o modelo e o registro de execução e verifique as pendências do último relatório. Não interprete uma resposta HTTP bem-sucedida como prova de análise por IA.

```sh
npm run typecheck
npm run test:run -- src/app/api/ai-agents src/app/api/licitacoes src/services/agent- src/components/agents
```

Para reverter, interrompa as rodadas abertas, reverta a alteração por revisão na versão principal e confirme o lançamento anterior no Firebase App Hosting. Não há migração de dados de negócio nem novas regras de acesso. Preserve os registros de auditoria.
