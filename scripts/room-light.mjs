#!/usr/bin/env node
/**
 * Measures the light that has bounced in each building.
 *
 *   node scripts/room-light.mjs [den library vault seedbank cinema]
 *
 * Builds the real room in a headless browser, stands at every point of the
 * grid in src/components/room/light.ts, looks all the way round, and writes
 * down how much light arrives from where: an average, and how it leans. The
 * first time round it sees only what the lamps light directly; the second, it
 * sees that light on everything else; and so on, a bounce a pass, until what is
 * left can be reckoned from how fast it is dying away. Run it again
 * after moving a lamp, a wall or a large piece of furniture.
 *
 * Writes public/room/light/<venue>.bin: half floats, twelve to a probe.
 */
import { mkdirSync, readFile, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(import.meta.url), "../..");
const require = createRequire(join(ROOT, "package.json"));
const { chromium } = require("@playwright/test");
const esbuild = require("esbuild");

const ALL = ["den", "library", "vault", "seedbank", "cinema"];
const venues = process.argv.slice(2).length ? process.argv.slice(2) : ALL;
const BOUNCES = Number(process.env.BOUNCES ?? 3);

/* ---------- what runs in the page ---------- */
const measure = `
import * as THREE from "three";
import { buildStage } from "@/components/room/scene";
import { buildWorld } from "@/components/room/world";
import { venueById } from "@/components/room/venues";
import { loadScans, wantedFor } from "@/components/room/scans";
import { PROBES, PROBE_COUNT, probeAt, flatBounce } from "@/components/room/light";
import { getCanon } from "@/lib/canon";

const SIZE = 16;
// right, left, up, down, back, front: forward and up for each
const LOOKS = [[1,0,0, 0,1,0],[-1,0,0, 0,1,0],[0,1,0, 0,0,1],[0,-1,0, 0,0,-1],[0,0,1, 0,1,0],[0,0,-1, 0,1,0]];

window.measure = async (id, bounces) => {
  const venue = venueById(id);
  const entries = getCanon("tumelo").entries;
  const world = buildWorld(entries, venue.shelves, venue.furnished, venue.standing, venue.plan);
  const scans = await loadScans(wantedFor(id));
  const dark = flatBounce(new THREE.Color(0), new THREE.Color(0), 0);
  // thumbnails are somebody else's server, and a few inches of colour: the cloth will do
  window.Image = class { set src(_) {} };
  const stage = buildStage(document.querySelector("canvas"), world, venue, entries, true, scans, dark);
  const { renderer, scene, light } = stage;
  stage.setQuality(0);
  light.setTaps(16);
  stage.air.visible = false;
  // the lamps are in the sums already: count the light they throw, not the look of them
  scene.traverse((o) => { if (o.material?.userData?.source) o.material.emissiveIntensity = 0; });
  renderer.setPixelRatio(1);
  renderer.setSize(64, 64, false);
  stage.camera.aspect = 1;

  const film = new THREE.WebGLRenderTarget(SIZE * 6, SIZE, { type: THREE.FloatType, magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter });
  const eye = new THREE.PerspectiveCamera(90, 1, 2, 9000);
  const views = LOOKS.map(([x, y, z, ux, uy, uz]) => new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(new THREE.Vector3(), new THREE.Vector3(x, y, z), new THREE.Vector3(ux, uy, uz))));
  // which way each pixel looks, and how much of the sphere it covers
  const rays = [], share = [];
  let whole = 0;
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE * 6; x++) {
    const u = ((x % SIZE) + 0.5) / SIZE * 2 - 1, v = (y + 0.5) / SIZE * 2 - 1;
    const w = 1 / Math.pow(1 + u * u + v * v, 1.5);
    rays.push(new THREE.Vector3(u, v, -1).normalize().applyQuaternion(views[Math.floor(x / SIZE)]));
    share.push(w); whole += w;
  }
  const pixels = new Float32Array(SIZE * 6 * SIZE * 4);
  const look = (at) => {
    eye.position.copy(at);
    renderer.setRenderTarget(film);
    renderer.autoClear = false;
    renderer.setScissorTest(true);
    for (let f = 0; f < 6; f++) {
      film.viewport.set(f * SIZE, 0, SIZE, SIZE); film.scissor.set(f * SIZE, 0, SIZE, SIZE); film.scissorTest = true;
      renderer.setRenderTarget(film);
      eye.quaternion.copy(views[f]); eye.updateMatrixWorld();
      renderer.clear(); renderer.render(scene, eye);
    }
    renderer.setRenderTarget(null); renderer.autoClear = true; renderer.setScissorTest(false);
    renderer.readRenderTargetPixels(film, 0, 0, SIZE * 6, SIZE, pixels);
    return pixels;
  };

  // a point that sees the backs of things is inside one of them, and knows nothing
  const inside = new Uint8Array(PROBE_COUNT);
  const spots = [];
  for (let z = 0; z < PROBES.z; z++) for (let y = 0; y < PROBES.y; y++) for (let x = 0; x < PROBES.x; x++) spots.push(probeAt(x, y, z));
  scene.overrideMaterial = new THREE.ShaderMaterial({ side: THREE.DoubleSide, vertexShader: "void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}", fragmentShader: "void main(){gl_FragColor=vec4(gl_FrontFacing?0.:1.,0.,0.,1.);}" });
  spots.forEach((at, i) => { const px = look(at); let backs = 0; for (let k = 0; k < share.length; k++) backs += px[k * 4] * share[k]; inside[i] = backs / whole > 0.28 ? 1 : 0; });
  scene.overrideMaterial = null;

  let probes = dark, before = 1;
  for (let bounce = 0; bounce < bounces; bounce++) {
    light.photograph(scene);
    const next = new Float32Array(PROBE_COUNT * 12);
    spots.forEach((at, i) => {
      if (inside[i]) return;
      const px = look(at);
      for (let k = 0; k < share.length; k++) {
        const w = share[k] / whole, ray = rays[k];
        for (let c = 0; c < 3; c++) {
          const l = Math.min(px[k * 4 + c], 60) * w;
          next[i * 12 + c] += Math.PI * l;
          next[i * 12 + 3 + c] += 2 * Math.PI * l * ray.x;
          next[i * 12 + 6 + c] += 2 * Math.PI * l * ray.y;
          next[i * 12 + 9 + c] += 2 * Math.PI * l * ray.z;
        }
      }
    });
    // a point inside something takes the average of the neighbours that are not
    const known = inside.map((v) => (v ? 0 : 1));
    for (let pass = 0; pass < 6; pass++) {
      const ready = known.slice();
      for (let z = 0, i = 0; z < PROBES.z; z++) for (let y = 0; y < PROBES.y; y++) for (let x = 0; x < PROBES.x; x++, i++) {
        if (known[i]) continue;
        let n = 0; const sum = new Float32Array(12);
        for (const [dx, dy, dz] of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]) {
          const X = x + dx, Y = y + dy, Z = z + dz;
          if (X < 0 || Y < 0 || Z < 0 || X >= PROBES.x || Y >= PROBES.y || Z >= PROBES.z) continue;
          const j = X + PROBES.x * (Y + PROBES.y * Z);
          if (!ready[j]) continue;
          for (let k = 0; k < 12; k++) sum[k] += next[j * 12 + k];
          n++;
        }
        if (!n) continue;
        for (let k = 0; k < 12; k++) next[i * 12 + k] = sum[k] / n;
        known[i] = 1;
      }
    }
    // each bounce is the one before it, dimmed by about the same amount: after the last one looked at, add up the rest
    if (bounce === bounces - 1 && bounces > 2) {
      const total = (list) => { let sum = 0; for (let i = 0; i < PROBE_COUNT; i++) sum += list[i * 12] + list[i * 12 + 1] + list[i * 12 + 2]; return sum; };
      const gained = total(next) - total(probes);
      const kept = Math.min(0.8, Math.max(0, gained / before));
      for (let k = 0; k < next.length; k++) next[k] += (next[k] - probes[k]) * (kept / (1 - kept));
      window.kept = kept;
    } else before = (() => { let sum = 0; for (let i = 0; i < PROBE_COUNT; i++) for (let c = 0; c < 3; c++) sum += next[i * 12 + c] - probes[i * 12 + c]; return sum; })();
    light.setBounce(next);
    probes = next;
  }
  let mean = 0; for (let i = 0; i < PROBE_COUNT; i++) mean += probes[i * 12 + 1] / PROBE_COUNT;
  return { inside: inside.reduce((a, b) => a + b, 0), mean, kept: window.kept ?? 0, half: Array.from(probes, (v) => THREE.DataUtils.toHalfFloat(v)) };
};
window.ready = true;
`;

/* ---------- out here ---------- */
const work = join(tmpdir(), `room-light-${process.pid}`);
mkdirSync(work, { recursive: true });
const bundle = join(work, "measure.js");
await esbuild.build({
  stdin: { contents: measure, resolveDir: ROOT, loader: "ts" },
  bundle: true,
  format: "esm",
  outfile: bundle,
  alias: { "@": join(ROOT, "src") },
  define: { "process.env.NODE_ENV": '"production"' },
  logLevel: "error",
});
const types = { ".js": "text/javascript", ".webp": "image/webp", ".glb": "model/gltf-binary" };
const server = createServer((request, response) => {
  const path = decodeURIComponent(new URL(request.url, "http://x").pathname);
  if (path === "/") {
    response.setHeader("content-type", "text/html");
    return response.end('<canvas></canvas><script type="module" src="/measure.js"></script>');
  }
  readFile(path === "/measure.js" ? bundle : join(ROOT, "public", path), (error, data) => {
    response.statusCode = error ? 404 : 200;
    response.setHeader("content-type", types[extname(path)] ?? "application/octet-stream");
    response.end(data);
  });
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const browser = await chromium.launch({
  ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}),
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const out = join(ROOT, "public/room/light");
mkdirSync(out, { recursive: true });
try {
  await Promise.all(
    venues.map(async (venue) => {
      const page = await browser.newPage();
      page.on("pageerror", (error) => console.error(venue, error.message));
      page.on("console", (m) => m.type() === "error" && !/404/.test(m.text()) && console.error(venue, m.text().slice(0, 600)));
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      await page.waitForFunction(() => window.ready);
      const began = Date.now();
      const { inside, mean, kept, half } = await page.evaluate(([id, n]) => window.measure(id, n), [venue, BOUNCES]);
      writeFileSync(join(out, `${venue}.bin`), Buffer.from(Uint16Array.from(half).buffer));
      console.log(`${venue}: ${half.length / 12} points, ${inside} inside something, mean ${mean.toFixed(2)}, ${Math.round(kept * 100)}% kept a bounce, ${Math.round((Date.now() - began) / 1000)}s`);
      await page.close();
    }),
  );
} finally {
  await browser.close();
  server.close();
  rmSync(work, { recursive: true, force: true });
}
