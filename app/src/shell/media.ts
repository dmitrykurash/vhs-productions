import { useEffect, useState } from "react";
import type { ExportModule } from "../types";

/** The page's widths, as the stylesheet has them: one column (the phone) up to PHONE px. */
export const PHONE = "(max-width: 680px)";
/** No hover, a finger: the "+" of every row is always shown, and the words say tap. */
export const TOUCH = "(hover: none) and (pointer: coarse)";

const matches = (q: string) => {
  try {
    return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(q).matches;
  } catch {
    return false;
  }
};

/** Whether a media query holds, and again whenever that changes. */
export const useMedia = (q: string) => {
  const [on, setOn] = useState(() => matches(q));
  useEffect(() => {
    let list: MediaQueryList | null = null;
    try {
      list = window.matchMedia(q);
    } catch {
      return;
    }
    const on = () => setOn(list!.matches);
    on();
    list.addEventListener?.("change", on);
    return () => list?.removeEventListener?.("change", on);
  }, [q]);
  return on;
};

/**
 * The export module (app/src/export), loaded the first time it is needed (a video chosen, Export
 * pressed): it is a file of its own (app/build.mjs splits it out), so a visit that only looks never
 * fetches it. A failed load is tried again next time.
 */
let exportModule: Promise<ExportModule> | null = null;
export const loadExport = (): Promise<ExportModule> => {
  exportModule ??= import("../export").then(
    (m) => m as ExportModule,
    (e) => {
      exportModule = null;
      throw e;
    },
  );
  return exportModule;
};
