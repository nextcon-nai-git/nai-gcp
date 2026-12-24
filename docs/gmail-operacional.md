# Gmail Operacional em modo de leitura

Este piloto valida uma única caixa e a renovação do acesso. Não usa a integração de envio de ASOs. Não cria tarefas, envia mensagens, sincroniza anexos nem publica resumos. O painel só informa o resultado da verificação.

## Preparar o ambiente

1. Reserve um cliente OAuth Web para este piloto em um projeto Google Cloud com Gmail API habilitada. Use o público interno autorizado. Solicite apenas `https://www.googleapis.com/auth/gmail.readonly`. Não use delegação de domínio. Não aprove uma solicitação de escrita.
2. Defina uma origem HTTPS canônica, sem barra final. Registre a URI exata formada pela origem e `/api/admin/gmail-operacional/callback`. Proteja os logs da plataforma, do proxy e da telemetria para não registrar parâmetros de retorno, cabeçalhos, cookies nem credenciais.
3. Habilite Secret Manager no projeto de execução. Crie o segredo vazio `nai-operacional-gmail-readonly`. Limite a identidade do serviço ao acesso e à inclusão de versões nesse segredo. O segredo do cliente OAuth é separado e requer apenas leitura. Nunca use variáveis públicas do Next.js nem inclua valores reais no repositório.
4. Prepare as variáveis abaixo somente no servidor. Sem a origem, o painel não oferece a integração. Não reutilize as variáveis da conexão de ASOs.

| Variável                   | Valor esperado                                                        |
| -------------------------- | --------------------------------------------------------------------- |
| NAI_OP_GMAIL_ORIGIN        | Origem HTTPS da instalação                                            |
| NAI_OP_GMAIL_MAILBOX       | Endereço primário completo da caixa operacional no domínio autorizado |
| NAI_OP_GMAIL_OWNER_UID     | UID individual do administrador global designado para a operação      |
| NAI_OP_GMAIL_PROJECT       | ID do projeto do Secret Manager                                       |
| NAI_OP_GMAIL_CLIENT_ID     | Identificador do cliente OAuth Web dedicado                           |
| NAI_OP_GMAIL_CLIENT_SECRET | Referência protegida ao segredo OAuth, resolvida na execução          |

## Validar na instalação autorizada

Em `/admin/operations`, o administrador identificado pelo UID configurado seleciona **Autorizar no Google**. O titular deve escolher a caixa correta e verificar que a única permissão concedida é de leitura do Gmail. A solicitação expira em dez minutos. A conta, o escopo e a renovação são validados antes da gravação. Uma nova autorização bem-sucedida adiciona uma versão ao segredo.

Após o retorno, use **Verificar conexão** para testar a versão armazenada. Repita depois de fechar a sessão Google. A verificação consulta somente o perfil e identificadores de mensagens recebidas e enviadas nas últimas 24 horas. Uma consulta bem-sucedida não mede pendências nem comprova cobertura histórica. A integração não concede ao ChatGPT acesso automático à caixa. O relatório periódico exige uma etapa separada de integração.

Para interromper o acesso, revogue a autorização do cliente dedicado no Google e desabilite as versões do segredo. Na troca de titular ou de ambiente, remova a autorização anterior e valide o novo perfil. Não restaure uma versão sem nova conferência do titular.

## Testes

Execute `npm run test:run -- gmail-operacional` e `npm run type-check`. Os testes usam dados fictícios e não comprovam consentimento real. Antes de habilitar em produção, valide os controles de acesso do ambiente e a proteção de logs.
