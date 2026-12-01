"use client";
import { useEffect, useRef, useState } from "react";
import { useUser, useAuth } from "@/firebase";
import { sendPasswordResetEmail } from "firebase/auth";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { Activity } from "lucide-react";
export default function SettingsPage() {
  const { user } = useUser();
  return <AccountSettings key={JSON.stringify([user?.uid, user?.email])} />;
}

function AccountSettings() {
  const { user, role, companyId } = useUser();
  const auth = useAuth();
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const pending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const reset = async () => {
    if (!user?.email || !auth || pending.current) return;
    pending.current = true;
    setSending(true);
    setMessage("");
    try {
      await sendPasswordResetEmail(auth, user.email);
      if (mounted.current)
        setMessage("Solicitação encaminhada. Confira o e-mail cadastrado e a pasta de spam.");
    } catch {
      if (mounted.current) setMessage("Não foi possível solicitar a redefinição. Tente novamente.");
    } finally {
      pending.current = false;
      if (mounted.current) setSending(false);
    }
  };
  return (
    <section className="max-w-xl space-y-4">
      <h1 className="text-2xl font-bold">Minha conta</h1>
      <p>{user?.displayName || "Conta NAI"}</p>
      <p>{user?.email}</p>
      <p>Perfil: {role || "Aguardando liberação"}</p>
      <p>Empresa: {companyId || "Definida pelo administrador"}</p>
      {role === "SUPER_ADMIN" && (
        <Button asChild variant="outline">
          <Link href="/admin/operations">
            <Activity className="mr-2 h-4 w-4" />
            Acompanhar operações
          </Link>
        </Button>
      )}
      <Button onClick={reset} disabled={!auth || !user?.email || sending}>
        {sending ? "Solicitando…" : "Redefinir senha por e-mail"}
      </Button>
      <p role="status" className="text-sm">
        {message}
      </p>
      {user?.providerData.some((provider) => provider.providerId === "google.com") && (
        <p className="text-sm">Seu acesso Google usa a conta selecionada na tela de login.</p>
      )}
    </section>
  );
}
