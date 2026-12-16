"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PhotoKind } from "@/lib/inspections/checklist";
import { UploadError, forgetQueued, queuedFor, saveQueued, uploadPhoto, type QueuedPhoto } from "@/lib/inspections/client/queue";
import type { PhotoView } from "@/lib/inspections/view-types";

// A photo of this phone not yet in SharePoint, shown from the phone's own copy.
export type LocalPhoto = {
  slot: string;
  kind: PhotoKind;
  pointId: string | null;
  url: string;
  state: "waiting" | "sending" | "failed";
  progress: number;
  error: string | null;
};

const AT_ONCE = 2;
const BACKOFF_SECONDS = [5, 15, 30, 60];

// Sends the photos of an inspection to SharePoint, two at a time, in the background; a failure is tried again later
// (5 s, 15 s, 30 s, then every minute, and as soon as the network comes back). `onUploaded` gets each photo SharePoint
// confirmed.
export function useUploadQueue(inspectionId: string, onUploaded: (photo: PhotoView) => void, onDropped: (message: string) => void) {
  const [local, setLocal] = useState<Record<string, LocalPhoto>>({});
  const [online, setOnline] = useState(true);
  const records = useRef(new Map<string, QueuedPhoto>());
  const sending = useRef(new Set<string>());
  const attempts = useRef(new Map<string, number>());
  const blockedUntil = useRef(new Map<string, number>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const callbacks = useRef({ onUploaded, onDropped });
  const pumpRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    callbacks.current = { onUploaded, onDropped };
  });

  const patch = useCallback((slot: string, change: Partial<LocalPhoto>) => {
    setLocal((prev) => (prev[slot] ? { ...prev, [slot]: { ...prev[slot], ...change } } : prev));
  }, []);

  const drop = useCallback((slot: string) => {
    records.current.delete(slot);
    attempts.current.delete(slot);
    blockedUntil.current.delete(slot);
    setLocal((prev) => {
      if (!prev[slot]) return prev;
      const next = { ...prev };
      URL.revokeObjectURL(next[slot].url);
      delete next[slot];
      return next;
    });
  }, []);

  const schedule = useCallback((ms: number) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => pumpRef.current(), ms);
  }, []);

  const send = useCallback(
    (slot: string, record: QueuedPhoto) => {
      sending.current.add(slot);
      patch(slot, { state: "sending", progress: 0, error: null });
      uploadPhoto(record, (progress) => patch(slot, { progress }))
        .then(async (photo) => {
          sending.current.delete(slot);
          // Taken again while this one was on its way: the newer one goes next.
          if (records.current.get(slot)?.takenAt === record.takenAt) {
            await forgetQueued(record.key);
            drop(slot);
          }
          callbacks.current.onUploaded(photo);
        })
        .catch(async (error: unknown) => {
          sending.current.delete(slot);
          const failure = error instanceof UploadError ? error : new UploadError("Envoi interrompu", true);
          if (failure.drop) {
            await forgetQueued(record.key);
            drop(slot);
            callbacks.current.onDropped(failure.message);
            return;
          }
          if (failure.retry) {
            const n = (attempts.current.get(slot) ?? 0) + 1;
            attempts.current.set(slot, n);
            const wait = BACKOFF_SECONDS[Math.min(n - 1, BACKOFF_SECONDS.length - 1)] * 1000;
            blockedUntil.current.set(slot, Date.now() + wait);
            schedule(wait);
          } else {
            blockedUntil.current.set(slot, Number.POSITIVE_INFINITY);
          }
          patch(slot, { state: "failed", error: failure.message });
        })
        .finally(() => pumpRef.current());
    },
    [drop, patch, schedule],
  );

  const pump = useCallback(() => {
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    const now = Date.now();
    for (const [slot, record] of records.current) {
      if (sending.current.size >= AT_ONCE) break;
      if (sending.current.has(slot) || (blockedUntil.current.get(slot) ?? 0) > now) continue;
      send(slot, record);
    }
  }, [send]);

  useEffect(() => {
    pumpRef.current = pump;
  }, [pump]);

  // What this phone still had to send for this inspection (the page was closed, the phone slept).
  useEffect(() => {
    let cancelled = false;
    void queuedFor(inspectionId).then((stored) => {
      if (cancelled || stored.length === 0) return;
      const shown: Record<string, LocalPhoto> = {};
      for (const record of stored) {
        if (records.current.has(record.slot)) continue;
        records.current.set(record.slot, record);
        shown[record.slot] = {
          slot: record.slot,
          kind: record.kind,
          pointId: record.pointId,
          url: URL.createObjectURL(record.blob),
          state: "waiting",
          progress: 0,
          error: null,
        };
      }
      setLocal((prev) => ({ ...shown, ...prev }));
      pumpRef.current();
    });
    return () => {
      cancelled = true;
    };
  }, [inspectionId]);

  useEffect(() => {
    const update = () => {
      setOnline(navigator.onLine);
      if (navigator.onLine) {
        for (const [slot, until] of blockedUntil.current) if (until !== Number.POSITIVE_INFINITY) blockedUntil.current.delete(slot);
        pumpRef.current();
      }
    };
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  // Frees the phone's copies when the page goes away.
  const shownRef = useRef(local);
  useEffect(() => {
    shownRef.current = local;
  }, [local]);
  useEffect(() => () => Object.values(shownRef.current).forEach((photo) => URL.revokeObjectURL(photo.url)), []);

  const add = useCallback(
    async (input: { kind: PhotoKind; slot: string; pointId: string | null; blob: Blob; takenAt: string }) => {
      const record: QueuedPhoto = { key: `${inspectionId}:${input.slot}`, inspectionId, ...input };
      await saveQueued(record);
      records.current.set(input.slot, record);
      attempts.current.delete(input.slot);
      blockedUntil.current.delete(input.slot);
      const url = URL.createObjectURL(input.blob);
      setLocal((prev) => {
        if (prev[input.slot]) URL.revokeObjectURL(prev[input.slot].url);
        const keepSending = sending.current.has(input.slot);
        return {
          ...prev,
          [input.slot]: {
            slot: input.slot,
            kind: input.kind,
            pointId: input.pointId,
            url,
            state: keepSending ? "sending" : "waiting",
            progress: 0,
            error: null,
          },
        };
      });
      pumpRef.current();
    },
    [inspectionId],
  );

  // A photo of this phone not sent yet, given up (a close-up taken by mistake).
  const remove = useCallback(
    async (slot: string) => {
      const record = records.current.get(slot);
      if (!record || sending.current.has(slot)) return false;
      await forgetQueued(record.key);
      drop(slot);
      return true;
    },
    [drop],
  );

  const retryNow = useCallback(() => {
    blockedUntil.current.clear();
    pumpRef.current();
  }, []);

  const isSending = useCallback((slot: string) => sending.current.has(slot), []);

  return { local, online, add, remove, retryNow, isSending };
}
