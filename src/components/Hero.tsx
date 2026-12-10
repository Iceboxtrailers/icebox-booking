import Image from "next/image";
import { ArrowRight, Snowflake, Zap, Truck, CheckCircle2 } from "lucide-react";
import { buttonClassName } from "@/components/ui/Button";

const FEATURES = [
  { icon: Snowflake, label: "Jusqu'à −18 °C" },
  { icon: Zap, label: "Branchement simple, 120 V" },
  { icon: Truck, label: "Livraison disponible" },
  { icon: CheckCircle2, label: "Réservation en ligne" },
];

// First screen: what is rented, two real photos, and one button to the calendar of free days.
export function Hero() {
  return (
    <section className="-mx-4 mb-16 px-4 pb-6 pt-4 sm:pt-10" style={{ background: "linear-gradient(180deg, var(--color-tint-40) 0%, #ffffff 100%)" }}>
      <div className="mx-auto grid max-w-5xl items-center gap-10 md:grid-cols-[1fr_1.05fr]">
        <div>
          <p className="mb-3 text-[13px] font-medium text-navy">Location de remorques réfrigérées · Lévis</p>
          <h1 className="mb-4 text-4xl font-semibold leading-[1.1] tracking-tight sm:text-5xl">
            Une remorque réfrigérée, quand vous en avez besoin.
          </h1>
          <p className="mb-7 max-w-md text-[16px] leading-relaxed text-body">
            Pour vos événements, vos commerces et vos imprévus : réfrigération ou congélation, branchez-la et c&apos;est prêt.
            Consultez le calendrier, choisissez vos dates et voyez le prix tout de suite.
          </p>
          <div className="mb-7 flex flex-wrap gap-3">
            <a href="#disponibilites" className={buttonClassName("cta", "md", "px-6 py-3 text-[15px]")}>
              Voir les disponibilités <ArrowRight size={16} />
            </a>
            <a href="#remorques" className={buttonClassName("default", "md", "px-6 py-3 text-[15px]")}>
              Nos remorques
            </a>
          </div>
          <ul className="flex flex-wrap gap-x-5 gap-y-2 text-[13px] text-body">
            {FEATURES.map(({ icon: Icon, label }) => (
              <li key={label} className="flex items-center gap-1.5">
                <Icon size={15} className="text-navy" /> {label}
              </li>
            ))}
          </ul>
        </div>

        <div className="relative">
          <Image
            src="/photos/remorque-6x12-cote.jpg"
            alt="Remorque réfrigérée ICEBOX 6×12 à deux essieux, vue de côté"
            width={1800}
            height={1350}
            priority
            sizes="(min-width: 768px) 540px, 100vw"
            className="aspect-[4/3] w-full rounded-3xl object-cover shadow-xl"
          />
          <Image
            src="/photos/remorque-5x10-cote.jpg"
            alt="Remorque réfrigérée ICEBOX 5×10, vue de côté avec le logo"
            width={1800}
            height={1350}
            sizes="(min-width: 768px) 240px, 45vw"
            className="absolute -bottom-6 left-3 aspect-[4/3] w-[44%] rounded-2xl border-4 border-white object-cover shadow-lg sm:-left-6"
          />
        </div>
      </div>
    </section>
  );
}
