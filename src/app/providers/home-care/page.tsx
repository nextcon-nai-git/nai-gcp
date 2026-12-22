"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Download, Search, Printer, ChartColumn, BookOpen } from "lucide-react";
import { useUser } from "@/firebase";
import { useSgi } from "@/contexts/sgi-context";
import { getActionIdToken } from "@/lib/auth/action-token";
import { isProviderStaff } from "@/lib/auth/provider-staff";
import { normalizeNavigationSearch } from "@/lib/navigation";
import { ProviderAccessState } from "@/components/providers/provider-access-state";
import { HomeCareIndicators } from "@/components/providers/home-care-indicators";

type Topic = {
  section: string;
  title: string;
  page: number;
  blocks: (string | string[][])[];
  sources: { label: string; url: string }[];
};

const files = [
  ["pdf", "Guia completo · PDF", "NXC_Home_Care_RDC917.pdf"],
  ["editaveis", "Modelos editáveis · ZIP", "NXC_Home_Care_Editaveis.zip"],
  ["indicadores", "Planilha semestral · Excel", "NXC_Indicadores_RDC917.xlsx"],
] as const;

const requiredFiles = ["guia.json", ...files.map(([, , name]) => name)];

async function material(uid: string, key: string | FormData, signal: AbortSignal) {
  const token = await getActionIdToken(uid);
  const endpoint = "/api/providers/home-care";
  const response = await fetch(typeof key === "string" ? endpoint + "?file=" + key : endpoint, {
    ...(typeof key === "string" ? {} : { method: "POST", body: key }),
    headers: { Authorization: "Bearer " + token },
    cache: "no-store",
    signal,
  });
  if (key === "guia" && response.status === 404) return response;
  if (!response.ok) throw new Error("Material indisponível");
  return response;
}

export default function HomeCarePage() {
  const { user, role, companyId, tenantId, isUserLoading, userError } = useUser();
  const { activeClientId } = useSgi();
  if (
    isUserLoading ||
    userError ||
    !user ||
    !isProviderStaff(role, tenantId, companyId) ||
    activeClientId === "unauthorized"
  ) {
    return <ProviderAccessState loading={isUserLoading} error={userError} authorized={false} />;
  }
  return (
    <Workspace
      key={JSON.stringify([user.uid, role, companyId, tenantId, activeClientId])}
      uid={user.uid}
      isAdmin={role === "ADMIN" || role === "SUPER_ADMIN"}
    />
  );
}

function Workspace({ uid, isAdmin }: { uid: string; isAdmin: boolean }) {
  const [topics, setTopics] = useState<Topic[]>();
  const [failed, setFailed] = useState<"unavailable" | "missing" | "initialize">();
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState("");
  const [downloadError, setDownloadError] = useState(false);
  const [importError, setImportError] = useState("");
  const [showRates, setShowRates] = useState(false);
  const transfer = useRef<AbortController | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const session = new AbortController();
    void (async () => {
      try {
        const response = await material(uid, "guia", session.signal);
        const data = await response.json();
        if (session.signal.aborted) return;
        if (response.status === 404) {
          setFailed(isAdmin && data?.canInitialize === true ? "initialize" : "missing");
          return;
        }
        if (!Array.isArray(data) || !data.length) throw new Error("Guia inválido");
        setTopics(data);
      } catch {
        if (!session.signal.aborted) setFailed("unavailable");
      }
    })();
    return () => {
      session.abort();
      transfer.current?.abort();
    };
  }, [uid, isAdmin, attempt]);

  function reload() {
    setImportError("");
    setFailed(undefined);
    setAttempt((previous) => previous + 1);
  }

  async function initialize(input: HTMLInputElement) {
    const selected = Array.from(input.files ?? []);
    input.value = "";
    if (!selected.length || transfer.current) return;
    const isPackage =
      selected.length === 1 &&
      /\.zip$/i.test(selected[0].name) &&
      !requiredFiles.includes(selected[0].name);
    if (
      !isPackage &&
      (selected.length !== requiredFiles.length ||
        !requiredFiles.every((name) => selected.some((file) => file.name === name)))
    ) {
      setImportError("Selecione os quatro arquivos indicados ou apenas o ZIP original do pacote.");
      return;
    }
    const form = new FormData();
    for (const file of selected) form.append("files", file);
    const request = new AbortController();
    transfer.current = request;
    setPending("import");
    setImportError("");
    try {
      await material(uid, form, request.signal);
      if (!request.signal.aborted) reload();
    } catch {
      if (!request.signal.aborted)
        setImportError("Falha na importação. Confira a versão dos arquivos e tente novamente.");
    } finally {
      transfer.current = null;
      if (!request.signal.aborted) setPending("");
    }
  }

  async function save(key: string, filename: string) {
    if (transfer.current) return;
    const request = new AbortController();
    transfer.current = request;
    setPending(key);
    setDownloadError(false);
    try {
      const response = await material(uid, key, request.signal);
      const blob = await response.blob();
      if (request.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch {
      if (!request.signal.aborted) setDownloadError(true);
    } finally {
      transfer.current = null;
      if (!request.signal.aborted) setPending("");
    }
  }

  return (
    <div className="mx-auto max-w-7xl space-y-5 pb-12 text-left text-white print:pb-0 print:text-black">
      <header className="space-y-4 print:hidden">
        <Link
          href="/providers"
          className="inline-flex items-center gap-2 text-sm text-cyan-200 hover:underline"
        >
          <ArrowLeft size={16} /> Prestadores
        </Link>
        <div className="space-y-2">
          <p className="text-xs font-bold uppercase tracking-widest text-cyan-300">
            Atenção domiciliar · RDC 917/2024
          </p>
          <h1 className="font-headline text-2xl sm:text-3xl">Home Care</h1>
          <p className="text-sm text-slate-300">
            Minutas para validação técnica. A abertura do serviço depende das autorizações
            aplicáveis a cada modalidade.
          </p>
        </div>
        {topics && (
          <div className="flex flex-wrap gap-2">
            {files.map(([key, label, filename]) => (
              <button
                key={key}
                type="button"
                aria-label={label}
                disabled={!!pending}
                onClick={() => save(key, filename)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-500 bg-slate-900 px-2.5 py-2.5 text-xs font-medium sm:text-sm hover:border-cyan-200 disabled:opacity-60"
              >
                <Download size={16} aria-hidden />
                {pending === key ? (
                  "Baixando…"
                ) : (
                  <>
                    <span className="hidden sm:inline">{label}</span>
                    <span aria-hidden className="sm:hidden">
                      {label.split(" · ")[1]}
                    </span>
                  </>
                )}
              </button>
            ))}
          </div>
        )}
        {downloadError && (
          <p role="alert" className="text-amber-200">
            Falha ao baixar o arquivo. Confira a conexão e tente novamente.
          </p>
        )}
      </header>
      {failed ? (
        <section className="space-y-4 rounded-xl border border-slate-600 bg-slate-900 p-5 text-sm print:hidden">
          <p role="status">
            {failed === "unavailable"
              ? "Não foi possível abrir o guia."
              : "O guia aguarda importação pela administração."}{" "}
            <button type="button" className="underline" disabled={!!pending} onClick={reload}>
              Tentar novamente
            </button>
          </p>
          {failed === "initialize" && (
            <>
              <p>
                Selecione <strong className="break-all">NAI_Importacao_Privada_RDC917.zip</strong>{" "}
                sem extrair o conteúdo.
              </p>
              <details>
                <summary className="cursor-pointer text-cyan-200">
                  Já extraiu o pacote? Selecione estes quatro arquivos juntos
                </summary>
                <ul className="mt-2 list-inside list-disc break-all text-slate-300">
                  {requiredFiles.map((name) => (
                    <li key={name}>{name}</li>
                  ))}
                </ul>
              </details>
              <input
                ref={picker}
                type="file"
                hidden
                multiple
                accept=".json,.pdf,.zip,.xlsx"
                disabled={!!pending}
                onChange={(event) => void initialize(event.currentTarget)}
              />
              <button
                type="button"
                className="rounded-lg bg-cyan-100 px-4 py-2 font-semibold text-slate-950 disabled:opacity-60"
                disabled={!!pending}
                onClick={() => picker.current?.click()}
              >
                {pending ? "Importando…" : "Importar pacote privado"}
              </button>
              {importError && (
                <p role="alert" className="text-amber-200">
                  {importError}
                </p>
              )}
            </>
          )}
        </section>
      ) : !topics ? (
        <p role="status">Carregando guia…</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-2 border-b border-slate-600 text-sm print:hidden">
            {["Documentos", "Indicadores"].map((label, index) => (
              <button
                key={label}
                type="button"
                aria-pressed={showRates === !!index}
                onClick={() => setShowRates(!!index)}
                className="inline-flex items-center gap-2 border-b-2 border-transparent px-2 pb-3 font-semibold text-slate-300 aria-pressed:border-cyan-300 aria-pressed:text-cyan-200"
              >
                {index ? <ChartColumn size={17} /> : <BookOpen size={17} />}
                {label}
              </button>
            ))}
          </div>
          <div hidden={showRates}>
            <Guide topics={topics} />
          </div>
          <div hidden={!showRates}>
            <HomeCareIndicators />
          </div>
        </>
      )}
    </div>
  );
}

function Guide({ topics }: { topics: Topic[] }) {
  const [section, setSection] = useState(topics[0].section);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<number>();
  const terms = normalizeNavigationSearch(query).split(/\s+/).filter(Boolean);
  const results = topics.filter((t) => {
    if (!terms.length) return t.section === section;
    const text = normalizeNavigationSearch([t.section, t.title, ...t.blocks.flat(2)].join(" "));
    return terms.every((term) => text.includes(term));
  });
  if (terms.length) {
    // A document name or form code should win over a passing reference in another topic.
    const titleMatch = (t: Topic) =>
      terms.every((term) => normalizeNavigationSearch(t.title).includes(term));
    results.sort((a, b) => Number(titleMatch(b)) - Number(titleMatch(a)));
  }
  const current = results.find((t) => t.page === selected) ?? results[0];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 print:hidden">
        <div className="grid grid-cols-2 flex-1 gap-1.5 sm:flex sm:flex-wrap">
          {[...new Set(topics.map((t) => t.section))].map((name) => (
            <button
              key={name}
              type="button"
              aria-pressed={!terms.length && section === name}
              onClick={() => {
                setQuery("");
                setSection(name);
                setSelected(undefined);
              }}
              className="rounded-lg px-3 py-2 text-sm text-slate-200 hover:bg-slate-700 aria-pressed:bg-cyan-100 aria-pressed:font-semibold aria-pressed:text-slate-950"
            >
              {name}
            </button>
          ))}
        </div>
        <label className="flex w-full items-center gap-2 rounded-lg border border-slate-500 bg-slate-950 px-3 focus-within:border-cyan-300 sm:w-72">
          <Search className="shrink-0 text-slate-400" size={17} />
          <input
            aria-label="Buscar em todos os documentos"
            type="search"
            placeholder="Buscar em todas as seções"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelected(undefined);
            }}
            className="min-w-0 flex-1 bg-transparent py-2 text-sm outline-none"
          />
        </label>
      </div>
      {!current ? (
        <p role="status">
          Nenhum documento encontrado.{" "}
          <button type="button" className="underline" onClick={() => setQuery("")}>
            Limpar busca
          </button>
        </p>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[17rem_minmax(0,1fr)] print:block">
          <nav aria-label="Índice do guia" className="min-w-0 space-y-2 print:hidden">
            <p role="status" className="text-xs font-medium text-slate-300">
              {results.length} {results.length === 1 ? "documento" : "documentos"}{" "}
              {terms.length > 0 && "em todas as seções"}
            </p>
            <select
              aria-label="Selecionar documento"
              className="block w-full rounded-lg border border-slate-500 bg-slate-900 p-3 text-sm lg:hidden"
              value={current.page}
              onChange={(e) => setSelected(Number(e.target.value))}
            >
              {results.map((t) => (
                <option key={t.page} value={t.page}>
                  {t.title}
                </option>
              ))}
            </select>
            <div className="hidden max-h-[65vh] space-y-1 overflow-y-auto pr-1 lg:block">
              {results.map((t) => (
                <button
                  key={t.page}
                  type="button"
                  aria-current={current === t ? "page" : undefined}
                  onClick={() => setSelected(t.page)}
                  className="flex w-full items-start gap-2 rounded-lg p-3 text-left text-sm hover:bg-slate-800 aria-[current=page]:bg-slate-700 aria-[current=page]:text-cyan-100"
                >
                  <span className="min-w-5 text-xs leading-5 text-cyan-300">
                    {String(t.page).padStart(2, "0")}
                  </span>
                  {t.title}
                </button>
              ))}
            </div>
          </nav>
          <Document topic={current} />
        </div>
      )}
    </div>
  );
}

function Document({ topic }: { topic: Topic }) {
  return (
    <article className="min-w-0 space-y-4 rounded-2xl bg-white p-4 text-sm leading-relaxed text-slate-800 [overflow-wrap:anywhere] sm:p-7 print:p-0 print:text-xs print:leading-normal print:space-y-1.5">
      <header className="space-y-2 border-b border-slate-200 pb-4 print:pb-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-teal-800">
          <span>
            {topic.section} · RDC 917 · PDF pág. {topic.page}
          </span>
          <button
            type="button"
            className="flex items-center gap-2 rounded-md border border-teal-200 px-3 py-2 hover:bg-teal-50 print:hidden"
            onClick={() => window.print()}
          >
            <Printer size={15} /> Imprimir
          </button>
        </div>
        <h2 className="text-xl font-bold leading-tight text-slate-950 sm:text-2xl">
          {topic.title}
        </h2>
        <p className="text-xs text-slate-500">Minuta para validação · Versão 0.1 · 21/12/2026</p>
      </header>
      {topic.blocks.map((block, i) => {
        if (typeof block === "string")
          return block.startsWith("## ") ? (
            <h3 key={i} className="pt-1 text-base font-bold text-slate-950">
              {block.slice(3)}
            </h3>
          ) : (
            <p key={i}>
              {block.split("**").map((part, j) => (j % 2 ? <strong key={j}>{part}</strong> : part))}
            </p>
          );
        const [head, ...rows] = block;
        return (
          <div
            key={i}
            className="overflow-x-auto rounded-lg border border-slate-200 print:overflow-visible"
          >
            <table
              className={
                "w-full text-left text-sm print:min-w-0 print:table-auto print:text-xs print:leading-tight " +
                (head.length > 2 ? "min-w-[28rem]" : "")
              }
            >
              <thead className="bg-teal-900 text-white">
                <tr>
                  {head.map((col, j) => (
                    <th key={j} scope="col" className="p-3 print:p-1">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, r) => (
                  <tr
                    key={r}
                    className="break-inside-avoid border-t border-slate-200 even:bg-slate-50"
                  >
                    {row.map((cell, c) => (
                      <td
                        key={c}
                        className="h-10 whitespace-pre-line p-3 align-top first:font-semibold print:h-7 print:p-1"
                      >
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })}
      {!!topic.sources.length && (
        <footer className="flex flex-wrap gap-3 border-t border-slate-200 pt-4 text-xs print:pt-1">
          {topic.sources.map(({ url, label }) => (
            <a
              key={url}
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="text-teal-800 underline"
            >
              {label}
            </a>
          ))}
        </footer>
      )}
    </article>
  );
}
