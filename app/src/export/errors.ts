/**
 * Failures of an export. Every rejection of `probe` and `exportVideo` carries a message a visitor can
 * read and act on: an ExportError is one written here; a side's own rejection goes through as it is;
 * anything else (the browser's codecs, the library) is put into a sentence with its own words after it.
 */

export class ExportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExportError";
  }
}

/** The browser's or the library's own words for a failure, short, for the end of a sentence. */
export const detailOf = (e: unknown): string => {
  const raw = e instanceof Error ? e.message || e.name : typeof e === "string" ? e : (() => {
    try {
      return JSON.stringify(e);
    } catch {
      return String(e);
    }
  })();
  const one = String(raw ?? "").replace(/\s+/g, " ").trim();
  return one.length > 220 ? `${one.slice(0, 217)}...` : one;
};

/** A sentence for the visitor, with the technical words in brackets when there are any. */
export const withDetail = (sentence: string, e: unknown) => {
  const d = detailOf(e);
  return new ExportError(d ? `${sentence} (${d})` : sentence);
};

export const isAbortError = (e: unknown) => typeof e === "object" && e !== null && (e as { name?: unknown }).name === "AbortError";

/** The AbortError an aborted export rejects with: the signal's own reason when it is one. */
export const abortError = (signal: AbortSignal): Error => {
  const r = signal.reason as unknown;
  if (isAbortError(r) && r instanceof Error) return r;
  return new DOMException("The export was stopped.", "AbortError");
};
