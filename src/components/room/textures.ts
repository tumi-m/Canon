import * as THREE from "three";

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
type Line = { text: string; size: number; colour: string; gap?: number; font?: Face };

function setLines(ctx: CanvasRenderingContext2D, lines: readonly Line[], width: number, height: number) {
  const total = lines.reduce((h, l) => h + l.size * 1.25 + (l.gap ?? 0), 0);
  let y = (height - total) / 2;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  for (const line of lines) {
    y += line.gap ?? 0;
    ctx.fillStyle = line.colour;
    ctx.font = type(line.font ?? "mono", line.font === "spine" ? 700 : line.font === "serif" ? 400 : 500, line.size);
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

/**
 * The front of a case: the artwork tipped on to cloth, the title under it, and
 * where it plays and how long it takes along the foot. Until the artwork
 * arrives, or if there is none, the title has the whole cover.
 */
export function coverTexture(opts: {
  title: string;
  runtime: string;
  provider: string;
  weight: 1 | 2 | 3;
  image?: HTMLImageElement | undefined;
  /** how many pixels to draw it with: 1 is enough from across the room, not in the hand */
  fine?: number;
}): THREE.Texture {
  const { title, runtime, provider, weight, image, fine } = opts;
  const [w, h] = [400, 512];
  const ctx = surface(w, h, fine);
  const cloth = clothFor(weight);
  ctx.fillStyle = cloth.field;
  ctx.fillRect(0, 0, w, h);
  const top = image ? 292 : 0;
  if (image) plate(ctx, image, 0, 0, w, top);
  else {
    // blocked in the cloth: a double rule, the way a plain binding is
    ctx.strokeStyle = cloth.quiet;
    ctx.lineWidth = 3;
    ctx.strokeRect(20, 20, w - 40, h - 92);
    ctx.lineWidth = 1;
    ctx.strokeRect(27, 27, w - 54, h - 106);
  }
  const room = { x: image ? 22 : 44, w: image ? w - 44 : w - 88, y: top + 18, h: (image ? 454 : 408) - top - 26 };
  ctx.textBaseline = "alphabetic";
  let size = image ? 52 : 64;
  let lines: string[] = [];
  for (; size > 20; size -= 2) {
    ctx.font = type("spine", 750, size);
    lines = wrapped(ctx, title, room.w);
    if (lines.length * size * 0.98 <= room.h && lines.every((l) => ctx.measureText(l).width <= room.w)) break;
  }
  ctx.fillStyle = cloth.ink;
  const y0 = image ? room.y : 40;
  lines.forEach((l, i) => ctx.fillText(l, room.x, y0 + size * (0.8 + i * 0.98)));
  // the foot
  ctx.fillStyle = cloth.quiet;
  ctx.fillRect(22, h - 50, w - 44, 1.5);
  ctx.font = type("mono", 500, 17);
  ctx.fillText(provider.toLowerCase().slice(0, 22), 22, h - 22);
  ctx.textAlign = "right";
  ctx.fillText(runtime, w - 22, h - 22);
  tooth(ctx, 9, 7);
  return printed(ctx);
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
  ctx.fillStyle = token("--red-deep", "#a31b14");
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
      { text: "sealed until its date", size: 34, colour: cloth.quiet, gap: 14 },
    ],
    w,
    h,
  );
  tooth(ctx, 12, 31);
  return printed(ctx);
}

/**
 * A framed picture: the piece's artwork, landscape, the way a video is — or
 * its title, blocked on the cloth it is bound in, until the artwork arrives.
 */
export function pictureTexture(opts: {
  title: string;
  weight: 1 | 2 | 3;
  aspect: number;
  image?: HTMLImageElement | undefined;
  fine?: number;
}): THREE.Texture {
  const { title, weight, aspect, image, fine } = opts;
  const [w, h] = [Math.round(480 * Math.sqrt(aspect * 1.2)), Math.round(480 / Math.sqrt(aspect / 1.2))];
  const ctx = surface(w, h, fine);
  if (image) plate(ctx, image, 0, 0, w, h);
  else {
    const cloth = clothFor(weight);
    ctx.fillStyle = cloth.field;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = cloth.ink;
    let size = 76;
    let lines: string[] = [];
    for (; size > 24; size -= 2) {
      ctx.font = type("spine", 750, size);
      lines = wrapped(ctx, title, w - 72);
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
      { text: "E  or tap", size: 24, colour: "#c8402a", gap: 22 },
    ],
    460,
    320,
  );
  ctx.restore();
  // pins
  for (const [x, y] of [
    [w / 2 - 200, h / 2 - 140],
    [w / 2 + 200, h / 2 - 150],
  ] as const) {
    ctx.fillStyle = "#c8402a";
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
