# Revisão complementar do NAI — 1 de dezembro de 2026

## Escopo e referência

Continuação da revisão funcional solicitada pelo operador. A base desta rodada é
`48d89aeb3e2a6195c65933c8937a4ca78bda6a3a`, preservando os PRs #317 e #318 e as
entregas anteriores. O sistema publicado foi consultado em
`https://www.nai.nextconsaude.com.br`.

As simulações de falha, concorrência e gravação usam dados sintéticos nos testes.
As consultas e a abertura de formulários no sistema publicado não aprovam
lançamentos, não transmitem eventos e não enviam mensagens a terceiros.

## Correções desta rodada

### IA documental e diagnóstico

- A seleção explícita de Vertex AI prevalece sobre uma chave de API presente no
  ambiente. A seleção automática e o modo desativado são preservados.
- O diagnóstico administrativo identifica provedor efetivo, modelo, região,
  tipo de autenticação e forma de seleção, sem retornar credenciais.
- Quando o provedor retorna um motivo estruturado reconhecido, a tela distingue
  API desativada, restrição de chave, permissão negada, escopo insuficiente ou
  faturamento desativado. A lista é fechada; erros brutos e metadados privados
  não são enviados à interface. Ausência desse motivo não permite inferir a causa.
- Uma resposta vazia deixa de ser descrita como resposta bem-sucedida.
- A tela esclarece que o teste abrange o motor documental; ele não certifica os
  demais motores nem a qualidade da análise de documentos.
- Prazo total e bloqueio de acionamento duplicado protegem as consultas.
  Respostas inválidas, de outra sessão ou de um contexto anterior são descartadas.

### Central SOC

- Mudanças de usuário, perfil, empresa, tenant ou escopo de atendimento removem
  conteúdo protegido, assim como falha ou verificação pendente de acesso.
- O prazo de 45 segundos abrange credencial da sessão, transporte e leitura da
  resposta. Sair da tela cancela a espera e impede envios ainda não iniciados.
- Negação de acesso remove dados e prévias mesmo quando a resposta não é JSON.
- A publicação só informa sucesso após confirmação do servidor. Uma falha depois
  do envio mantém a prévia e orienta conferir a versão publicada antes de repetir.
  Cancelar a espera não desfaz uma operação no servidor.

### ERP financeiro

- Duas solicitações disparadas antes da atualização visual do botão são limitadas
  a uma operação em andamento.
- O prazo total de 45 segundos cobre autenticação, transporte e leitura da
  resposta; uma espera travada volta a permitir recuperação.
- Uma resposta tardia após o prazo não substitui o estado atual.
- Uma gravação sem confirmação preserva formulário, identificador da operação e
  versão esperada. Repetir a mesma operação mantém esses valores; uma operação
  diferente continua bloqueada até a conferência.
- Mudanças de perfil, empresa ou tenant removem o livro anterior e seus controles
  de exportação. As autorizações do servidor continuam exigidas.

### Publicação de infraestrutura

- A função de auditoria SST exige sucesso das etapas anteriores e das métricas.
  Autenticação concluída, por si só, não libera a publicação.
- Antes de configurar métricas, publicar a função SST ou publicar índices, o
  workflow confere se o commit da execução ainda é a versão atual de `main`.
- Falha de leitura, resposta inválida ou versão antiga interrompem a etapa antes
  da escrita. A conferência não trava a branch durante um comando já iniciado nem
  desfaz etapas concluídas.
- Se `main` avançar, a recuperação é iniciar uma nova execução na versão atual;
  repetir uma execução antiga mantém o commit antigo.

### Dependências de comunicação

- A auditoria inicial do PR bloqueou a entrega ao encontrar avisos novos de
  segurança nas dependências WebSocket. O bloqueio foi mantido.
- Os locks da aplicação e da função S-2220 passaram a resolver
  `websocket-driver` 0.8.3, `websocket-extensions` 0.3.0 e `ws` 8.23.1.
  A atualização respeita os ranges existentes e altera somente esses três nós
  em cada lock, sem mudar dependências diretas ou ampliar a árvore.
- A revisão independente confirmou que os gates de segurança e os backports
  existentes permanecem intactos. O resultado da nova auditoria, com os locks
  corrigidos, integra os checks do commit final.
- A instalação isolada da função revelou também uma cópia antiga de
  `cross-spawn`, ausente da árvore já corrigida da aplicação. A função acompanha
  a resolução 7.1.2 usada na raiz.
- O CI passa a auditar a árvore própria da função SST, além da árvore da aplicação.
  O novo job empacota no runner isolado, confere o manifesto com Node 22 e aplica
  o mesmo bloqueio de achados altos ou críticos sem correção, preservando o
  relatório bruto como artefato. Não autentica nem publica recursos. O workflow
  SST repete a auditoria antes da autenticação para publicar a função.
- A instalação com Node 22/npm 10 reproduziu uma entrada ausente no lock da
  função: o peer opcional Zod 3 do adaptador OpenAI. A entrada exata exigida foi
  acrescentada no caminho já contemplado pelos backports de segurança. Não foi
  necessário ignorar a resolução de peers nem mudar o runtime de verificação.
- A publicação SST usa Node 22 para instalar, verificar o manifesto e auditar a
  função, alinhada ao job de segurança. Node 24 permanece no empacotamento e nas
  ferramentas de implantação. As duas versões do npm resolvem o peer opcional
  de modo diferente; os gates operacionais da função usam a mesma versão.

## Verificações no sistema publicado antes da atualização

As 13 áreas do ERP financeiro foram abertas: visão geral, contrato ao recebimento,
cadastros, compras e vendas, cobrança, relatórios, pagar e receber, contratos,
produção SST, bancos e conciliação, orçamento, fechamento e histórico.
Não houve alerta de falha nessas navegações.

O formulário de novo título abriu, bloqueou confirmação com campos obrigatórios
vazios e permitiu fechamento e reabertura. A página voltou a aceitar interações.
Nenhum título foi criado nessa simulação.

O teste da IA retornou `AUTHORIZATION`. O console Firebase mostrou o ambiente
`nai` sem substituições de variáveis configuradas no console. Isso não identifica
a causa exata da falha nem comprova permissões IAM.

## Validação e publicação

As regressões foram reproduzidas antes das correções. A revisão independente
confere concorrência, isolamento de contexto, preservação de operações incertas
e condições de publicação.

Na validação local conjunta, passaram **5.565 testes em 440 arquivos**. A cobertura
foi de **81,23% das linhas**, 73,30% dos ramos, 79,39% das instruções e 76,03% das
funções. Formatação e tipos passaram. O lint apresentou zero erros e 1.190 avisos.
As suítes adicionais aprovaram 57 testes de segurança das dependências, 32 de
infraestrutura e 32 de recuperação. Não foi executado build de produção local.

Após atualizar os locks WebSocket, a instalação limpa, os tipos, a formatação,
290 testes dos módulos afetados e os 57 testes de segurança passaram novamente.
A auditoria local registrou zero achados críticos e aprovou a verificação de
correção dos achados altos. O relatório bruto conserva sete pacotes classificados
como altos por versão, cobertos pelos backports previamente revisados e
verificados; também conserva os avisos de menor gravidade. Isso não equivale a
um relatório bruto sem vulnerabilidades.

A função SST também passou por instalação limpa, verificação dos backports e
quatro testes de importação e comunicação local com dados sintéticos. A falha
de instalação foi reproduzida com Node 22.23.5/npm 10.9.9 e deixou de ocorrer
após completar a entrada do peer opcional. Nesse runtime, os quatro testes e a
auditoria isolada passaram: zero críticos, seis pacotes altos cobertos pelos
backports verificados e 65 moderados no relatório bruto. Registrar o peer Zod 3
torna visível sua propagação para o adaptador OpenAI; a cópia instalada também
teve os backports verificados. O CI confere ainda o manifesto callable empacotado
com Node 22, runtime declarado da função.
A instalação, a verificação dos backports e os quatro testes funcionais também
passaram sob Node 24/npm 11, sem exigir o layout opcional específico do npm 10.

O CI executa formatação, lint, tipos, cobertura, segurança de dependências,
proteção de infraestrutura, recuperação, build e leitura de imagem e PDF
sintéticos com o OCR empacotado. O fluxo Firebase verifica as regras nos
emuladores. Builds de produção ficam no CI isolado, conforme `SECURITY.md`.

Os resultados do commit final, rollout e verificação posterior no sistema
publicado são registrados no PR desta entrega e nos checks daquele commit.
A existência deste relatório não constitui prova de publicação.

## Dependências externas

- A autorização real da IA depende da configuração e identidade efetivas do
  serviço. O diagnóstico distingue falha de provedor de sucesso.
- Os últimos workflows SST e de índices consultados falharam na configuração de
  identidade, antes de autenticar ou publicar. Exigem provider federado e contas
  de publicação válidos no ambiente `production`.
- O console Google Cloud retornou `Site Unavailable` nesta sessão. A página de
  environments do GitHub não estava autenticada no navegador. Não foi possível
  conferir os recursos IAM atuais por essas interfaces.
- Nenhuma chave, conta, papel IAM ou condição de confiança foi inventada ou
  ampliada nesta revisão. Os testes não provisionam esses recursos.
- Calendar automático, credenciais de leitura SOC e operação externa CASSI
  exigem configuração e homologação próprias. Publicação de telas não comprova
  disponibilidade dessas integrações.

O índice de incidentes verificado na rodada anterior é independente da falha de
identidade do workflow de índices. As flags de transmissão eSocial e envio de
ASO ao cliente continuam sob controle explícito do operador.
