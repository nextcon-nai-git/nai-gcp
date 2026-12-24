"use client";

import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { useUser } from "@/firebase";
import { getActionIdToken } from "@/lib/auth/action-token";
import { Button } from "@/components/ui/button";

export function GmailOperacional() {
  const { user, role } = useUser();
  const result = useSearchParams()?.get("gmailOperacional");
  const hint =
    result === "conectado"
      ? "Retorno do Google recebido. Verifique a conexão para confirmar a leitura."
      : result === "cancelado"
        ? "Autorização cancelada."
        : result === "falha"
          ? "Não foi possível validar a conexão. Confira a conta e a permissão exclusiva de leitura."
          : "";
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  if (!user || role !== "SUPER_ADMIN") return null;
  const uid = user.uid;
  async function run(action: "connect" | "verify") {
    setBusy(true);
    setFeedback("");
    try {
      const token = await getActionIdToken(uid);
      const response = await fetch("/api/admin/gmail-operacional", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
        cache: "no-store",
        body: JSON.stringify({ action }),
      });
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (action === "connect") {
        const url = new URL(data.url);
        if (
          url.origin !== "https://accounts.google.com" ||
          url.pathname !== "/o/oauth2/v2/auth" ||
          url.searchParams.get("scope") !== "https://www.googleapis.com/auth/gmail.readonly"
        )
          throw new Error();
        window.location.assign(url.href);
        return;
      }
      if (data.verified !== true) throw new Error();
      setFeedback(
        "Titular, permissão de leitura e consultas de recebidos e enviados verificados agora."
      );
    } catch {
      setFeedback(
        "Conexão não verificada. Confira a autorização, o perfil responsável e a configuração do servidor."
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="mt-6 rounded-lg border p-5 space-y-3" aria-label="Gmail Operacional">
      <h2 className="font-semibold">Gmail Operacional · somente leitura</h2>
      <p className="text-sm">
        Escolha a conta corporativa indicada para o Operacional. A conexão permite consultar
        mensagens mesmo sem o navegador aberto. A verificação não exibe conteúdo, não altera e-mails
        e não inicia importações.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => void run("verify")} variant="outline">
          Verificar conexão
        </Button>
        <Button disabled={busy} onClick={() => void run("connect")}>
          Autorizar no Google
        </Button>
      </div>
      <p role="status" className="text-sm">
        {busy ? "Verificando…" : feedback || hint}
      </p>
    </section>
  );
}
