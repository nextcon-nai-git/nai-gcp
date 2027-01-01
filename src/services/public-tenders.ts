// Manual PNCP API Consultas, seção 6.4. A API de propostas não aceita pesquisa textual.
const endpoint = "https://pncp.gov.br/api/consulta/v1/contratacoes/proposta";
const modalidades = [6, 8, 12]; // Pregão eletrônico, dispensa e credenciamento.
const limitePaginas = 3;
const tamanhoPagina = 50;
const limiteEditais = 15;
const sst =
  /\b(?:sst|pcmso|pgr|ltcat|seguranca (?:do|no) trabalho|medicina do trabalho|saude (?:do trabalhador|ocupacional)|exames? ocupacion(?:al|ais)|servicos? de saude e seguranca)\b/;

function texto(valor: unknown) {
  return typeof valor === "string" ? valor.trim() : "";
}

function lerEdital(valor: unknown) {
  if (!valor || typeof valor !== "object") return;
  const item = valor as Record<string, unknown>;
  const objetoCompra = texto(item.objetoCompra);
  const descricao = [objetoCompra, texto(item.informacaoComplementar)]
    .join(" ")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ");
  if (!sst.test(descricao)) return;
  const numeroContratacao = texto(item.numeroControlePNCP) || texto(item.numeroContratacao);
  if (!numeroContratacao) return;
  const orgao = item.orgaoEntidade as Record<string, unknown> | undefined;
  const controle = numeroContratacao.match(/^(\d{14})-1-(\d{1,9})\/(\d{4})$/);
  const link = texto(item.linkSistemaOrigem);
  return {
    numeroContratacao,
    orgaoEntidade: { razaoSocial: texto(orgao?.razaoSocial) || texto(orgao?.razaosocial) },
    objetoCompra: objetoCompra || texto(item.informacaoComplementar),
    dataPublicacaoPncp: texto(item.dataPublicacaoPncp),
    dataEncerramento:
      texto(item.dataEncerramentoProposta) || texto(item.dataEncerramentoPropostaPncp) || undefined,
    valorTotalEstimado:
      typeof item.valorTotalEstimado === "number" ? item.valorTotalEstimado : undefined,
    linkSistemaOrigem: controle
      ? `https://pncp.gov.br/app/editais/${controle[1]}/${controle[3]}/${Number(controle[2])}`
      : /^https:\/\//i.test(link)
        ? link
        : undefined,
  };
}

async function consultarModalidade(modalidade: number, dataFinal: string, signal: AbortSignal) {
  const editais = new Map<string, NonNullable<ReturnType<typeof lerEdital>>>();
  let consultados = 0;
  let paginas = 0;
  let incompleta = false;
  try {
    for (let pagina = 1; pagina <= limitePaginas; pagina++) {
      const params = new URLSearchParams({
        codigoModalidadeContratacao: String(modalidade),
        dataFinal,
        pagina: String(pagina),
        tamanhoPagina: String(tamanhoPagina),
      });
      const response = await fetch(`${endpoint}?${params}`, {
        headers: { Accept: "application/json" },
        signal,
        redirect: "error",
        next: { revalidate: 3600 },
      });
      if (!response.ok)
        return { editais, consultados, paginas, incompleta: true, falha: response.status };
      if (response.status === 204) {
        paginas++;
        break;
      }
      const dados = await response.json();
      if (!Array.isArray(dados?.data)) throw new Error("Formato inválido");
      paginas++;
      consultados += dados.data.length;
      for (const raw of dados.data) {
        const item = lerEdital(raw);
        if (item) editais.set(item.numeroContratacao, item);
      }
      const continua = Number.isInteger(dados.totalPaginas)
        ? pagina < dados.totalPaginas
        : dados.data.length === tamanhoPagina;
      if (!continua || !dados.data.length) break;
      if (pagina === limitePaginas || editais.size >= limiteEditais) {
        incompleta = true;
        break;
      }
    }
  } catch {
    return { editais, consultados, paginas, incompleta: true, falha: 0 };
  }
  return { editais, consultados, paginas, incompleta };
}

// Compras.gov.br, manual da API, §§ 10.1 e 10.5. A segunda fonte
// filtra por publicação e usa uma tabela de modalidades diferente do PNCP.
const compras =
  "https://dadosabertos.compras.gov.br/modulo-contratacoes/1_consultarContratacoes_PNCP_14133";
const diaBrasil = (ms: number) =>
  new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(ms);

async function publicacoesRecentes() {
  const agora = Date.now();
  const signal = AbortSignal.timeout(9500);
  const resultados = await Promise.all(
    [5, 6, 12].map(async (modalidade) => {
      const params = new URLSearchParams({
        pagina: "1",
        tamanhoPagina: "300",
        codigoModalidade: String(modalidade),
        dataPublicacaoPncpInicial: diaBrasil(agora - 6 * 86400000),
        dataPublicacaoPncpFinal: diaBrasil(agora),
      });
      try {
        const res = await fetch(compras + "?" + params, {
          headers: { Accept: "application/json" },
          signal,
          redirect: "error",
          next: { revalidate: 1800 },
        });
        if (!res.ok || res.status === 204) return null;
        const body = await res.json();
        if (!Array.isArray(body?.resultado) || body.resultado.length > 300) return null;
        const itens: NonNullable<ReturnType<typeof lerEdital>>[] = [];
        for (const item of body.resultado) {
          if (
            !item ||
            typeof item !== "object" ||
            !/^\d{14}-1-\d{1,9}\/\d{4}$/.test(texto(item.numeroControlePNCP))
          )
            continue;
          if (
            ![0, false].includes(item.contratacaoExcluida) ||
            [true, 1].includes(item.existeResultado)
          )
            continue;
          const situacao = texto(item.situacaoCompraNomePncp);
          if (/cancel|revog|anulad|suspens|encerr|desert|fracass/i.test(situacao)) continue;
          const fim = texto(item.dataEncerramentoPropostaPncp);
          const data = fim.replace(" ", "T");
          if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(data)) continue;
          const prazo = Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/.test(data) ? data : data + "-03:00");
          if (!Number.isFinite(prazo) || prazo <= agora) continue;
          const aviso = lerEdital({
            ...item,
            orgaoEntidade: { razaoSocial: item.orgaoEntidadeRazaoSocial },
          });
          if (aviso) itens.push(aviso);
        }
        return { itens, consultados: body.resultado.length as number };
      } catch {
        return null;
      }
    })
  );
  const consultados = resultados.reduce((n, r) => n + (r?.consultados ?? 0), 0);
  if (!consultados) return null;
  const unicos = new Map(
    resultados.flatMap((r) => r?.itens ?? []).map((x) => [x.numeroContratacao, x])
  );
  return {
    sucesso: true as const,
    fonte: "compras-gov",
    parcial: true,
    indisponivel: true,
    consultados,
    total: unicos.size,
    oportunidades: Array.from(unicos.values())
      .sort((a, b) => b.dataPublicacaoPncp.localeCompare(a.dataPublicacaoPncp))
      .slice(0, limiteEditais),
  };
}

export async function publicTenders() {
  const dataFinal = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .format(new Date(Date.now() + 30 * 86400000))
    .replaceAll("-", "");
  // O navegador encerra a consulta após 25 s. Um prazo compartilhado protege todas as páginas.
  const signal = AbortSignal.timeout(11500);
  const grupos = await Promise.all(
    modalidades.map((m) => consultarModalidade(m, dataFinal, signal))
  );
  if (!grupos.some((g) => g.paginas)) {
    const recente = await publicacoesRecentes();
    if (recente) return recente;
    const status = grupos.find((g) => g.falha)?.falha;
    return {
      sucesso: false as const,
      erro: status
        ? `O PNCP retornou status ${status} e a consulta complementar ficou indisponível. Use as buscas diretas abaixo.`
        : "Não houve resposta válida do PNCP nem do Compras.gov.br. Use as buscas diretas abaixo ou tente novamente.",
    };
  }
  const editais = new Map(grupos.flatMap((g) => Array.from(g.editais.entries())));
  const oportunidades = Array.from(editais.values())
    .sort((a, b) => b.dataPublicacaoPncp.localeCompare(a.dataPublicacaoPncp))
    .slice(0, limiteEditais);
  return {
    fonte: "pncp",
    sucesso: true as const,
    total: editais.size,
    oportunidades,
    consultados: grupos.reduce((sum, g) => sum + g.consultados, 0),
    parcial: grupos.some((g) => g.incompleta) || editais.size > limiteEditais,
    indisponivel: grupos.some((g) => g.falha !== undefined),
  };
}
