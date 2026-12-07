/** The frame the tube's presets were written for: 16:9, in units of 1920 x 1080. */
export const W = 1920;
export const H = 1080;

/**
 * The signal: what the tube is fed. A 4:3 picture, drawn in these units; (0,0) is its top left
 * corner. The tube face is 2 x 1.5 in the camera's world.
 */
export const SW = 1600;
export const SH = 1200;
export const HALF: [number, number] = [1, 0.75];
