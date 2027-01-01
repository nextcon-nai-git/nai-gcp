"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  ChevronDown,
  CircleStop,
  Layers,
  Loader2,
  Play,
  Volume2,
} from "lucide-react";
import { operationsAgents, type AgentReport, type OperationsAgent } from "@/lib/operations-agents";
import { pgrRequestHeaders } from "@/lib/pgr-request-headers";

type User = { getIdToken: () => Promise<string> };
type Entry = { id: string; report?: AgentReport; error?: string; individual?: boolean };
const automatic = operationsAgents.filter((agent) => agent.auto);
const priorityGroups = [...new Set(operationsAgents.map((agent) => agent.priority))].map(
  (priority) => operationsAgents.filter((agent) => agent.priority === priority)
);
const primary =
  "inline-flex items-center justify-center gap-2 rounded-[10px] bg-cyan-300 px-4 py-2.5 font-semibold text-[#082f49] hover:bg-cyan-200 disabled:opacity-50";
const secondary =
  "inline-flex items-center justify-center gap-2 rounded-[10px] border border-slate-600 px-3 py-2 text-slate-100 hover:bg-slate-800 disabled:opacity-50";

export function OperationsPanel({ user }: { user: User }) {
  const [open, setOpen] = useState(false);
  return (
    <section
      className="min-w-0 rounded-2xl border border-slate-700 bg-slate-900 text-sm text-slate-100 wrap-anywhere"
      aria-label="Operação com agentes"
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls="agents-operations"
        className="flex w-full items-center gap-3 rounded-2xl p-4 text-left hover:bg-slate-800 md:p-5"
        onClick={() => setOpen(!open)}
      >
        <Layers className="shrink-0 text-cyan-300" aria-hidden />
        <span className="flex-1">
          <span className="block text-lg font-semibold text-white">
            {operationsAgents.length} agentes de gestão
          </span>
          <span className="text-slate-300">
            Visão corporativa · {priorityGroups.length} prioridades ·{" "}
            {open ? "Fechar painel" : "Abrir e consultar a rodada do dia"}
          </span>
        </span>
        <ChevronDown aria-hidden className={open ? "rotate-180" : ""} />
      </button>
      <div id="agents-operations" hidden={!open}>
        {open && <Workspace user={user} />}
      </div>
    </section>
  );
}

function Workspace({ user }: { user: User }) {
  const [agent, setAgent] = useState<OperationsAgent>(operationsAgents[0]);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [progress, setProgress] = useState("");
  const [running, setRunning] = useState("");
  const request = useRef<AbortController | null>(null);
  const initialized = useRef(false);

  const run = useCallback(
    async (
      batch: OperationsAgent[],
      mode: "daily" | "round" | "individual",
      context?: string,
      images?: string[]
    ) => {
      if (request.current || !batch.length) return;
      const controller = new AbortController();
      request.current = controller;
      const { signal } = controller;
      let count = 0;
      let failures = 0;
      let partial = 0;
      let pending = 0;
      setEntries((old) => old.filter((item) => !batch.some(({ id }) => item.id === id)));
      for (const { id, name } of batch) {
        if (signal.aborted) return;
        setRunning(id);
        setProgress(`${count + 1} de ${batch.length} · ${name}`);
        let entry: Entry;
        try {
          const headers = await pgrRequestHeaders(user, true);
          if (signal.aborted) return;
          const result = await fetch("/api/ai-agents/operations", {
            method: "POST",
            headers,
            signal,
            cache: "no-store",
            body: JSON.stringify(
              mode === "daily"
                ? { id, daily: true }
                : mode === "round"
                  ? { id, round: true }
                  : { id, context, images, mediaAuthorized: images?.length ? true : undefined }
            ),
          });
          if (signal.aborted) return;
          if (result.status === 401 || result.status === 403) {
            setEntries([]);
            setProgress("Acesso negado. Confira sua sessão e suas permissões.");
            break;
          }
          if (result.status === 429) {
            setProgress("Limite de consultas atingido. Aguarde antes de tentar novamente.");
            break;
          }
          const data = await result.json();
          if (signal.aborted) return;
          if (result.ok && data?.report?.id === id) {
            entry = { id, report: data.report };
          } else {
            entry = {
              id,
              error:
                typeof data?.error === "string"
                  ? data.error
                  : "Resposta inválida. Tente novamente.",
            };
          }
        } catch {
          if (signal.aborted) return;
          entry = {
            id,
            error: "Não foi possível concluir a consulta. Confira a conexão e tente novamente.",
          };
        }
        setEntries((old) => [{ ...entry, individual: mode === "individual" }, ...old]);
        count++;
        if (entry.error) failures++;
        if (entry.report?.status === "parcial") partial++;
        if (entry.report?.status === "pendente") pending++;
        setProgress(
          batch.length > 1
            ? `Consultas encerradas · ${count - failures - partial - pending} completas · ${partial} parciais · ${pending} pendentes · ${failures} falhas`
            : entry.error
              ? "Falha na consulta individual"
              : "Consulta individual encerrada"
        );
      }
      if (!signal.aborted) {
        request.current = null;
        setRunning("");
      }
    },
    [user]
  );

  // Defer until the client mount is stable. StrictMode's first setup is discarded.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (initialized.current) return;
      initialized.current = true;
      void run(automatic, "daily");
    }, 0);
    return () => window.clearTimeout(timer);
  }, [run]);
  useEffect(() => () => request.current?.abort(), []);

  function stop() {
    request.current?.abort();
    request.current = null;
    setRunning("");
    setProgress("Fila interrompida. A consulta enviada pode terminar no servidor.");
  }

  const active = entries.find(({ id }) => id === agent.id);
  function stage(item: OperationsAgent) {
    if (item.id === running) return "Consultando";
    const entry = entries.find(({ id }) => item.id === id);
    return (
      entry?.report?.status ||
      (entry?.error ? "Falha" : item.auto ? "Sem relatório" : "Requer dados")
    );
  }
  return (
    <div className="border-t border-slate-700">
      <div className="flex flex-wrap items-center gap-4 p-4 md:px-5">
        <div className="min-w-52 flex-1 text-sm text-slate-300">
          <p>
            A primeira abertura do dia consulta os dados disponíveis. Você pode interromper a
            rodada.
          </p>
          <p className="mt-1 text-xs">
            O servidor mantém os relatórios agregados até a próxima rodada. Consultas individuais
            ficam fora dela e não usam cache.
          </p>
        </div>
        {running ? (
          <button type="button" className={secondary} onClick={stop}>
            <CircleStop size={16} /> Interromper
          </button>
        ) : (
          <button
            type="button"
            className={primary}
            onClick={() => void run(automatic, "round")}
            disabled={!automatic.length}
          >
            <Play size={15} /> Executar rodada ({automatic.length})
          </button>
        )}
      </div>
      <p
        className="flex items-center gap-2 bg-slate-950/70 px-5 py-2 text-xs text-cyan-200 empty:hidden"
        role="status"
      >
        {running && <Loader2 className="animate-spin" size={14} />}
        {progress}
      </p>
      <div className="grid grid-cols-1 border-t border-slate-700 lg:grid-cols-[19rem_minmax(0,1fr)]">
        <div className="min-w-0 lg:border-r lg:border-slate-700">
          <label className="block min-w-0 px-4 pt-4 text-xs text-slate-300 lg:hidden">
            Escolha um agente
            <select
              className="mt-2 w-full min-w-0 rounded-[10px] border border-slate-600 bg-slate-950 p-3 text-sm text-white focus:outline-2 focus:outline-cyan-300"
              value={agent.id}
              onChange={(event) =>
                setAgent(operationsAgents.find(({ id }) => id === event.target.value) || agent)
              }
            >
              {priorityGroups.map((group) => (
                <optgroup
                  key={group[0].priority}
                  label={`${group[0].priority} · ${group[0].group}`}
                >
                  {group.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} · {stage(item)}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          <div className="hidden max-h-[32rem] overflow-y-auto p-3 lg:block">
            {priorityGroups.map((group) => (
              <div key={group[0].priority}>
                <h3 className="px-2 pb-1 pt-3 text-xs font-semibold text-slate-400">
                  {group[0].priority} · {group[0].group}
                </h3>
                {group.map((item) => (
                  <button
                    type="button"
                    aria-pressed={agent.id === item.id}
                    key={item.id}
                    onClick={() => setAgent(item)}
                    className="flex w-full items-center justify-between gap-2 rounded-[8px] p-2 text-left text-slate-200 hover:bg-slate-800 aria-pressed:bg-cyan-950 aria-pressed:text-cyan-200"
                  >
                    {item.name}
                    <span className="shrink-0 text-xs capitalize">{stage(item)}</span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>
        <div className="min-w-0 space-y-5 p-4 md:p-5">
          <AgentForm
            key={agent.id}
            agent={agent}
            disabled={!!running}
            submit={(context, images) => void run([agent], "individual", context, images)}
          />
          {active?.error && (
            <p role="alert" className="text-amber-200">
              {active.error}
            </p>
          )}
          {active?.report && (
            <Result
              key={active.report.traceId}
              report={active.report}
              individual={active.individual}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function AgentForm({
  agent,
  disabled,
  submit,
}: {
  agent: OperationsAgent;
  disabled: boolean;
  submit: (context?: string, images?: string[]) => void;
}) {
  const [context, setContext] = useState("");
  const [images, setImages] = useState<string[]>([]);
  const [authorized, setAuthorized] = useState(false);
  const [message, setMessage] = useState("");
  const [reading, setReading] = useState(false);
  const canRun =
    !disabled &&
    !reading &&
    (agent.auto || !!context.trim() || !!images.length) &&
    (!images.length || authorized);
  async function choose(file?: File) {
    if (reading) return;
    setImages([]);
    setAuthorized(false);
    setMessage("");
    if (!file) return;
    setReading(true);
    try {
      setImages(await preview(file));
    } catch {
      setMessage(
        "Falha na leitura. Use uma foto JPG, PNG ou WebP ou um vídeo compatível de até 50 MB."
      );
    } finally {
      setReading(false);
    }
  }
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (canRun) submit(context.trim() || undefined, images.length ? images : undefined);
      }}
    >
      <div>
        <span className="text-xs font-semibold text-cyan-200">
          Prioridade {agent.priority} · {agent.group}
        </span>
        <h2 className="my-1 text-xl font-semibold text-white">{agent.name}</h2>
        <p className="text-slate-300">{agent.mission}</p>
      </div>
      <label className="block font-medium">
        Contexto da análise {agent.auto && "(opcional)"}
        <span className="my-1 block text-xs text-amber-200">
          Não envie dados pessoais, clínicos ou confidenciais. Confira as conclusões antes de agir.
        </span>
        <textarea
          className="mt-1 w-full rounded-[10px] border border-slate-700 bg-slate-950 p-3 text-sm font-normal text-white placeholder:text-slate-400 focus:outline-2 focus:outline-cyan-300"
          value={context}
          onChange={(event) => setContext(event.target.value)}
          maxLength={8000}
          rows={4}
          placeholder={agent.hint}
        />
      </label>
      {agent.visual && (
        <div className="space-y-3 rounded-[10px] border border-slate-700 p-3 text-xs">
          <label className="block">
            Foto ou vídeo anonimizado · até 50 MB
            <input
              type="file"
              accept="image/jpeg,image/webp,image/png,video/mp4,video/webm,video/quicktime"
              disabled={reading}
              onChange={(event) => {
                void choose(event.target.files?.[0]);
                event.target.value = "";
              }}
              className="mt-2 block w-full file:mr-2 file:rounded-[8px] file:bg-slate-700 file:px-3 file:py-2 file:text-white"
            />
          </label>
          <p className="text-slate-300">
            A rodada faz triagem documental. Na consulta individual, só as imagens da prévia seguem
            para análise visual. Vídeos de 1 segundo ou mais geram quadros em 10%, 50% e 90% da
            duração. Vídeos mais curtos geram um quadro central. O áudio fica de fora.
          </p>
          {reading && <p role="status">Preparando prévia neste dispositivo…</p>}
          {message && (
            <p role="alert" className="text-amber-200">
              {message}
            </p>
          )}
          {!!images.length && (
            <>
              <div className="grid gap-2 sm:grid-cols-3">
                {images.map((image, index) => (
                  <Image
                    unoptimized
                    key={index}
                    src={image}
                    alt={`Prévia ${index + 1}`}
                    width={320}
                    height={180}
                    className="h-auto w-full rounded-[8px]"
                  />
                ))}
              </div>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={authorized}
                  onChange={(event) => setAuthorized(event.target.checked)}
                />
                Revisei a prévia anonimizada e autorizo o envio destas imagens para análise por IA.
              </label>
              <button type="button" className={secondary} onClick={() => void choose()}>
                Remover mídia
              </button>
            </>
          )}
        </div>
      )}
      {agent.id === "telefonista" && (
        <p className="text-xs text-amber-200">
          A telefonista prepara o roteiro. Não há discagem automática.
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="submit" disabled={!canRun} className={primary}>
          Consultar agente
        </button>
        <Link
          href={agent.href}
          className="inline-flex items-center gap-1 text-cyan-200 hover:underline"
        >
          Abrir módulo <ArrowUpRight size={16} />
        </Link>
      </div>
    </form>
  );
}

function Result({ report, individual }: { report: AgentReport; individual?: boolean }) {
  return (
    <article
      className="space-y-4 rounded-xl border border-slate-700 bg-slate-950/80 p-4 leading-relaxed wrap-anywhere"
      aria-label="Último relatório"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className={report.status === "analisado" ? "text-emerald-300" : "text-amber-200"}>
          {
            { analisado: "Analisado", parcial: "Análise parcial", pendente: "Pendente" }[
              report.status
            ]
          }
        </strong>
        <time dateTime={report.at} className="text-xs text-slate-400">
          {new Date(report.at).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })} ·
          Brasília
        </time>
      </div>
      <p className="text-xs font-semibold uppercase tracking-wide text-cyan-200">
        {individual ? "Consulta individual" : "Rodada de gestão"}
      </p>
      <p className="whitespace-pre-wrap text-slate-100">{report.summary}</p>
      {report.id === "telefonista" && report.status !== "pendente" && (
        <ReadScript text={report.summary} />
      )}
      {[
        ["Evidências", report.facts],
        ["Pendências", report.gaps],
        ["Próximas ações", report.actions],
      ].map(
        ([heading, items]) =>
          Array.isArray(items) &&
          !!items.length && (
            <div key={String(heading)}>
              <h3 className="mb-1 font-semibold text-white">{heading}</h3>
              <ul className="list-disc space-y-1 pl-4 text-slate-300">
                {items.map((item, index) => (
                  <li key={index}>{item}</li>
                ))}
              </ul>
            </div>
          )
      )}
      <div className="space-y-1 border-t border-slate-800 pt-3 text-xs text-slate-300">
        <p>Revisão necessária · {report.reviewer}</p>
        <p>Fonte · {report.source}</p>
        <p>
          {report.model} · Registro {report.traceId}
        </p>
        {/^\/(?!\/)[a-z0-9/-]*(?:\?[a-z0-9_=+-]+(?:&[a-z0-9_=+-]+)*)?$/i.test(report.href) && (
          <Link
            className="inline-flex items-center gap-1 text-cyan-200 hover:underline"
            href={report.href}
          >
            Conferir no NAI <ArrowUpRight size={14} />
          </Link>
        )}
      </div>
    </article>
  );
}

function ReadScript({ text }: { text: string }) {
  const [error, setError] = useState(false);
  const [playing, setPlaying] = useState(false);
  const utterance = useRef<SpeechSynthesisUtterance | null>(null);
  const stop = useCallback(() => {
    if (utterance.current) {
      utterance.current = null;
      window.speechSynthesis.cancel();
    }
  }, []);
  useEffect(() => stop, [stop]);
  function play() {
    stop();
    setPlaying(false);
    if (playing) return;
    const voice = window.speechSynthesis
      ?.getVoices()
      .find((v) => v.localService && v.lang.startsWith("pt"));
    if (!voice || !window.SpeechSynthesisUtterance) {
      setError(true);
      return;
    }
    const speech = new SpeechSynthesisUtterance(text);
    speech.voice = voice;
    speech.lang = voice.lang;
    const finish = (event: Event) => {
      if (utterance.current !== speech) return;
      utterance.current = null;
      setPlaying(false);
      setError(event.type === "error");
    };
    speech.onend = finish;
    speech.onerror = finish;
    setError(false);
    utterance.current = speech;
    setPlaying(true);
    window.speechSynthesis.speak(speech);
  }
  return (
    <>
      <button type="button" className={secondary} onClick={play}>
        <Volume2 size={16} />
        {playing ? "Parar leitura" : "Ouvir roteiro"}
      </button>
      {error && <p role="status">Voz local em português indisponível neste dispositivo.</p>}
    </>
  );
}

// Keep the original local. Re-encoding on a fresh canvas strips file metadata and bounds each payload.
async function preview(file: File) {
  if (
    !file.size ||
    file.size > 50 * 1024 * 1024 ||
    !/^(image\/(jpeg|webp|png)|video\/(mp4|webm|quicktime))$/.test(file.type)
  )
    throw Error();
  const frame = (source: CanvasImageSource, width: number, height: number) => {
    if (!width || !height) throw Error();
    const canvas = document.createElement("canvas");
    const ratio = Math.min(1, 1152 / Math.max(width, height));
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    const context = canvas.getContext("2d");
    if (!context) throw Error();
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.83, 0.64, 0.48, 0.32]) {
      const data = canvas.toDataURL("image/jpeg", quality);
      if (data.startsWith("data:image/jpeg;base64,") && data.length <= 390_000) return data;
    }
    throw Error();
  };
  if (file.type.startsWith("image/")) {
    const photo = await createImageBitmap(file);
    try {
      return [frame(photo, photo.width, photo.height)];
    } finally {
      photo.close();
    }
  }
  const video = document.createElement("video");
  const url = URL.createObjectURL(file);
  video.muted = true;
  video.playsInline = true;
  const waitFor = (event: "loadedmetadata" | "seeked") =>
    new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(fail, 12000);
      function finish() {
        window.clearTimeout(timer);
        video.removeEventListener(event, ok);
        video.removeEventListener("error", fail);
      }
      function fail() {
        finish();
        reject(Error());
      }
      function ok() {
        finish();
        resolve();
      }
      video.addEventListener(event, ok);
      video.addEventListener("error", fail);
    });
  try {
    video.preload = "auto";
    const ready = waitFor("loadedmetadata");
    video.src = url;
    await ready;
    if (!Number.isFinite(video.duration) || video.duration <= 0) throw Error();
    const frames = [];
    for (const fraction of video.duration < 1 ? [0.5] : [0.1, 0.5, 0.9]) {
      const seeked = waitFor("seeked");
      video.currentTime = video.duration * fraction;
      await seeked;
      frames.push(frame(video, video.videoWidth, video.videoHeight));
    }
    return frames;
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}
