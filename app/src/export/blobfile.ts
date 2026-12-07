/**
 * The file being written, as pieces of Blob placed by byte position. The muxer writes mostly at the
 * end, and at its close goes back to fill in what it reserved at the front (an MP4's index, a WebM's
 * duration and cues). Keeping the pieces as Blobs keeps the file out of the page's own memory (the
 * browser may hold Blob data elsewhere, Chrome on disk), and the finished file is one Blob made of the
 * pieces, without a second copy in an ArrayBuffer.
 */

type Seg = { start: number; end: number; blob: Blob };

export class BlobFile {
  private segs: Seg[] = [];
  private bytes = 0;

  /** Bytes from the start to the end of the furthest write. */
  get size() {
    return this.bytes;
  }

  /** How many pieces it is made of (for the check). */
  get pieces() {
    return this.segs.length;
  }

  write(data: Uint8Array, position: number) {
    if (!Number.isInteger(position) || position < 0) throw new Error(`BlobFile: a write at ${position}.`);
    if (data.byteLength === 0) return;
    // the Blob is a copy, made now: the writer may reuse its array
    const blob = new Blob([data as Uint8Array<ArrayBuffer>]);
    const start = position, end = position + data.byteLength;
    const segs = this.segs;
    const last = segs[segs.length - 1];
    if (!last || start >= last.end) {
      segs.push({ start, end, blob });
    } else {
      // the first piece that ends after `start`
      let lo = 0, hi = segs.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (segs[mid].end <= start) lo = mid + 1;
        else hi = mid;
      }
      const kept: Seg[] = [];
      let k = lo;
      for (; k < segs.length && segs[k].start < end; k++) {
        const s = segs[k];
        if (s.start < start) kept.push({ start: s.start, end: start, blob: s.blob.slice(0, start - s.start) });
        if (s.end > end) kept.push({ start: end, end: s.end, blob: s.blob.slice(end - s.start) });
      }
      const before = kept.filter((s) => s.start < start);
      const after = kept.filter((s) => s.start >= end);
      segs.splice(lo, k - lo, ...before, { start, end, blob }, ...after);
    }
    this.bytes = Math.max(this.bytes, end);
  }

  /** The file: its pieces in order, any gap filled with zeros. */
  toBlob(type: string) {
    const parts: Blob[] = [];
    let at = 0;
    for (const s of this.segs) {
      if (s.start > at) parts.push(new Blob([new Uint8Array(s.start - at)]));
      parts.push(s.blob);
      at = s.end;
    }
    return new Blob(parts, { type });
  }

  /** A stream the muxer's StreamTarget writes into ({ type: "write", data, position } chunks). */
  writable() {
    return new WritableStream<{ type: "write"; data: Uint8Array; position: number }>({
      write: (chunk) => {
        if (chunk.type !== "write") throw new Error(`BlobFile: an unknown chunk (${String(chunk.type)}).`);
        this.write(chunk.data, chunk.position);
      },
    });
  }
}
