"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { Input } from "@/components/ui/Input";
import { FormError } from "@/components/forms/FormError";
import { apiErrorMessage } from "@/lib/api-client";
import { addDays, fmt } from "@/lib/dates";
import { DELIVERY_OPTION, DELIVERY_OPTION_LABEL_FR, FLEX_WINDOW_DAYS, deliveryTrips } from "@/lib/constants";
import type { DateRangeType, DeliveryOption, TrailerSize } from "@/lib/constants";

export function TrailerDateForm({
  reservationId,
  initial,
  size,
}: {
  reservationId: string;
  // The model chosen on the home page's calendar, preselected on the next step.
  size?: TrailerSize;
  initial: {
    dateRangeType: DateRangeType;
    start: string;
    end: string;
    usageLocation: string;
    deliveryOption: DeliveryOption;
  };
}) {
  const router = useRouter();
  const rangeLabelId = useId();
  const deliveryLabelId = useId();
  const [dateRangeType, setDateRangeType] = useState<DateRangeType>(initial.dateRangeType);
  const [start, setStart] = useState(initial.start);
  const [end, setEnd] = useState(initial.end);
  const [usageLocation, setUsageLocation] = useState(initial.usageLocation);
  const [deliveryOption, setDeliveryOption] = useState<DeliveryOption>(initial.deliveryOption);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const needsTransport = deliveryTrips(deliveryOption) > 0;
  // The address is only asked when the trailer travels: a pickup at the depot needs none.
  const canSubmit = Boolean(start && end && (!needsTransport || usageLocation.trim()));

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (end <= start) {
      setError("La date de retour doit être après la date de ramassage");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch(`/api/reservations/${reservationId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dateRangeType,
          pickupDate: start,
          returnDate: end,
          flexWindowDays: dateRangeType === "flexible" ? FLEX_WINDOW_DAYS : 0,
          usageLocation: needsTransport ? usageLocation : "",
          deliveryOption,
        }),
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

  return (
    <form onSubmit={handleSubmit}>
      <span id={rangeLabelId} className="mb-1 block text-[11px] uppercase tracking-wide text-muted">
        Type de plage
      </span>
      <div role="group" aria-labelledby={rangeLabelId} className="mb-3.5 flex gap-2">
        <button
          type="button"
          onClick={() => setDateRangeType("fixed")}
          aria-pressed={dateRangeType === "fixed"}
          className={`rounded-md border px-4 py-2.5 text-[13px] ${
            dateRangeType === "fixed" ? "border-navy bg-tint" : "border-border bg-white"
          }`}
        >
          Dates fixes
        </button>
        <button
          type="button"
          onClick={() => setDateRangeType("flexible")}
          aria-pressed={dateRangeType === "flexible"}
          className={`rounded-md border px-4 py-2.5 text-[13px] ${
            dateRangeType === "flexible" ? "border-navy bg-tint" : "border-border bg-white"
          }`}
        >
          Flexible (±{FLEX_WINDOW_DAYS} jours)
        </button>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Field label="Date de ramassage souhaitée">
          <Input type="date" value={start} onChange={(e) => setStart(e.target.value)} required />
        </Field>
        <Field label="Date de retour souhaitée">
          <Input type="date" value={end} onChange={(e) => setEnd(e.target.value)} required />
        </Field>
      </div>

      {dateRangeType === "flexible" && start && (
        <div className="mb-3 text-[12px] text-muted">
          Le site cherchera aussi des disponibilités entre {fmt(addDays(start, -FLEX_WINDOW_DAYS))} et{" "}
          {fmt(addDays(start, FLEX_WINDOW_DAYS))}.
        </div>
      )}

      <span id={deliveryLabelId} className="mb-1 block text-[11px] uppercase tracking-wide text-muted">
        Ramassage ou livraison
      </span>
      <div role="group" aria-labelledby={deliveryLabelId} className="mb-2 flex flex-wrap gap-2">
        {DELIVERY_OPTION.map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => setDeliveryOption(option)}
            aria-pressed={deliveryOption === option}
            className={`rounded-md border px-4 py-2.5 text-[13px] ${
              deliveryOption === option ? "border-navy bg-tint" : "border-border bg-white"
            }`}
          >
            {DELIVERY_OPTION_LABEL_FR[option]}
          </button>
        ))}
      </div>
      {needsTransport && (
        <div className="mb-3 text-[12px] text-muted">
          Les frais de transport sont calculés automatiquement selon la distance depuis Lévis (
          {deliveryTrips(deliveryOption) === 2 ? "livraison et récupération" : "un seul trajet"}) et affichés à
          l&apos;étape suivante.
        </div>
      )}

      {needsTransport && (
        <Field label="Adresse de livraison / récupération">
          <Input
            value={usageLocation}
            onChange={(e) => setUsageLocation(e.target.value)}
            placeholder="Numéro, rue, ville (adresse complète)"
            required
          />
        </Field>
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
