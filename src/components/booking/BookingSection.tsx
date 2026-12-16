"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { signIn } from "next-auth/react";
import { ChevronLeft, ChevronRight, Info, RefreshCw } from "lucide-react";
import { buttonClassName } from "@/components/ui/Button";
import { Field } from "@/components/ui/Field";
import { Input } from "@/components/ui/Input";
import { EMPTY_SELECTION, dayState, monthWeeks, pick, shiftMonth } from "@/lib/calendar-select";
import type { CalendarData, DayState, Selection } from "@/lib/calendar-select";
import { CATALOGUE } from "@/lib/catalogue";
import { TRAILER_SIZE } from "@/lib/constants";
import type { TrailerSize } from "@/lib/constants";
import { trackEvent } from "@/lib/track-client";

type CalendarResponse = { today: string; from: string; days: number; free: Record<TrailerSize, string> };
type QuoteOption = {
  size: TrailerSize;
  nights: number;
  rentalCents: number;
  gstCents: number;
  qstCents: number;
  totalCents: number;
  depositCents: number;
  available: boolean;
};
type QuoteResponse = { start: string; end: string; nights: number; options: QuoteOption[]; suggestion: { start: string; end: string } | null };
type QuoteState = { key: string; status: "ready" | "error"; data?: QuoteResponse };

type ContactKind = "individual" | "company";
type ContactForm = {
  kind: ContactKind;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  company: string;
  billingAddress: string;
  billingCity: string;
  billingProvince: string;
  billingPostalCode: string;
};
const EMPTY_CONTACT: ContactForm = {
  kind: "individual",
  firstName: "",
  lastName: "",
  email: "",
  phone: "",
  company: "",
  billingAddress: "",
  billingCity: "",
  billingProvince: "Québec",
  billingPostalCode: "",
};
const CONTACT_KINDS: { kind: ContactKind; label: string }[] = [
  { kind: "individual", label: "Particulier" },
  { kind: "company", label: "Entreprise" },
];

const CAD = new Intl.NumberFormat("fr-CA", { style: "currency", currency: "CAD" });
const money = (cents: number) => CAD.format(cents / 100);
const modelName = (size: TrailerSize) => size.replace("x", "×");
const monthTitle = new Intl.DateTimeFormat("fr-CA", { month: "long", year: "numeric", timeZone: "UTC" });
const longDay = new Intl.DateTimeFormat("fr-CA", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const shortDay = new Intl.DateTimeFormat("fr-CA", { weekday: "short", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const atNoon = (iso: string) => new Date(`${iso}T12:00:00Z`);

const WEEKDAYS = [
  ["L", "lundi"],
  ["M", "mardi"],
  ["M", "mercredi"],
  ["J", "jeudi"],
  ["V", "vendredi"],
  ["S", "samedi"],
  ["D", "dimanche"],
];

const STATE_LABEL: Record<DayState, string> = {
  past: "date passée",
  unavailable: "indisponible",
  available: "disponible",
  pickup: "date de ramassage",
  return: "date de retour",
  range: "période choisie",
  "return-only": "retour possible ce jour-là",
  unreachable: "trop loin pour ce ramassage",
};

// Colour is never the only sign: taken days are struck through and hatched, the chosen period is filled and its two
// ends are marked, and every day says its state to a screen reader.
const STATE_CLASS: Record<DayState, string> = {
  past: "text-border cursor-not-allowed",
  unavailable: "cursor-not-allowed text-muted line-through decoration-muted/60 [background:repeating-linear-gradient(135deg,#eef2f4_0_4px,#fff_4px_8px)]",
  available: "text-foreground hover:bg-tint hover:text-navy",
  pickup: "bg-navy font-semibold text-white",
  return: "bg-navy font-semibold text-white",
  range: "bg-tint-40 text-foreground",
  "return-only": "text-muted ring-1 ring-inset ring-navy/50 hover:bg-tint [background:repeating-linear-gradient(135deg,#eef2f4_0_4px,#fff_4px_8px)]",
  unreachable: "text-muted/70",
};

function Month({
  year,
  month,
  data,
  selection,
  onPick,
}: {
  year: number;
  month: number;
  data: CalendarData;
  selection: Selection;
  onPick: (date: string) => void;
}) {
  const weeks = monthWeeks(year, month);
  return (
    <div>
      <div className="mb-2 text-center text-[15px] font-semibold capitalize">{monthTitle.format(atNoon(`${year}-${String(month).padStart(2, "0")}-01`))}</div>
      <table className="w-full table-fixed border-separate border-spacing-y-1 text-center">
        <thead>
          <tr>
            {WEEKDAYS.map(([short, full]) => (
              <th key={full} scope="col" className="pb-1 text-[11px] font-medium text-muted">
                <abbr title={full} className="no-underline">
                  {short}
                </abbr>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week, w) => (
            <tr key={w}>
              {week.map((date, d) => {
                if (!date) return <td key={d} />;
                const state = dayState(data, selection, date);
                const ends = state === "pickup" || state === "return";
                return (
                  <td key={date} className="p-0">
                    <button
                      type="button"
                      data-date={date}
                      aria-disabled={state === "past" || state === "unavailable" || state === "unreachable"}
                      aria-pressed={ends}
                      aria-label={`${longDay.format(atNoon(date))} : ${STATE_LABEL[state]}`}
                      onClick={() => onPick(date)}
                      className={`mx-auto flex h-11 w-full max-w-[44px] items-center justify-center rounded-lg text-[14px] tabular-nums outline-none transition-colors focus-visible:ring-2 focus-visible:ring-navy sm:h-10 ${STATE_CLASS[state]}`}
                    >
                      {Number(date.slice(8))}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Swatch({ className, children }: { className: string; children: string }) {
  return (
    <span className="flex items-center gap-2">
      <span aria-hidden className={`inline-block h-4 w-4 rounded ${className}`} />
      {children}
    </span>
  );
}

// The part of the home page where a visitor sees the free days of a model, chooses a period, and sees the price
// before giving any detail. It asks the public availability API (nothing about clients), then hands the model and
// the dates to the booking flow.
export function BookingSection() {
  const params = useSearchParams();
  const router = useRouter();
  const formId = useId();
  const [contact, setContact] = useState<ContactForm>(EMPTY_CONTACT);
  const kindLabelId = useId();
  const isCompany = contact.kind === "company";
  const setField = (field: keyof ContactForm) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setContact((c) => ({ ...c, [field]: e.target.value }));
  const [contactError, setContactError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const fromUrl = TRAILER_SIZE.find((s) => s === params.get("modele"));
  const [size, setSize] = useState<TrailerSize>(fromUrl ?? TRAILER_SIZE[0]);
  const [selection, setSelection] = useState<Selection>(EMPTY_SELECTION);
  // A "Voir les disponibilités" button of a model card puts the model in the address: follow it.
  const [seenParam, setSeenParam] = useState(fromUrl);
  if (fromUrl !== seenParam) {
    setSeenParam(fromUrl);
    if (fromUrl) {
      setSize(fromUrl);
      setSelection(EMPTY_SELECTION);
    }
  }

  const [calendar, setCalendar] = useState<CalendarResponse | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [view, setView] = useState<{ year: number; month: number } | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [quoteState, setQuoteState] = useState<QuoteState | null>(null);
  const [quoteAttempt, setQuoteAttempt] = useState(0);
  const gridRef = useRef<HTMLDivElement>(null);
  const modelLabelId = useId();

  useEffect(() => {
    let stale = false;
    fetch("/api/public/calendar?days=400")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((body: CalendarResponse) => {
        if (stale) return;
        setCalendar(body);
        setLoadFailed(false);
      })
      .catch(() => {
        if (!stale) setLoadFailed(true);
      });
    return () => {
      stale = true;
    };
  }, [attempt]);

  const pickup = selection.pickup;
  const ret = selection.ret;
  const quoteKey = pickup && ret ? `${size}|${pickup}|${ret}` : null;
  useEffect(() => {
    if (!quoteKey || !pickup || !ret) return;
    let stale = false;
    fetch(`/api/public/quote?size=${size}&start=${pickup}&end=${ret}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        return (await res.json()) as QuoteResponse;
      })
      .then((data) => {
        if (!stale) setQuoteState({ key: quoteKey, status: "ready", data });
      })
      .catch(() => {
        if (!stale) setQuoteState({ key: quoteKey, status: "error" });
      });
    return () => {
      stale = true;
    };
  }, [quoteKey, pickup, ret, size, quoteAttempt]);

  const data: CalendarData | null = calendar ? { today: calendar.today, from: calendar.from, free: calendar.free[size] } : null;
  const todayMonth = calendar ? { year: Number(calendar.today.slice(0, 4)), month: Number(calendar.today.slice(5, 7)) } : null;
  const shown = view ?? todayMonth;
  // The calendar knows `days` nights from its first day; the months after that are not offered.
  const lastKnown = calendar ? new Date(atNoon(calendar.from).getTime() + (calendar.days - 1) * 86_400_000).toISOString() : null;
  const monthIndex = (m: { year: number; month: number }) => m.year * 12 + m.month;
  const canGoBack = Boolean(shown && todayMonth && monthIndex(shown) > monthIndex(todayMonth));
  const canGoForward = Boolean(shown && lastKnown && monthIndex(shown) + 1 < Number(lastKnown.slice(0, 4)) * 12 + Number(lastKnown.slice(5, 7)));

  function choose(next: TrailerSize) {
    setSize(next);
    setSelection(EMPTY_SELECTION);
    setHint(null);
  }

  function handlePick(date: string) {
    if (!data) return;
    const result = pick(data, selection, date);
    setSelection(result.selection);
    setHint(result.hint);
    if (result.selection.ret && result.selection.ret !== selection.ret) trackEvent("search_dates");
  }

  // Arrow keys move between days, as in a date picker.
  function onGridKeyDown(event: React.KeyboardEvent) {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
    const current = (event.target as HTMLElement).closest<HTMLElement>("[data-date]")?.dataset.date;
    if (!step || !current) return;
    const target = new Date(atNoon(current).getTime() + step * 86_400_000).toISOString().slice(0, 10);
    const button = gridRef.current?.querySelector<HTMLElement>(`[data-date="${target}"]`);
    if (button) {
      event.preventDefault();
      button.focus();
    }
  }

  const quote = quoteState && quoteState.key === quoteKey ? quoteState : null;
  const selected = quote?.data?.options.find((option) => option.size === size);
  const others = quote?.data?.options.filter((option) => option.size !== size && option.available) ?? [];
  const catalogue = CATALOGUE.find((item) => item.size === size);

  // Name, e-mail and phone are typed right here: the visitor goes from the calendar to the booking flow already
  // identified (no account, no separate "start" page). An e-mail that belongs to an account goes to the password step.
  async function handleReserve(event: React.FormEvent) {
    event.preventDefault();
    if (!pickup || !ret || !selected?.available) {
      setContactError("Choisissez d'abord une période disponible dans le calendrier.");
      return;
    }
    const firstName = contact.firstName.trim();
    const lastName = contact.lastName.trim();
    if (!firstName || !lastName) {
      setContactError(isCompany ? "Entrez le prénom et le nom de la personne responsable." : "Entrez votre prénom et votre nom.");
      return;
    }
    const email = contact.email.trim().toLowerCase();
    const next = new URLSearchParams({ pickupDate: pickup, returnDate: ret, size });
    setContactError(null);
    setSubmitting(true);
    let leaving = false;
    try {
      const toPassword = () => {
        window.sessionStorage.setItem("icebox-login-email", email);
        leaving = true;
        router.push(`/reservation/invite?${new URLSearchParams({ pickupDate: pickup, returnDate: ret, size, step: "login" })}`);
      };
      const check = await fetch(`/api/auth/check-email?email=${encodeURIComponent(email)}`);
      const checked = await check.json().catch(() => ({}));
      if (!check.ok) {
        setContactError(checked.error ?? "Impossible de continuer. Réessayez.");
        return;
      }
      if (checked.exists) return toPassword();
      const res = await fetch("/api/guest/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: contact.kind,
          firstName,
          lastName,
          email,
          phone: contact.phone,
          // Only a company sends its legal name and billing address: they fill the contract.
          ...(isCompany
            ? {
                company: contact.company,
                billingAddress: contact.billingAddress,
                billingCity: contact.billingCity,
                billingProvince: contact.billingProvince,
                billingPostalCode: contact.billingPostalCode,
              }
            : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409 && data.code === "account_exists") return toPassword();
      if (!res.ok) {
        setContactError(data.error ?? "Impossible de continuer. Réessayez.");
        return;
      }
      const signedIn = await signIn("guest-session", { token: data.token, redirect: false });
      if (signedIn?.error) {
        setContactError("Impossible de continuer. Veuillez réessayer.");
        return;
      }
      leaving = true;
      router.push(`/reservation/new?${next}`);
    } catch {
      setContactError("La connexion a échoué. Vérifiez-la, puis réessayez : vos dates sont conservées.");
    } finally {
      if (!leaving) setSubmitting(false);
    }
  }

  return (
    <section id="disponibilites" className="mb-16 scroll-mt-6 rounded-3xl bg-gradient-to-br from-white to-tint-40/40 p-4 ring-1 ring-border-light sm:p-8">
      <h2 className="mb-1 text-2xl font-semibold tracking-tight sm:text-3xl">Disponibilités et réservation</h2>
      <p className="mb-6 max-w-2xl text-[14px] text-body">
        Choisissez un modèle, puis votre date de ramassage et votre date de retour. Le prix s&apos;affiche tout de suite, sans
        rien à remplir.
      </p>

      <div role="radiogroup" aria-labelledby={modelLabelId} className="mb-6 flex flex-wrap gap-2">
        <span id={modelLabelId} className="sr-only">
          Modèle de remorque
        </span>
        {CATALOGUE.map((item) => (
          <button
            key={item.size}
            type="button"
            role="radio"
            aria-checked={size === item.size}
            onClick={() => choose(item.size)}
            className={`rounded-full border px-4 py-2 text-left text-[13px] transition-colors ${
              size === item.size ? "border-navy bg-navy text-white" : "border-border bg-white text-foreground hover:bg-hover"
            }`}
          >
            <span className="font-semibold">Remorque {modelName(item.size)}</span>
            <span className={`ml-2 ${size === item.size ? "text-white/80" : "text-muted"}`}>{item.tempRangeLabel}</span>
          </button>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-border-light sm:p-5">
          {loadFailed && !calendar ? (
            <div role="alert" className="flex flex-col items-start gap-3 py-6 text-[14px]">
              <p>Les disponibilités ne se sont pas chargées. Vérifiez votre connexion, puis réessayez.</p>
              <button type="button" onClick={() => setAttempt((n) => n + 1)} className={buttonClassName("default", "md")}>
                <RefreshCw size={14} /> Réessayer
              </button>
              <p className="text-[12px] text-muted">
                Vous pouvez aussi nous joindre au{" "}
                <a href="tel:+15818892093" className="text-navy underline">
                  581 889-2093
                </a>
                .
              </p>
            </div>
          ) : !data || !shown ? (
            <div role="status" className="flex h-72 items-center justify-center text-[13px] text-muted">
              Chargement des disponibilités…
            </div>
          ) : (
            <>
              <div className="mb-3 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => shown && setView(shiftMonth(shown.year, shown.month, -1))}
                  disabled={!canGoBack}
                  aria-label="Mois précédent"
                  className="flex h-11 w-11 items-center justify-center rounded-full border border-border bg-white hover:bg-hover disabled:opacity-35"
                >
                  <ChevronLeft size={18} />
                </button>
                <span className="text-[12px] text-muted">Remorque {modelName(size)}</span>
                <button
                  type="button"
                  onClick={() => shown && setView(shiftMonth(shown.year, shown.month, 1))}
                  disabled={!canGoForward}
                  aria-label="Mois suivant"
                  className="flex h-11 w-11 items-center justify-center rounded-full border border-border bg-white hover:bg-hover disabled:opacity-35"
                >
                  <ChevronRight size={18} />
                </button>
              </div>

              <div ref={gridRef} onKeyDown={onGridKeyDown} className="grid gap-8 md:grid-cols-2">
                <Month year={shown.year} month={shown.month} data={data} selection={selection} onPick={handlePick} />
                <div className="hidden md:block">
                  {(() => {
                    const next = shiftMonth(shown.year, shown.month, 1);
                    return <Month year={next.year} month={next.month} data={data} selection={selection} onPick={handlePick} />;
                  })()}
                </div>
              </div>

              <div aria-live="polite" className="mt-3 min-h-5 text-[13px] text-red-700">
                {hint}
              </div>

              <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2 border-t border-border-light pt-4 text-[12px] text-body">
                <Swatch className="border border-border bg-white">Disponible</Swatch>
                <Swatch className="[background:repeating-linear-gradient(135deg,#d5dde1_0_3px,#fff_3px_6px)] ring-1 ring-border">Indisponible (barré)</Swatch>
                <Swatch className="bg-navy">Ramassage et retour</Swatch>
                <Swatch className="bg-tint-40">Période choisie</Swatch>
              </div>
              <p className="mt-2 flex items-start gap-1.5 text-[11px] text-muted">
                <Info size={13} className="mt-0.5 shrink-0" />
                Un jour barré peut quand même servir de jour de retour : une remorque rapportée le matin peut repartir le
                jour même. Une période n&apos;est disponible que si la même remorque est libre pendant toute sa durée.
              </p>

              <form id={formId} onSubmit={handleReserve} className="mt-6 border-t border-border-light pt-5">
                <h3 className="mb-1 text-[15px] font-semibold">Vos coordonnées</h3>
                <p className="mb-3 text-[12px] text-muted">
                  Aucun compte à créer : votre nom, votre courriel et un numéro où vous joindre suffisent pour réserver.
                </p>
                <div role="radiogroup" aria-labelledby={kindLabelId} className="mb-4 flex flex-wrap gap-2">
                  <span id={kindLabelId} className="sr-only">
                    Vous réservez en tant que
                  </span>
                  {CONTACT_KINDS.map((item) => (
                    <button
                      key={item.kind}
                      type="button"
                      role="radio"
                      aria-checked={contact.kind === item.kind}
                      onClick={() => setContact((c) => ({ ...c, kind: item.kind }))}
                      className={`rounded-full border px-4 py-2 text-[13px] font-semibold transition-colors ${
                        contact.kind === item.kind ? "border-navy bg-navy text-white" : "border-border bg-white text-foreground hover:bg-hover"
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                <div className="grid gap-x-3 sm:grid-cols-2">
                  {isCompany && (
                    <div className="sm:col-span-2">
                      <Field label="Nom légal de l'entreprise">
                        <Input
                          name="company"
                          autoComplete="organization"
                          value={contact.company}
                          onChange={setField("company")}
                          placeholder="Les Délices de Marie inc."
                          maxLength={120}
                          required
                        />
                      </Field>
                    </div>
                  )}
                  <Field label={isCompany ? "Prénom du responsable" : "Prénom"}>
                    <Input
                      name="firstName"
                      autoComplete="given-name"
                      value={contact.firstName}
                      onChange={setField("firstName")}
                      placeholder="Jean"
                      maxLength={80}
                      required
                    />
                  </Field>
                  <Field label={isCompany ? "Nom du responsable" : "Nom"}>
                    <Input
                      name="lastName"
                      autoComplete="family-name"
                      value={contact.lastName}
                      onChange={setField("lastName")}
                      placeholder="Tremblay"
                      maxLength={80}
                      required
                    />
                  </Field>
                  <Field label="Courriel">
                    <Input
                      name="email"
                      type="email"
                      autoComplete="email"
                      value={contact.email}
                      onChange={setField("email")}
                      placeholder="jean@exemple.com"
                      required
                    />
                  </Field>
                  <Field label="Téléphone">
                    <Input
                      name="phone"
                      type="tel"
                      autoComplete="tel"
                      value={contact.phone}
                      onChange={setField("phone")}
                      placeholder="418 555-0100"
                      minLength={7}
                      maxLength={40}
                      required
                    />
                  </Field>
                  {isCompany && (
                    <>
                      <div className="sm:col-span-2">
                        <Field label="Adresse de facturation">
                          <Input
                            name="billingAddress"
                            autoComplete="street-address"
                            value={contact.billingAddress}
                            onChange={setField("billingAddress")}
                            placeholder="1005, rue du Parc-Industriel"
                            maxLength={200}
                            required
                          />
                        </Field>
                      </div>
                      <Field label="Ville">
                        <Input
                          name="billingCity"
                          autoComplete="address-level2"
                          value={contact.billingCity}
                          onChange={setField("billingCity")}
                          placeholder="Lévis"
                          maxLength={100}
                          required
                        />
                      </Field>
                      <div className="grid grid-cols-2 gap-x-3">
                        <Field label="Province">
                          <Input
                            name="billingProvince"
                            autoComplete="address-level1"
                            value={contact.billingProvince}
                            onChange={setField("billingProvince")}
                            maxLength={60}
                            required
                          />
                        </Field>
                        <Field label="Code postal">
                          <Input
                            name="billingPostalCode"
                            autoComplete="postal-code"
                            value={contact.billingPostalCode}
                            onChange={setField("billingPostalCode")}
                            placeholder="G6Z 1C5"
                            maxLength={20}
                            required
                          />
                        </Field>
                      </div>
                    </>
                  )}
                </div>
                {contactError && (
                  <div role="alert" className="mb-1 text-[13px] text-red-700">
                    {contactError}
                  </div>
                )}
                {selected?.available ? (
                  // On a phone the summary sits below this form: the button is repeated here, under the fields.
                  <button type="submit" disabled={submitting} className={buttonClassName("cta", "md", "mt-1 w-full justify-center lg:hidden")}>
                    {submitting ? "Un instant…" : "Continuer ma réservation"}
                  </button>
                ) : (
                  <p className="text-[12px] text-muted">Choisissez d&apos;abord une période disponible dans le calendrier.</p>
                )}
              </form>
            </>
          )}
        </div>

        <aside aria-label="Résumé de la location" className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-border-light lg:self-start">
          <div className="mb-3 text-[15px] font-semibold">Votre location</div>
          <dl className="mb-4 space-y-1.5 text-[13px]">
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Modèle</dt>
              <dd>Remorque {modelName(size)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Ramassage</dt>
              <dd>{pickup ? shortDay.format(atNoon(pickup)) : "À choisir"}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Retour</dt>
              <dd>{ret ? shortDay.format(atNoon(ret)) : pickup ? "À choisir" : "—"}</dd>
            </div>
          </dl>

          {!pickup || !ret ? (
            <p className="text-[13px] text-muted">
              {pickup ? "Choisissez maintenant votre date de retour dans le calendrier." : "Choisissez votre date de ramassage dans le calendrier."}
            </p>
          ) : !quote ? (
            <p role="status" className="text-[13px] text-muted">
              Vérification de la disponibilité…
            </p>
          ) : quote.status === "error" || !quote.data ? (
            <div role="alert" className="text-[13px]">
              <p className="mb-2">Impossible de vérifier cette période pour le moment.</p>
              <button type="button" onClick={() => setQuoteAttempt((n) => n + 1)} className={buttonClassName("default", "sm")}>
                <RefreshCw size={13} /> Réessayer
              </button>
            </div>
          ) : (
            <>
              {selected?.available ? (
                <>
                  <div role="status" className="mb-3 rounded-lg bg-green-50 px-3 py-2 text-[13px] font-medium text-green-800">
                    ✓ La remorque {modelName(size)} est disponible pour cette période.
                  </div>
                  <dl className="mb-3 space-y-1.5 border-t border-border-light pt-3 text-[13px] tabular-nums">
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted">Durée facturée</dt>
                      <dd>
                        {selected.nights} jour{selected.nights > 1 ? "s" : ""}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted">Location</dt>
                      <dd>{money(selected.rentalCents)}</dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted">TPS (5 %)</dt>
                      <dd>{money(selected.gstCents)}</dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted">TVQ (9,975 %)</dt>
                      <dd>{money(selected.qstCents)}</dd>
                    </div>
                    <div className="flex justify-between gap-3 border-t border-border-light pt-2 text-[15px] font-semibold">
                      <dt>Total</dt>
                      <dd>{money(selected.totalCents)}</dd>
                    </div>
                  </dl>
                  <p className="mb-1 text-[12px] text-muted">
                    Transport (livraison ou récupération) en sus, selon l&apos;adresse : calculé à l&apos;étape suivante.
                  </p>
                  <p className="mb-4 rounded-lg bg-subtle px-3 py-2 text-[12px] text-muted">
                    <span className="font-medium text-foreground">Dépôt de sécurité : {money(selected.depositCents)}.</span> Il est
                    seulement retenu sur votre carte (jamais débité) et libéré après le retour de la remorque. Il n&apos;est pas inclus
                    dans le total ci-dessus.
                  </p>
                  <button
                    type="submit"
                    form={formId}
                    disabled={submitting}
                    className={buttonClassName("cta", "md", "w-full justify-center")}
                  >
                    {submitting ? "Un instant…" : "Continuer ma réservation"}
                  </button>
                </>
              ) : (
                <div role="status" className="text-[13px]">
                  <div className="mb-3 rounded-lg bg-amber-50 px-3 py-2 font-medium text-amber-900">
                    La remorque {modelName(size)} n&apos;est pas disponible pour toute cette période.
                  </div>
                  {quote.data.suggestion && (
                    <button
                      type="button"
                      onClick={() => {
                        const next = quote.data?.suggestion;
                        if (next) {
                          setSelection({ pickup: next.start, ret: next.end });
                          if (shown && next.start.slice(0, 7) !== `${shown.year}-${String(shown.month).padStart(2, "0")}`) {
                            setView({ year: Number(next.start.slice(0, 4)), month: Number(next.start.slice(5, 7)) });
                          }
                        }
                      }}
                      className={buttonClassName("default", "sm", "mb-3 w-full justify-center")}
                    >
                      Même durée : du {shortDay.format(atNoon(quote.data.suggestion.start))} au {shortDay.format(atNoon(quote.data.suggestion.end))}
                    </button>
                  )}
                  {others.length === 0 && (
                    <p className="text-[12px] text-muted">
                      Aucun autre modèle n&apos;est libre à ces dates. Essayez une autre période ou appelez-nous au{" "}
                      <a href="tel:+15818892093" className="text-navy underline">
                        581 889-2093
                      </a>
                      .
                    </p>
                  )}
                </div>
              )}

              {others.length > 0 && (
                <div className="mt-4 border-t border-border-light pt-3">
                  <div className="mb-2 text-[12px] font-medium text-muted">Libre aux mêmes dates</div>
                  {others.map((option) => (
                    <button
                      key={option.size}
                      type="button"
                      onClick={() => {
                        setSize(option.size);
                        setHint(null);
                      }}
                      className="mb-2 flex w-full items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-left text-[13px] hover:bg-hover"
                    >
                      <span>
                        Remorque {modelName(option.size)}
                        <span className="block text-[11px] text-muted">{CATALOGUE.find((item) => item.size === option.size)?.tempRangeLabel}</span>
                      </span>
                      <span className="tabular-nums">{money(option.totalCents)} <span className="text-[11px] text-muted">taxes incl.</span></span>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
          {catalogue && !pickup && <p className="mt-4 text-[11px] text-muted">{catalogue.idealFor}.</p>}
        </aside>
      </div>
    </section>
  );
}
