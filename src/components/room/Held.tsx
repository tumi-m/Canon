"use client";

import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { creditFor, offersFor, regionName } from "@/lib/availability";
import { isDraft } from "@/lib/drafts";
import type { Entry, Region, Work } from "@/lib/schema";
import { draw } from "@/lib/spine";
import { clothOf } from "../cloth";
import Cover from "../Cover";
import type { HandLight, Stage } from "./scene";
import { hash } from "./world";
import styles from "./Room.module.css";

/** How far it is from your eyes, as a stylesheet measures it. Room.module.css has the same number. */
const REACH = 1900;
/** How it is held: turned to show its spine, and tipped a little. Room.module.css has the same three, in degrees. */
const HOLD = new THREE.Quaternion().setFromEuler(
  new THREE.Euler(...([2.5, 17, -1.1].map(THREE.MathUtils.degToRad) as [number, number, number])),
);
/** a case is as deep as this when nothing says how deep it is: a print out of a frame, or a room that is not there */
const DEPTH = 0.15;
/** the walk of a hand from the shelf to under your nose, and back, in ms */
const OUT = 760;
const BACK = 540;

type Box = { readonly width: number; readonly height: number; readonly depth: number };

/**
 * The way from the shelf to your hands, as a list of places to be.
 *
 * It starts exactly over the case on the shelf, at its size and its angle, so
 * that the one drawn by the room can go as this one comes and nobody sees two.
 * Then straight out, because there is a case either side of it, and round.
 */
function flight(hold: DOMRect, box: Box, stage: Stage, key: string): Keyframe[] | null {
  const where = stage.whereIs(key);
  if (!where) return null;
  const { camera } = stage;
  camera.updateMatrixWorld();
  const seen = where.position.clone().applyMatrix4(camera.matrixWorldInverse);
  if (seen.z > -20) return null; // it is behind you
  const [wide, high] = [window.innerWidth, window.innerHeight];
  const eye = high / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
  /** pixels to a unit of the room, so that the case is as wide there as this is here */
  const scale = box.width / where.width;
  const turn = camera.quaternion.clone().invert().multiply(where.quaternion);
  // the page measures down, and everything that turns turns the other way with it
  const from = new THREE.Quaternion(-turn.x, turn.y, -turn.z, turn.w);
  const middle = new THREE.Vector2(hold.left + hold.width / 2 - wide / 2, hold.top + hold.height / 2 - high / 2);
  const away = new THREE.Vector3(0, 0, 1).applyQuaternion(from);
  const start = new THREE.Vector3(scale * seen.x, -scale * seen.y, eye + scale * seen.z).addScaledVector(away, (scale * where.depth) / 2 - box.depth / 2);
  const end = new THREE.Vector3(middle.x, middle.y, 0);
  const path = new THREE.CubicBezierCurve3(
    start,
    start.clone().addScaledVector(away, scale * 48),
    end.clone().add(new THREE.Vector3((start.x - end.x) * 0.12, box.height * 0.16, -box.width * 0.5)),
    end,
  );

  const STEPS = 28;
  const at = new THREE.Vector3();
  const facing = new THREE.Quaternion();
  return Array.from({ length: STEPS + 1 }, (_, i) => {
    const t = i / STEPS;
    // a hand starts slowly, and slows down for longer than it took to start
    const e = t < 0.36 ? 0.36 * (t / 0.36) ** 2 * 0.62 : 1 - (1 - 0.36 * 0.62) * ((1 - t) / 0.64) ** 2.6;
    path.getPoint(e, at);
    facing.slerpQuaternions(from, HOLD, THREE.MathUtils.smoothstep(e, 0.12, 1));
    const half = Math.acos(Math.min(1, Math.abs(facing.w)));
    const sign = facing.w < 0 ? -1 : 1;
    const s = Math.sin(half) || 1;
    const lens = eye + (REACH - eye) * e;
    // the middle of the picture to begin with, and its own middle once it is yours: that is how the spine comes to show
    const [ox, oy] = [-middle.x * (1 - e), -middle.y * (1 - e)];
    const tall = 1 + ((where.height * scale) / box.height - 1) * (1 - e);
    return {
      transform:
        `translate(${ox}px, ${oy}px) perspective(${lens}px) translate(${-ox}px, ${-oy}px) ` +
        `translate3d(${at.x - middle.x}px, ${at.y - middle.y}px, ${at.z}px) ` +
        `rotate3d(${(facing.x / s) * sign}, ${(facing.y / s) * sign}, ${(facing.z / s) * sign}, ${half * 2}rad) scale3d(1, ${tall}, 1)`,
    };
  });
}

/** a number from 0 to 1 for a place along an edge, the same every time */
const noise = (seed: number, at: number) => {
  const cell = Math.floor(at);
  const ease = THREE.MathUtils.smoothstep(at - cell, 0, 1);
  const value = (n: number) => (Math.imul(n ^ (seed + 0x9e37), 0x85ebca6b) >>> 8) / 0xffffff;
  const mixed = (n: number) => value(Math.imul(n + 1013, 0x27d4eb2f) ^ (n >> 3));
  return mixed(cell) * (1 - ease) + mixed(cell + 1) * ease;
};

/**
 * What handling does to printed board: the print goes first at the corners,
 * then in patches along the edges, and the board shows through. No two pieces
 * are worn in the same places.
 */
function wear(canvas: HTMLCanvasElement, width: number, height: number, seed: number) {
  const fine = Math.min(2, window.devicePixelRatio || 1);
  const [w, h] = [Math.round(width * fine), Math.round(height * fine)];
  canvas.width = w;
  canvas.height = h;
  const pen = canvas.getContext("2d", { willReadFrequently: true });
  if (!pen) return;
  const picture = pen.createImageData(w, h);
  // the pen can read any colour a stylesheet can write, and says it back in numbers
  pen.fillStyle = getComputedStyle(canvas).color;
  pen.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0] = pen.getImageData(0, 0, 1, 1).data;
  pen.clearRect(0, 0, 1, 1);
  const reach = 15 * fine;
  const mark = (x: number, y: number) => {
    const ends = [x, w - 1 - x, y, h - 1 - y].map((d) => d / fine) as [number, number, number, number];
    const across = Math.min(ends[0], ends[1]);
    const up = Math.min(ends[2], ends[3]);
    const edge = Math.min(across, up);
    const side = across < up ? (ends[0] < ends[1] ? 1 : 2) : ends[2] < ends[3] ? 3 : 4;
    const along = across < up ? y / fine : x / fine;
    const corner = seed + (ends[0] < ends[1] ? 11 : 29) + (ends[2] < ends[3] ? 5 : 71);
    // some corners have been dropped on, and some have not
    const knock = (5 + 9 * noise(corner, 3)) * Math.exp(-Math.hypot(across, up) / (5 + 7 * noise(corner, 9)));
    const rub = 2.6 * Math.max(0, noise(seed * side, along / 23) - 0.42) + 1.5 * Math.max(0, noise(seed * side + 7, along / 5) - 0.5) + 0.35;
    const speck = noise(seed + x * 31, y * 0.9) * 0.7 + noise(seed + y * 17, x * 0.45) * 0.5;
    const alpha = THREE.MathUtils.clamp((rub + knock) * (0.35 + speck) - edge * 1.05, 0, 1);
    if (alpha <= 0) return;
    const i = (y * w + x) * 4;
    picture.data[i] = r;
    picture.data[i + 1] = g;
    picture.data[i + 2] = b;
    picture.data[i + 3] = alpha * 235;
  };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (y >= reach && y < h - reach && x === Math.ceil(reach)) x = Math.floor(w - reach);
      mark(x, y);
    }
  pen.putImageData(picture, 0, 0);
  // and the long faint lines of being slid in and out against its neighbours
  pen.strokeStyle = getComputedStyle(canvas).color;
  for (let i = 0; i < 9; i++) {
    const at = noise(seed + i * 97, 2) * w;
    const top = noise(seed + i * 53, 4) * h;
    pen.globalAlpha = 0.03 + 0.06 * noise(seed + i, 6);
    pen.lineWidth = fine * (0.4 + noise(seed + i, 8) * 0.6);
    pen.beginPath();
    pen.moveTo(at, top);
    pen.lineTo(at + (noise(seed + i, 11) - 0.5) * 26 * fine, top + (40 + noise(seed + i, 12) * 170) * fine);
    pen.stroke();
  }
}

/** The weave the cases on the shelf are covered in, lit from where the lamps are: the same relief, as light and shade. */
async function weave({ from }: HandLight, signal: AbortSignal): Promise<string | null> {
  const image = new Image();
  image.src = "/room/surfaces/linen-relief.webp";
  await image.decode();
  if (signal.aborted) return null;
  const SIZE = 384;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const pen = canvas.getContext("2d", { willReadFrequently: true });
  if (!pen) return null;
  pen.drawImage(image, 0, 0, SIZE, SIZE);
  const picture = pen.getImageData(0, 0, SIZE, SIZE);
  const { data } = picture;
  const steep = 1.15 / Math.max(0.45, from.z);
  for (let i = 0; i < data.length; i += 4) {
    const lean = ((data[i]! - 128) * from.x + (data[i + 1]! - 128) * from.y) / 127;
    data[i] = data[i + 1] = data[i + 2] = THREE.MathUtils.clamp(240 + lean * steep * 255, 0, 255);
  }
  pen.putImageData(picture, 0, 0);
  return canvas.toDataURL("image/webp", 0.9);
}

const Out = ({ href, className, children }: { href: string; className?: string | undefined; children: React.ReactNode }) => (
  <a href={href} className={className} target="_blank" rel="noopener noreferrer">
    {children}
  </a>
);

/**
 * What it is in your hands for: going and watching it.
 *
 * The first place that has it is a thing to press, and any others are said
 * under it, with where all of that came from. The three things that can be
 * true are the three in Where.tsx: it is here, it is not streaming where you
 * are, or nobody has asked.
 */
function Watch({ work, region }: { work: Work; region: Region }) {
  const offers = offersFor(work, region);
  const credit = creditFor(offers);
  const [first, ...rest] = [...(offers ?? [])].sort((a, b) => Number(a.provider.kind === "rent") - Number(b.provider.kind === "rent"));
  const said = (kind: string, name: string) => (kind === "rent" ? "rent it" : `watch it on ${name}`);
  return (
    <>
      {offers?.length === 0 ? <p className={styles.absent}>it is not streaming in {regionName(region)}.</p> : null}
      <Out href={first?.watchUrl ?? work.url} className={styles.act}>
        {first ? said(first.provider.kind, first.provider.name) : "find it"}
      </Out>
      {rest.length ? (
        <p className={styles.also}>
          {rest.map((offer, i) => (
            <span key={offer.provider.id}>
              {i ? ", " : null}
              {i === rest.length - 1 ? "or " : null}
              <Out href={offer.watchUrl}>{offer.provider.kind === "rent" ? "rent it" : `on ${offer.provider.name}`}</Out>
            </span>
          ))}
        </p>
      ) : null}
      {/* plan §6: the credit belongs on the item, not in a footer. where it is true of goes with it */}
      {credit ? (
        <p className={styles.credit}>
          in {regionName(region)}. {credit}
        </p>
      ) : null}
    </>
  );
}

/**
 * The piece you took off the shelf, in your hands.
 *
 * It is the page's own cover, with real words and real links in it, folded
 * round a box: a front, a spine with its name down it, the paper band going
 * round the corner, and edges that have been handled. The room lends it the
 * light. It comes from where it was and goes back there; while it is going
 * back it is only something to look at, and the room is yours again.
 */
export default function Held({
  entry,
  from,
  region,
  stage,
  going,
  onMove,
  onPutBack,
  onBack,
}: {
  entry: Entry;
  /** the case it was in, on the shelf it was on */
  from: string;
  region: Region;
  /** the room it is from, if there is one */
  stage: () => Stage | null;
  /** on its way back to the shelf */
  going: boolean;
  /** it is to go somewhere else in the room, and they are going to say where */
  onMove: () => void;
  onPutBack: () => void;
  /** it is on the shelf again */
  onBack: () => void;
}) {
  const piece = useMemo(() => draw(entry), [entry]);
  const hold = useRef<HTMLDivElement>(null);
  const thing = useRef<HTMLDivElement>(null);
  const rubbed = useRef<HTMLCanvasElement>(null);
  const moving = useRef<Animation[]>([]);
  const gone = useRef(onBack);
  gone.current = onBack;

  // how large it is, how the lamps fall on it, where its band is and where it is worn: asked once it is laid out
  useLayoutEffect(() => {
    const box = hold.current!;
    const room = stage();
    const light = room?.handLight() ?? { colour: new THREE.Color(1, 1, 1), from: new THREE.Vector3(-0.3, 0.8, 0.5).normalize() };
    const where = room?.whereIs(from);
    const abort = new AbortController();
    const set = (name: string, value: string | number) => box.style.setProperty(name, String(value));

    /* Eyes in a lamplit room take its light for white, or nearly: some of the
       lamp's colour, not all of it. */
    const seen = new THREE.Color(1, 1, 1).lerp(light.colour, 0.36);
    set("--lamp", seen.getStyle());
    set("--from-x", light.from.x.toFixed(3));
    set("--from-y", (-light.from.y).toFixed(3));
    // how much of it each side gets, against the front
    const on = (x: number, y: number, z: number) => 0.42 + 0.58 * Math.max(0, new THREE.Vector3(x, y, z).applyQuaternion(new THREE.Quaternion(-HOLD.x, HOLD.y, -HOLD.z, HOLD.w)).dot(light.from));
    const front = on(0, 0, 1);
    for (const [name, x, y] of [["spine", -1, 0], ["fore", 1, 0], ["head", 0, 1], ["tail", 0, -1]] as const)
      set(`--on-${name}`, Math.min(1, (0.9 * on(x, y, 0)) / front).toFixed(3));

    const measure = () => {
      const front = box.querySelector<HTMLElement>("[data-part=cover]")!;
      const band = box.querySelector<HTMLElement>("[data-part=band]");
      const deep = where && where.depth > 1 ? where.depth / where.width : DEPTH;
      set("--deep", `${Math.round(front.offsetWidth * deep)}px`);
      if (band) {
        set("--band-from", `${band.offsetTop}px`);
        set("--band-high", `${band.offsetHeight}px`);
      }
      // its name down the spine, as large as there is room for between the top of it and the band
      const name = box.querySelector<HTMLElement>("[data-part=name]")!;
      set("--name", 1);
      set("--name", Math.min(1, (name.clientHeight * 0.9) / (name.firstElementChild as HTMLElement).offsetHeight).toFixed(3));
      if (rubbed.current) wear(rubbed.current, front.offsetWidth, front.offsetHeight, hash(entry.work.id) % 9973);
    };
    measure();
    // the lettering can arrive after the piece does, and moves the band
    void document.fonts.ready.then(() => !abort.signal.aborted && measure());
    window.addEventListener("resize", measure, { signal: abort.signal });

    weave(light, abort.signal).then(
      (url) => url && set("--weave", `url("${url}")`),
      () => {}, // smooth card, then
    );
    return () => abort.abort();
  }, [entry, from, stage]);

  useLayoutEffect(() => {
    const box = hold.current!;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const room = stage();
    const front = box.querySelector<HTMLElement>("[data-part=cover]")!;
    const size = { width: front.offsetWidth, height: front.offsetHeight, depth: parseFloat(box.style.getPropertyValue("--deep")) || 0 };
    const way = still || !room ? null : flight(box.getBoundingClientRect(), size, room, from);
    if (!way) {
      if (going) gone.current();
      return;
    }
    // how far it had got, if it is turned round half way
    const [last] = moving.current;
    const reached = last ? Math.max(0.01, Number(last.currentTime) / OUT) : going ? 1 : 0;
    for (const one of moving.current) one.cancel();
    const travel = [
      thing.current!.animate(way, { duration: OUT, fill: "both" }),
      // out of the dark of the shelf into the light by you
      box.animate([{ filter: "brightness(0.5)" }, { filter: "brightness(0.72)", offset: 0.3 }, { filter: "brightness(1)" }], { duration: OUT, fill: "both" }),
    ];
    moving.current = travel;
    for (const one of travel) {
      one.currentTime = reached * OUT;
      one.playbackRate = going ? -OUT / BACK : 1;
      one.play();
    }
    let dropped = false;
    void travel[0]!.finished.then(
      () => {
        if (dropped) return;
        if (going) return gone.current();
        // held still, it is the stylesheet's: a window that changes its size is no trouble to it
        for (const one of travel) one.cancel();
        moving.current = [];
      },
      () => {},
    );
    return () => {
      dropped = true;
    };
  }, [going, from, stage]);

  /** tab goes round what is in your hands: past the last of it was the browser's own furniture, and out of the room */
  const round = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Tab") return;
    const all = e.currentTarget.querySelectorAll<HTMLElement>("a, button");
    const [first, last] = [all[0], all[all.length - 1]];
    if (document.activeElement !== (e.shiftKey ? first : last)) return;
    e.preventDefault();
    (e.shiftKey ? last : first)?.focus();
  };

  /** it turns a few degrees to follow the hand on the mouse, wherever that is */
  const follow = (e: React.PointerEvent) => {
    if (e.pointerType !== "mouse" || going || !hold.current) return;
    const box = hold.current.getBoundingClientRect();
    const near = (at: number, from: number, size: number) => THREE.MathUtils.clamp((at - from - size / 2) / size, -1, 1).toFixed(3);
    hold.current.style.setProperty("--lx", near(e.clientX, box.left, box.width));
    hold.current.style.setProperty("--ly", near(e.clientY, box.top, box.height));
  };
  const level = () => {
    hold.current?.style.removeProperty("--lx");
    hold.current?.style.removeProperty("--ly");
  };
  useEffect(() => {
    if (going) level();
  }, [going]);

  return (
    <div
      className={`${styles.inspect} ${styles.inHand} ${going ? styles.going : ""}`}
      {...(going ? { "aria-hidden": true, inert: true } : { role: "dialog", "aria-modal": true, "aria-label": entry.work.title })}
      onKeyDown={round}
      onPointerMove={follow}
      onPointerLeave={level}
    >
      <div ref={hold} className={`${styles.hold} ${clothOf(piece)}`}>
        <div ref={thing} className={styles.thing}>
          <div className={styles.tilt}>
            <div className={styles.cast} aria-hidden="true" />
            <div className={styles.far} aria-hidden="true" />
            <div className={`${styles.side} ${styles.fore}`} aria-hidden="true" />
            <div className={`${styles.side} ${styles.head}`} aria-hidden="true" />
            <div className={`${styles.side} ${styles.tail}`} aria-hidden="true" />
            <div className={`${styles.side} ${styles.spine}`} aria-hidden="true">
              <div data-part="name" className={styles.name}>
                <span dir="auto">{entry.work.title}</span>
              </div>
            </div>
            <div className={styles.under} aria-hidden="true" />
            <div className={styles.face}>
              <Cover piece={piece} heading="h2" />
              <canvas ref={rubbed} className={styles.rubbed} aria-hidden="true" />
              <i className={styles.lit} aria-hidden="true" />
              <i className={styles.sheen} aria-hidden="true" />
            </div>
          </div>
        </div>
      </div>
      <div className={styles.beside}>
        {isDraft(entry) ? <p className={styles.draft}>a draft. it is on this device and nowhere else.</p> : null}
        <Watch work={entry.work} region={region} />
        {/* the two things you can do with it that are about the room and not about it */}
        <div className={styles.pairOff}>
          <button className={styles.quiet} onClick={onMove}>
            put it somewhere else
            <kbd>r</kbd>
          </button>
          <button className={styles.quiet} onClick={onPutBack} autoFocus>
            put it back
            <kbd>esc</kbd>
          </button>
        </div>
      </div>
    </div>
  );
}
