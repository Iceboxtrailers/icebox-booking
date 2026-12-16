"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";

// A real signature is at least this long, in CSS pixels: a tap or a stray dot is not one.
const MIN_LENGTH = 40;
const INK = "#1B2733";

// The client signs with a finger on the phone. `onChange` gets the PNG (as a data URL) once the signature is long
// enough, and null when it is cleared.
export function SignatureCanvas({ onChange, label }: { onChange: (png: string | null) => void; label: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const length = useRef(0);
  const [signed, setSigned] = useState(false);

  // The drawing surface follows the width shown, at the screen's density, so the line stays sharp.
  const prepare = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const { width, height } = canvas.getBoundingClientRect();
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.scale(ratio, ratio);
    ctx.lineWidth = 2.4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = INK;
  }, []);

  useEffect(() => {
    prepare();
  }, [prepare]);

  const point = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  function clear() {
    prepare();
    length.current = 0;
    setSigned(false);
    onChange(null);
  }

  return (
    <div>
      <div className="relative">
        <canvas
          ref={canvasRef}
          aria-label={label}
          role="img"
          className="h-40 w-full touch-none rounded-lg border border-border bg-white"
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            drawing.current = true;
            last.current = point(event);
          }}
          onPointerMove={(event) => {
            if (!drawing.current || !last.current) return;
            const ctx = event.currentTarget.getContext("2d");
            const next = point(event);
            if (!ctx) return;
            ctx.beginPath();
            ctx.moveTo(last.current.x, last.current.y);
            ctx.lineTo(next.x, next.y);
            ctx.stroke();
            length.current += Math.hypot(next.x - last.current.x, next.y - last.current.y);
            last.current = next;
          }}
          onPointerUp={(event) => {
            drawing.current = false;
            last.current = null;
            if (length.current >= MIN_LENGTH) {
              setSigned(true);
              onChange(event.currentTarget.toDataURL("image/png"));
            }
          }}
          onPointerCancel={() => {
            drawing.current = false;
            last.current = null;
          }}
        />
        {!signed && (
          <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-[13px] text-muted">
            Signez ici avec le doigt
          </span>
        )}
        <span aria-hidden className="pointer-events-none absolute bottom-8 left-6 right-6 border-b border-dashed border-border" />
      </div>
      <button type="button" onClick={clear} className="mt-1.5 inline-flex items-center gap-1 text-[12px] text-muted hover:text-foreground">
        <RotateCcw size={13} aria-hidden /> Effacer la signature
      </button>
    </div>
  );
}
