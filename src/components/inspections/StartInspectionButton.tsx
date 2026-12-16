"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ClipboardCheck, LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/Button";

// Opens the handover or return inspection of a rental: the one already started (on any phone), or a new one.
export function StartInspectionButton({ reservationId, kind, label }: { reservationId: string; kind: "handover" | "return"; label: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setError(null);
    setPending(true);
    try {
      const res = await fetch("/api/admin/inspections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reservationId, kind }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Impossible d'ouvrir l'inspection");
        setPending(false);
        return;
      }
      router.push(`/dashboard/inspections/${data.id}`);
    } catch {
      setError("Pas de réseau : réessayez");
      setPending(false);
    }
  }

  return (
    <div>
      <Button type="button" variant="cta" size="sm" disabled={pending} onClick={() => void start()}>
        {pending ? <LoaderCircle size={14} className="animate-spin" aria-hidden /> : <ClipboardCheck size={14} aria-hidden />}
        {label}
      </Button>
      {error && (
        <p role="alert" className="mt-1 text-[12px] text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
