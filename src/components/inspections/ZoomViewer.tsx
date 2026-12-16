"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";

export type ZoomPair = { title: string; handover: string | null; return: string | null };

type Transform = { scale: number; x: number; y: number };
const NONE: Transform = { scale: 1, x: 0, y: 0 };

// A pair of photos (handover, return) on the whole screen: a toggle shows one then the other at the same place and the
// same zoom, to see what changed; pinch or double-tap to zoom, drag to move.
export function ZoomViewer({ pairs, start, onClose }: { pairs: ZoomPair[]; start: number; onClose: () => void }) {
  const [index, setIndex] = useState(start);
  const [side, setSide] = useState<"handover" | "return">("return");
  const [t, setT] = useState<Transform>(NONE);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ dist: number; mid: { x: number; y: number }; from: Transform } | null>(null);
  const lastTap = useRef(0);
  const pair = pairs[index];
  const shown = side === "handover" ? pair.handover : pair.return;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      if (event.key === "ArrowRight") setIndex((i) => Math.min(pairs.length - 1, i + 1));
      if (event.key === "ArrowLeft") setIndex((i) => Math.max(0, i - 1));
      if (event.key === " ") {
        event.preventDefault();
        setSide((s) => (s === "handover" ? "return" : "handover"));
      }
    };
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose, pairs.length]);

  const go = (next: number) => {
    setIndex(next);
    setT(NONE);
  };

  const list = () => [...pointers.current.values()];
  const distance = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
  const middle = (a: { x: number; y: number }, b: { x: number; y: number }) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

  return (
    <div role="dialog" aria-modal="true" aria-label={`Comparer : ${pair.title}`} className="fixed inset-0 z-[60] flex flex-col bg-black text-white">
      <div className="flex items-center gap-2 px-3 py-2">
        <span className="min-w-0 flex-1 truncate text-[14px] font-medium">{pair.title}</span>
        <button type="button" onClick={onClose} aria-label="Fermer" className="rounded-md p-2 hover:bg-white/10">
          <X size={20} aria-hidden />
        </button>
      </div>
      <div
        className="relative flex-1 touch-none overflow-hidden"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
          const [a, b] = list();
          if (b) gesture.current = { dist: distance(a, b), mid: middle(a, b), from: t };
          else {
            const now = Date.now();
            if (now - lastTap.current < 300) setT((cur) => (cur.scale > 1 ? NONE : { scale: 2.5, x: 0, y: 0 }));
            lastTap.current = now;
            gesture.current = { dist: 0, mid: { x: event.clientX, y: event.clientY }, from: t };
          }
        }}
        onPointerMove={(event) => {
          if (!pointers.current.has(event.pointerId) || !gesture.current) return;
          pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
          const [a, b] = list();
          const g = gesture.current;
          if (b && g.dist > 0) {
            const mid = middle(a, b);
            const scale = Math.min(6, Math.max(1, g.from.scale * (distance(a, b) / g.dist)));
            setT({ scale, x: g.from.x + mid.x - g.mid.x, y: g.from.y + mid.y - g.mid.y });
          } else if (!b && g.from.scale > 1) {
            setT({ ...g.from, x: g.from.x + a.x - g.mid.x, y: g.from.y + a.y - g.mid.y });
          }
        }}
        onPointerUp={(event) => {
          pointers.current.delete(event.pointerId);
          const [a] = list();
          gesture.current = a ? { dist: 0, mid: a, from: t } : null;
          if (t.scale < 1.05) setT(NONE);
        }}
        onPointerCancel={(event) => {
          pointers.current.delete(event.pointerId);
          gesture.current = null;
        }}
      >
        {shown ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={shown}
            alt={`${pair.title} — ${side === "handover" ? "à la remise" : "au retour"}`}
            draggable={false}
            className="absolute inset-0 h-full w-full select-none object-contain"
            style={{ transform: `translate(${t.x}px, ${t.y}px) scale(${t.scale})`, transformOrigin: "center" }}
          />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center text-[14px] text-white/70">
            Pas de photo {side === "handover" ? "à la remise" : "au retour"}
          </div>
        )}
      </div>
      <div className="flex items-center gap-2 px-3 py-3">
        <button
          type="button"
          aria-label="Vue précédente"
          disabled={index === 0}
          onClick={() => go(index - 1)}
          className="rounded-md p-2 hover:bg-white/10 disabled:opacity-30"
        >
          <ChevronLeft size={22} aria-hidden />
        </button>
        <div role="group" aria-label="Photo affichée" className="mx-auto flex overflow-hidden rounded-lg border border-white/40 text-[14px]">
          {(["handover", "return"] as const).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={side === value}
              onClick={() => setSide(value)}
              className={`px-5 py-2.5 font-medium ${side === value ? "bg-white text-black" : "text-white"}`}
            >
              {value === "handover" ? "Remise" : "Retour"}
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-label="Vue suivante"
          disabled={index === pairs.length - 1}
          onClick={() => go(index + 1)}
          className="rounded-md p-2 hover:bg-white/10 disabled:opacity-30"
        >
          <ChevronRight size={22} aria-hidden />
        </button>
      </div>
    </div>
  );
}
