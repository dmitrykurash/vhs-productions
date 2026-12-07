import React, { useCallback, useEffect, useRef, useState } from "react";
import { bytesWords, clock, exportSize, lengthWords, timeLeft } from "../stack";
import { EXPORT_MAX_SECONDS, EXPORT_SIZES, FPS_OUT, type EffectMeta, type ExportProgress, type ExportResult, type FootageDef, type Layer, type Side } from "../types";
import { BarButton, Dropdown, Progress, Stretch, Switch } from "./controls";
import { loadExport } from "./media";
import { messageOf, type Said } from "./upload";

/**
 * Making a file of what the page shows (types.ts, FOURTH ROUND). The panel takes the place of the
 * settings column: what will be made and from which stretch, then RENDER. While the module draws the
 * frames the live views are unmounted (the stage shows the progress in their place, with CANCEL),
 * and mounted again once it has settled, whatever the outcome. Then DOWNLOAD (an <a download> of an
 * object URL, revoked when the panel is left), or the failure in the module's words.
 */

export type Ability = { ok: true } | { ok: false; why: string } | null;

type Job = { footage: FootageDef; engine: Layer[]; reel: Layer[]; width: number; height: number; from: number; to: number; sound: boolean };

export type ExportState =
  | { phase: "setup" }
  | { phase: "running"; run: number; job: Job; progress: ExportProgress; left: number | null }
  | { phase: "done"; result: ExportResult; url: string }
  | { phase: "error"; message: string; job: Job };

/** How long a piece of footage lasts, in seconds. */
export const lengthOf = (f: FootageDef) =>
  f.kind === "upload" ? Math.max(0, f.upload?.duration ?? 0) : f.kind === "reel" ? Math.max(0, (f.t1 ?? 0) - (f.t0 ?? 0)) : Math.max(0, (f.count ?? 0) / (f.fps || 24));

const isAbort = (e: unknown) => Boolean(e && typeof e === "object" && (e as { name?: string }).name === "AbortError");

export const useExport = ({ sides, say }: { sides: Record<EffectMeta["renderer"], Side>; say: (s: Said) => void }) => {
  const [state, setState] = useState<ExportState>({ phase: "setup" });
  const [ability, setAbility] = useState<Ability>(null);
  const runs = useRef(0);
  const job = useRef<{ run: number; ctl: AbortController; job: Job; started: boolean } | null>(null);
  const url = useRef<string | null>(null);
  const live = useRef({ say, sides });
  live.current = { say, sides };

  const letGo = () => {
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = null;
  };
  useEffect(
    () => () => {
      job.current?.ctl.abort();
      letGo();
    },
    [],
  );

  /** Ask the module whether this browser can make a file (it is loaded now if it was not). */
  const prepare = useCallback(() => {
    loadExport().then(
      (m) => {
        try {
          setAbility(m.canExport());
        } catch (e) {
          setAbility({ ok: false, why: messageOf(e) });
        }
      },
      () => setAbility({ ok: false, why: "The export could not be loaded. Check the connection and try again." }),
    );
  }, []);

  const start = useCallback((j: Job) => {
    if (job.current) return;
    letGo();
    const run = ++runs.current;
    job.current = { run, ctl: new AbortController(), job: j, started: false };
    const frames = Math.max(1, Math.round((j.to - j.from) * FPS_OUT));
    setState({ phase: "running", run, job: j, progress: { stage: "preparing", frame: 0, frames }, left: null });
  }, []);

  // the views are off the stage now (this runs after the drawing that took them off): the module may begin
  const running = state.phase === "running" ? state.run : -1;
  useEffect(() => {
    const j = job.current;
    if (running < 0 || !j || j.run !== running || j.started) return;
    j.started = true;
    /** When the first frame was drawn, for the time left. */
    let firstAt = 0,
      firstFrame = 0;
    const mine = () => job.current === j;
    (async () => {
      try {
        const m = await loadExport();
        const result = await m.exportVideo(
          {
            ...j.job,
            signal: j.ctl.signal,
            onProgress: (p) => {
              if (!mine()) return;
              let left: number | null = null;
              if (p.stage === "rendering") {
                const now = performance.now();
                if (!firstAt && p.frame > 0) {
                  firstAt = now;
                  firstFrame = p.frame;
                } else if (firstAt && p.frame - firstFrame >= 2) left = ((now - firstAt) / 1000 / (p.frame - firstFrame)) * Math.max(0, p.frames - p.frame);
              }
              setState((s) => (s.phase === "running" && s.run === j.run ? { ...s, progress: p, left: left ?? (p.stage === "rendering" ? s.left : null) } : s));
            },
          },
          live.current.sides,
        );
        if (!mine()) return;
        const u = URL.createObjectURL(result.blob);
        url.current = u;
        setState({ phase: "done", result, url: u });
      } catch (e) {
        if (!mine()) return;
        if (isAbort(e)) {
          setState({ phase: "setup" });
          live.current.say({ head: "Export cancelled" });
        } else setState({ phase: "error", message: messageOf(e), job: j.job });
      } finally {
        if (mine()) job.current = null;
      }
    })();
  }, [running]);

  const cancel = useCallback(() => job.current?.ctl.abort(), []);
  /** Back to what will be made (the file made, if any, let go of). */
  const back = useCallback(() => {
    if (job.current) return;
    letGo();
    setState({ phase: "setup" });
  }, []);
  const now = useRef(state);
  now.current = state;
  /** The same file asked for again, after a failure. */
  const retry = useCallback(() => {
    const s = now.current;
    if (s.phase === "error") start(s.job);
  }, [start]);

  return { state, ability, prepare, start, cancel, back, retry };
};

/** "PREPARING…", "RENDERING · FRAME 132 OF 300", "FINISHING THE FILE…" */
const stageWords = (p: ExportProgress) =>
  p.stage === "preparing" ? "Preparing…" : p.stage === "finishing" ? "Finishing the file…" : `Rendering · frame ${Math.min(p.frames, Math.max(0, p.frame))} of ${p.frames}`;
const doneOf = (p: ExportProgress) => (p.stage === "preparing" ? 0 : p.stage === "finishing" ? 1 : p.frames > 0 ? p.frame / p.frames : 0);

/** The progress, with Cancel, in the picture's place (the panel says only what is being made). */
export const ExportRunning: React.FC<{ state: Extract<ExportState, { phase: "running" }>; onCancel: () => void }> = ({ state, onCancel }) => (
  <div className="export-run" data-export-run={state.progress.stage}>
    <div className="export-run-head">
      <span className="export-run-words" data-export-stage="">
        {stageWords(state.progress)}
      </span>
      {state.left !== null ? <span className="export-run-left">about {timeLeft(state.left)} left</span> : null}
    </div>
    <Progress value={doneOf(state.progress)} label="Rendering" data={{ "data-export-progress": "" }} />
    <BarButton onClick={onCancel} data={{ "data-export-cancel": "" }}>
      Cancel
    </BarButton>
    <p className="export-text">Keep this tab in front: browsers slow hidden tabs down.</p>
  </div>
);

/** A fact as a bar: its name at the left, what it is at the right. */
const Fact: React.FC<{ label: string; children: React.ReactNode; data?: Record<`data-${string}`, string> }> = ({ label, children, data }) => (
  <div className="bar fact" {...data}>
    <span className="bar-label">{label}</span>
    <span className="bar-value">{children}</span>
  </div>
);

export const ExportPanel: React.FC<{
  state: ExportState;
  ability: Ability;
  footage: FootageDef;
  engine: Layer[];
  reel: Layer[];
  /** The long side the page draws at now (its quality): the size the panel starts at. */
  long: number;
  /** Width over height of the picture (what the sides draw): the file's shape. */
  aspect: number;
  /** The picture is cut by the centre now (fill): the panel says the file holds it whole. */
  cropped?: boolean;
  onStart: (j: Job) => void;
  onBack: () => void;
  onRetry: () => void;
  onClose: () => void;
}> = ({ state, ability, footage, engine, reel, long: firstLong, aspect, cropped, onStart, onBack, onRetry, onClose }) => {
  const length = lengthOf(footage);
  const most = Math.min(EXPORT_MAX_SECONDS, length || EXPORT_MAX_SECONDS);
  const sizes = EXPORT_SIZES as readonly number[];
  const [long, setLong] = useState(() => (sizes.includes(firstLong) ? firstLong : sizes[sizes.length - 1]));
  const [span, setSpan] = useState({ key: "", from: 0, to: most });
  const [sound, setSound] = useState(true);
  // another footage (or the same one with another length): the stretch starts again at its start
  const key = `${footage.id}:${length}`;
  let { from, to } = span;
  if (span.key !== key) {
    from = 0;
    to = most;
    setSpan({ key, from, to });
  }
  const size = exportSize(long, aspect);
  const frames = Math.max(1, Math.round((to - from) * FPS_OUT));
  const hasSound = Boolean(footage.upload?.audio);
  const layers = [...engine, ...reel];
  const usable = ability?.ok === true;
  const closeButton = (
    <button type="button" className="export-close" aria-label="Close the export" title="Close" data-export-close="" onClick={onClose} disabled={state.phase === "running"}>
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" focusable="false">
        <path d="M1.5 1.5l7 7M8.5 1.5l-7 7" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    </button>
  );

  return (
    <section className="export" data-export={state.phase} aria-label="Export">
      <header className="export-head">
        <h2 className="export-title">{state.phase === "done" ? "Ready" : state.phase === "error" ? "The export stopped" : "Export"}</h2>
        {closeButton}
      </header>

      {state.phase === "setup" ? (
        <>
          <Fact label="File">MP4 · {FPS_OUT} fps</Fact>
          <Dropdown
            label="Size"
            value={String(long)}
            choices={sizes.map((l) => {
              const s = exportSize(l, aspect);
              return { value: String(l), label: `${s.width} × ${s.height}` };
            })}
            onChange={(v) => setLong(Number(v))}
            data={{ "data-export-size": String(long) }}
          />
          <Stretch
            label="Stretch"
            length={length || most}
            from={from}
            to={to}
            most={EXPORT_MAX_SECONDS}
            least={Math.min(0.5, length || 0.5)}
            step={0.1}
            show={clock}
            onChange={(f, t) => setSpan({ key, from: f, to: t })}
            data={{ "data-export-stretch": "" }}
          />
          {length > EXPORT_MAX_SECONDS ? <p className="export-limit">At most {lengthWords(EXPORT_MAX_SECONDS)} in one file</p> : null}
          <Fact label="Length" data={{ "data-export-length": String(frames) }}>
            {(frames / FPS_OUT).toFixed(1)} s · {frames} frames
          </Fact>
          {cropped ? (
            <p className="export-text" data-export-whole="">
              The file holds the whole picture, not only the part in view.
            </p>
          ) : null}
          {hasSound ? <Switch label="Sound" on={sound} onChange={setSound} data={{ "data-export-sound": sound ? "on" : "off" }} /> : null}
          <div className="export-layers" data-export-layers="">
            <span className="export-layers-label">Layers</span>
            <span className="export-layers-list">{layers.length ? layers.map((l) => `${l.effect.id} ${l.effect.name}`).join(" · ") : "None: the footage as it is"}</span>
          </div>
          <p className="export-text">Rendered on this device, frame by frame. It can take longer than the clip lasts: keep this tab open.</p>
          <BarButton
            primary
            disabled={!usable}
            onClick={() => onStart({ footage, engine, reel, width: size.width, height: size.height, from, to, sound: hasSound && sound })}
            data={{ "data-export-start": "" }}
          >
            Render
          </BarButton>
          {ability === null ? (
            <p className="export-text">Getting ready…</p>
          ) : ability.ok ? null : (
            <p className="export-text export-why" data-export-why="">
              {ability.why}
            </p>
          )}
        </>
      ) : null}

      {state.phase === "running" ? (
        <>
          <Fact label="Size">
            {state.job.width} × {state.job.height}
          </Fact>
          <Fact label="Length" data={{ "data-export-length": String(state.progress.frames) }}>
            {(state.progress.frames / FPS_OUT).toFixed(1)} s · {state.progress.frames} frames
          </Fact>
          <p className="export-text">The file is being made in the picture's place. Editing comes back when it is done or cancelled.</p>
        </>
      ) : null}

      {state.phase === "done" ? (
        <>
          <p className="export-file" data-export-file="">
            {state.result.name}
          </p>
          <div className="export-facts" data-export-facts="">
            {state.result.width} × {state.result.height} · {(state.result.frames / FPS_OUT).toFixed(1)} s · {bytesWords(state.result.blob.size)} · {state.result.sound ? "with sound" : "no sound"}
          </div>
          <a className="bar bar-button is-primary" href={state.url} download={state.result.name} data-export-download="">
            Download
          </a>
          <BarButton onClick={onBack} data={{ "data-export-back": "" }}>
            Back to editing
          </BarButton>
          {state.result.note ? <p className="export-text">{state.result.note}</p> : null}
        </>
      ) : null}

      {state.phase === "error" ? (
        <>
          <p className="export-text export-error" data-export-error="">
            {state.message}
          </p>
          <div className="bar-pair">
            <BarButton primary onClick={onRetry} data={{ "data-export-retry": "" }}>
              Try again
            </BarButton>
            <BarButton onClick={onBack} data={{ "data-export-back": "" }}>
              Back to editing
            </BarButton>
          </div>
        </>
      ) : null}

      {/* the encoder's licence notice (the build strips the comments that carry it) */}
      <p className="export-text export-credit" data-export-credit="">
        Video encoding by{" "}
        <a className="export-link" href="https://github.com/Vanilagy/mediabunny" target="_blank" rel="noopener noreferrer">
          Mediabunny
        </a>{" "}
        (MPL-2.0).
      </p>
    </section>
  );
};
