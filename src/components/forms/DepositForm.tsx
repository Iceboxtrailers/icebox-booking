"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { loadStripe, type Stripe } from "@stripe/stripe-js";
import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import { CreditCard, ShieldCheck } from "lucide-react";
import type { CardSummary } from "@/lib/providers/payment/types";
import { Button } from "@/components/ui/Button";
import { FormError } from "@/components/forms/FormError";
import { apiErrorMessage } from "@/lib/api-client";
import { DEPOSIT_AMOUNT_CENTS } from "@/lib/constants";

const PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
let stripePromise: Promise<Stripe | null> | null = null;
function getStripe() {
  if (!stripePromise) stripePromise = loadStripe(PUBLISHABLE_KEY!);
  return stripePromise;
}

const BRAND_LABEL: Record<string, string> = {
  visa: "Visa",
  mastercard: "Mastercard",
  amex: "American Express",
  discover: "Discover",
  diners: "Diners Club",
  jcb: "JCB",
  unionpay: "UnionPay",
};
const brandLabel = (brand: string) => BRAND_LABEL[brand] ?? (brand ? brand.charAt(0).toUpperCase() + brand.slice(1) : "Carte");

async function confirmOnServer(reservationId: string, setupIntentId: string): Promise<CardSummary | null> {
  const res = await fetch(`/api/deposits/${reservationId}/card`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ setupIntentId }),
  });
  if (!res.ok) throw new Error(await apiErrorMessage(res, "Impossible d'enregistrer la carte"));
  const data = (await res.json().catch(() => ({}))) as { card?: CardSummary | null };
  return data.card ?? null;
}

function CardForm({ reservationId, onSaved }: { reservationId: string; onSaved: (card: CardSummary | null) => void }) {
  const stripe = useStripe();
  const elements = useElements();
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!stripe || !elements) return;
    setError(null);
    setSubmitting(true);
    try {
      const { error: confirmError, setupIntent } = await stripe.confirmSetup({
        elements,
        redirect: "if_required",
        confirmParams: {
          return_url: `${window.location.origin}/reservation/${reservationId}/depot`,
        },
      });
      if (confirmError) {
        setError(confirmError.message ?? "La carte a été refusée");
        return;
      }
      if (!setupIntent || setupIntent.status !== "succeeded") {
        setError("La carte n'a pas pu être enregistrée");
        return;
      }
      onSaved(await confirmOnServer(reservationId, setupIntent.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible d'enregistrer la carte");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit}>
      <div className="mb-3.5 rounded-lg border border-border-light bg-subtle p-4">
        <PaymentElement />
      </div>
      <FormError message={error} />
      <Button type="submit" variant="cta" disabled={!stripe || submitting}>
        {submitting ? "..." : "Enregistrer ma carte"}
      </Button>
    </form>
  );
}

export function DepositForm({
  reservationId,
  initiallySaved,
  initialCard,
}: {
  reservationId: string;
  initiallySaved: boolean;
  initialCard: CardSummary | null;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [saved, setSaved] = useState(initiallySaved);
  const [card, setCard] = useState<CardSummary | null>(initialCard);
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const depositDisplay = (DEPOSIT_AMOUNT_CENTS / 100).toLocaleString("fr-CA", { maximumFractionDigits: 0 });

  // Stripe may redirect some flows (certain 3-D Secure challenges) back to this
  // page instead of resolving confirmSetup() in place — pick the result up from
  // the return URL in that case.
  useEffect(() => {
    if (saved) return;
    const redirectedSetupId = searchParams.get("setup_intent");
    const redirectStatus = searchParams.get("redirect_status");
    if (redirectedSetupId && redirectStatus === "succeeded") {
      confirmOnServer(reservationId, redirectedSetupId)
        .then((summary) => {
          setCard(summary);
          setSaved(true);
        })
        .catch((err) => setError(err instanceof Error ? err.message : "Impossible d'enregistrer la carte"));
    }
  }, [saved, reservationId, searchParams]);

  const setupRequested = useRef(false);
  useEffect(() => {
    if (saved || setupRequested.current || !PUBLISHABLE_KEY) return;
    setupRequested.current = true;
    (async () => {
      const res = await fetch(`/api/deposits/${reservationId}/setup`, { method: "POST" });
      if (!res.ok) {
        setError(await apiErrorMessage(res, "Impossible de préparer le paiement"));
        return;
      }
      const data = await res.json();
      setClientSecret(data.clientSecret);
    })();
  }, [saved, reservationId]);

  return (
    <div>
      <div className="mb-4 flex items-start gap-2 text-[13px] text-muted">
        <ShieldCheck size={16} className="mt-0.5 shrink-0" />
        <span>
          Enregistrez votre carte maintenant : rien n&apos;est débité. Un dépôt de sécurité de {depositDisplay} $ sera
          retenu sur cette carte juste avant la remise de la remorque, puis libéré après son retour conforme aux
          conditions de location.
        </span>
      </div>

      {!saved &&
        (!PUBLISHABLE_KEY ? (
          <div className="mb-3.5 rounded-lg border border-border-light bg-subtle p-4 text-[13px] text-muted">
            Le paiement en ligne n&apos;est pas encore configuré. Communiquez avec IceBox pour finaliser votre
            réservation.
          </div>
        ) : clientSecret ? (
          <Elements stripe={getStripe()} options={{ clientSecret }}>
            <CardForm
              reservationId={reservationId}
              onSaved={(summary) => {
                setCard(summary);
                setSaved(true);
              }}
            />
          </Elements>
        ) : (
          <div className="mb-3.5 text-[13px] text-muted">Chargement du paiement...</div>
        ))}

      {saved && (
        <div className="mb-3.5 flex flex-wrap items-center gap-3 rounded-lg border border-border-light bg-subtle p-4 text-[13px] text-foreground">
          <CreditCard size={20} aria-hidden className="shrink-0 text-navy" />
          <div className="min-w-0 flex-1">
            <div className="font-medium">
              {card
                ? `${brandLabel(card.brand)} se terminant par ${card.last4}`
                : "Carte enregistrée"}
              {card && (
                <span className="ml-2 font-normal text-muted">
                  exp. {String(card.expMonth).padStart(2, "0")}/{String(card.expYear).slice(-2)}
                </span>
              )}
            </div>
            <div className="text-muted">Carte enregistrée pour le dépôt de sécurité. Aucun montant n&apos;a été débité.</div>
          </div>
          {PUBLISHABLE_KEY && (
            <button
              type="button"
              onClick={() => {
                // A fresh setup is asked for: the one already used cannot take a second card.
                setupRequested.current = false;
                setClientSecret(null);
                setSaved(false);
              }}
              className="text-[12px] text-navy underline"
            >
              Utiliser une autre carte
            </button>
          )}
        </div>
      )}

      <FormError message={error} />

      <div className="mt-4 flex justify-between">
        <Button type="button" onClick={() => router.back()}>
          Précédent
        </Button>
        <Button
          type="button"
          variant="cta"
          disabled={!saved}
          onClick={() => router.push(`/reservation/${reservationId}/confirmation`)}
        >
          Suivant
        </Button>
      </div>
    </div>
  );
}
