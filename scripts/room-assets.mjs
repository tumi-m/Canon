/**
 * The room's scans, from Poly Haven's originals to what the site ships.
 *
 * Everything in public/room is photogrammetry or a photographed surface from
 * https://polyhaven.com, given away under CC0. This is what was done to each:
 * which parts were kept, how far it was thinned, how small its pictures are.
 * It is not part of the build — the results are committed — and its tools
 * are not dependencies:
 *
 *   mkdir /tmp/scans && cd /tmp/scans && npm i @gltf-transform/core@4 \
 *     @gltf-transform/functions@4 @gltf-transform/extensions@4 sharp meshoptimizer
 *   NODE_PATH=/tmp/scans/node_modules node scripts/room-assets.mjs /tmp/scans [name…]
 */
import { createRequire } from "node:module";
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [work, ...only] = process.argv.slice(2);
if (!work) throw new Error("say where to work: node scripts/room-assets.mjs /tmp/scans");
const require = createRequire(join(work, "package.json"));
const sharp = require("sharp");
const { NodeIO } = require("@gltf-transform/core");
const { ALL_EXTENSIONS, EXTMeshoptCompression, EXTTextureWebP } = require("@gltf-transform/extensions");
const { dedup, flatten, join: joinMeshes, prune, quantize, reorder, simplify, weld } = require("@gltf-transform/functions");
const { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } = require("meshoptimizer");

const OUT = new URL("../public/room/", import.meta.url).pathname;

/* ---------- what is kept ---------- */

/**
 * keep: the nodes to take, by name. drop: materials whose surfaces go — the
 * pictures and glass in a frame, which the room fills with its own.
 * parts: nodes that must stay separate because something moves them. stack: put
 * the kept nodes on one spot — a cup on its saucer, not beside it.
 */
const MODELS = {
  "lounge-chair": { from: "mid_century_lounge_chair", size: 1024 },
  "coffee-table": { from: "CoffeeTable_01", tris: 6000, size: 1024, paint: "stripped" },
  cabinet: { from: "modern_wooden_cabinet", tris: 9000, size: 1024 },
  "tall-clock": { from: "vintage_grandfather_clock_01", size: 1024, parts: /Hand$/, drop: /glass/ },
  "gilt-frame": { from: "fancy_picture_frame_02", keep: /^fancy_picture_frame_02$/, tris: 9000, size: 1024 },
  plant: { from: "potted_plant_02", tris: 22000, size: 1024 },
  succulent: { from: "potted_plant_04", tris: 5000, size: 512 },
  books: { from: "book_encyclopedia_set_01", keep: /book(0[1-9]|1[0-2])$/, tris: 5200, size: 1024 },
  candelabra: { from: "brass_candleholders", keep: /candleholder_02$/, drop: /flame/, tris: 7000, size: 512 },
  "cup-and-saucer": { from: "tea_set_01", keep: /cup_small_01|saucer_circular_03/, tris: 3600, size: 512, stack: true },
  teapot: { from: "tea_set_01", keep: /teapot/, tris: 4200, size: 512 },
  "side-table": { from: "side_table_tall_01", tris: 4500, size: 512 },
  chest: { from: "treasure_chest", tris: 14000, size: 1024 },
  ukulele: { from: "Ukulele_01", tris: 6000, size: 512 },
  console: { from: "ClassicConsole_01", tris: 6000, size: 1024 },
  boombox: { from: "boombox", tris: 9000, size: 1024 },
  basket: { from: "wicker_basket_01", tris: 9000, size: 512 },
  "steel-desk": { from: "metal_office_desk", tris: 6400, size: 1024 },
  "steel-stool": { from: "metal_stool_02", tris: 4600, size: 512 },
  "security-camera": { from: "security_camera_01", tris: 3600, size: 512 },
  extinguisher: { from: "korean_fire_extinguisher_01", tris: 6500, size: 1024 },
  "wall-clock": { from: "wall_clock", size: 512, parts: /hand$/, drop: /glass/ },
  bust: { from: "marble_bust_01", tris: 7000, size: 1024 },
  "reading-chair": { from: "GreenChair_01", size: 1024 },
  "fireside-chair": { from: "ArmChair_01", size: 1024 },
  "carved-chair": { from: "WoodenChair_01", tris: 9000, size: 1024 },
  "magnifying-glass": { from: "magnifying_glass_01", tris: 2400, size: 512 },
  goblet: { from: "brass_goblets", keep: /goblet_01/, tris: 2600, size: 512 },
  shield: { from: "kite_shield", tris: 3600, size: 1024 },
  sword: { from: "antique_estoc", tris: 3000, size: 512 },
  carton: { from: "cardboard_box_01", tris: 3000, size: 1024 },
  "hand-truck": { from: "hand_truck", tris: 6000, size: 512 },
  fan: { from: "modular_airduct_circular_01", keep: /circular_fan$/, size: 1024 },
  "caged-lamp": { from: "industrial_caged_sconce", keep: /sconce_a$/, size: 1024 },
  projector: { from: "filmstrip_projector_8mm", keep: /^(?!.*(cable|connector|schuko))/, tris: 14000, size: 1024, paint: "enamelled" },
};

/** Surfaces that tile: colour, relief, and how rough, how shaded, how metal. */
const FINE = new Set(["carpet", "linen", "plaster", "bark", "velvet", "leather"]); // repeats often, so 512 is plenty
/** How much of a surface's own colour to keep. A cloth is dyed whatever the room wants; brick is brick. */
const CHROMA = { boards: 0.5, mahogany: 0.45, walnut: 0.7, "worn-timber": 0.45, slate: 0.6, bark: 0.6, linen: 0, leather: 0.35, jacquard: 0, plaster: 0.4, "poured-wall": 0.5, carpet: 0.3, velvet: 0, veneer: 0.5, masonry: 0.6, "dressed-stone": 0.45, oak: 0.6, shotcrete: 0.12, "board-marked": 0.3, "power-floated": 0.25 };
/** Plaster was photographed patchy and damp. Its trowel marks are in its relief; its colour can be nearly even. */
const EVEN = { plaster: 0.3, boards: 1.25, "dressed-stone": 0.6, masonry: 0.9, jacquard: 0.75, shotcrete: 0.7, "board-marked": 0.95, "power-floated": 1.8 };
/** One colour all over, its figure only a difference in how the threads lie: the finish is where that shows. */
const WOVEN = new Set(["jacquard"]);
const SURFACES = {
  boards: "wood_floor_worn",
  flagstones: "monastery_stone_floor",
  "poured-wall": "concrete_wall_008",
  "frosted-floor": "concrete_floor_worn_001",
  plaster: "white_plaster_02",
  masonry: "medieval_blocks_03",
  "dressed-stone": "medieval_wall_01",
  oak: "oak_veneer_01",
  mahogany: "wood_table_001",
  walnut: "fine_grained_wood",
  "worn-timber": "wood_cabinet_worn_long",
  brick: "red_brick_03",
  slate: "slate_floor",
  bark: "bark_brown_02",
  carpet: "dirty_carpet",
  linen: "rough_linen",
  leather: "brown_leather",
  jacquard: "quatrefoil_jacquard_fabric",
  "board-marked": "wood_textured_concrete",
  "power-floated": "painted_concrete_02",
  shotcrete: "rough_concrete",
  velvet: "velour_velvet",
  veneer: "rosewood_veneer1",
};

/* ---------- fetching ---------- */

const agent = { headers: { "user-agent": "canon-room/1.0 (one-off CC0 asset preparation)" } };
async function fetched(url, path) {
  if (existsSync(path)) return path;
  const response = await fetch(url, agent);
  if (!response.ok) throw new Error(`${response.status} ${url}`);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, Buffer.from(await response.arrayBuffer()));
  return path;
}
const filesOf = async (id) => (await fetch(`https://api.polyhaven.com/files/${id}`, agent)).json();

/* ---------- surfaces ---------- */

async function surface(name, id) {
  const from = join(work, "tex", id);
  const files = existsSync(join(from, "arm.jpg")) ? null : await filesOf(id);
  const get = (map, key) => fetched(files?.[key]?.["1k"].jpg.url, join(from, `${map}.jpg`));
  const [diff, nor, arm] = [await get("diff", "Diffuse"), await get("nor", "nor_gl"), await get("arm", "arm")];
  const to = join(OUT, "surfaces");
  mkdirSync(to, { recursive: true });
  const size = FINE.has(name) ? 512 : 1024;
  const seen = WOVEN.has(name) ? await sharp(await sharp(arm).extractChannel(1).png().toBuffer()).blur(1.1).toColourspace("srgb").png().toBuffer() : diff;
  await sharp(await evened(await sharp(seen).resize(size).png().toBuffer(), CHROMA[name] ?? 1, name))
    .webp({ quality: 80, effort: 6 })
    .toFile(join(OUT, "surfaces", `${name}.webp`));
  // relief is read as directions, not looked at: compress it less
  await sharp(nor).resize(size).webp({ quality: 80, effort: 6, smartSubsample: true }).toFile(join(to, `${name}-relief.webp`));
  await sharp(arm).resize(size / 2).webp({ quality: 78, effort: 6, smartSubsample: true }).toFile(join(to, `${name}-finish.webp`));
  return ["", "-relief", "-finish"].reduce((sum, map) => sum + statSync(join(to, `${name}${map}.webp`)).size, 0);
}

/* ---------- models ---------- */

/**
 * Brought to one brightness. Photographed at every exposure there is, nothing
 * could be said about how much light a wall gives back; evened, the room says
 * what colour a thing is and that is the colour it averages out at. The
 * averages this prints are the ones in src/components/room/joinery.ts.
 */
async function evened(image, chroma, name) {
  const depth = EVEN[name] ?? 1;
  const { data, info } = await sharp(image).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const screen = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
  const out = new Float32Array(data.length);
  const mean = [0, 0, 0];
  for (let i = 0; i < data.length; i += 3) {
    const rgb = [0, 1, 2].map((c) => linear(data[i + c] / 255));
    const grey = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
    for (let c = 0; c < 3; c++) mean[c] += out[i + c] = grey + (rgb[c] - grey) * chroma;
  }
  const grey = (0.2126 * mean[0] + 0.7152 * mean[1] + 0.0722 * mean[2]) / (data.length / 3);
  const gain = 0.22 / grey;
  console.log(`  ${name}: average [${mean.map((m) => ((m / (data.length / 3)) * gain).toFixed(3)).join(", ")}]`);
  const middle = mean.map((m) => m / (data.length / 3));
  for (let i = 0; i < data.length; i++) {
    const v = middle[i % 3] + (out[i] - middle[i % 3]) * depth;
    data[i] = Math.round(255 * screen(Math.min(1, Math.max(0, v * gain))));
  }
  return sharp(data, { raw: info }).png().toBuffer();
}

/** Recolours the parts of a colour map that `is` picks out, keeping their light and dark. */
const repaint = (is, [red, green, blue], contrast) => async (image) => {
  const { data, info } = await sharp(image).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const smooth = (from, to, x) => { const t = Math.min(1, Math.max(0, (x - from) / (to - from))); return t * t * (3 - 2 * t); };
  for (let i = 0; i < data.length; i += 3) {
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    const much = is(r, g, b, smooth);
    const shade = contrast(((0.3 * r + 0.59 * g + 0.11 * b) / 255));
    data[i] = r + (Math.min(255, red * shade) - r) * much;
    data[i + 1] = g + (Math.min(255, green * shade) - g) * much;
    data[i + 2] = b + (Math.min(255, blue * shade) - b) * much;
  }
  return sharp(data, { raw: info }).png().toBuffer();
};
/** The coffee table was scanned under a coat of turquoise. This is the timber it hides. */
const stripped = repaint((r, g, b, smooth) => smooth(-6, 22, b - r), [104, 62, 38], (l) => 0.25 + l * 0.95);

/** The projector was scanned in white plastic, with a name on it. An older one is hammered green enamel, and nobody's. */
const enamelled = async (image) => {
  const blank = (left, top, width, height, background) => ({ input: { create: { width, height, channels: 3, background } }, left, top });
  const plain = await sharp(image).removeAlpha().composite([blank(286, 484, 66, 36, "#d6ccb8"), blank(452, 562, 20, 72, "#231f1e")]).png().toBuffer();
  const dressed = await repaint((r, g, b, smooth) => smooth(105, 150, (r + g + b) / 3) * (1 - smooth(70, 110, r - b)), [104, 122, 106], (l) => 0.1 + l * 0.95)(plain);
  // and its reels are pressed tin, not red plastic
  return repaint((r, g, b, smooth) => smooth(40, 80, r - b), [176, 172, 162], (l) => 0.2 + l * 1.1)(dressed);
};

async function model(name, { from: id, keep, drop, parts, tris, size, paint, stack }) {
  const dir = join(work, "models", id);
  if (!existsSync(join(dir, `${id}.gltf`))) {
    const { url, include } = (await filesOf(id)).gltf["1k"].gltf;
    await Promise.all(Object.entries(include).map(([path, file]) => fetched(file.url, join(dir, path))));
    await fetched(url, join(dir, `${id}.gltf`));
  }
  await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder, "meshopt.encoder": MeshoptEncoder });
  const doc = await io.read(join(dir, `${id}.gltf`));
  const root = doc.getRoot();

  for (const node of root.listNodes()) if (node.getMesh() && keep && !keep.test(node.getName())) node.setMesh(null);
  if (stack)
    for (const node of root.listNodes().filter((n) => n.getMesh())) {
      const [, y] = node.getTranslation();
      const at = node.getMesh().listPrimitives()[0].getAttribute("POSITION");
      const [low, high] = [at.getMin([]), at.getMax([])];
      // a cup's handle hangs over one side: its middle is its foot's, and x is where the handle is not
      node.setTranslation([-(low[0] + high[0]) / 2, y + (/cup/.test(node.getName()) ? 0.008 : 0), -(low[2] + high[2]) / 2]);
    }
  for (const mesh of root.listMeshes())
    for (const primitive of mesh.listPrimitives()) {
      if (drop?.test(primitive.getMaterial()?.getName() ?? "")) primitive.dispose();
      // painted-on extras nobody reads, and a second set of uvs
      for (const semantic of primitive.listSemantics()) if (/^(COLOR_|TEXCOORD_[1-9])/.test(semantic)) primitive.setAttribute(semantic, null);
    }

  const count = () => root.listMeshes().flatMap((m) => m.listPrimitives()).reduce((n, p) => n + (p.getIndices()?.getCount() ?? p.getAttribute("POSITION").getCount()) / 3, 0);
  await doc.transform(prune(), dedup(), weld());
  if (!parts) await doc.transform(flatten(), joinMeshes({ keepNamed: false }));
  const before = count();
  if (tris && before > tris) await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: tris / before, error: 0.012 }));

  doc.createExtension(EXTTextureWebP).setRequired(true);
  const relief = new Set(root.listMaterials().map((m) => m.getNormalTexture()));
  const seen = new Set(root.listMaterials().map((m) => m.getBaseColorTexture()));
  for (const texture of root.listTextures()) {
    let image = Buffer.from(texture.getImage());
    if (paint && seen.has(texture)) image = await { stripped, enamelled }[paint](image);
    const width = relief.has(texture) || seen.has(texture) ? size : size / 2;
    const quality = relief.has(texture) ? 84 : 78;
    texture.setImage(await sharp(image).resize(width, width, { fit: "inside", withoutEnlargement: true }).webp({ quality, effort: 6, smartSubsample: !seen.has(texture) }).toBuffer());
    texture.setMimeType("image/webp").setURI("");
  }
  await doc.transform(prune(), reorder({ encoder: MeshoptEncoder }), quantize({ quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 12 }));
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  root.getAsset().extras = { source: `https://polyhaven.com/a/${id}`, licence: "CC0-1.0" };
  mkdirSync(join(OUT, "models"), { recursive: true });
  const file = join(OUT, "models", `${name}.glb`);
  await io.write(file, doc);
  return `${Math.round(before)} → ${Math.round(count())} tris, ${(statSync(file).size / 1024).toFixed(0)} KB`;
}

/* ---------- what is outside the window ---------- */

/**
 * An hour earlier: the photograph is of the middle of the night, by a village
 * with a floodlight on its trees. The floodlight goes, the sky over the horizon
 * keeps a little of the sunset, and a few people have their lamps on.
 */
function dusk({ data, info: { width: w, height: h } }) {
  const smooth = (from, to, x) => { const t = Math.min(1, Math.max(0, (x - from) / (to - from))); return t * t * (3 - 2 * t); };
  const horizon = 0.665 * h;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      let [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      if (y > 0.5 * h && y < 0.78 * h && x > 0.5 * w) {
        const lit = smooth(14, 40, r - b);
        const shade = 0.13 * r + 0.1 * g + 6;
        r += (shade - r) * lit;
        g += (shade * 1.05 - g) * lit;
        b += (shade * 0.95 - b) * lit;
      }
      // sky, and not the trees in front of it: they are green or black, and it is neither
      const sky = smooth(-8, 10, b - g) * smooth(45, 80, b) * (y < horizon ? 1 : 0);
      const low = Math.exp(-(((horizon - y) / (0.17 * h)) ** 2)) * sky;
      r += low * 84 - sky * (1 - low) * 12;
      g += low * 40 - sky * (1 - low) * 4;
      b += low * 2 + sky * (1 - low) * 4;
      data[i] = Math.min(255, Math.max(0, r));
      data[i + 1] = Math.min(255, Math.max(0, g));
      data[i + 2] = Math.min(255, Math.max(0, b));
    }
  }
  for (const [u, v, across, down, much] of [[0.236, 0.697, 3, 4, 1], [0.243, 0.698, 3, 4, 0.8], [0.352, 0.703, 2, 3, 0.7], [0.585, 0.715, 3, 4, 1], [0.592, 0.715, 3, 4, 0.9], [0.668, 0.692, 3, 3, 0.8], [0.718, 0.703, 4, 5, 1], [0.726, 0.703, 3, 5, 0.75], [0.763, 0.696, 2, 3, 0.8]]) {
    for (let y = -7; y < down + 7; y++) {
      for (let x = -7; x < across + 7; x++) {
        const i = ((Math.round(v * h) + y) * w + Math.round(u * w) + x) * 3;
        const off = Math.hypot(Math.max(0, -x, x - across + 1), Math.max(0, -y, y - down + 1));
        const k = much * (off ? 0.3 * Math.exp(-off / 2) : 1);
        [255, 190, 96].forEach((c, n) => (data[i + n] += (c - data[i + n]) * k));
      }
    }
  }
  return data;
}

/** A real moonlit field, the part of its panorama a window can see: 150° across, from 60° up to 25° down. */
async function night() {
  const id = "moonlit_golf";
  const image = await fetched((await filesOf(id)).tonemapped.url, join(work, "hdri", `${id}.jpg`));
  const { width: w, height: h } = await sharp(image, { limitInputPixels: false }).metadata();
  const moon = 0.5535; // how far round the panorama the moon is
  const seen = await sharp(image, { limitInputPixels: false })
    .extract({ left: Math.round((moon - 75 / 360) * w), top: Math.round((30 / 180) * h), width: Math.round((150 / 360) * w), height: Math.round((85 / 180) * h) })
    .resize(1536, 870, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  await sharp(dusk(seen), { raw: seen.info })
    .webp({ quality: 76, effort: 6 })
    .toFile(join(OUT, "night.webp"));
}

/**
 * What the castle looks out on: a hill with a moon over it, the shoulder of it
 * coming down to a valley with cloud lying at the end. It is a moonlit night in
 * the photograph, exposed until it was as bright as a morning, so this puts the
 * night back. The hill loses its colour, as things do by a moon, all but a
 * little; the sky keeps its stars and not all of them; and there is mist where
 * the ground is a long way off. `matte` is one where it is sky.
 */
async function moonlit({ data, info: { width: w, height: h } }, level) {
  const smooth = (from, to, x) => { const t = Math.min(1, Math.max(0, (x - from) / (to - from))); return t * t * (3 - 2 * t); };
  const matte = new Float32Array(w * h);
  // the sky by itself, carried on down behind the hill, so that softening it does not bring any hill into it
  const alone = Buffer.from(data);
  // the sky is blue or white all the way down to the first thing that is neither, and stays so for a while: a star is not a hill, and nor is the glare round the moon
  const found = Array.from({ length: w }, (_, x) => {
    let run = 0;
    for (let y = 0; y < h; y++) {
      const i = (y * w + x) * 3;
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      run = (b < r + 4 && r + g + b < 600) || r + g + b < 300 ? run + 1 : 0;
      if (run === 16 && y > h * 0.3) return y - 15;
    }
    return h;
  });
  for (let x = 0; x < w; x++) {
    const near = found.slice(Math.max(0, x - 14), x + 15).sort((a, b) => a - b);
    const line = near[near.length >> 1];
    for (let y = 0; y < h; y++) {
      const i = (y * w + x) * 3;
      // along the line itself each thing is told from the sky one at a time: rocks, and a tree with sky between its leaves
      const all = data[i] + data[i + 1] + data[i + 2];
      // blue, or a cloud: as bright as a rock in the light and nothing like as brown
      const clear = Math.max(smooth(-2, 12, data[i + 2] - data[i]) * smooth(330, 430, all), smooth(470, 540, all) * smooth(34, 16, data[i] - data[i + 2]));
      matte[y * w + x] = y < line - 60 ? 1 : y < line + 24 ? clear : 0;
      if (y > line - 12) data.copy(alone, i, ((line - 13) * w + x) * 3, ((line - 13) * w + x) * 3 + 3);
    }
  }
  const blurred = await sharp(alone, { raw: { width: w, height: h, channels: 3 } }).median(9).blur(5).raw().toBuffer();
  const curve = (v, k) => 255 * (Math.min(255, Math.max(0, v)) / 255) ** k;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      const sky = matte[y * w + x];
      const light = 0.3 * data[i] + 0.59 * data[i + 1] + 0.11 * data[i + 2];
      // a valley full of it, thinning up the hill and gone by the rocks under the wall
      const mist = (0.5 * Math.exp(-(((y - level) / (0.055 * h)) ** 2)) + 0.16 * smooth(level + 0.2 * h, level - 0.1 * h, y)) * (1 - 0.6 * smooth(0.42 * w, 0.8 * w, x));
      const hill = curve(light, 1.35) * 0.4;
      const over = [0.44, 0.52, 0.66];
      [0.8, 0.95, 1.16].forEach((cast, c) => {
        const soft = blurred[i + c];
        const above = curve(soft, 1.5) * [0.64, 0.74, 0.86][c] + Math.max(0, data[i + c] - soft - 16) * 0.42;
        const ground = hill * cast * 0.85 + curve(data[i + c], 1.35) * 0.4 * 0.15;
        const far = ground + (110 * over[c] * 1.6 - ground) * mist;
        data[i + c] = Math.min(255, far + (above - far) * sky);
      });
    }
  }
  return data;
}

/** What the library looks out on, as far to either side as its recess lets you see: 104° across, from 52° up to 20° down. Turned over, so that the moon is off to the side the light comes in from. */
async function heath() {
  const id = "rogland_moonlit_night";
  const image = await fetched((await filesOf(id)).tonemapped.url, join(work, "hdri", `${id}.jpg`));
  const { width: w, height: h } = await sharp(image, { limitInputPixels: false }).metadata();
  const north = 0.7804;
  const seen = await sharp(image, { limitInputPixels: false })
    .extract({ left: Math.round((north - 52 / 360) * w), top: Math.round((38 / 180) * h), width: Math.round((104 / 360) * w), height: Math.round((72 / 180) * h) })
    .flop()
    .resize(2048, 1418, { fit: "fill" })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  await sharp(await moonlit(seen, (52 / 72) * seen.info.height), { raw: seen.info })
    // the squares a picture is packed in show first where it is dark, and nearly all of this is
    .webp({ quality: 86, effort: 6, smartSubsample: true })
    .toFile(join(OUT, "heath.webp"));
}

const wanted = (name) => !only.length || only.includes(name);
let total = 0;
for (const [name, id] of Object.entries(SURFACES)) if (wanted(name)) console.log("surface", name, ((total += await surface(name, id)) / 1024).toFixed(0), "KB so far");
for (const [name, recipe] of Object.entries(MODELS)) if (wanted(name)) console.log("model", name, await model(name, recipe));
if (wanted("night")) await night();
if (wanted("heath")) await heath();
