import * as THREE from "three";

/**
 * Old books, by the thousand.
 *
 * A wall of books is what tells you this is a library, and a wall of one book
 * repeated is what tells you it is not. So the spines are painted, a hundred
 * and more of them, on one sheet: calf gone brown and calf gone grey, vellum
 * with its title inked on, cloth, bands and rules and a label. Then every book
 * is cut to a size of its own, takes a spine, and is shelved the way books
 * are: in sets, a little forward or back of each other, one leaning into a gap
 * where another has been taken out, three laid flat where they would not stand.
 *
 * All of one wall is one mesh. A book is fourteen triangles.
 */

const COLS = 32;
const ROWS = 4;
/** one spine on the sheet, in pixels */
const CELL = { w: 64, h: 256 } as const;
/** the last two are not spines: the side of a book, and a block of pages seen from above */
const PAGES = COLS * ROWS - 1;
const BOARD = COLS * ROWS - 2;
const SPINES = COLS * ROWS - 2;
/** the side of a book is painted once, in this grey, and dyed to go with its spine */
const UNDYED = "#8c8c8c";
/** what each spine on the sheet is bound in, as far as its boards need to know */
const leather: THREE.Color[] = [];

/** the same shuffle every time, so it is the same library */
export function shuffled(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** What they are bound in. Nothing here is the red that means something: the reds are brown by lamplight. */
const LEATHERS = [
  "#7d5232", "#8c6038", "#6a4527", "#4a3020", "#97744a", "#5b3a26", "#3a271c", "#6f4a2c",
  "#4b2620", "#583027", "#2f3b2c", "#3a4632", "#2a3039", "#2a2521", "#5d5431", "#a48a5e",
] as const;
const VELLUM = ["#c8b48a", "#bda67a", "#d0c09c"] as const;
const CLOTHS = ["#57574a", "#4a5557", "#6b5440", "#5a4338", "#6e6856", "#3e4a42"] as const;

const WORDS = [
  "HISTORY", "POEMS", "TRAVELS", "ESSAYS", "SERMONS", "HERBAL", "LETTERS", "ANNALS", "OPERA", "FABLES", "VOYAGES", "PLAYS",
  "LEXICON", "NATURE", "MEMOIRS", "ATLAS", "SONNETS", "BIRDS", "PSALMS", "ROMANCES", "LIVES", "GARDENS", "THE SEA", "TALES",
] as const;

type Ink = CanvasRenderingContext2D;
const sheetOf = (scale: number): Ink => {
  const canvas = document.createElement("canvas");
  canvas.width = COLS * CELL.w * scale;
  canvas.height = ROWS * CELL.h * scale;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.scale(scale, scale);
  return ctx;
};

/** Three sheets painted in step: what colour it is, how it shines, and what stands up from it. */
function paintSpines() {
  const r = shuffled(0x1ea7);
  const colour = sheetOf(1);
  // green is how rough it is and blue how much of it is metal, which is where three looks for them
  const finish = sheetOf(0.5);
  const height = sheetOf(0.5);
  const serif = getComputedStyle(document.documentElement).getPropertyValue("--serif").trim() || "Georgia, serif";
  const all = (paint: (ctx: Ink, which: 0 | 1 | 2) => void) => ([colour, finish, height] as const).forEach((ctx, i) => paint(ctx, i as 0 | 1 | 2));
  const pick = <T,>(from: readonly T[]) => from[Math.floor(r() * from.length)]!;
  const DULL = "rgb(255,176,0)";
  const GILT = "rgb(255,92,190)";

  for (let n = 0; n < COLS * ROWS; n++) {
    const x0 = (n % COLS) * CELL.w;
    const y0 = Math.floor(n / COLS) * CELL.h;
    all((ctx) => {
      ctx.save();
      ctx.beginPath();
      ctx.rect(x0, y0, CELL.w, CELL.h);
      ctx.clip();
      ctx.translate(x0, y0);
    });
    const { w, h } = CELL;
    const rect = (ctx: Ink, style: string, x: number, y: number, rw: number, rh: number) => {
      ctx.fillStyle = style;
      ctx.fillRect(x, y, rw, rh);
    };
    if (n === BOARD) {
      // plain leather with a line run round it, rubbed pale at the edges and scuffed where it has been slid along a shelf
      rect(colour, UNDYED, 0, 0, w, h);
      rect(finish, "rgb(255,188,0)", 0, 0, w, h);
      rect(height, "#808080", 0, 0, w, h);
      for (let i = 0; i < 90; i++) {
        colour.fillStyle = r() < 0.6 ? `rgba(20,14,10,${0.04 + r() * 0.12})` : `rgba(220,200,170,${0.03 + r() * 0.1})`;
        colour.beginPath();
        colour.ellipse(r() * w, r() * h, 2 + r() * 14, 5 + r() * 40, (r() - 0.5) * 0.9, 0, Math.PI * 2);
        colour.fill();
      }
      for (const [inset, dark] of [[5, 0.4], [7.5, 0.28]] as const) {
        colour.strokeStyle = `rgba(16,10,6,${dark})`;
        colour.lineWidth = 0.9;
        colour.strokeRect(inset, inset * 1.6, w - inset * 2, h - inset * 3.2);
      }
      for (let i = 0; i < 60; i++) rect(colour, `rgba(214,190,150,${r() * 0.3})`, r() < 0.5 ? r() * 3 : w - 1 - r() * 3, r() * h, 1 + r() * 2, 2 + r() * 16);
      for (let i = 0; i < 60; i++) rect(colour, `rgba(214,190,150,${r() * 0.3})`, r() * w, r() < 0.5 ? r() * 4 : h - 1 - r() * 4, 2 + r() * 8, 1 + r() * 2);
      all((ctx) => ctx.restore());
      continue;
    }
    if (n >= SPINES) {
      // pages, edge on: cream gone brown, dust along the top, and the two boards either side
      rect(colour, "#a08a66", 0, 0, w, h);
      for (let x = 0; x < w; x++) rect(colour, `rgba(${r() < 0.5 ? "58,42,26" : "222,204,168"},${0.1 + r() * 0.22})`, x, 0, 1, h);
      for (let i = 0; i < 40; i++) rect(colour, `rgba(60,48,36,${r() * 0.04})`, 0, r() * h, w, 4 + r() * 20);
      for (const x of [0, w - 5]) rect(colour, "#4a3322", x, 0, 5, h);
      rect(finish, "rgb(255,235,0)", 0, 0, w, h);
      rect(height, "#808080", 0, 0, w, h);
      all((ctx) => ctx.restore());
      continue;
    }
    const kind = r();
    const vellum = kind > 0.88;
    const cloth = !vellum && kind > 0.72;
    const base = vellum ? pick(VELLUM) : cloth ? pick(CLOTHS) : pick(LEATHERS);
    leather[n] = new THREE.Color(base);
    rect(colour, base, 0, 0, w, h);
    rect(finish, vellum ? "rgb(255,150,0)" : cloth ? "rgb(255,215,0)" : DULL, 0, 0, w, h);
    rect(height, "#808080", 0, 0, w, h);
    // handled, sunned, damp once: blotches, longer than they are wide
    for (let i = 0; i < 46; i++) {
      const dark = r() < 0.55;
      colour.fillStyle = dark ? `rgba(20,12,6,${0.03 + r() * 0.12})` : `rgba(214,178,128,${0.02 + r() * 0.08})`;
      colour.beginPath();
      colour.ellipse(r() * w, r() * h, 3 + r() * 16, 8 + r() * 46, (r() - 0.5) * 0.5, 0, Math.PI * 2);
      colour.fill();
    }
    // and rubbed through where the joints are, and at head and tail where it is pulled out by
    for (const x of [0, w - 3]) rect(colour, `rgba(190,150,104,${0.1 + r() * 0.25})`, x, 0, 3, h);
    for (const y of [0, h - 6 - r() * 8]) for (let i = 0; i < 12; i++) rect(colour, `rgba(196,158,112,${r() * 0.4})`, r() * w, y + r() * 4, 3 + r() * 12, 1 + r() * 6);

    const gold = vellum ? "#3a2a1c" : pick(["#c79c4e", "#b98d42", "#a87f3c", "#d2ab62"]);
    const worn = 0.45 + r() * 0.5;
    const gilt = (x: number, y: number, rw: number, rh: number) => {
      colour.globalAlpha = worn;
      rect(colour, gold, x, y, rw, rh);
      colour.globalAlpha = 1;
      if (!vellum) rect(finish, GILT, x, y, rw, rh);
    };
    const bands = vellum || cloth ? (r() < 0.4 ? 3 : 0) : 3 + Math.floor(r() * 4);
    const at: number[] = [];
    for (let i = 1; i <= bands; i++) at.push(Math.round((h * i) / (bands + 1) + (r() - 0.5) * 3));
    for (const y of at) {
      // a cord under the leather: light on its shoulder, and a dark line where the leather is tied down
      rect(colour, "rgba(0,0,0,0.34)", 0, y + 5, w, 3);
      rect(colour, "rgba(255,226,180,0.2)", 0, y - 4, w, 4);
      rect(height, "#a8a8a8", 0, y - 5, w, 10);
      rect(height, "#e6e6e6", 0, y - 3, w, 6);
      if (!cloth && r() < 0.75) for (const s of [-10, 9]) gilt(2, y + s, w - 4, 1.4);
    }
    if (!bands) for (const y of [16, 22, h - 24, h - 18]) if (r() < 0.8) gilt(0, y, w, 1.6);
    // the label: a slip of another leather, or nothing but the gold
    const panel = bands ? { from: at[0]! + 11, to: (at[1] ?? h * 0.55) - 11 } : { from: h * 0.16, to: h * 0.36 };
    const tall = panel.to - panel.from;
    if (tall > 16) {
      const slip = !vellum && r() < 0.6;
      if (slip) {
        rect(colour, pick(["#1d1613", "#3a1c17", "#22301f", "#8a6a3e", "#1f2733"]), 1, panel.from, w - 2, tall);
        rect(height, "#8c8c8c", 1, panel.from, w - 2, tall);
        for (const y of [panel.from + 2, panel.to - 4]) gilt(3, y, w - 6, 1.6);
      }
      const words = [pick(WORDS), ...(r() < 0.5 ? [pick(["VOL. I", "VOL. II", "VOL. IV", "TOM. III", "OF", "&c."])] : [])];
      const size = Math.min(15, tall / (words.length + 0.6));
      for (const ctx of vellum ? [colour] : [colour, finish]) {
        ctx.font = `600 ${size}px ${serif}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = ctx === finish ? GILT : gold;
        ctx.globalAlpha = ctx === finish ? 1 : Math.min(1, worn + 0.2);
        words.forEach((word, i) => ctx.fillText(word, w / 2, panel.from + (tall * (i + 1)) / (words.length + 1), w - 10));
        ctx.globalAlpha = 1;
      }
    }
    // a flower in each of the other compartments
    if (bands && !cloth && !vellum && r() < 0.7) {
      const petals = 4 + Math.floor(r() * 3);
      const size = 5 + r() * 4;
      for (let i = 1; i <= bands; i++) {
        const y = ((at[i] ?? h - 4) + at[i - 1]!) / 2;
        if (i === 1 && tall > 16) continue;
        for (const ctx of [colour, finish]) {
          ctx.fillStyle = ctx === finish ? GILT : gold;
          ctx.globalAlpha = ctx === finish ? 1 : worn;
          for (let k = 0; k < petals; k++) {
            const a = (k / petals) * Math.PI * 2;
            ctx.beginPath();
            ctx.ellipse(w / 2 + Math.cos(a) * size * 0.7, y + Math.sin(a) * size * 0.7, size * 0.5, size * 0.24, a, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.globalAlpha = 1;
        }
      }
    }
    // cracks along the length of an old spine
    for (let i = 0; i < 7; i++) rect(colour, `rgba(12,8,5,${0.1 + r() * 0.22})`, 6 + r() * (w - 12), r() * h, 0.8, 20 + r() * 90);
    all((ctx) => ctx.restore());
  }
  return { colour, finish, height };
}

/** Which way each part of a painted height faces. */
function reliefOf(ctx: Ink, deep: number): THREE.CanvasTexture {
  const { width, height } = ctx.canvas;
  const image = ctx.getImageData(0, 0, width, height);
  const h = new Float32Array(width * height);
  for (let i = 0; i < h.length; i++) h[i] = image.data[i * 4]! / 255;
  for (let y = 0; y < height; y++) {
    const [up, down] = [Math.max(0, y - 1) * width, Math.min(height - 1, y + 1) * width];
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const dy = (h[up + x]! - h[down + x]!) * deep;
      const long = Math.hypot(dy, 1);
      image.data[i * 4] = 128;
      image.data[i * 4 + 1] = 128 - (dy / long) * 127;
      image.data[i * 4 + 2] = 128 + 127 / long;
      image.data[i * 4 + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return new THREE.CanvasTexture(ctx.canvas);
}

/** The one material every book in the building is made of. */
export function bookBinding(keep: <T extends { dispose(): void }>(thing: T) => T): THREE.MeshStandardMaterial {
  const { colour, finish, height } = paintSpines();
  const map = keep(new THREE.CanvasTexture(colour.canvas));
  map.colorSpace = THREE.SRGBColorSpace;
  const shine = keep(new THREE.CanvasTexture(finish.canvas));
  const relief = keep(reliefOf(height, 3));
  for (const texture of [map, shine, relief]) texture.anisotropy = 8;
  return keep(
    new THREE.MeshStandardMaterial({ map, roughnessMap: shine, metalnessMap: shine, roughness: 1, metalness: 1, normalMap: relief, normalScale: new THREE.Vector2(0.8, 0.8), vertexColors: true }),
  );
}

type Book = {
  /** its middle along the shelf, its foot, and how far out its spine comes */
  readonly x: number;
  readonly y: number;
  readonly out: number;
  readonly thick: number;
  readonly tall: number;
  readonly deep: number;
  /** tipped over sideways, in radians: it turns on the corner it rests on */
  readonly lean?: number;
  /** lying on its side, on whatever is under it */
  readonly flat?: boolean;
  readonly turn?: number;
  readonly spine: number;
  readonly tint: readonly [number, number, number];
};

/** Books being put on shelves. Everything is said in the wall's own terms: along it, up from the eye, out from it. */
export class Shelver {
  private readonly at: number[] = [];
  private readonly facing: number[] = [];
  private readonly uv: number[] = [];
  private readonly dye: number[] = [];
  private readonly index: number[] = [];
  private readonly r: () => number;
  count = 0;
  /**
   * `seen` is for books on a table, which you can walk round: they are given
   * the three edges that a book on a shelf has its back to the wall with.
   */
  constructor(seed: number, private readonly seen = false) {
    this.r = shuffled(seed);
  }

  /** one book */
  add(book: Book): void {
    const { x, y, out, thick, tall, deep, lean = 0, flat = false, turn = 0, spine } = book;
    const from = this.at.length / 3;
    const [cx, cy] = [spine % COLS, Math.floor(spine / COLS)];
    const u = (s: number) => (cx + 0.02 + 0.96 * s) / COLS;
    const v = (s: number) => 1 - (cy + 1 - (0.01 + 0.98 * s)) / ROWS;
    const point = (px: number, py: number, pz: number, nx: number, ny: number, nz: number, uu: number, vv: number, shade = 1, tint = book.tint) => {
      this.at.push(px, py, pz);
      this.facing.push(nx, ny, nz);
      this.uv.push(uu, vv);
      this.dye.push(tint[0] * shade, tint[1] * shade, tint[2] * shade);
    };
    const half = thick / 2;
    // the back of a book is round, less so the thicker it is
    const round = Math.min(4, half * 0.7);
    const ROUND = 4;
    for (let i = 0; i <= ROUND; i++) {
      const s = i / ROUND;
      const t = s * 2 - 1;
      const slope = (2 * round * t) / half;
      const long = Math.hypot(slope, 1);
      for (const e of [0, 1]) point(t * half, e * tall, -round * t * t, slope / long, 0, 1 / long, u(s), v(e));
    }
    for (let i = 0; i < ROUND; i++) {
      const a = from + i * 2;
      this.index.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
    // the boards, dyed to go with it
    const cell = (n: number, a: number, b: number) => [((n % COLS) + 0.03 + 0.94 * a) / COLS, 1 - (Math.floor(n / COLS) + 1 - (0.01 + 0.98 * b)) / ROWS] as const;
    const [hide, grey] = [leather[spine]!, new THREE.Color(UNDYED).r];
    const dyed: Book["tint"] = [(book.tint[0] * hide.r) / grey, (book.tint[1] * hide.g) / grey, (book.tint[2] * hide.b) / grey];
    for (const s of [-1, 1]) {
      const a = this.at.length / 3;
      for (const [d, e] of [[-round, 0], [-round, 1], [-deep, 0], [-deep, 1]] as const) point(s * half, e * tall, d, s, 0, 0, ...cell(BOARD, d === -deep ? 1 : 0, e), 0.9, dyed);
      if (s > 0) this.index.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      else this.index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    {
      // its top edge, which you only see on the low shelves
      const a = this.at.length / 3;
      for (const [s, d] of [[-1, -round], [1, -round], [-1, -deep], [1, -deep]] as const) point(s * half, tall - 1, d, 0, 1, 0, ...cell(PAGES, (s + 1) / 2, d === -deep ? 1 : 0));
      this.index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    if (this.seen) {
      // the tail, and the edge it opens at, a little in from the boards
      const a = this.at.length / 3;
      for (const [s, d] of [[-1, -round], [1, -round], [-1, -deep], [1, -deep]] as const) point(s * half, 1, d, 0, -1, 0, ...cell(PAGES, (s + 1) / 2, d === -deep ? 1 : 0));
      this.index.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      const b = a + 4;
      for (const [s, e] of [[-1, 0], [1, 0], [-1, 1], [1, 1]] as const) point(s * half, e * tall, -deep + 0.8, 0, 0, -1, ...cell(PAGES, (s + 1) / 2, e));
      this.index.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
    }
    // stood up, tipped over, or laid down
    const angle = flat ? -Math.PI / 2 : lean;
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    // the corner it turns on
    const pivot = flat ? 0 : lean > 0 ? -half : half;
    const [tc, ts] = [Math.cos(turn), Math.sin(turn)];
    for (let i = from; i < this.at.length / 3; i++) {
      for (const list of [this.at, this.facing]) {
        const position = list === this.at;
        const a = list[i * 3]! - (position ? pivot : 0);
        const b = list[i * 3 + 1]! - (position && flat ? tall / 2 : 0);
        let nx = a * c - b * s;
        let ny = a * s + b * c;
        let nz = list[i * 3 + 2]!;
        if (position) {
          nx += pivot;
          if (flat) ny += half;
        }
        if (turn) {
          const mid = position ? deep / 2 : 0;
          [nx, nz] = [nx * tc + (nz + mid) * ts, -nx * ts + (nz + mid) * tc - mid];
        }
        list[i * 3] = nx + (position ? x : 0);
        list[i * 3 + 1] = ny + (position ? y : 0);
        list[i * 3 + 2] = nz + (position ? out : 0);
      }
    }
    this.count++;
  }

  private tint(): [number, number, number] {
    const [much, warm] = [0.62 + this.r() * 0.62, (this.r() - 0.5) * 0.16];
    return [much * (1 + warm), much, much * (1 - warm)];
  }

  /**
   * A shelf of them, from one end to the other: in sets and in ones, and
   * nowhere quite full. `clear` is how far it is to the shelf above.
   */
  row(from: number, to: number, y: number, clear: number, out: number, deep: number, full = 0.93): void {
    const r = this.r;
    let x = from + 1 + r() * 4;
    // folios are thick and there are not many of them
    const heft = clear > 100 ? 1.7 : 1;
    while (x < to - 5) {
      const set = r() < 0.4 ? 3 + Math.floor(r() * 9) : r() < 0.5 ? 2 : 1;
      const spine = Math.floor(r() * SPINES);
      const tint = this.tint();
      const tall = clear * (0.64 + r() * 0.29);
      const thick = (set > 2 ? 5 + r() * 5 : 3.6 + r() * r() * 12) * heft;
      const back = r() * 7;
      for (let i = 0; i < set && x < to - 5; i++) {
        const t = set > 2 ? thick * (0.94 + r() * 0.12) : i ? 4 + r() * 8 * heft : thick;
        if (x + t > to - 1) break;
        const own = set > 2 ? 0 : i * 3;
        this.add({
          x: x + t / 2,
          y,
          out: out - back - r() * 2.4,
          thick: t - 0.25,
          tall: set > 2 ? tall * (0.992 + r() * 0.012) : tall * (1 - own * 0.02),
          deep: deep - 10 - r() * 14,
          turn: (r() - 0.5) * 0.02,
          spine: set > 2 ? spine : (spine + i * 7) % SPINES,
          tint: set > 2 ? (tint.map((c) => c * (0.95 + r() * 0.1)) as [number, number, number]) : this.tint(),
        });
        x += t;
      }
      if (r() < full) continue;
      // somebody has one of these at the table
      const gap = 14 + r() * 30;
      if (x + gap + 40 > to) break;
      const kind = r();
      if (kind < 0.55) {
        // so the next one leans on the last
        const [t, h] = [5 + r() * 5, clear * (0.66 + r() * 0.2)];
        const lean = Math.min(0.42, Math.asin(Math.min(0.9, gap / h)));
        this.add({ x: x + Math.sin(lean) * h + t / 2, y, out: out - 3 - r() * 5, thick: t, tall: h, deep: deep - 16, lean, spine: Math.floor(r() * SPINES), tint: this.tint() });
        x += Math.sin(lean) * h + t * 1.2;
      } else if (kind < 0.8) {
        // or a few lie flat
        const long = Math.min(clear * 0.9, 74);
        if (x + long + 6 > to) break;
        this.pile(x + long / 2 + 3, y, out - 4, 2 + Math.floor(r() * 4), long, deep - 18, clear - 6);
        x += long + 8;
      } else x += gap;
    }
  }

  /** a few of them lying on their sides, biggest at the bottom */
  pile(x: number, y: number, out: number, how: number, long: number, deep: number, most = 200, askew = 0.06): number {
    let up = 0;
    for (let i = 0; i < how; i++) {
      const thick = 6 + this.r() * 9;
      if (up + thick > most) break;
      this.add({ x: x + (this.r() - 0.5) * 5, y: y + up, out: out - this.r() * 6, thick, tall: long * (1 - i * 0.05 - this.r() * 0.05), deep: deep * (1 - i * 0.04), flat: true, turn: (this.r() - 0.5) * askew * 2, spine: Math.floor(this.r() * SPINES), tint: this.tint() });
      up += thick;
    }
    return up;
  }

  /** all of them, as one thing, standing where the wall stands */
  shelved(wall: THREE.Matrix4): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.at, 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(this.facing, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(this.dye, 3));
    geometry.setIndex(this.index);
    return geometry.applyMatrix4(wall);
  }
}
