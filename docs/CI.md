# CI e verificações de qualidade

## Workflows

- `.github/workflows/ci.yml` (push e pull_request): `npm ci`, Prettier (check), ESLint, `tsc --noEmit`, testes com cobertura, regressões de dependências, infraestrutura e recuperação offline, build e upload do relatório de cobertura (artefato `coverage-report`).
- `.github/workflows/security.yml` (PR, push na `main`, semanal): CodeQL (JS/TS), regressões dos patches de dependências, auditoria bloqueante por `scripts/security/check-audit.mjs` e dependency review em PRs. O gate recusa avisos altos sem correção verificada, críticos, falhas de consulta e relatórios inválidos; preserva o JSON bruto como artefato `dependency-audit`. A revisão de dependências bloqueia novas dependências críticas.
- `.github/dependabot.yml`: atualizações semanais de npm e GitHub Actions.
- `.github/workflows/deploy.yml` (Firebase validation): auditoria de dependências de produção com bloqueio de críticos, lint, TypeScript, testes, emuladores de Firestore/Storage e build. A conferência e a publicação das regras são manuais na `main`. Os índices têm workflow próprio.
- `.github/workflows/firebase-deploy.yml`: aviso de descontinuação; não publica o site.
- O backend conectado do Firebase App Hosting publica o site a partir da `main`. Uma execução verde de CI não comprova rollout nem publicação de regras.

Antes do merge, conferir o check **Code scanning results / CodeQL** do SHA final,
além do job **Security / CodeQL**. O job pode concluir a análise e o envio do SARIF
com sucesso enquanto o check separado reprova pelos alertas encontrados. Na revisão
do PR #100, essa diferença revelou quatro alertas que exigiram diagnóstico antes
da integração. Na auditoria de dependências, conferir o relatório bruto junto com
o resultado do gate: avisos por versão podem permanecer quando os patches locais
foram verificados. Avisos moderados não são declarados corrigidos por um job verde.

## Rodar localmente

Usar Node 24, conforme `engines.node` e o ambiente de execução do backend `nai`.
Vitest e `@vitest/coverage-v8` devem usar a mesma versão do lockfile (5.0.5
na revisão de 03/11/2026) para manter compatibilidade entre os testes locais e os workflows.

```bash
npm ci
npm run format:check   # ou npm run format para corrigir
npm run lint
npm run type-check
npm run test:coverage
npm run test:rules      # requer Java 21 no CI; projeto local demo-nai-security
npm run test:dependency-security
node scripts/security/check-audit.mjs dependency-audit.json
node --test scripts/setup-esocial-infrastructure.test.mjs scripts/recovery-kit.test.mjs
```

Conforme `SECURITY.md`, o build de produção deve ocorrer em ambiente isolado,
como o runner do CI. Nesse ambiente, `npm run build` gera o aplicativo e
`npm run ci` encadeia formato, lint, tipos, cobertura e build. Regras,
dependências, infraestrutura e recuperação são etapas adicionais dos workflows;
o comando `ci` sozinho não substitui todas elas.

## Cobertura

O Vitest usa `@vitest/coverage-v8`. Os pisos vigentes em `vitest.config.ts` são
70% de linhas, 30% de instruções e 25% de funções e ramos. A medição inclui
`src/**/*.{ts,tsx}` e exclui apenas os arquivos de teste e de declaração de tipos.

As medições anteriores e seus limites estão nos relatórios de
[18/10/2026](reviews/marco-70-2026-10-18.md) e da
[entrada de contratos](reviews/2026-10-19-contract-import.md). Cada resultado
pertence ao código e às dependências usados naquela execução; o commit final de
uma nova entrega precisa executar novamente os checks. Aprovação da suíte e
percentual de cobertura são medidas diferentes. Nenhum dos dois atesta todas as
integrações externas ou substitui homologação operacional.

## ESLint

Regras adicionadas: `no-console` (warn; permite `warn`/`error`), `no-debugger` (error), `@typescript-eslint/no-explicit-any` (warn)
e aviso para cadeias `.then()` (preferir async/await). Violações pré-existentes (`react/no-unescaped-entities`,
`react-hooks/static-components`, `react-hooks/purity`, `react-hooks/set-state-in-effect`, `jsx-a11y/alt-text`,
`no-require-imports`) foram rebaixadas para warning para permitir correção incremental.
A base do PR #99 apresentou 1.471 avisos e zero erros; a medição final da revisão
está no relatório citado acima.
`tsconfig.json` já usa `strict: true`.

### Compatibilidade das dependências de lint

A recuperação de 19/10/2026 restaurou o conjunto de dependências anterior ao
[PR #144](https://github.com/nextcon-nai-git/nai-gcp/pull/144), preservando as demais
atualizações da aplicação. A tabela registra aquele marco histórico; o
`package-lock.json` é a referência das versões instaladas na revisão atual:

| Dependência                 | Versão em 19/10/2026 |
| --------------------------- | -------------------- |
| `eslint`                    | 9.39.4               |
| `eslint-config-next`        | 16.2.3               |
| `eslint-plugin-react`       | 7.37.5               |
| `eslint-plugin-react-hooks` | 7.0.1                |

O PR #144 elevou o ESLint para 10.12.0, mas o `eslint-plugin-react` 7.37.5 declara
suporte a ESLint até `^9.7`. O
[CI da main em 19/10](https://github.com/nextcon-nai-git/nai-gcp/actions/runs/39262472633)
abortou ao carregar `react/display-name` com
`contextOrFilename.getFilename is not a function`, antes dos testes e do build.
A atualização também alterou dependências transitivas; restaurar o seu delta no
lockfile mantém o conjunto conhecido sem relaxar as regras de `eslint.config.mjs`.

O Dependabot continua propondo atualizações menores e correções do ESLint. As
atualizações de versão principal ficam suspensas até validar em conjunto o
ESLint, a configuração Next e seus plugins. Essa migração deve manter as regras
atuais e passar por instalação reproduzível, lint, tipos, testes e build antes de
retirar a restrição. A alteração do lockfile não comprova essas verificações nem
a publicação do aplicativo; seus resultados devem ser registrados no SHA final.

## Recuperação da interface

Consulte [recuperação de telas e logs](testing/error-recovery.md) para o limite de
erros das páginas autenticadas, a nova tentativa, a preservação da navegação e os
cuidados com o contexto registrado no Cloud Logging.

## Revisão de dependências no GitHub

O job `Dependency review` exige suporte à revisão e Dependency graph habilitado
no repositório. A execução do PR #26 retornou que o recurso está indisponível e
indicou verificar [Security analysis](https://github.com/nextcon-nai-git/nai-gcp/settings/security_analysis).
Uma falha de configuração não é aprovação da segurança das dependências. Na
consulta de 13/10/2026, a API do repositório informava `protected=false` para
`main`; os jobs existentes, por si só, não constituem proteção de branch.

## Publicação das regras do Firebase

O workflow `deploy.yml` aceita dois modos manuais na `main`. Nos dois, o job
`validate` deve passar para o mesmo commit.

- Com `verify_firebase_rules=true`, o job consulta as duas releases e falha se houver
  divergência ou se alguma leitura for inconclusiva. Este modo tem prioridade quando
  as duas entradas estão marcadas.
- Com `deploy_firestore=true`, o job compara antes de publicar e atualiza somente
  o serviço divergente. Uma falha de leitura impede a publicação.

Os alvos de `firebase.release-rules.json` são o banco `(default)` e o bucket
`studio-8439299034-125c7.firebasestorage.app` no projeto `studio-8439299034-125c7`.
O resumo da execução informa o commit, a release, o ruleset, a data de atualização
e os hashes SHA-256 das fontes. Um deploy parcial exige conferir os dois resultados.
Antes de repetir, consulte as releases atuais. Uma execução nova permite aplicar
apenas a diferença restante. O verificador lê metadados e fontes das regras.

### Configuração operacional proposta

Preparar o ambiente GitHub `production-firebase-rules` antes de habilitar o job.
Restringir o ambiente à branch `main` e conferir nele as proteções de aprovação
já adotadas para produção. O job eSocial continua usando seu ambiente próprio.
No projeto NAI, conferir a existência das identidades e a política efetiva antes de
solicitar qualquer criação ou concessão. O patch não executa esse provisionamento.

- A conta dedicada proposta é `nai-rules-deploy@studio-8439299034-125c7.iam.gserviceaccount.com`.
- A variável não secreta do ambiente é `GCP_RULES_WORKLOAD_IDENTITY_PROVIDER`, com o
  valor `projects/NUMERO_DO_PROJETO/locations/global/workloadIdentityPools/nai-github-rules/providers/github`.
- O pool dedicado deve conter somente o provider GitHub autorizado. Usar o issuer
  `https://token.actions.githubusercontent.com`, a audience padrão do provider e os
  mapeamentos `google.subject=assertion.sub` e `attribute.repository_id=assertion.repository_id`.
  Conferir a condição abaixo ao revisar a confiança.

```text
assertion.repository_owner_id == '276102754' &&
assertion.repository_id == '1210840335' &&
assertion.ref == 'refs/heads/main' &&
assertion.environment == 'production-firebase-rules' &&
assertion.workflow_ref == 'nextcon-nai-git/nai-gcp/.github/workflows/deploy.yml@refs/heads/main' &&
assertion.event_name == 'workflow_dispatch'
```

Na conta de serviço, o vínculo proposto é `roles/iam.workloadIdentityUser` para
`principalSet://iam.googleapis.com/projects/NUMERO_DO_PROJETO/locations/global/workloadIdentityPools/nai-github-rules/attribute.repository_id/1210840335`.
Conferir também as condições dos providers de eSocial e índices para garantir
que não aceitem este ambiente. As políticas declaradas no repositório devem ser
confrontadas com as políticas efetivamente instaladas.

Na primeira verificação, usar acesso de leitura de releases e fontes
(`firebaserules.releases.get` e `firebaserules.rulesets.get`) e conferir a quota
do projeto. Para escrita, revisar à parte as permissões de compilação e criação de
rulesets, listagem e atualização das duas releases existentes e leitura dos
metadados exigidos pela CLI. O job não configura IAM, chaves ou APIs. A primeira
ativação pelo operador deve testar a consulta antes de autorizar escrita.
