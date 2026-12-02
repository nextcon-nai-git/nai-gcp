# Publicação de índices do Firestore

Os índices compostos e as exceções de campos ficam em
[`firestore.indexes.json`](../firestore.indexes.json), referenciado por
[`firebase.json`](../firebase.json). Ao adicionar uma consulta composta, declarar o índice com a
coleção, o escopo e a ordem dos campos exigidos pela consulta antes de publicar a alteração.

## Workflow dedicado

O workflow [`deploy-indexes.yml`](../.github/workflows/deploy-indexes.yml), **Publish required
Firestore indexes**, publica somente índices no projeto `studio-8439299034-125c7`. Ele executa na
`main`, por despacho manual ou por um push que altere o manifesto de índices ou o próprio workflow.
Mudanças no script de conferência do commit também acionam esse workflow.
O job usa o ambiente GitHub `production` e segue esta sequência:

1. Confere o formato do provider WIF e o e-mail exato da conta de implantação.
2. Instala as dependências e executa `npm run test:rules` nos emuladores Firestore e Storage do
   projeto de teste `demo-nai-security`.
3. Gera `$RUNNER_TEMP/nai-firestore-indexes.json`, contendo somente a configuração Firestore de
   índices. Remove `rules` de cada entrada e não inclui a configuração de Storage.
4. Autentica a conta de índices por GitHub OIDC/WIF, com credenciais Google temporárias.
5. Confere pelo GitHub que `main` ainda aponta para o `GITHUB_SHA` fixado no início da execução.
6. Executa Firebase CLI `15.33.0` com `--only firestore:indexes`, a configuração temporária e
   `--non-interactive`, sem `--force`.

A configuração temporária evita incluir regras na preparação remota da implantação. Publicação de
regras e publicação do site têm fluxos próprios; um resultado do App Hosting não atesta a implantação
dos índices.

O despacho manual, depois de conferir os pré-requisitos abaixo, é:

```sh
gh workflow run deploy-indexes.yml --repo nextcon-nai-git/nai-gcp --ref main
```

Esse workflow publica o manifesto completo. Ele não possui modo de consulta ou de teste isolado da
autenticação. Conferir as definições já instaladas antes da execução; comparar somente a quantidade
de índices não comprova que as definições sejam iguais.

Imediatamente antes do comando de publicação, `scripts/check-deployment-head.mjs` faz uma consulta
somente de leitura à referência de `main`. Falha de consulta, resposta inválida ou diferença de SHA
bloqueiam a publicação. O script não atualiza o checkout, não altera refs e não concede permissões.
Se `main` mudou, iniciar uma **nova** execução na `main` atual; repetir uma execução antiga preserva
o commit antigo. Uma mudança somente em documentos também pode invalidar a execução anterior sem
acionar outra publicação, devido ao filtro de arquivos.

Esse controle confirma o SHA no início da etapa; não trava a branch durante a operação. Seus testes
usam respostas simuladas e comandos de publicação substituídos, dentro da suíte
`scripts/setup-esocial-infrastructure.test.mjs` executada pelos gates existentes. Não substituem a
conferência dos recursos e das permissões reais abaixo.

## Pré-requisitos efetivos de WIF

Seguir o roteiro de [infraestrutura eSocial e índices](ESOCIAL_INFRASTRUCTURE.md) para conferir os
recursos existentes e suas políticas. O nome `nai-github/github` desse roteiro é **proposto** e não
comprova a existência do pool ou do provider. Não inventar o número do projeto ou um identificador
de provider para preencher as variáveis.

No ambiente GitHub `production`, as duas variáveis usadas pelo job são:

| Variável                             | Valor a conferir                                                                                                                                             |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GCP_WORKLOAD_IDENTITY_PROVIDER`     | Nome canônico do provider realmente observado no Google Cloud, com formato `projects/NUMERO/locations/global/workloadIdentityPools/POOL/providers/PROVIDER`. |
| `GCP_INDEXES_DEPLOY_SERVICE_ACCOUNT` | `nai-indexes-deploy@studio-8439299034-125c7.iam.gserviceaccount.com`.                                                                                        |

Antes de configurá-las, confirmar que o provider está ativo, que a conta existe e está ativa e que a
confiança permite a este repositório, branch `main`, ambiente `production` e workflow de índices
assumir essa conta. Conferir também as permissões efetivas de índices, inclusive bindings herdados
ou condicionais. O roteiro descreve a configuração esperada; sua presença no Git não demonstra que
ela tenha sido aplicada no Google Cloud.

Preencher apenas essas variáveis é suficiente somente quando os recursos, a confiança e as
permissões compatíveis já existem. Uma variável aceita pelo precheck ainda não comprova autenticação.
Não substituir a identidade de índices pela conta de regras, eSocial ou execução do App Hosting:
essas identidades têm escopos distintos, e o job exige a conta dedicada de índices. O workflow não
cria contas, providers, chaves ou concessões IAM.

## Evidências de conclusão

| Etapa        | Evidência                                                                                                           | Limite                                                                           |
| ------------ | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Testes       | Testes de regras aprovados nos emuladores para o commit registrado.                                                 | Não comprova WIF, IAM ou publicação em produção.                                 |
| Autenticação | Etapa de autenticação WIF aprovada para a conta de índices.                                                         | Não comprova que índices tenham sido publicados.                                 |
| Publicação   | Etapa de publicação aprovada, com commit, projeto e execução registrados.                                           | A construção de um índice ainda pode estar em andamento.                         |
| Ativado      | Índice correto aparece como **Ativado** no Firestore e a consulta correspondente funciona com um perfil autorizado. | Uma consulta bem-sucedida não substitui os testes de acesso por empresa e papel. |

Registrar separadamente o estado do índice e o resultado da automação. Um índice criado pelo console
pode estar ativo enquanto o workflow falha antes de autenticar. Da mesma forma, teste aprovado ou
build publicado não demonstra que um índice saiu do estado **Criando**.

## Diagnóstico de configuração ou acesso indisponível

1. Identificar o commit, a execução e a primeira etapa que falhou. Não registrar tokens ou credenciais.
2. Se `Check keyless index deployment configuration` falhar, conferir as duas variáveis no ambiente
   `production`. Valores vazios ou incompatíveis interrompem o job antes da autenticação e da
   publicação; não demonstram que o provider ou a conta sejam inexistentes.
3. Com variáveis preenchidas, conferir no Google Cloud o nome canônico do provider, sua condição,
   seus mapeamentos, a conta e as políticas efetivas conforme o roteiro de infraestrutura. Se a
   autenticação falhar, preservar essa distinção em relação a uma falha posterior de publicação.
4. Se a página de WIF retornar HTTP 403 ou `Site Unavailable` e uma recarga não resolver, registrar a
   conferência como **indisponível**. Verificar o acesso com a identidade operacional autorizada;
   não criar recursos com base nesse erro nem alterar o workflow para ignorar o precheck.
5. Usar o console Firebase disponível para conferir os índices e a consulta. Esse acesso não
   comprova acesso ao IAM/WIF do Google Cloud. Se o índice estiver **Criando**, acompanhar seu estado
   antes de concluir que uma nova publicação é necessária.

Na verificação de **01/12/2026**, o console Google Cloud para WIF retornou HTTP 403 / `Site Unavailable`
mesmo após uma recarga, enquanto o console Firebase permaneceu acessível. Os recursos de federação
continuaram sem verificação por esse caminho. Esse registro não afirma que estejam ausentes.
