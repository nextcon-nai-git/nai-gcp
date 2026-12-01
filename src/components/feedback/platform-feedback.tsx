"use client";

import * as React from "react";
import * as RadioGroup from "@radix-ui/react-radio-group";
import { Star, MessageSquare, Send, Sparkles, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { useUser, useFirestore, useMemoFirebase, useDoc } from "@/firebase";
import { addDoc, collection, doc } from "firebase/firestore";
import { cn } from "@/lib/utils";

const ratingDescriptions = [
  "Poderia ser muito melhor",
  "Ainda tem o que melhorar",
  "Satisfeito",
  "Muito bom",
  "Excelente, amei!",
];

export function PlatformFeedback() {
  const { user, role, companyId, tenantId, servedCompanies, isUserLoading, userError } = useUser();
  return (
    <PlatformFeedbackSession
      key={JSON.stringify([
        user?.uid,
        user?.email,
        role,
        companyId,
        tenantId,
        [...new Set(servedCompanies || [])].sort(),
        isUserLoading,
        !!userError,
      ])}
    />
  );
}

function PlatformFeedbackSession() {
  const { toast } = useToast();
  const { user, isUserLoading, userError } = useUser();
  const db = useFirestore();
  const id = React.useId();
  const active = React.useRef(true);
  const submitting = React.useRef(false);
  const [isOpen, setIsOpen] = React.useState(false);
  const [rating, setRating] = React.useState(0);
  const [hoveredRating, setHoveredRating] = React.useState(0);
  const [suggestion, setSuggestion] = React.useState("");
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [submissionError, setSubmissionError] = React.useState("");

  React.useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  const profileRef = useMemoFirebase(() => {
    if (!db || !user?.uid || !isOpen) return null;
    return doc(db, "users", user.uid);
  }, [db, user?.uid, isOpen]);
  const { data: profile, isLoading: isProfileLoading, error: profileError } = useDoc(profileRef);
  const canSubmit =
    !!db &&
    !!user &&
    !isUserLoading &&
    !userError &&
    !isProfileLoading &&
    !profileError &&
    !!profile;

  const handleOpenChange = (open: boolean) => {
    // A dispatched Firestore write cannot be cancelled by closing the dialog.
    if (submitting.current) return;
    setIsOpen(open);
    if (!open) setHoveredRating(0);
  };

  const handleSubmit = async () => {
    if (!active.current || submitting.current || !canSubmit || !db || !user) return;
    if (rating === 0) {
      toast({
        variant: "destructive",
        title: "Avaliação Obrigatória",
        description: "Por favor, selecione uma nota de 1 a 5 estrelas.",
      });
      return;
    }

    submitting.current = true;
    setIsSubmitting(true);
    setSubmissionError("");
    try {
      const feedbackRef = collection(db, "feedback");
      // This form handles failures locally and preserves its draft for retry.
      await addDoc(feedbackRef, {
        userId: user.uid,
        userName: profile?.name || user.email,
        companyId: profile?.companyId || "N/A",
        rating,
        suggestion,
        createdAt: new Date().toISOString(),
        platformVersion: "2.6",
      });

      if (!active.current) return;
      toast({
        title: "Obrigado pelo seu Feedback!",
        description: "Sua opinião é fundamental para a evolução da NAI.",
      });
      setIsOpen(false);
      setRating(0);
      setHoveredRating(0);
      setSuggestion("");
    } catch (error) {
      if (!active.current) return;
      const description =
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "permission-denied"
          ? "Esta conta não tem permissão para enviar feedback. Sua avaliação foi preservada."
          : "Não foi possível enviar agora. Sua avaliação foi preservada para tentar novamente.";
      setSubmissionError(description);
      toast({
        variant: "destructive",
        title: "Erro ao enviar",
        description,
      });
    } finally {
      submitting.current = false;
      if (active.current) setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button
          aria-label="Enviar feedback"
          disabled={!user || isUserLoading || !!userError}
          variant="ghost"
          size="icon"
          className="relative text-slate-400 hover:bg-slate-50 group"
        >
          <MessageSquare className="size-5 group-hover:text-primary transition-colors" />
          <span className="absolute -top-1 -right-1 size-2 bg-accent rounded-full border-2 border-white animate-pulse"></span>
        </Button>
      </DialogTrigger>
      <DialogContent
        aria-busy={isSubmitting}
        onEscapeKeyDown={(event) => {
          if (submitting.current) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (submitting.current) event.preventDefault();
        }}
        className="max-w-[94vw] sm:max-w-[450px] max-h-[90vh] overflow-y-auto rounded-3xl border-none shadow-2xl p-0"
      >
        <DialogHeader className="p-6 sm:p-8 bg-primary text-white">
          <div className="flex items-center gap-3 mb-2">
            <div className="p-2 bg-white/10 rounded-lg">
              <Sparkles className="size-5 text-accent" />
            </div>
            <DialogTitle className="text-xl font-headline font-black uppercase">
              Experiência NAI
            </DialogTitle>
          </div>
          <DialogDescription className="text-white/70 font-medium">
            Como você avalia sua produtividade na plataforma hoje? Sua sugestão ajuda a construir a
            SST do futuro.
          </DialogDescription>
        </DialogHeader>

        <div className="p-6 sm:p-8 space-y-6 sm:space-y-8 bg-white">
          <div className="flex flex-col items-center gap-4">
            <p
              id={`${id}-rating-label`}
              className="text-[10px] font-black uppercase text-slate-400 tracking-widest"
            >
              Sua nota para a plataforma
            </p>
            <p id={`${id}-rating-help`} className="sr-only">
              Selecione uma nota de 1 a 5 estrelas. Use as setas para mudar a nota.
            </p>
            <RadioGroup.Root
              aria-labelledby={`${id}-rating-label`}
              aria-describedby={`${id}-rating-help`}
              required
              value={rating ? String(rating) : ""}
              onValueChange={(value) => setRating(Number(value))}
              disabled={isSubmitting}
              className="flex gap-2"
            >
              {[1, 2, 3, 4, 5].map((star) => (
                <RadioGroup.Item
                  key={star}
                  value={String(star)}
                  aria-label={`${star} ${star === 1 ? "estrela" : "estrelas"}: ${ratingDescriptions[star - 1]}`}
                  onMouseEnter={() => setHoveredRating(star)}
                  onMouseLeave={() => setHoveredRating(0)}
                  onKeyDown={(event) => {
                    if (
                      event.defaultPrevented ||
                      event.target !== event.currentTarget ||
                      event.altKey ||
                      event.ctrlKey ||
                      event.metaKey ||
                      event.shiftKey
                    )
                      return;
                    let step =
                      event.key === "ArrowRight" || event.key === "ArrowDown"
                        ? 1
                        : event.key === "ArrowLeft" || event.key === "ArrowUp"
                          ? -1
                          : 0;
                    if (!step) return;
                    // Select and focus together: a short keyup can precede Radix's
                    // deferred focus, leaving selection behind or moving focus later.
                    event.preventDefault();
                    if (submitting.current || !active.current) return;
                    const group = event.currentTarget.closest('[role="radiogroup"]');
                    if (
                      group?.getAttribute("dir") === "rtl" &&
                      event.key !== "ArrowDown" &&
                      event.key !== "ArrowUp"
                    )
                      step *= -1;
                    const next =
                      ((star - 1 + step + ratingDescriptions.length) % ratingDescriptions.length) +
                      1;
                    const target = group?.querySelector<HTMLButtonElement>(
                      `[role="radio"][value="${next}"]`
                    );
                    if (!target || target.disabled) return;
                    setHoveredRating(0);
                    setRating(next);
                    target.focus();
                  }}
                  className="rounded-full transition-all hover:scale-125 active:scale-95 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-4 disabled:pointer-events-none disabled:opacity-60"
                >
                  <Star
                    className={cn(
                      "size-8 transition-colors",
                      (hoveredRating || rating) >= star
                        ? "fill-accent text-accent"
                        : "text-slate-200 fill-none"
                    )}
                  />
                </RadioGroup.Item>
              ))}
            </RadioGroup.Root>
            <p className="text-xs font-bold text-primary italic">
              {rating ? ratingDescriptions[rating - 1] : "Selecione sua nota"}
            </p>
          </div>

          <div className="space-y-3">
            <label
              htmlFor={`${id}-suggestion`}
              className="text-[10px] font-black uppercase text-slate-400 tracking-widest ml-1"
            >
              Sugestões de Melhoria (opcional)
            </label>
            <Textarea
              id={`${id}-suggestion`}
              aria-describedby={`${id}-suggestion-help`}
              disabled={isSubmitting}
              placeholder="Ex: Gostaria de ver um gráfico de absenteísmo na home..."
              value={suggestion}
              onChange={(e) => setSuggestion(e.target.value)}
              className="min-h-[120px] bg-slate-50 border-none rounded-2xl p-4 text-sm font-medium focus-visible:ring-primary/10 shadow-inner"
            />
            <p id={`${id}-suggestion-help`} className="text-xs text-muted-foreground">
              Conte o que funcionou bem e o que poderia melhorar.
            </p>
          </div>
          {isSubmitting ? (
            <p role="status" className="text-sm text-muted-foreground">
              Enviando sua avaliação. Aguarde a confirmação.
            </p>
          ) : isProfileLoading ? (
            <p role="status" className="text-sm text-muted-foreground">
              Carregando os dados da sua conta para enviar a avaliação.
            </p>
          ) : profileError || !profile ? (
            <p role="alert" className="text-sm text-destructive">
              Não foi possível verificar os dados da sua conta. Feche e tente novamente.
            </p>
          ) : null}
          {submissionError && (
            <p role="alert" className="text-sm text-destructive">
              {submissionError}
            </p>
          )}
        </div>

        <DialogFooter className="p-6 bg-slate-50 flex gap-2">
          <Button
            variant="ghost"
            disabled={isSubmitting}
            onClick={() => handleOpenChange(false)}
            className="font-bold uppercase text-[10px]"
          >
            Cancelar
          </Button>
          <Button
            onClick={handleSubmit}
            disabled={isSubmitting || rating === 0 || !canSubmit}
            className="bg-primary hover:bg-primary/90 text-white font-black uppercase text-[10px] tracking-widest px-8 h-12 rounded-xl shadow-lg shadow-primary/20 gap-2"
          >
            {isSubmitting ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Send className="size-4" />
            )}
            Enviar Feedback
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
