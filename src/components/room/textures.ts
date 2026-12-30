import * as THREE from "three";
import { balanced, dress, ROUND, WHY_LEADING } from "@/lib/cover";
import { figure } from "@/lib/figure";
import { INK, isCovered, typeset } from "@/lib/lettering";
import { lengthOf, outlineOf, outlinesOf } from "@/lib/outline";
import { formatMinutes } from "@/lib/runtime";
import { KIND_LABEL, WEIGHT_LABEL } from "@/lib/schema";
import type { Drawn } from "@/lib/spine";
import { boardOf, clothOf } from "../cloth";

/**
 * Things with writing or a picture on them, drawn at runtime.
 *
 * What the room is made of is photographed (scans.ts). What is printed,
 * painted or woven *for this canon* cannot be: the cases with their titles,
 * the framed pictures, the signs, the set's screen, a rug in the building's
 * own colours. Each is painted once into a 2d canvas and handed to the GPU.
 *
 * They are printed the way the rest of the site is: the site's own faces, and
 * its three cloths — red for what changed you, cream for what is great, ink
 * for the rest — so a case in the room is the same object as a spine on the
 * page.
 */

const cache = new Map<string, THREE.Texture>();

function memo(key: string, make: () => THREE.Texture): THREE.Texture {
  const hit = cache.get(key);
  if (hit) return hit;
  const made = make();
  cache.set(key, made);
  return made;
}

/** `fine` draws the same thing with more pixels in it: what is drawn on it does not change */
function surface(w: number, h: number, fine = 1): CanvasRenderingContext2D {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w * fine);
  canvas.height = Math.round(h * fine);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d context unavailable — the room cannot draw its materials");
  if (fine !== 1) ctx.scale(fine, fine);
  return ctx;
}

function finish(ctx: CanvasRenderingContext2D): THREE.Texture {
  const texture = new THREE.CanvasTexture(ctx.canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** Deterministic noise, so a texture looks the same every time it is drawn. */
function rand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

/** Drop every texture this module is holding. Called when the room unmounts. */
export function disposeTextures(): void {
  for (const texture of cache.values()) texture.dispose();
  cache.clear();
}

/** One of the site's own tokens: a typeface, or an ink. */
const token = (name: string, otherwise: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim() || otherwise;
const FACES = {
  spine: () => token("--spine", "system-ui, sans-serif"),
  serif: () => token("--serif", "Georgia, serif"),
  mono: () => token("--mono", "ui-monospace, monospace"),
} as const;
type Face = keyof typeof FACES;
const type = (face: Face, weight: number | string, size: number) => `${weight} ${size}px ${FACES[face]()}`;

/** Lines of type set on a screen or a plaque, centred, top to bottom. */
type Line = { text: string; size: number; colour: string; gap?: number; font?: Face; weight?: number };

function setLines(ctx: CanvasRenderingContext2D, lines: readonly Line[], width: number, height: number) {
  const total = lines.reduce((h, l) => h + l.size * 1.25 + (l.gap ?? 0), 0);
  let y = (height - total) / 2;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  for (const line of lines) {
    y += line.gap ?? 0;
    ctx.fillStyle = line.colour;
    ctx.font = type(line.font ?? "mono", line.weight ?? (line.font === "spine" ? 700 : line.font === "serif" ? 400 : 500), line.size);
    ctx.fillText(line.text, width / 2, y, width - 60);
    y += line.size * 1.25;
  }
}

/** A title broken over as many lines as it takes at this size. */
function wrapped(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > width && line) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

/** The weave of book cloth, or the tooth of card: barely there, and the reason it is not plastic. */
function tooth(ctx: CanvasRenderingContext2D, much: number, seed: number) {
  const { width, height } = ctx.canvas;
  const r = rand(seed);
  const img = ctx.getImageData(0, 0, width, height);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (r() - 0.5) * much;
    for (let c = 0; c < 3; c++) img.data[i + c] = img.data[i + c]! + n;
  }
  ctx.putImageData(img, 0, 0);
}

/** how much light each of the 256 steps of a colour is, and the way back */
const LIGHT = Float32Array.from({ length: 256 }, (_, i) => new THREE.Color().setRGB(i / 255, 0, 0, THREE.SRGBColorSpace).r);
const STEP = Uint8ClampedArray.from({ length: 4097 }, (_, i) => new THREE.Color(i / 4096, 0, 0).getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace).r * 255);

/**
 * The same picture smaller and smaller, for seeing it from further and further
 * off. A card makes these for itself, four pixels into one, and a row of thin
 * bars comes out of that with some of them black and some of them grey: from
 * across the room it was different ones every time you turned your head. Each of
 * these is made from twice as much of the one before, so by the time the bars
 * are too thin to be told apart they have all gone grey together.
 */
function smaller(ctx: CanvasRenderingContext2D): HTMLCanvasElement[] {
  let [w, h] = [ctx.canvas.width, ctx.canvas.height];
  // off a copy: read the one it is drawn on twice and a browser takes it off the card for good
  const copy = surface(w, h);
  copy.drawImage(ctx.canvas, 0, 0);
  const { data } = copy.getImageData(0, 0, w, h);
  let from = new Float32Array(data.length);
  for (let i = 0; i < data.length; i++) from[i] = i % 4 === 3 ? data[i]! / 255 : LIGHT[data[i]!]!;
  const levels: HTMLCanvasElement[] = [];
  /** half as many of `n` things, `step` apart, along each of `rows` rows: each made of the four nearest to it */
  const halved = (n: number, step: number, rows: number, row: number, toStep: number, toRow: number) => {
    const half = Math.max(1, n >> 1);
    const to = new Float32Array(half * rows * 4);
    const near = (at: number) => Math.min(n - 1, Math.max(0, at)) * step;
    // whichever of the two is side by side in memory goes on the inside: these are most of a million numbers
    const one = (x: number, y: number) => {
      const at = Math.floor(((x + 0.5) * n) / half - 0.5);
      const i = y * row;
      const [a, b, c, d, o] = [near(at - 1) + i, near(at) + i, near(at + 1) + i, near(at + 2) + i, x * toStep + y * toRow];
      for (let k = 0; k < 4; k++) to[o + k] = (from[a + k]! + from[d + k]! + 3 * (from[b + k]! + from[c + k]!)) / 8;
    };
    if (step < row) for (let y = 0; y < rows; y++) for (let x = 0; x < half; x++) one(x, y);
    else for (let x = 0; x < half; x++) for (let y = 0; y < rows; y++) one(x, y);
    from = to;
  };
  while (w > 1 || h > 1) {
    const hw = Math.max(1, w >> 1);
    halved(w, 4, h, w * 4, 4, hw * 4);
    halved(h, hw * 4, hw, 4, hw * 4, 4);
    [w, h] = [hw, Math.max(1, h >> 1)];
    const level = new ImageData(w, h);
    for (let i = 0; i < from.length; i++) level.data[i] = i % 4 === 3 ? from[i]! * 255 : STEP[Math.round(from[i]! * 4096)]!;
    const print = surface(w, h);
    print.putImageData(level, 0, 0);
    levels.push(print.canvas);
  }
  return levels;
}

/** Printed in sRGB, seen from across the room. */
function printed(ctx: CanvasRenderingContext2D): THREE.Texture {
  const texture = new THREE.CanvasTexture(ctx.canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** The cloth a piece is bound in, by what it did to you: the same three as the page. */
export type Cloth = { readonly field: string; readonly ink: string; readonly quiet: string };
export const clothFor = (weight: 1 | 2 | 3): Cloth =>
  weight === 3
    ? { field: token("--red", "#c2261b"), ink: token("--card", "#f1ead8"), quiet: token("--gilt", "#f6cf86") }
    : weight === 2
      ? { field: token("--card", "#f1ead8"), ink: token("--press", "#14201b"), quiet: token("--press-soft", "#3d4f45") }
      : { field: token("--night", "#14201b"), ink: token("--card", "#f1ead8"), quiet: token("--gilt", "#f6cf86") };

/** Cover-fit, cropping the bars youtube letterboxes a wide picture with. */
function plate(ctx: CanvasRenderingContext2D, image: HTMLImageElement, x: number, y: number, w: number, h: number) {
  ctx.imageSmoothingQuality = "high";
  const barred = Math.abs(image.width / image.height - 4 / 3) < 0.02;
  const tall = barred ? image.height * 0.75 : image.height;
  const scale = Math.max(w / image.width, h / tall);
  const [sw, sh] = [w / scale, h / scale];
  ctx.drawImage(image, (image.width - sw) / 2, (image.height - sh) / 2, sw, sh, x, y, w, h);
}

/** What is playing, on the glass of the set: the picture, without its bars, at the shape of the screen. */
export function stillTexture(image: HTMLImageElement): THREE.Texture {
  const width = image.width > 480 ? 1280 : 640;
  const ctx = surface(width, (width * 9) / 16, 1);
  plate(ctx, image, 0, 0, width, (width * 9) / 16);
  return printed(ctx);
}

/* ---------- the front of a case ----------
   The same sleeve as on the page and in your hands, printed: lib/cover.ts
   says where everything goes and cloth.module.css what it is printed in. The
   band is a strip of paper with the case inside it, so the room is told where
   on the front it goes and builds it. */

const DYES = ["front", "front-let", "second", "dark", "light", "band", "band-let", "edge"] as const;
export type Dyes = Readonly<Record<(typeof DYES)[number], string>>;

/** What css makes of a colour, as numbers from 0 to 255: it answers in one of two ways. */
const numbersIn = (css: string): [number, number, number] => {
  const [r = 0, g = 0, b = 0] = (css.match(/[\d.]+/g) ?? []).map(Number);
  return css.startsWith("color(") ? [r * 255, g * 255, b * 255] : [r, g, b];
};
const rgb = ([r, g, b]: readonly [number, number, number]) => `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;

/** The stylesheet's own answer, so that a case is never a different red from its spine. */
function dyesOf(piece: Drawn): Dyes {
  const swatch = document.createElement("i");
  swatch.className = `${clothOf(piece)} ${boardOf(piece) ?? ""}`;
  document.body.append(swatch);
  const read = getComputedStyle(swatch);
  const dyes = DYES.map((name) => {
    swatch.style.color = `var(--${name})`;
    return [name, rgb(numbersIn(read.color))];
  });
  swatch.remove();
  return Object.fromEntries(dyes) as Dyes;
}

/**
 * How far apart the dots of a screen are, near enough to what was asked for and
 * always a power of two. A card looks at a print from across the room through
 * copies of it, each half the size of the last: any other spacing falls between
 * their pixels, and a face at the far end of the room turned into brickwork.
 */
const screenOf = (about: number) => 2 ** Math.max(2, Math.floor(Math.log2(about)));

/** Their picture, in the sleeve's own two inks, as dots: what .photo does in Cover.module.css. */
function halftone(image: HTMLImageElement, w: number, h: number, dot: number, dark: string, light: string): HTMLCanvasElement {
  const ctx = surface(w, h);
  ctx.imageSmoothingQuality = "high";
  // youtube's small ones are 4:3, with an eighth of black over and under the picture
  const barred = Math.abs(image.width / image.height - 4 / 3) < 0.02;
  const wide = Math.max(w, (h * 16) / 9);
  const lost = ((wide * 9) / 16 - h) * 0.12;
  if (barred) ctx.drawImage(image, (w - wide) / 2, (wide * -3) / 32 - lost, wide, (wide * 3) / 4);
  else ctx.drawImage(image, (w - wide) / 2, -lost, wide, (wide * 9) / 16);
  const print = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
  const { data, width, height } = print;
  const [a, b] = [numbersIn(dark), numbersIn(light)];
  const reach = dot * 0.481;
  const spot = (x: number, y: number) =>
    Math.min(1, Math.hypot((((x % dot) + dot) % dot) - dot / 2, (((y % dot) + dot) % dot) - dot / 2) / reach);
  for (let y = 0, i = 0; y < height; y++)
    for (let x = 0; x < width; x++, i += 4) {
      const grey = (data[i]! * 0.2126 + data[i + 1]! * 0.7152 + data[i + 2]! * 0.0722) / 255;
      const tone = ((grey - 0.5) * 1.2 + 0.5) * 1.06;
      const screen = spot(x, y) * spot(x + dot / 2, y + dot / 2);
      // softer than on the page: up there it is looked at square on, and here at every angle
      const ink = Math.min(1, Math.max(0, ((tone + screen) / 2 - 0.5) * 4.4 + 0.5));
      for (let c = 0; c < 3; c++) data[i + c] = a[c]! + (b[c]! - a[c]!) * ink;
    }
  ctx.putImageData(print, 0, 0);
  return ctx.canvas;
}

/** Off a shelf and on to it a few hundred times: the board shows through along the edges and at the corners. */
function handled(ctx: CanvasRenderingContext2D, w: number, h: number, colour: string, seed: number) {
  const r = rand(seed);
  ctx.save();
  ctx.fillStyle = colour;
  ctx.strokeStyle = colour;
  ctx.lineCap = "round";
  for (let i = 0; i < 120; i++) {
    const [across, near] = [i % 4 < 2, i % 2 === 0];
    const [long, deep] = [across ? w : h, across ? h : w];
    const at = r() * long;
    const run = 1 + r() ** 3 * 22;
    const from = r() ** 2 * 1.8;
    const side = near ? from : deep - from;
    ctx.globalAlpha = 0.06 + r() * 0.2;
    ctx.lineWidth = 0.5 + r() * 0.9;
    ctx.beginPath();
    ctx.moveTo(across ? at : side, across ? side : at);
    ctx.lineTo(across ? at + run : side + r() - 0.5, across ? side + r() - 0.5 : at + run);
    ctx.stroke();
  }
  for (const [x, y] of [[0, 0], [w, 0], [0, h], [w, h]] as const) {
    ctx.globalAlpha = 0.25 + r() * 0.35;
    ctx.beginPath();
    ctx.arc(x, y, 2 + r() * 4, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export type Printed = {
  readonly dyes: Dyes;
  /** where the band goes round it, as shares of the way down */
  readonly band: { readonly from: number; readonly to: number };
  paint(image?: HTMLImageElement): THREE.Texture;
};

/**
 * `high` is how tall the case is in hundredths of its width, and `fine` how
 * many pixels to print it with: 1 is enough from across the room, not in the
 * hand. Until the artwork arrives, or if there is none, its figure is the
 * cover.
 */
export function printCover(piece: Drawn, { high, photo, draft, fine = 1 }: { high: number; photo: boolean; draft: boolean; fine?: number }): Printed {
  const { entry, film, minutes, weight, seed } = piece;
  const dyes = dyesOf(piece);
  const cut = dress(piece, { high, photo });
  const { side, inside, title } = cut;
  const [w, h] = [400, 4 * high];

  const why = typeset(entry.why);
  const serif = isCovered(why);
  const pen = surface(8, 8);
  pen.font = type("serif", 690, cut.why);
  const lines = balanced(
    why,
    (line) => (serif ? lengthOf(line, { face: "serif", size: cut.why }) : pen.measureText(line).width),
    inside,
  );
  const bandTo = high - (film ? 14.4 : 10);
  const bandFrom = bandTo - (lines.length * cut.why * WHY_LEADING + ROUND);
  const artFrom = (film ? 15 : 11) + (title.set ? (title.set.lines.length * title.leading - title.rise) * title.size : 0);

  return {
    dyes,
    band: { from: bandFrom / high, to: bandTo / high },
    paint(image) {
      const ctx = surface(w, h, fine);
      // everything from here on is in hundredths of the width
      ctx.scale(4, 4);
      ctx.fillStyle = dyes.front;
      ctx.fillRect(0, 0, 100, high);

      // the title, as the page letters it
      ctx.fillStyle = dyes["front-let"];
      const over = film ? 10.4 : 6.4;
      let art = artFrom;
      if (title.set) ctx.fill(new Path2D(outlinesOf(title.set, { x: side, top: over - title.rise * title.size })));
      else {
        ctx.font = type("spine", 760, title.size);
        const set = wrapped(ctx, title.said, inside);
        set.forEach((line, i) => ctx.fillText(line, side, over + title.size * (0.8 + i * title.leading), inside));
        art += set.length * title.size * title.leading;
      }

      // the picture
      const deep = bandFrom - art;
      if (image && deep > 1) {
        const px = 4 * fine;
        // dot for pixel: printed across a fraction of one, the screen comes out soft and uneven
        const [top, tall] = [Math.round(art * px), Math.ceil(deep * px)];
        ctx.drawImage(halftone(image, 100 * px, tall, screenOf(1.5 * px), dyes.dark, dyes.light), 0, top / px, 100, tall / px);
      } else if (deep > 8) {
        const { marks } = figure(piece, cut.motif, { width: inside, height: deep - 6 });
        ctx.save();
        ctx.translate(side, art);
        for (const mark of marks) {
          ctx.fillStyle = mark.ink ? dyes.second : dyes["front-let"];
          ctx.fill(new Path2D(mark.d), "evenodd");
        }
        ctx.restore();
      }

      // the foot: how long it is and what it is, and what it did
      ctx.fillStyle = dyes["front-let"];
      ctx.font = type("mono", 500, 3);
      const foot = bandTo + (film ? 5.4 : 6);
      ctx.fillText(`${minutes === null ? "nobody has timed it" : formatMinutes(minutes)}, ${KIND_LABEL[entry.work.kind]}`, side, foot);
      ctx.textAlign = "right";
      // a draft says so on its own cover, so it is never mistaken for the canon
      ctx.fillText(draft ? "a draft" : WEIGHT_LABEL[weight], 100 - side, foot);
      ctx.textAlign = "left";
      if (film) {
        ctx.strokeStyle = dyes["front-let"];
        ctx.lineWidth = 0.3;
        ctx.strokeRect(3.6, 3.6, 92.8, high - 7.2);
        ctx.lineWidth = 0.7;
        ctx.strokeRect(5.1, 5.1, 89.8, high - 10.2);
      }
      ctx.save();
      ctx.scale(0.25, 0.25);
      handled(ctx, w, h, dyes["front-let"], seed);
      ctx.restore();

      // the band, and the dark it keeps just under it
      const shade = ctx.createLinearGradient(0, bandTo, 0, bandTo + 1.6);
      shade.addColorStop(0, "rgba(0, 0, 0, 0.45)");
      shade.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = shade;
      ctx.fillRect(0, bandTo, 100, 1.6);
      ctx.fillStyle = dyes.band;
      ctx.fillRect(0, bandFrom, 100, bandTo - bandFrom);
      ctx.fillStyle = dyes["band-let"];
      const first = bandFrom + 3.8 + cut.why * (WHY_LEADING / 2 + INK.serif.seat);
      if (serif)
        ctx.fill(
          new Path2D(
            lines
              .map((line, i) => outlineOf(line, { face: "serif", size: cut.why, x: side, y: first + i * cut.why * WHY_LEADING }))
              .join(""),
          ),
        );
      else {
        ctx.font = type("serif", 690, cut.why);
        lines.forEach((line, i) => ctx.fillText(line, side, first + i * cut.why * WHY_LEADING, inside));
      }
      tooth(ctx, 9, seed);
      const cover = printed(ctx);
      // a photograph has nothing in it that fine, and would be a good while being made small
      if (!photo) cover.mipmaps = [ctx.canvas, ...smaller(ctx)];
      return cover;
    },
  };
}

/** The name on a shelf, and that you can add to it: enamel on steel, the kind screwed to a drawer. */
export function signTexture(name: string): THREE.Texture {
  const [w, h] = [1024, 150];
  const ctx = surface(w, h);
  const cloth = clothFor(2);
  ctx.fillStyle = cloth.field;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = cloth.ink;
  ctx.lineWidth = 3;
  ctx.strokeRect(13, 13, w - 26, h - 26);
  ctx.textBaseline = "middle";
  ctx.fillStyle = cloth.ink;
  const add = "+ add something";
  ctx.font = type("mono", 500, 25);
  const right = ctx.measureText(add).width;
  let size = 64;
  for (; size > 26; size -= 2) {
    ctx.font = type("spine", 700, size);
    if (ctx.measureText(name).width < w - 130 - right) break;
  }
  ctx.fillText(name, 40, h / 2 + 3);
  ctx.font = type("mono", 500, 25);
  // not in red: red says one thing in here, and it is about a piece
  ctx.fillStyle = cloth.quiet;
  ctx.textAlign = "right";
  ctx.fillText(add, w - 40, h / 2 + 3);
  return printed(ctx);
}

/** The label tied to the capsule: what it is, and when. The seal is wax, and separate. */
export function plaqueTexture(): THREE.Texture {
  const [w, h] = [640, 400];
  const ctx = surface(w, h);
  const cloth = clothFor(2);
  ctx.fillStyle = cloth.field;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = cloth.quiet;
  ctx.lineWidth = 2;
  ctx.strokeRect(20, 20, w - 40, h - 40);
  setLines(
    ctx,
    [
      { text: "the capsule", size: 84, colour: cloth.ink, font: "spine" },
      /* Two lines of it, in the ink the name is in: as one line, small and grey,
         it was gone from four steps off, and then all the card said was "the
         capsule", which tells nobody anything. */
      { text: "sealed until", size: 52, weight: 600, colour: cloth.ink, gap: 6 },
      { text: "its date", size: 52, weight: 600, colour: cloth.ink },
    ],
    w,
    // set high, to leave the foot of it for the seal
    h - 84,
  );
  tooth(ctx, 12, 31);
  return printed(ctx);
}

/**
 * A framed picture: the piece's artwork as a screen print, in the two inks its
 * sleeve is printed in — or its title, on the same stock, until the artwork
 * arrives.
 */
export function pictureTexture(piece: Drawn, { aspect, image, fine = 1 }: { aspect: number; image?: HTMLImageElement | undefined; fine?: number }): THREE.Texture {
  const dyes = dyesOf(piece);
  const [w, h] = [Math.round(480 * Math.sqrt(aspect * 1.2)), Math.round(480 / Math.sqrt(aspect / 1.2))];
  const ctx = surface(w, h, fine);
  const said = typeset(piece.entry.work.title);
  if (image && aspect < 1.3) {
    /* A wide picture in an upright frame: cut to fit, it lost the ends of its
       own words. It is printed whole, the way a photograph is, with room left
       under it, and what it is written there. */
    const [m, pw] = [26, w - 52];
    const ph = Math.round((pw * 9) / 16);
    const y = Math.round((h - ph) * 0.3);
    ctx.fillStyle = "#e9dfc9";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(halftone(image, pw * fine, ph * fine, screenOf(4 * fine), dyes.dark, dyes.light), m, y, pw, ph);
    ctx.fillStyle = "#2a231c";
    let size = 40;
    let lines: string[] = [];
    for (; size > 18; size -= 2) {
      ctx.font = type("spine", 700, size);
      lines = wrapped(ctx, said, pw);
      if (lines.length <= 3 && lines.every((l) => ctx.measureText(l).width <= pw)) break;
    }
    lines.slice(0, 3).forEach((l, i) => ctx.fillText(l, m, y + ph + size * (1.25 + i * 1.05)));
  } else if (image) ctx.drawImage(halftone(image, w * fine, h * fine, screenOf(5 * fine), dyes.dark, dyes.light), 0, 0, w, h);
  else {
    ctx.fillStyle = dyes.front;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = dyes["front-let"];
    let size = 76;
    let lines: string[] = [];
    for (; size > 24; size -= 2) {
      ctx.font = type("spine", 750, size);
      lines = wrapped(ctx, said, w - 72);
      if (lines.length * size < h - 80 && lines.every((l) => ctx.measureText(l).width <= w - 72)) break;
    }
    lines.forEach((l, i) => ctx.fillText(l, 36, 40 + size * (0.8 + i)));
  }
  tooth(ctx, 7, 17);
  return printed(ctx);
}

/**
 * A rug, in wool. It was once drawn a pixel to a knot and blown up, which is
 * how a rug is made and not how one looks: from the sofa it was a rug in a
 * video game. The pattern has clean edges now, a little unsteady where the
 * pile leans over them, and the dye lots drift from row to row.
 */
export function rugTexture(ground: string, second: string, aspect: number, seed: number): THREE.Texture {
  const kw = 300;
  const kh = Math.round(kw / aspect);
  const fine = 4;
  const ctx = surface(kw, kh, fine);
  const cream = "#cdb88e";
  const gold = "#a87632";
  const dark = "#1c1512";
  const fill = (colour: string, inset: number) => {
    ctx.fillStyle = colour;
    ctx.fillRect(inset, inset, kw - inset * 2, kh - inset * 2);
  };
  const flower = (x: number, y: number, r: number, petals: number, colour: string, heart: string) => {
    ctx.fillStyle = colour;
    for (let i = 0; i < petals; i++) {
      const a = (i / petals) * Math.PI * 2;
      ctx.beginPath();
      ctx.ellipse(x + Math.cos(a) * r * 0.6, y + Math.sin(a) * r * 0.6, r * 0.46, r * 0.25, a, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = heart;
    ctx.beginPath();
    ctx.arc(x, y, r * 0.3, 0, Math.PI * 2);
    ctx.fill();
  };
  /** walk round the rug at an inset, stopping every so often */
  const round = (inset: number, step: number, at: (x: number, y: number, i: number) => void) => {
    const across = Math.round((kw - inset * 2) / step);
    const down = Math.round((kh - inset * 2) / step);
    let i = 0;
    for (let k = 0; k < across; k++) for (const y of [inset, kh - inset]) at(inset + ((k + 0.5) * (kw - inset * 2)) / across, y, i++);
    for (let k = 0; k < down; k++) for (const x of [inset, kw - inset]) at(x, inset + ((k + 0.5) * (kh - inset * 2)) / down, i++);
  };
  fill(cream, 0);
  fill(dark, 3);
  fill(gold, 5);
  round(9, 7, (x, y) => ((ctx.fillStyle = dark), ctx.fillRect(x - 1.5, y - 1.5, 3, 3)));
  fill(second, 13);
  round(27, 25, (x, y, i) => flower(x, y, 10, 8, Math.floor(i / 2) % 2 ? cream : ground, gold));
  round(27, 25, (x, y) => flower(x, y, 3.5, 4, dark, cream));
  fill(gold, 41);
  round(44, 6, (x, y) => ((ctx.fillStyle = cream), ctx.fillRect(x - 1, y - 1, 2, 2)));
  fill(dark, 47);
  fill(ground, 49);
  ctx.save();
  ctx.beginPath();
  ctx.rect(49, 49, kw - 98, kh - 98);
  ctx.clip();
  // the field: a lattice of small flowers, dropped by half each row
  for (let row = 0, y = 58; y < kh - 50; y += 15, row++)
    for (let x = 56 + (row % 2) * 11; x < kw - 50; x += 22) flower(x, y, 4.4, 5, row % 3 ? second : gold, cream);
  // the medallion, and a quarter of it in each corner
  const medallion = (cx: number, cy: number, r: number) => {
    for (const [k, colour] of [[1, dark], [0.95, second], [0.74, gold], [0.7, ground], [0.42, cream], [0.38, second]] as const) {
      ctx.fillStyle = colour;
      ctx.beginPath();
      for (let i = 0; i <= 96; i++) {
        const a = (i / 96) * Math.PI * 2;
        const rad = r * k * (0.86 + 0.14 * Math.abs(Math.cos(a * 8)));
        ctx.lineTo(cx + Math.cos(a) * rad * Math.min(1.3, Math.sqrt(aspect)), cy + Math.sin(a) * rad);
      }
      ctx.fill();
    }
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      flower(cx + Math.cos(a) * r * 0.76 * Math.min(1.3, Math.sqrt(aspect)), cy + Math.sin(a) * r * 0.76, r * 0.075, 5, cream, gold);
    }
    flower(cx, cy, r * 0.3, 10, cream, ground);
    flower(cx, cy, r * 0.15, 6, gold, dark);
  };
  const big = Math.min(kw, kh) * 0.27;
  medallion(kw / 2, kh / 2, big);
  for (const x of [49, kw - 49]) for (const y of [49, kh - 49]) medallion(x, y, big * 0.72);
  ctx.restore();
  // dye lots and wear; and every tuft leans, so an edge is wool against wool, not a line
  const r = rand(seed);
  const [w, h] = [ctx.canvas.width, ctx.canvas.height];
  const drawn = ctx.getImageData(0, 0, w, h);
  const wool = ctx.createImageData(w, h);
  let lot = 0;
  for (let y = 0; y < h; y++) {
    if (y % fine === 0 && r() < 0.12) lot = (r() - 0.5) * 0.14;
    // the furrow between one row of knots and the next
    const furrow = y % fine === 0 ? -0.07 : 0;
    for (let x = 0; x < w; x++) {
      const sx = Math.min(w - 1, Math.max(0, x + Math.round((r() + r() - 1) * 2.4)));
      const sy = Math.min(h - 1, Math.max(0, y + Math.round((r() + r() - 1) * 2.4)));
      const from = (sy * w + sx) * 4;
      const to = (y * w + x) * 4;
      const k = 1 + lot + furrow + (r() - 0.5) * 0.2;
      for (let c = 0; c < 3; c++) wool.data[to + c] = drawn.data[from + c]! * k;
      wool.data[to + 3] = 255;
    }
  }
  ctx.putImageData(wool, 0, 0);
  return finish(ctx);
}

/**
 * The set's glass when there is no picture on it: dark, with the faint
 * reflection a switched-off screen actually has, and a line of type saying
 * what it is for. A black rectangle read as a hole in the wall.
 */
export function screenTexture(lines: readonly Line[], lit: boolean): THREE.Texture {
  const w = 1024;
  const h = 576;
  const ctx = surface(w, h);
  const glass = ctx.createLinearGradient(0, 0, w, h);
  glass.addColorStop(0, lit ? "#10231c" : "#0d1110");
  glass.addColorStop(0.5, lit ? "#07130f" : "#070908");
  glass.addColorStop(1, lit ? "#0b1a15" : "#0a0c0b");
  ctx.fillStyle = glass;
  ctx.fillRect(0, 0, w, h);
  // the window-shaped sheen a dark screen picks up from the room
  const sheen = ctx.createLinearGradient(0, 0, w * 0.6, h);
  sheen.addColorStop(0, "rgba(255,240,220,0.07)");
  sheen.addColorStop(0.35, "rgba(255,240,220,0.02)");
  sheen.addColorStop(0.36, "rgba(255,240,220,0)");
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, w, h);
  if (lit) {
    // scanlines, faintly
    ctx.fillStyle = "rgba(0,0,0,0.18)";
    for (let y = 0; y < h; y += 4) ctx.fillRect(0, y, w, 1);
  }
  setLines(ctx, lines, w, h);
  const texture = new THREE.CanvasTexture(ctx.canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * The same, as a slide: lamplight through a piece of glass with the words on
 * it, thrown across a room. Brightest in the middle, the way a lamp behind a
 * condenser is, with the soft round corners of the gate, and whatever had
 * settled on the glass, forty times life size.
 */
export function slideTexture(lines: readonly Line[]): THREE.Texture {
  const w = 1024;
  const h = 576;
  const ctx = surface(w, h);
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, w, h);
  const lamp = ctx.createRadialGradient(w * 0.49, h * 0.52, 30, w * 0.5, h * 0.5, w * 0.62);
  lamp.addColorStop(0, "#fdf6e6");
  lamp.addColorStop(0.45, "#e6d9bd");
  lamp.addColorStop(1, "#8f7d62");
  ctx.fillStyle = lamp;
  ctx.shadowColor = "#b09c7c";
  ctx.shadowBlur = 5;
  ctx.beginPath();
  ctx.roundRect(7, 7, w - 14, h - 14, 20);
  ctx.fill();
  ctx.shadowColor = "transparent";
  // two thin rules, a hand's breadth in: the house's own title card
  ctx.strokeStyle = "rgba(58,28,16,0.75)";
  for (const [inset, wide] of [[38, 4], [48, 1.5]] as const) {
    ctx.lineWidth = wide;
    ctx.strokeRect(inset, inset, w - inset * 2, h - inset * 2);
  }
  // a lens is never quite as sharp as type
  ctx.filter = "blur(0.7px)";
  setLines(ctx, lines, w, h);
  ctx.filter = "none";
  const r = rand(29);
  for (let i = 0; i < 46; i++) {
    ctx.fillStyle = `rgba(60,34,18,${0.1 + r() * 0.3})`;
    ctx.beginPath();
    ctx.ellipse(r() * w, r() * h, 0.6 + r() * 2.2, 0.6 + r() * 1.4, r() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  /* The grain of the film it was copied on to. Without it so gentle a slope,
     from the middle to the corners, comes out in rings, one for every shade
     there is between them. */
  const image = ctx.getImageData(0, 0, w, h);
  for (let i = 0; i < image.data.length; i += 4) {
    const grain = (r() + r() - 1) * 7;
    for (let k = 0; k < 3; k++) if (image.data[i]! > 30) image.data[i + k]! += grain;
  }
  ctx.putImageData(image, 0, 0);
  // and one hair in the gate
  ctx.strokeStyle = "rgba(40,22,12,0.55)";
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(w * 0.79, h - 8);
  ctx.bezierCurveTo(w * 0.8, h - 34, w * 0.772, h - 40, w * 0.783, h - 58);
  ctx.stroke();
  const texture = new THREE.CanvasTexture(ctx.canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/**
 * The noticeboard by the door: cork, a pinned card, and what to do with it.
 */
export function boardTexture(): THREE.Texture {
  const w = 640;
  const h = 470;
  const ctx = surface(w, h);
  // cork
  ctx.fillStyle = "#9c7448";
  ctx.fillRect(0, 0, w, h);
  const r = rand(71);
  for (let i = 0; i < 2600; i++) {
    ctx.fillStyle = `rgba(${r() > 0.5 ? "60,36,14" : "220,180,120"},${0.08 + r() * 0.12})`;
    ctx.fillRect(r() * w, r() * h, 1 + r() * 3, 1 + r() * 3);
  }
  // the card
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate(-0.03);
  ctx.fillStyle = "#f6ecd6";
  ctx.shadowColor = "rgba(0,0,0,0.35)";
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 6;
  ctx.fillRect(-230, -160, 460, 320);
  ctx.shadowColor = "transparent";
  ctx.translate(-230, -160);
  setLines(
    ctx,
    [
      { text: "add something", size: 48, colour: "#2a2118", font: "serif" },
      { text: "to the shelves", size: 48, colour: "#2a2118", font: "serif" },
      { text: "a video · a film · a record · an essay", size: 20, colour: "#6b5a44", gap: 18 },
      // left clear for what is drawn below
      { text: "", size: 24, colour: "#6b5a44", gap: 22 },
    ],
    460,
    320,
  );
  // the key, drawn round as a key: the letter by itself was the first word of nothing
  const [key, middle] = [36, 253];
  const from = (460 - key - 12 - ctx.measureText("or tap").width) / 2;
  ctx.textBaseline = "middle";
  ctx.strokeStyle = "#6b5a44";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(from, middle - key / 2, key, key, 6);
  ctx.moveTo(from + 5, middle + key / 2 + 4);
  ctx.lineTo(from + key - 5, middle + key / 2 + 4);
  ctx.stroke();
  ctx.fillText("E", from + key / 2, middle + 1);
  ctx.textAlign = "left";
  ctx.fillText("or tap", from + key + 12, middle + 1);
  ctx.restore();
  // two brass drawing pins: red in here is said of a piece, and only of a piece
  for (const [x, y] of [
    [w / 2 - 200, h / 2 - 140],
    [w / 2 + 200, h / 2 - 150],
  ] as const) {
    ctx.fillStyle = "#a9813f";
    ctx.beginPath();
    ctx.arc(x, y, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.5)";
    ctx.beginPath();
    ctx.arc(x - 4, y - 4, 4, 0, Math.PI * 2);
    ctx.fill();
  }
  const texture = new THREE.CanvasTexture(ctx.canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/**
 * Wallpaper: a climbing sprig, printed in two tones either side of the paper's
 * own colour, each column dropped by half. A metre and a bit to a repeat.
 */
export function wallpaperTexture(base: string): THREE.Texture {
  return memo(`paper:${base}`, () => {
    const n = 1024;
    const ctx = surface(n, n);
    const paper = new THREE.Color(base);
    const shade = (l: number) => `#${paper.clone().offsetHSL(0, 0.02, l).getHexString()}`;
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, n, n);
    const leaf = (x: number, y: number, length: number, a: number, colour: string) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(a);
      ctx.fillStyle = colour;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.bezierCurveTo(length * 0.25, -length * 0.34, length * 0.75, -length * 0.26, length, 0);
      ctx.bezierCurveTo(length * 0.7, length * 0.2, length * 0.25, length * 0.24, 0, 0);
      ctx.fill();
      ctx.strokeStyle = base;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(length * 0.08, 0);
      ctx.quadraticCurveTo(length * 0.5, -length * 0.05, length * 0.88, 0);
      ctx.stroke();
      ctx.restore();
    };
    const [light, pale, deep] = [shade(0.07), shade(0.12), shade(-0.055)];
    const columns = 4;
    const wide = n / columns;
    for (let c = 0; c < columns; c++) {
      for (const lap of [-n, 0, n]) {
        const y0 = lap + (c % 2) * (n / 4);
        const x0 = (c + 0.5) * wide;
        const stem = (y: number) => x0 + Math.sin((y / (n / 2)) * Math.PI * 2) * 44;
        ctx.strokeStyle = deep;
        ctx.lineWidth = 5;
        ctx.beginPath();
        for (let y = 0; y <= n; y += 12) ctx.lineTo(stem(y), y0 + y);
        ctx.stroke();
        for (let i = 0; i < 16; i++) {
          const y = (i + 0.5) * (n / 16);
          const s = i % 2 ? 1 : -1;
          leaf(stem(y), y0 + y, 78 + (i % 3) * 12, s > 0 ? -0.62 : Math.PI + 0.62, i % 4 < 2 ? light : deep);
          if (i % 8 === 3) {
            const [x, b] = [stem(y) - s * 52, y0 + y + 6];
            for (let k = 0; k < 6; k++) leaf(x, b, 30, (k / 6) * Math.PI * 2, pale);
            ctx.fillStyle = deep;
            ctx.beginPath();
            ctx.arc(x, b, 7, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    }
    tooth(ctx, 7, 101);
    return finish(ctx);
  });
}

/**
 * The why, written on a card in ink: the memory the place is for. Cream
 * stock, faint rules, a slant to the hand, and no more than will fit.
 */
export function cardTexture(text: string): THREE.Texture {
  const w = 512;
  const h = 320;
  const ctx = surface(w, h);
  ctx.fillStyle = "#f3ead6";
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = "rgba(90,120,170,0.25)";
  ctx.lineWidth = 2;
  for (let y = 70; y < h; y += 44) {
    ctx.beginPath();
    ctx.moveTo(24, y);
    ctx.lineTo(w - 24, y);
    ctx.stroke();
  }
  ctx.strokeStyle = "rgba(200,64,42,0.35)";
  ctx.beginPath();
  ctx.moveTo(56, 0);
  ctx.lineTo(56, h);
  ctx.stroke();
  ctx.save();
  ctx.translate(70, 34);
  ctx.transform(1, 0, -0.12, 1, 0, 0); // the slant of somebody's hand
  ctx.fillStyle = "#1f2a4a";
  ctx.font = `italic ${type("serif", 400, 32)}`;
  ctx.textBaseline = "alphabetic";
  const words = text.split(" ");
  let line = "";
  let y = 30;
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > w - 120 && line) {
      ctx.fillText(line, 0, y);
      y += 44;
      line = word;
      if (y > h - 60) {
        line = `${line}…`;
        break;
      }
    } else line = next;
  }
  if (y <= h - 40) ctx.fillText(line, 0, y);
  ctx.restore();
  const texture = new THREE.CanvasTexture(ctx.canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** How many sheets are on the herbarium's one picture, side by side. */
export const SHEETS = 5;

/**
 * Pressed plants, five to a picture: what somebody in the house used to collect
 * before there was a television. Each is a specimen taped to a sheet that has
 * gone the colour of tea, with a pencilled label nobody can read any more.
 */
export function herbariumTexture(): THREE.Texture {
  const [w, h] = [300, 400];
  const ctx = surface(w * SHEETS, h, 1.6);
  const r = rand(1887);
  const between = (a: number, b: number) => a + (b - a) * r();
  const dried = () => `hsl(${between(38, 88)} ${between(18, 34)}% ${between(15, 29)}%)`;
  /** one leaf, from its stalk, pointing along `a` */
  const leaf = (x: number, y: number, a: number, long: number, wide: number) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    ctx.fillStyle = dried();
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(long * 0.3, -wide, long * 0.75, -wide * 0.8, long, 0);
    ctx.bezierCurveTo(long * 0.7, wide * 0.9, long * 0.25, wide, 0, 0);
    ctx.fill();
    if (wide > 4) {
      ctx.strokeStyle = "rgba(196,178,130,0.35)";
      ctx.lineWidth = 0.6;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(long * 0.94, 0);
      ctx.stroke();
    }
    ctx.restore();
  };
  /** a stalk from the foot of the sheet, bending: what is on it is up to the plant */
  const stalk = (x: number, y: number, a: number, long: number, bend: number, thick: number, at: (x: number, y: number, a: number, t: number) => void) => {
    const steps = 60;
    let [px, py, heading] = [x, y, a];
    ctx.strokeStyle = "#3b3220";
    for (let i = 1; i <= steps; i++) {
      const [qx, qy] = [px + (Math.cos(heading) * long) / steps, py + (Math.sin(heading) * long) / steps];
      ctx.lineWidth = thick * (1 - (i / steps) * 0.7);
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(qx, qy);
      ctx.stroke();
      [px, py] = [qx, qy];
      heading += bend / steps;
      at(px, py, heading, i / steps);
    }
  };
  const UP = -Math.PI / 2;
  const plants: ((cx: number) => void)[] = [
    // a fern
    (cx) => stalk(cx - 18, 350, UP + 0.06, 288, 0.22, 2.4, (x, y, a, t) => {
      if (t < 0.12 || Math.round(t * 60) % 3) return;
      const long = 84 * Math.sin(Math.min(1, t * 1.25 + 0.16) * Math.PI) ** 0.8 * (1 - t * 0.35) + 3;
      for (const s of [-1, 1]) stalk(x, y, a + s * 1.22, long, -s * 0.35, 0.8, (u, v, b, k) => {
        if (Math.round(k * 60) % 5 === 0) for (const q of [-1, 1]) leaf(u, v, b + q * 1.15, 6.4 * (1 - k * 0.8), 1.35);
      });
    }),
    // ash: a few big leaflets in pairs, and one at the end
    (cx) => stalk(cx + 10, 346, UP - 0.12, 262, 0.2, 2.2, (x, y, a, t) => {
      const n = Math.round(t * 60);
      if (n > 16 && n % 9 === 0) for (const s of [-1, 1]) leaf(x, y, a + s * between(0.8, 1.05), between(70, 88) * (1.15 - t * 0.45), 13);
      if (n === 60) leaf(x, y, a, 62, 12);
    }),
    // cow parsley, gone to seed
    (cx) => [[-26, -0.16, 236], [20, 0.12, 262], [2, 0.3, 170]].forEach(([dx, a, long]) => stalk(cx + dx! * 0.3, 352, UP + a!, long!, a! * 0.8, 1.8, (x, y, b, t) => {
      if (t < 1) return;
      for (let i = -6; i <= 6; i++) stalk(x, y, b + i * 0.15, 48 - Math.abs(i) * 1.6, i * 0.03, 0.7, (u, v, c, k) => {
        if (k === 1) for (let j = 0; j < 12; j++) leaf(u + between(-5, 5), v + between(-4, 4), c + between(-1, 1), between(2, 4.5), 1.1);
      });
    })),
    // ivy, cut off a wall
    (cx) => stalk(cx - 52, 348, UP + 0.5, 330, -0.95, 2, (x, y, a, t) => {
      const n = Math.round(t * 60);
      if (n % 5) return;
      const s = n % 10 ? 1 : -1;
      const b = a + s * between(0.7, 1.2);
      const size = 34 * (1.05 - t * 0.6);
      const [lx, ly] = [x + Math.cos(b) * 12, y + Math.sin(b) * 12];
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(lx, ly);
      ctx.stroke();
      for (const [turn, k] of [[-1.25, 0.62], [1.25, 0.62], [-0.6, 0.86], [0.6, 0.86], [0, 1.12]] as const) leaf(lx, ly, b + turn, size * k, size * 0.3);
    }),
    // grasses
    (cx) => { for (let i = 0; i < 7; i++) stalk(cx + (i - 3) * 3, 356, UP + (i - 3) * 0.075, between(210, 292), (i - 3) * 0.12 + 0.08, 1.1, (x, y, a, t) => {
      if (t > 0.66) for (const s of [-1, 1]) leaf(x, y, a + s * 0.42, 9 * (1.25 - t), 1.6);
      else if (Math.abs(t - 0.25) < 0.01) leaf(x, y, a + (i % 2 ? 0.35 : -0.35), 120, 2.6);
    }); },
  ];
  plants.forEach((plant, i) => {
    const x0 = i * w;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, 0, w, h);
    ctx.clip();
    ctx.fillStyle = `hsl(${between(38, 43)} ${between(34, 42)}% ${between(74, 79)}%)`;
    ctx.fillRect(x0, 0, w, h);
    // browned from the edges in, and spotted
    const age = ctx.createRadialGradient(x0 + w / 2, h / 2, h * 0.25, x0 + w / 2, h / 2, h * 0.66);
    age.addColorStop(0, "rgba(120,80,30,0)");
    age.addColorStop(1, "rgba(104,66,24,0.4)");
    ctx.fillStyle = age;
    ctx.fillRect(x0, 0, w, h);
    for (let k = 0; k < 26; k++) {
      ctx.fillStyle = `rgba(122,78,34,${between(0.05, 0.2)})`;
      ctx.beginPath();
      ctx.arc(x0 + r() * w, r() * h, between(0.6, 3), 0, 7);
      ctx.fill();
    }
    plant(x0 + w / 2);
    // held down with strips of gummed paper
    ctx.fillStyle = "rgba(226,210,170,0.88)";
    for (const y of [318, 236, 160]) {
      ctx.save();
      ctx.translate(x0 + w / 2 + between(-14, 10), y);
      ctx.rotate(between(-0.3, 0.3));
      ctx.fillRect(-13, -2.6, 26, 5.2);
      ctx.restore();
    }
    ctx.strokeStyle = "rgba(60,50,40,0.6)";
    ctx.lineWidth = 0.9;
    for (let line = 0; line < 3; line++) {
      ctx.beginPath();
      for (let k = 0; k < 40 - line * 9; k++) ctx.lineTo(x0 + w - 112 + k * 2.3, 366 + line * 8 + Math.sin(k * 1.9 + line * 3) * 1.8 * Math.sin(k * 0.5 + i));
      ctx.stroke();
    }
    ctx.restore();
  });
  tooth(ctx, 9, 31);
  return printed(ctx);
}
