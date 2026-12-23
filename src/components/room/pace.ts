/**
 * How good the picture is, following how fast the machine turns out to be.
 *
 * It starts as good as the machine is likely to manage and gives things up in
 * the order they are missed least: ambient occlusion, then the pixels a dense
 * display has and an ordinary one does not, then bloom. It never goes below
 * one pixel to a pixel on a graphics card. It used to go to three fifths of
 * that, stretched back over the screen, and a room built of blocks is not a
 * faster room, it is a broken one.
 */
/**
 * How much of the picture this machine can afford, cheapest first.
 *  0 — the room, the air in it, and nothing else
 *  1 — light that blooms: bulbs, flames and the set glow past their edges
 *  2 — and ambient occlusion: the shadow that gathers in every corner and
 *      under everything that stands on something
 */
export type Quality = 0 | 1 | 2;

export type Picture = { readonly quality: Quality; readonly dpr: number };

/** slower than this and something has to go */
const SLOW = 1 / 28;
/** at least this quick and there is room to be sharper */
const QUICK = 1 / 55;
/** past this many pixels to one of the screen's there is nothing left to see */
const DENSEST = 2;

export function createPace({
  sharpest,
  software,
  quality,
  gently = false,
  spare = 1,
}: {
  /** the screen's own pixels to one of the page's */
  sharpest: number;
  software: boolean;
  quality: Quality;
  /** the card has just given up on this room: start from the least it can be, and let it earn more */
  gently?: boolean;
  /**
   * How many times the screen's own pixels a machine with nothing better to do
   * may draw. On an ordinary display a shelf across the room is a pixel or two
   * thick and its edge is a flight of steps that move when you do; drawn half
   * as large again and brought down to size, it is an edge. It is earned, never
   * started with, and the moment it costs a frame it goes back.
   */
  spare?: number;
}) {
  // a software rasteriser is seconds a frame at full size: there, blocks are the better trade
  const least = software ? 0.6 : 1;
  // and to start from, or the first look round is at a frame every few seconds
  let picture: Picture = { quality, dpr: software || gently ? Math.min(sharpest, least) : sharpest };
  let frames: number[] = [];
  let spent = 0;
  // the first moments are shaders and covers arriving, not the machine's pace
  let settle = 1.5;
  /** the sharpness it last turned out not to manage, and how long until that is worth another try */
  let tooSharp = Infinity;
  let retry = 0;
  let patience = 20;

  const finest = () => Math.max(sharpest, Math.min(DENSEST, sharpest * spare));

  const change = (next: Picture, rest: number) => {
    picture = next;
    settle = rest;
    return picture;
  };

  return {
    get picture() {
      return picture;
    },
    /**
     * The screen has a different number of pixels now: the page was zoomed, or
     * the window moved to another monitor. What this machine managed is kept —
     * a picture as sharp as the last screen went is as sharp as this one goes,
     * and one it had to make softer stays softer.
     */
    setSharpest(next: number) {
      if (next === sharpest) return;
      const full = picture.dpr >= sharpest;
      sharpest = next;
      tooSharp = Infinity;
      retry = 0;
      picture = { ...picture, dpr: full ? next : Math.max(Math.min(next, least), Math.min(next, picture.dpr)) };
      settle = Math.max(settle, 1);
      frames = [];
      spent = 0;
    },
    /** what the time since the last frame, in seconds, changes about the picture: null for nothing */
    frame(elapsed: number): Picture | null {
      // a tab left and come back to is not a slow frame
      if (elapsed > 10) return null;
      /* counted in real seconds, not the clamped step the walk uses: at three
         seconds a frame the room would take a minute to notice it was slow */
      settle -= elapsed;
      retry -= elapsed;
      if (settle > 0) return null;
      frames.push(elapsed);
      spent += elapsed;
      if (frames.length < 24 && !(spent > 1.5 && frames.length >= 3)) return null;
      // the middle one: a hitch while a cover decodes is not a slow machine
      const typical = frames.sort((a, b) => a - b)[frames.length >> 1]!;
      frames = [];
      spent = 0;

      const { quality, dpr } = picture;
      // more than the screen has is only worth having for nothing
      if (dpr > sharpest && typical > QUICK) {
        tooSharp = Math.min(tooSharp, dpr);
        retry = patience;
        patience *= 2;
        return change({ quality, dpr: sharpest }, 1);
      }
      if (typical > SLOW) {
        if (quality === 2) return change({ quality: 1, dpr }, 1);
        const floor = Math.min(sharpest, least);
        if (dpr > floor) {
          tooSharp = dpr;
          retry = patience;
          patience *= 2;
          return change({ quality, dpr: Math.max(floor, dpr * 0.8) }, 1);
        }
        return quality === 1 ? change({ quality: 0, dpr }, 1) : null;
      }
      if (typical < QUICK && dpr < finest()) {
        // the last of it in one go: every change of size is a frame somebody might notice
        const next = dpr < sharpest ? Math.min(sharpest, dpr * 1.2) : finest();
        // it could not hold this a moment ago: going back and forth is worse than either
        if (next >= tooSharp && retry > 0) return null;
        return change({ quality, dpr: next }, 3);
      }
      return null;
    },
  };
}
