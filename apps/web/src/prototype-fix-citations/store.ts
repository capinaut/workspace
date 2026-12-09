/** PROTOTYPE, throw away. In-memory state: the writes a fix would make, and the variant in the URL. */
import { useEffect, useState, useSyncExternalStore } from "react";
import type { NoteView } from "@capinaut/contracts";
import { useConnection } from "../connection.tsx";
import type { Write } from "./model.ts";

let writes: ReadonlyArray<Write> = [];
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const logWrite = (write: Write) => {
  writes = [write, ...writes];
  for (const l of listeners) l();
};
export const useWrites = () => useSyncExternalStore(subscribe, () => writes);

export const VARIANTS = [
  { key: "A", name: "Fix in the banner" },
  { key: "B", name: "Fix queue" },
  { key: "C", name: "Source block redline" },
] as const;
export type VariantKey = (typeof VARIANTS)[number]["key"];

const subscribeUrl = (l: () => void) => {
  window.addEventListener("popstate", l);
  window.addEventListener("prototype-variant", l);
  return () => {
    window.removeEventListener("popstate", l);
    window.removeEventListener("prototype-variant", l);
  };
};
// Opening another citation rewrites the query, so the variant sticks for the page's life.
let sticky: VariantKey | undefined;
export const useVariant = (): VariantKey | undefined =>
  useSyncExternalStore(subscribeUrl, () => {
    const v = new URLSearchParams(window.location.search).get("variant");
    if (VARIANTS.some((x) => x.key === v)) sticky = v as VariantKey;
    return sticky;
  });
export const setVariant = (key: VariantKey) => {
  sticky = key;
  const url = new URL(window.location.href);
  url.searchParams.set("variant", key);
  history.replaceState(null, "", url);
  window.dispatchEvent(new Event("prototype-variant"));
};

/** Every evidence note of the Dossier and every calc file they cite, read through the real contract. */
export const useDossierFiles = (dossierId: string) => {
  const connection = useConnection();
  const [files, setFiles] = useState<ReadonlyMap<string, NoteView>>(new Map());
  useEffect(() => {
    const stops: Array<() => void> = [];
    const watched = new Set<string>();
    const watch = (path: string) => {
      if (watched.has(path)) return;
      watched.add(path);
      const w = connection.watchNote(dossierId, path);
      const read = () => {
        const value = w.getSnapshot().state.value;
        if (value === undefined) return;
        setFiles((prev) => new Map(prev).set(path, value));
        for (const c of value.citations) {
          const ref = c.fields["calc"]?.split("#")[0];
          if (ref) watch(ref);
        }
      };
      // A watch the screen already holds has its value now and sends no update for it.
      stops.push(w.subscribe(read));
      read();
    };
    const d = connection.watchDossier(dossierId);
    const readDossier = () => {
      for (const group of d.getSnapshot().state.value?.evidence ?? []) watch(group.latest.path);
    };
    stops.push(d.subscribe(readDossier));
    readDossier();
    return () => {
      for (const stop of stops) stop();
    };
  }, [connection, dossierId]);
  return files;
};
