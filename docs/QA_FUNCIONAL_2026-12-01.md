# Revisão funcional do NAI — 1 de dezembro de 2026

## Escopo e evidência

Revisão solicitada para percorrer as funcionalidades, simular as ações e corrigir falhas. Base da revisão: `d7df1d20619d0cdf943136af60915acda7023cdb`.

- Inventário estático de 119 rotas de página e 118 rotas de API.
- 322 referências de navegação após os ajustes; nenhum destino estático sem rota correspondente. Referências dinâmicas precisam de contexto e dados autorizados.
- 31 candidatos a controle sem ação foram examinados: 19 defeitos e 12 falsos positivos, como botões dentro de links ou linhas clicáveis.
- Navegação autenticada por 54 destinos distintos do menu, além de testes de abas, filtros, busca global, diagnóstico, abertura e fechamento de formulários. Uma navegação CRM redireciona para Comercial por definição do produto.
- Percorridas as seis abas de Produção, três áreas de ASO, três abas e cinco atividades do hub AVP e quatro áreas de RD Conversas. As consultas diretas SOC também foram percorridas; o relatório selecionado permaneceu indisponível por configuração de chave/escopo.
- Gravações, erros, retry, concorrência, permissões e mudanças de sessão foram simulados localmente com dados sintéticos. Não foram enviados contatos, mensagens, pagamentos, notas, ASOs ou eventos reais de eSocial para testar botões.

O inventário de rotas não significa execução de todas as APIs, e a navegação não certifica todas as combinações de perfil, dados e integrações externas. A validação do código, o rollout da aplicação e a disponibilidade dos serviços externos são evidências distintas.

## Correções

| Área                     | Comportamento após a correção                                                                                                                                                                                         |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sessão                   | Carregamento de autenticação/perfil tem prazo de recuperação, sem conceder acesso durante erro. Respostas antigas não alteram uma nova sessão. A troca explícita de conta encaminha ao login.                         |
| Cabeçalho                | Busca e ações rápidas têm espaço próprio; o botão Novo deixa de sobrepor o atalho de auditoria no layout intermediário.                                                                                               |
| Busca global             | Usa a carteira autenticada e autorizada, sem a antiga lista vazia nem o corte nas primeiras 15 empresas.                                                                                                              |
| Agendamento ASO          | Alterar o formulário invalida a triagem anterior; resultados ou tokens atrasados não restauram recomendações obsoletas.                                                                                               |
| Evidências AVP           | Trocar ou remover o JSON limpa a prévia imediatamente. Leituras concorrentes respeitam o último arquivo selecionado.                                                                                                  |
| Fila AVP                 | O estado de cache da conta é identificado enquanto a fonte aguarda validação; falha de atualização informa quando os dados vêm da última leitura confirmada.                                                          |
| Contatos AVP             | Copiar aguarda a confirmação do clipboard, informa falhas e permite nova tentativa. Respostas depois de sair da página são descartadas.                                                                               |
| Agentes IA               | Mesa Redonda solicita os cinco especialistas permitidos; respostas parciais e falhas são apresentadas; cliques concorrentes e respostas de outra sessão são descartados.                                              |
| Relatórios               | Originais em PDF têm download autenticado. Referências legadas são aceitas somente no bucket, empresa e pastas permitidas. Mudança de perfil descarta downloads em trânsito. Parecer ausente não abre um modal vazio. |
| RNC                      | Abertura manual validada, descrição e 5W2H, UUID estável no retry, confirmação após persistência e detalhamento por clique ou teclado. Eficácia continua pendente de revisão.                                         |
| Colaboradores            | Edição administrativa de nome, cargo e setor, respeitando o perfil e preservando CPF, empresa, aptidão, ASO e demais atributos.                                                                                       |
| Absenteísmo              | Histórico consulta os registros autorizados já carregados e limpa ao trocar de contexto. Não é apresentado como uma trilha completa de alterações.                                                                    |
| Auditoria de NRs         | Rejeitar descarta o parecer local. Editar os dados invalida análise e resposta antiga. Protocolo sem integração tem indisponibilidade explicada.                                                                      |
| Fiscal / Omie            | Falha na página seguinte preserva a consulta confirmada do mesmo filtro. Mudanças de filtro, ambiente, sessão ou acesso limpam o contexto. Timeout e interrupção encerram consultas pendentes.                        |
| CASSI                    | Quantidade e preço inválidos não são convertidos silenciosamente. Exportação exige quantidade inteira segura, preço válido, precisão monetária e CBO. Totais usam centavos.                                           |
| Inteligência fiscal      | Exporta CSV dos valores cadastrados; o documento selecionado é limpo ao mudar usuário ou empresa.                                                                                                                     |
| Faturamento              | Atalhos abrem contratos e prestadores. Exportação para fiscalização informa a ausência de rubricas e documentos conciliados.                                                                                          |
| Propostas                | Geram card na unidade autorizada selecionada, com cadastro real e estado de revisão. Confirmam a gravação, tratam falhas e bloqueiam cliques repetidos. Não marcam um envio inexistente.                              |
| Simulação FAP            | Folha zerada produz indicador zero. A proposta Elite usa FAP projetado 0,50; no exemplo existente, a economia anual passa de R$ 120 mil para R$ 105 mil.                                                              |
| Impressão                | Propostas, simulador e visita técnica abrem a impressão com opção de salvar PDF. O layout de impressão libera altura/rolagem e oculta a navegação.                                                                    |
| Segurança e documentação | Atalhos de vistoria, PET/APR e especificações abrem as rotas existentes. Escala fixa é identificada como modelo de referência.                                                                                        |
| Quadro antigo            | O quadro demonstrativo de ações redireciona para Planos de Ação, que contém o fluxo operacional existente.                                                                                                            |
| Atestados                | O controle inerte de bloquear pagamento foi substituído por orientação de revisão humana. A tela não executa decisão financeira.                                                                                      |

A faixa do FAP foi verificada na [página oficial do Ministério da Previdência Social](https://www.gov.br/previdencia/pt-br/assuntos/previdencia-social/saude-e-seguranca-do-trabalhador/fap/fator-acidentario-de-prevencao-fap), atualizada em 23/11/2026: multiplicador de 0,5000 a 2,0000. O cenário é uma simulação e depende dos dados efetivos do estabelecimento.

## Verificação do código

As regressões principais foram reproduzidas antes da correção e verificadas depois. A suíte final desta revisão, após instalação limpa das dependências, aprovou 5.204 testes em 425 arquivos, com cobertura de 79,51% das linhas e 71,56% dos ramos. O CI do SHA final é a referência de integração e do build isolado.

- TypeScript: aprovado.
- ESLint: zero erros; 1.171 avisos na execução completa, predominantemente anteriores à revisão.
- Segurança dos patches de dependências: 57 testes aprovados.
- A auditoria atualizada identificou a vulnerabilidade crítica [GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m) em `cross-spawn` 7.0.6. A resolução da linha 7 foi fixada em 7.1.2, sem alterar as exceções/backports de segurança existentes. O advisory descreve a exploração em Windows com comandos batch; não se presume comprometimento do ambiente publicado.
- Formatação e `git diff --check`: aprovados.
- Infraestrutura e recuperação: 52 testes aprovados; verificador de regras Firebase em Python: 7 aprovados.
- Auditoria final: nenhum achado alto ou crítico sem correção. O relatório bruto ainda registra 7 altos cobertos por backports verificados, 79 moderados e 2 baixos; zero críticos.
- Emuladores locais de Firestore/Storage iniciaram no projeto `demo-nai-security`, mas a execução foi interrompida pelo CLI com `Unable to refresh auth: not yet authenticated`. Não se declara aprovação local dessas regras; o job de emuladores no CI permanece obrigatório.
- Build de produção e teste do pacote OCR devem ocorrer no runner isolado, conforme `SECURITY.md`.

## Resultados observados no ambiente publicado durante a revisão

| Verificação                                       | Resultado observado                                                                                                                                                                    |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Painel executivo                                  | Consulta de disponibilidade concluída. Isso não certifica os outros módulos.                                                                                                           |
| Provedor de IA                                    | Diagnóstico recusado com código `AUTHORIZATION`. É necessária revisão da identidade/configuração do provedor; alterações de interface não resolvem esse bloqueio.                      |
| RD Conversas                                      | Testar conexão retornou “Conexão verificada”. Histórico completo mantém a exigência de chave privada e plano compatível exibida pelo módulo.                                           |
| Ambiente App Hosting                              | Não havia substituições de variáveis de ambiente cadastradas no console. O rollout observado inicialmente correspondia à base desta revisão.                                           |
| Consultas diretas SOC                             | O relatório selecionado exige configuração da chave e das empresas autorizadas no servidor. O levantamento manual permanece identificado com sua data e não equivale à consulta atual. |
| Agenda Google Calendar                            | A própria tela informa que a sincronização automática ainda não está configurada.                                                                                                      |
| CASSI                                             | A página informa que a operação externa não está integrada. Geração e validação local não equivalem a transmissão.                                                                     |
| ASO original no cadastro / protocolo de auditoria | O modelo dessas telas ainda não fornece integração para a ação; o motivo fica visível.                                                                                                 |

Uma aba do navegador apresentou falha de renderer após percorrer as áreas AVP. O recarregamento recuperou a sessão e a navegação; a causa dessa ocorrência isolada não foi determinada. Nenhuma alteração de dados reais foi necessária para recuperar a página.

Este relatório não contém dados de colaboradores, documentos clínicos, credenciais ou cópias de registros operacionais.

## Conferência após a primeira publicação

O [PR #312](https://github.com/nextcon-nai-git/nai-gcp/pull/312) foi integrado no commit `59e5e923c1758f99c64fc5d671b906dbef223b6d`. O Firebase App Hosting concluiu o lançamento `build-2026-12-01-002` às 04h52 de 01/12/2026, no horário de Brasília. O console confirmou esse commit como lançamento em tempo real.

- [CI da versão integrada](https://github.com/nextcon-nai-git/nai-gcp/actions/runs/46600477942): aprovado, incluindo 5.204 testes e leitura de ASO pelo pacote OCR compilado.
- [Validação Firebase](https://github.com/nextcon-nai-git/nai-gcp/actions/runs/46600477946): aprovada, com 313 testes de regras em 32 arquivos e build concluído. Essa aprovação resolve a falta de evidência da execução local dos emuladores; não significa publicação das regras ativas.
- [Segurança](https://github.com/nextcon-nai-git/nai-gcp/actions/runs/46600478066): auditoria de dependências e CodeQL aprovados.
- A [publicação separada da função SST](https://github.com/nextcon-nai-git/nai-gcp/actions/runs/46600478037/job/142480158635) falhou na conferência da identidade de implantação. O job exige `GCP_WORKLOAD_IDENTITY_PROVIDER` e `GCP_SST_DEPLOY_SERVICE_ACCOUNT` no ambiente `production`, ou uma credencial de implantação existente. Compilação e manifesto passaram, mas a função e as métricas não foram publicadas. Nenhuma permissão ou credencial foi criada para contornar esse bloqueio.
- Os jobs manuais de publicação/comparação de regras e configuração do worker eSocial não foram executados.

Na aplicação publicada, os cinco atalhos de navegação do menu Novo abriram ASO, NAI importa, relatórios, atestados e ordens de serviço. Em uma largura de 1.363 px, Novo terminou em 1.057,98 px e Auditoria iniciou em 1.081,98 px: a sobreposição anterior deixou de ocorrer. A busca encontrou a empresa autorizada consultada.

O formulário Nova RNC abriu os campos de descrição e 5W2H, recebeu um rascunho sintético e reabriu vazio após o cancelamento. Nenhum registro foi gravado. O simulador, operado pelo teclado com folha salarial zero, exibiu valores zerados sem `NaN` ou infinito.

Essa conferência revelou um defeito adicional na sequência **Novo → Ver Todas as Ações → fechar a busca**: o diálogo desaparecia, mas o corpo da página conservava `pointer-events: none`, impedindo novos cliques. A sequência foi reproduzida em teste com os componentes reais de menu e diálogo. A correção complementar coordena o encerramento do menu antes de abrir a busca, preservando a devolução de foco; não altera diretamente o estilo global do corpo da página. Os rótulos dos três controles deslizantes do simulador também são encaminhados ao elemento que recebe o foco.

O mesmo bloqueio foi reproduzido na edição de clientes publicada, apenas abrindo e fechando a janela, sem alterar campos. Os menus de edição e consulta de clientes, prestadores e equipe NXC passaram a usar uma transição que espera a liberação do menu de origem, descarta aberturas se o acionador sair da tela e devolve o foco ao acionador após fechar o diálogo. Os testes desses fluxos usam os componentes reais de interface e registros sintéticos. A busca global também respeita janelas de outras telas, inclusive durante a animação de saída, e cancela aberturas pendentes por Escape, novo atalho ou desmontagem.

Durante a preparação desse complemento, o PR #311 foi integrado por trabalho concorrente no commit `cc666918d6a86624a135e32c80b9196c17683080`. Sua alteração de escopo do diretório para prestadores foi incorporada como base e preservada; o complemento de interface não altera as regras de acesso.

A verificação local completa do complemento aprovou **5.238 testes em 430 arquivos**, incluindo 34 casos novos de regressão. Cobertura: 79,66% das linhas, 72,09% dos ramos, 77,85% das instruções e 74,57% das funções. TypeScript e formatação passaram; o lint manteve zero erros e os mesmos 1.171 avisos.

O acionamento da impressão foi verificado por testes automatizados e por clique na interface. O navegador da revisão não expôs uma prévia de impressão; portanto, a paginação visual do PDF final não foi certificada nesta execução.

## Conferência após a segunda publicação

O [PR #313](https://github.com/nextcon-nai-git/nai-gcp/pull/313) foi integrado no commit `72b89b6baf14e57a9efcba56e994043d64f88b7e`, com a mesma árvore revisada localmente. O [App Hosting](https://github.com/nextcon-nai-git/nai-gcp/runs/142506892781) confirmou o lançamento `2026-12-01-004` às 05h44min59s de 01/12/2026, no horário de Brasília.

- [CI de main](https://github.com/nextcon-nai-git/nai-gcp/actions/runs/46608375595): 5.238 testes aprovados, 157 páginas compiladas e leitura de imagem/PDF sintéticos pelo pacote OCR.
- [Validação Firebase](https://github.com/nextcon-nai-git/nai-gcp/actions/runs/46608375414): 316 testes de regras em 32 arquivos, além da suíte da aplicação, aprovados. A contagem inclui a alteração concorrente do PR #311.
- [Segurança](https://github.com/nextcon-nai-git/nai-gcp/actions/runs/46608375533): CodeQL e auditoria aprovados. Os três jobs pulados correspondiam às condições previstas de revisão de dependências em PR e publicações manuais.
- Os filtros de arquivos não acionaram nova publicação SST ou RD. A identidade de publicação SST continua sendo uma pendência separada.

Na aplicação recarregada, a sequência **Novo → Ver Todas as Ações → buscar empresa autorizada → fechar** restituiu os cliques e o foco em Novo. O menu reabriu e o atalho NAI importa navegou corretamente. Ctrl+K nos menus Novo, conta e empresa abriu a busca, e Escape devolveu o foco ao acionador correspondente.

Em prestadores, Editar Dados abriu e fechou, e o menu reabriu. Na equipe NXC, Editar e Ficha de Registro Oficial abriram e fecharam, com devolução de foco e liberação da página. Os três controles deslizantes do simulador foram encontrados pelos nomes acessíveis; folha zero apresentou resultado zero, sem valores inválidos. O diagnóstico real de IA continuou retornando `AUTHORIZATION`.

Em clientes, o fechamento do editor também restituiu `pointer-events` e o foco. Entretanto, a repetição do clique revelou outro defeito: o cartão deslizava involuntariamente e exibia a ação de inativação. A abertura do menu iniciava também o gesto de arraste do cartão; a liberação do ponteiro no popup podia não chegar ao cartão, deixando o gesto ativo. Eventos de itens de menu renderizados fora do cartão também propagavam pela árvore React. A sequência foi reproduzida com componentes reais e dados sintéticos: o cartão terminava em `translateX(-220px)` após fechar o editor, embora nenhum arraste tivesse sido solicitado. Esse caso motivou um terceiro complemento específico para o gesto do cartão.

Nenhum cadastro real foi alterado, inativado ou excluído nessas verificações.

## Complemento do gesto do cartão de clientes

O cartão agora inicia o gesto somente na própria superfície, excluindo botões, links, campos e eventos originados em conteúdo portado. Cada gesto acompanha o ponteiro que o iniciou, captura sua liberação e termina também em cancelamento, perda da captura ou retorno do mouse sem botão pressionado. A liberação da captura não desfaz uma ação lateral intencional. Um arraste curto não seleciona o cliente por acidente; o clique comum seguinte continua funcionando. O movimento vertical por toque permanece permitido.

Foram acrescentados oito casos de regressão à suíte existente. Os **36 testes das duas suítes de clientes** passaram, incluindo a sequência real do menu, os dois sentidos do arraste, cancelamento, perda da captura, liberação fora do cartão, segundo ponteiro, edição direta e perfil somente leitura. O caso principal falhava antes com deslocamento de -220 px e passou depois com o cartão na posição original. TypeScript e formatação completa passaram; o lint dos arquivos alterados apresentou zero erros e 13 avisos anteriores.

Esse complemento altera apenas a página de clientes, seus testes e este relatório. Regras de acesso, dependências e gravações permanecem fora do delta. A validação completa, o build isolado e a publicação correspondente devem ser conferidos no PR e no SHA integrado; a aprovação local dessas duas suítes não substitui essa evidência.
