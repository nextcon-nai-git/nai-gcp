import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const repository = "nextcon-nai-git/nai-gcp";
const ref = "refs/heads/main";
const shaPattern = /^[a-f0-9]{40}$/;

class DeploymentHeadError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "DeploymentHeadError";
    this.code = code;
  }
}

/** Read-only check of the commit pinned by this workflow execution. */
export async function verifyDeploymentHead({
  env = process.env,
  fetchImpl = globalThis.fetch,
} = {}) {
  const sha = env?.GITHUB_SHA;
  if (
    env?.GITHUB_REPOSITORY !== repository ||
    env?.GITHUB_REF !== ref ||
    !["push", "workflow_dispatch"].includes(env?.GITHUB_EVENT_NAME) ||
    typeof sha !== "string" ||
    !shaPattern.test(sha)
  ) {
    throw new DeploymentHeadError(
      "invalid_context",
      "Contexto inválido: esta etapa exige uma execução de push ou workflow_dispatch na main do repositório NAI."
    );
  }
  const token = env?.GH_TOKEN;
  if (typeof token !== "string" || !token.trim()) {
    throw new DeploymentHeadError(
      "missing_token",
      "Token de leitura do GitHub indisponível para conferir o commit de main."
    );
  }

  let data;
  try {
    const response = await fetchImpl(
      `https://api.github.com/repos/${repository}/git/ref/heads/main`,
      {
        method: "GET",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "X-GitHub-Api-Version": "2022-11-28",
          "Cache-Control": "no-cache",
        },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(15000),
      }
    );
    if (response?.status !== 200) throw new Error("GitHub ref unavailable");
    data = await response.json();
  } catch {
    // Do not emit response bodies, request headers, credentials or provider errors.
    throw new DeploymentHeadError(
      "main_ref_unavailable",
      "Não foi possível confirmar o commit atual de main; esta etapa de publicação foi bloqueada."
    );
  }

  if (
    !data ||
    Array.isArray(data) ||
    data.ref !== ref ||
    data.object?.type !== "commit" ||
    typeof data.object.sha !== "string" ||
    !shaPattern.test(data.object.sha)
  ) {
    throw new DeploymentHeadError(
      "invalid_main_ref",
      "A resposta do GitHub não confirmou uma referência válida de main; esta etapa foi bloqueada."
    );
  }
  if (data.object.sha !== sha) {
    throw new DeploymentHeadError(
      "stale_deployment",
      "main mudou desde o início desta execução. Inicie uma nova execução na main atual; repetir o job antigo preserva o SHA antigo."
    );
  }
  return { repository, ref, sha };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    if (process.argv.length !== 2)
      throw new DeploymentHeadError(
        "invalid_arguments",
        "A conferência de main não aceita argumentos."
      );
    const result = await verifyDeploymentHead();
    process.stdout.write(`Commit atual de main confirmado: ${result.sha}\n`);
  } catch (error) {
    const message =
      error instanceof DeploymentHeadError
        ? error.message
        : "Não foi possível conferir main; esta etapa de publicação foi bloqueada.";
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}
