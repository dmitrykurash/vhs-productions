import clipList from "../../engine/machina/clips.json";
import type { FootageDef } from "./types";

/**
 * The sample footage the filters can be shown on (public/): footage of the short films the
 * filters were made for.
 *
 * The reel's 19 shots are copied from `SHOTS` in app/src/reel/dc/Footage.tsx (clip, first and last
 * second), with the label taken from the comment beside each. The table is copied rather than
 * imported so that the engine side does not pull the reel's components into its bundle. If a shot
 * is changed there, change it here.
 */
const SHOTS: [id: string, clip: string, t0: number, t1: number, label: string][] = [
  // look.mp4: the rider and the fire
  ["look", "look", 0, 4.375, "He looks back over his shoulder, then turns away"],
  ["chin", "look", 4.375, 6.125, "The skull from under the chin"],
  ["far", "look", 6.125, 8.875, "Two tiny figures on a line of fire"],
  ["boot", "look", 8.875, 10.04, "A boot comes down on the peg"],
  // road.mp4: the ride
  ["profile", "road", 0, 2.208, "Black silhouette tracking past the burning field"],
  ["front", "road", 2.208, 4.625, "The front wheel a hand above the road"],
  ["chase", "road", 4.625, 7.167, "From behind, leaning into the bend"],
  ["headon", "road", 7.167, 10.04, "The headlight comes at the lens and whites it out"],
  // metal.mp4: the machine, close
  ["engine", "metal", 0, 2.708, "Fins and the wrapped header"],
  ["chain", "metal", 2.708, 5.042, "The chain running at the rear wheel"],
  ["throttle", "metal", 5.042, 7.042, "A gloved hand on the grip"],
  ["lamp", "metal", 7.042, 10.04, "The headlight snaps on"],
  // ring.mp4: the ring of fire
  ["above", "ring", 0, 2.208, "Straight down on the ring"],
  ["dig", "ring", 4.958, 7.5, "The rear tyre digs in"],
  ["burst", "ring", 7.5, 10.04, "Out through the wall of flame"],
  // skull.mp4: the face
  ["face", "skull", 0, 2.333, "The helmet in profile, turning"],
  ["socket", "skull", 2.333, 5.292, "Into the eye socket until it is black"],
  ["visor", "skull", 5.292, 7.583, "The visor snaps shut"],
  ["wait", "skull", 7.583, 10.04, "Head bowed over the machine"],
];

/** Short labels for the vector film's six clips (their full descriptions are in engine/machina/clips.json). */
const CLIP_LABELS: Record<string, string> = {
  hand: "A hand rises and opens",
  profile: "A head in profile turns to the camera",
  eye: "One eye, very close",
  hands: "Two hands reach until the fingertips touch",
  figure: "A silhouette against a white wall",
  face: "A face lit from above",
};

const CLIPS = clipList as Record<string, { count: number; w: number; h: number; fps: number; what: string }>;

export const FOOTAGE: FootageDef[] = [
  ...SHOTS.map(([id, clip, t0, t1, label]): FootageDef => ({ id, label, kind: "reel", clip, t0, t1, fps: 24, aspect: 16 / 9 })),
  ...Object.entries(CLIPS).map(([name, c]): FootageDef => ({ id: `m-${name}`, label: CLIP_LABELS[name] ?? c.what, kind: "clip", clip: name, count: c.count, fps: c.fps, aspect: c.w / c.h })),
];

const BY_ID = new Map(FOOTAGE.map((f) => [f.id, f]));

/** The footage of an id, or undefined. */
export const footageById = (id: string | undefined | null): FootageDef | undefined => (id ? BY_ID.get(id) : undefined);

/** Where a piece of footage is served, relative to the page: the reel's clip file, or a vector-film clip's frame. */
export const footageUrl = (f: FootageDef, frame = 0) =>
  f.kind === "reel" ? `reel/clips/${f.clip}.mp4` : `machina/clips/${f.clip}/${String(frame).padStart(3, "0")}.jpg`;
