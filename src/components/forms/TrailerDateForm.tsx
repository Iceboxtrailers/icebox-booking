"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { FormError } from "@/components/forms/FormError";
import { AddressInput } from "@/components/forms/AddressInput";
import { apiErrorMessage } from "@/lib/api-client";
import { DELIVERY_OPTION_LABEL_FR, deliveryTrips } from "@/lib/constants";
import type { DeliveryOption, TrailerSize } from "@/lib/constants";

// The dates and the model are chosen on the home page's calendar: this step only asks whether the trailer must be
// delivered and, if so, where.
const TRAVEL_OPTIONS: DeliveryOption[] = ["delivery", "delivery_only", "return_only"];

export function TrailerDateForm({
  reservationId,
  initial,
  size,
  summary,
}: {
  reservationId: string;
  // The model chosen on the home page's calendar, preselected on the next step.
  size?: TrailerSize;
  initial: { usageLocation: string; deliveryOption: DeliveryOption };
  // "du 16 au 19 décembre 2026", shown with a link back to the calendar to change it.
  summary: string;
}) {
  const router = useRouter();
  const needLabelId = useId();
  const kindLabelId = useId();
  const [deliveryOption, setDeliveryOption] = useState<DeliveryOption>(initial.deliveryOption);
  const [usageLocation, setUsageLocation] = useState(initial.usageLocation);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const needsTransport = deliveryTrips(deliveryOption) > 0;
  // The address is only asked when the trailer travels: a pickup at the depot needs none.
  const canSubmit = !needsTransport || usageLocation.trim().length > 0;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch(`/api/reservations/${reservationId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ usageLocation: needsTransport ? usageLocation : "", deliveryOption }),
      });
      if (!res.ok) {
        setError(await apiErrorMessage(res, "Impossible d'enregistrer"));
        return;
      }
      router.push(`/reservation/${reservationId}/disponibilites${size ? `?size=${size}` : ""}`);
    } finally {
      setSubmitting(false);
    }
  }

  const choice = (active: boolean) =>
    `rounded-md border px-4 py-2.5 text-[13px] ${active ? "border-navy bg-tint" : "border-border bg-white"}`;

  return (
    <form onSubmit={handleSubmit}>
      <p className="mb-4 rounded-lg bg-subtle px-3 py-2 text-[13px]">
        Votre location : <span className="font-medium">{summary}</span>.{" "}
        <Link href={`/${size ? `?modele=${size}` : ""}#disponibilites`} className="text-navy underline">
          Modifier mes dates
        </Link>
      </p>

      <span id={needLabelId} className="mb-1 block text-[11px] uppercase tracking-wide text-muted">
        Avez-vous besoin d&apos;une livraison ?
      </span>
      <div role="group" aria-labelledby={needLabelId} className="mb-3 flex flex-wrap gap-2">
        <button type="button" aria-pressed={!needsTransport} onClick={() => setDeliveryOption("pickup")} className={choice(!needsTransport)}>
          Non, je viens la chercher à Lévis
        </button>
        <button
          type="button"
          aria-pressed={needsTransport}
          onClick={() => !needsTransport && setDeliveryOption("delivery")}
          className={choice(needsTransport)}
        >
          Oui, livrez-la-moi
        </button>
      </div>

      {needsTransport && (
        <>
          <span id={kindLabelId} className="mb-1 block text-[11px] uppercase tracking-wide text-muted">
            Type de livraison
          </span>
          <div role="group" aria-labelledby={kindLabelId} className="mb-2 flex flex-wrap gap-2">
            {TRAVEL_OPTIONS.map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => setDeliveryOption(option)}
                aria-pressed={deliveryOption === option}
                className={choice(deliveryOption === option)}
              >
                {DELIVERY_OPTION_LABEL_FR[option]}
              </button>
            ))}
          </div>
          <div className="mb-3 text-[12px] text-muted">
            Les frais de transport sont calculés automatiquement selon la distance depuis Lévis (
            {deliveryTrips(deliveryOption) === 2 ? "livraison et récupération" : "un seul trajet"}) et affichés à
            l&apos;étape suivante.
          </div>
          <Field label="Adresse de livraison / récupération">
            <AddressInput
              value={usageLocation}
              onChange={setUsageLocation}
              placeholder="Commencez à taper : numéro, rue, ville"
              required
            />
          </Field>
        </>
      )}

      <FormError message={error} />

      <div className="mt-4 flex justify-between">
        <Button type="button" onClick={() => router.push("/")}>
          Précédent
        </Button>
        <Button type="submit" variant="cta" disabled={!canSubmit || submitting}>
          {submitting ? "..." : "Suivant"}
        </Button>
      </div>
    </form>
  );
}
