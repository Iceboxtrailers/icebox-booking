import { DELIVERY_OPTION_LABEL_FR, DEPOSIT_AMOUNT_CENTS, deliveryTrips } from "@/lib/constants";
import type { DeliveryOption } from "@/lib/constants";
import { fmt } from "@/lib/dates";
import { computeTaxBreakdown } from "@/lib/pricing";

const CAD = new Intl.NumberFormat("fr-CA", { style: "currency", currency: "CAD" });

// What the client is about to sign, in five lines, above the long contract: the same facts the contract carries
// (model, period, how the trailer travels, price, deposit), nothing more.
export function ContractSummary({
  trailerSize,
  start,
  end,
  deliveryOption,
  usageLocation,
  subtotalCents,
}: {
  trailerSize: string;
  start: string;
  end: string;
  deliveryOption: DeliveryOption;
  usageLocation: string | null;
  subtotalCents: number;
}) {
  const total = computeTaxBreakdown(subtotalCents).totalWithTaxCents;
  const rows: { label: string; value: string }[] = [
    { label: "Remorque", value: trailerSize.replace("x", " × ") },
    { label: "Période", value: `du ${fmt(start)} au ${fmt(end)}` },
    {
      label: "Remise",
      value: deliveryTrips(deliveryOption) > 0 && usageLocation ? `${DELIVERY_OPTION_LABEL_FR[deliveryOption]} : ${usageLocation}` : DELIVERY_OPTION_LABEL_FR[deliveryOption],
    },
    { label: "Prix", value: `${CAD.format(total / 100)} taxes incluses` },
    { label: "Dépôt de sécurité", value: `${CAD.format(DEPOSIT_AMOUNT_CENTS / 100)}, retenu sur votre carte et jamais débité` },
  ];
  return (
    <section aria-label="Votre location en bref" className="mb-4 rounded-lg bg-tint p-4">
      <h2 className="mb-2 text-[14px] font-semibold">Votre location en bref</h2>
      <dl className="space-y-1 text-[13px]">
        {rows.map((row) => (
          <div key={row.label} className="grid grid-cols-[7.5rem_1fr] gap-x-3 sm:grid-cols-[9rem_1fr]">
            <dt className="text-muted">{row.label}</dt>
            <dd className="m-0 min-w-0 [overflow-wrap:anywhere]">{row.value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-[12px] text-muted">
        Faites défiler le contrat ci-dessous, puis signez : votre nom est déjà inscrit, un seul geste suffit.
      </p>
    </section>
  );
}
