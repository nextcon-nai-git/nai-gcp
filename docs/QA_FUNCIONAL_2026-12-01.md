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
