"use client";

import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import * as THREE from "three";
import type { Entry, Region } from "@/lib/schema";
import { WEIGHT_LABEL } from "@/lib/schema";
import { offersFor, regionName } from "@/lib/availability";
import { channelLabel, channelsFrom, MISSING, posterFor, posterForEntry, surf, thumbnailFor, thumbnailForEntry } from "@/lib/youtube";
import { createRoomSound, STRIDE, type RoomSound } from "@/lib/roomSound";
import {
  alongWay, artFor, buildWorld, clearAt, collide, G, nearestUnit, routeTo, standAt, viewpointFor,
  type Face, type Pose,
} from "./world";
import { buildStage, hitOf, type Hit, type Screen, type Stage } from "./scene";
import { createDarkroom, FULL_EXPOSURE, type Darkroom, type DarkroomState } from "./trace";
import { VENUES, venueById, type VenueId } from "./venues";
import { loadScans, wantedFor, type Scans } from "./scans";
import { loadBounce } from "./light";
import { createPace } from "./pace";
import { AddLinkForm } from "../AddLink";
import Monitor from "./Monitor";
import { isDraft, type newLinkSchema } from "@/lib/drafts";
import type { Accepts } from "./world";
import styles from "./Room.module.css";

type Props = {
  entries: readonly Entry[];
  region: Region;
  services: readonly string[];
  displayName: string;
  venue: VenueId;
  onVenue: (venue: VenueId) => void;
  onLeave: () => void;
  onBrowseList: () => void;
  /** keep something added from a sign in the room; false if it could not be kept */
  onAdd: (link: ReturnType<typeof newLinkSchema.parse>) => boolean;
};

/** Everything the frame loop mutates, kept out of React state. */
type Live = {
  x: number;
  z: number;
  yaw: number;
  pitch: number;
  vx: number;
  vz: number;
  bob: number;
  /** how much of the walk's sway is in your head: 0 standing, 1 at a walk */
  sway: number;
  keys: Set<string>;
  /** which arrows are held: -1, 0 or 1 on each axis */
  look: { x: number; y: number };
  stick: { x: number; y: number };
  aim: Hit | null;
  raf: number;
  last: number;
  frame: number;
  stride: number;
  /** 1 → 0 over the walk in through the door */
  intro: number;
  /** walking over to a shelf somebody picked from the list, if they did */
  glide: Glide | null;
  /**
   * Where the mouse is over the room, in normalised device coordinates — or
   * null when the keyboard is doing the aiming, from the middle of the view.
   * Whichever was used last decides.
   */
  pointer: { x: number; y: number } | null;
};

type Glide = { from: Pose; to: Pose; way: readonly { x: number; z: number }[]; t: number; seconds: number };

/** ease in and out: a walk starts and stops, it does not teleport or skid */
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/** the short way round from one heading to another, in degrees */
const turnTo = (from: number, to: number) => ((((to - from) % 360) + 540) % 360) - 180;

/** wasd walks. */
const KEYMAP: Record<string, string> = { w: "w", a: "a", s: "s", d: "d" };

/**
 * The arrows turn your head.
 *
 * They used to be a second set of walk keys, which left looking around
 * available only to a mouse — no pointer, no way to face anything, and a
 * reticle you cannot aim is a room you cannot use. Walking and looking are
 * different verbs and now have different keys.
 */
const LOOKMAP: Record<string, [number, number]> = {
  arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, 1], arrowdown: [0, -1],
};

/** degrees a second, held down */
const TURN = 108;
/** The longest a single stride of the walk is worked out for, in seconds. */
const SLICE = 1 / 30;

/** how close a shelf has to be before the badge says you are at it */
const NEAR_SHELF = 620;

/** a thumb this near the middle of the pad is resting, not walking */
const RESTING = 0.12;

/** how long a lost graphics card has to come back before the room asks for it again on a fresh canvas, in ms */
const PATIENCE = 3000;

/** and how many times in one visit: past that, it is not coming back for long */
const LOSSES = 3;

/** seconds of standing still before the room starts to develop */
const STILL = 0.8;

/** Has the view changed — by more than the drift of a settling footstep? */
const sameMatrix = (a: THREE.Matrix4, b: THREE.Matrix4) => {
  for (let i = 0; i < 16; i++) if (Math.abs(a.elements[i]! - b.elements[i]!) > 1e-3) return false;
  return true;
};

/**
 * What draws here: a graphics card, a software rasteriser — no graphics card,
 * or one the browser will not use — or nothing at all. Asked of a scrap canvas
 * before the furniture is sent for. Software draws the plain room from smaller
 * pictures: the passes after it, and the path tracer most of all, are seconds
 * a frame there.
 */
const graphicsHere = (): "card" | "software" | null => {
  const context = document.createElement("canvas").getContext("webgl2");
  if (!context) return null;
  let name = String(context.getParameter(context.RENDERER));
  // chrome only names the hardware through the debug extension
  if (/webkit|mozilla/i.test(name)) {
    const info = context.getExtension("WEBGL_debug_renderer_info");
    if (info) name = String(context.getParameter(info.UNMASKED_RENDERER_WEBGL));
  }
  // browsers allow a page only so many of these at once
  context.getExtension("WEBGL_lose_context")?.loseContext();
  return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name) ? "software" : "card";
};

/**
 * The why, written out as you look at it: a word at a time, each inking in
 * from a blur, the way a hand puts it down. All of it is on the page from the
 * first frame — only the ink arrives late — so it reads in full to a screen
 * reader and a slow machine never shows half a sentence.
 */
function Written({ text }: { text: string }) {
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((word, i) => (
      <Fragment key={i}>
        {i ? " " : null}
        <span className={styles.ink} style={{ ["--i" as string]: i }}>
          {word}
        </span>
      </Fragment>
    ));
}

/**
 * The room is portalled to <body> rather than rendered where it is mounted.
 * It has to be: making the rest of the page inert means walking body's
 * children, and a room nested inside <main> is *inside* the thing it needs to
 * switch off — so focus walks straight out of the den into the canon behind it.
 */
export default function Room(props: Props) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  /* captured out here, because it has to be read before the scene mounts and
     moves focus to its own exit button */
  const opener = useRef<HTMLElement | null>(null);

  // before the first paint: the door's own dark curtain has gone, and an effect left a flash of the page
  useLayoutEffect(() => {
    opener.current = document.activeElement as HTMLElement | null;
    const el = document.createElement("div");
    el.dataset.canonRoom = "";
    document.body.appendChild(el);
    setHost(el);
    return () => el.remove();
  }, []);

  if (!host) return null;
  return createPortal(<RoomScene {...props} host={host} opener={opener} />, host);
}

function RoomScene({
  entries, region, services, displayName, venue, onVenue,
  onLeave, onBrowseList, onAdd, host, opener,
}: Props & { host: HTMLElement; opener: React.RefObject<HTMLElement | null> }) {
  const place = useMemo(() => venueById(venue), [venue]);
  const world = useMemo(() => buildWorld(entries, place.shelves, place.furnished, place.standing), [entries, place]);
  const paid = useMemo(() => new Set(services), [services]);

  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const exitRef = useRef<HTMLButtonElement>(null);
  const curtainRef = useRef<HTMLDivElement>(null);
  const nubRef = useRef<HTMLElement>(null);
  const stageRef = useRef<Stage | null>(null);
  /** what is under a point on the screen, while there is a room to ask */
  const pickRef = useRef<((x: number, y: number) => Hit | null) | null>(null);
  /** when mouse look last let go of the pointer: the Esc that did it is not a request to leave */
  const releasedAt = useRef(0);
  /** what the set in the room is showing, kept so a rebuilt room shows it too */
  const screenState = useRef<Screen>({ on: false });

  const [at, setAt] = useState<string | null>(null);
  const [aimLabel, setAimLabel] = useState<{ title: string; hint: string } | null>(null);
  const [opened, setOpened] = useState<number | null>(null);
  const [flipped, setFlipped] = useState(false);
  const [coarse, setCoarse] = useState(false);
  /** mouse look: the pointer captured, first-person style — only if asked for */
  const [captured, setCaptured] = useState(false);
  const [theatre, setTheatre] = useState(false);
  /** the capsule's card: what it is, and why it stays shut */
  const [capsule, setCapsule] = useState(false);
  /** adding something from a sign: the shelf it starts on */
  const [adding, setAdding] = useState<Accepts | null>(null);
  /** the room is drawn on the gpu; say which of the three states it is in */
  const [gl, setGl] = useState<"loading" | "ready" | "failed">("loading");
  /** goes up when a lost graphics card comes back, and the room is built again where you stood */
  const [attempt, setAttempt] = useState(0);
  const losses = useRef(0);
  /**
   * Stand still and the room is path traced. Asked for, never assumed: the
   * room's own light is measured beforehand and comes to nearly the same
   * picture, and handing the tracer the room stops everything for a moment.
   */
  const [stills, setStills] = useState(false);
  const stillsRef = useRef(false);
  const toggleStills = useCallback(() => setStills((on) => !on), []);
  /** how far the print has come, while there is one */
  const [print, setPrint] = useState<{ state: DarkroomState; samples: number } | null>(null);
  /** the curtain stays down while the room builds, then lifts rather than vanishing */
  const [curtainUp, setCurtainUp] = useState(false);
  useEffect(() => {
    if (gl === "loading") setCurtainUp(false);
  }, [gl]);

  const reduced = useRef(false);
  const paused = useRef(false);
  const touch = useRef(false);
  const live = useRef<Live>({
    x: 0, z: G.spawnZ, yaw: 0, pitch: 0, vx: 0, vz: 0, bob: 0, sway: 0,
    keys: new Set(), look: { x: 0, y: 0 }, stick: { x: 0, y: 0 },
    aim: null, raf: 0, last: 0, frame: 0, stride: 0, intro: 1, glide: null, pointer: null,
  });

  /* ---------- the television ---------- */
  const channels = useMemo(() => channelsFrom(entries), [entries]);
  const [tvOn, setTvOn] = useState(false);
  const [channel, setChannel] = useState(0);
  const [muted, setMuted] = useState(true);
  const playing = tvOn ? channels[channel] : undefined;

  /* ---------- room sound ---------- */
  const [audible, setAudible] = useState(false);
  const sound = useRef<RoomSound | null>(null);

  const toggleSound = useCallback(() => {
    setAudible((on) => {
      if (on) {
        sound.current?.close();
        sound.current = null;
        return false;
      }
      // must be built inside the gesture: browsers refuse otherwise
      sound.current = createRoomSound();
      return sound.current !== null;
    });
  }, []);

  useEffect(() => {
    sound.current?.duck(tvOn);
  }, [tvOn]);
  useEffect(() => () => sound.current?.close(), []);

  const tune = useCallback(
    (step: number) => {
      if (channels.length === 0) return;
      setTvOn(true);
      setChannel((c) => surf(channels, c, step));
      sound.current?.clack();
    },
    [channels],
  );

  const providerFor = useCallback(
    (entry: Entry) =>
      // a draft says so on its own cover, so it is never mistaken for the canon
      isDraft(entry) ? "draft · this device" : (offersFor(entry.work, region)?.[0]?.provider.name ?? "—"),
    [region],
  );

  const activate = useCallback(
    (hit: Hit | null) => {
      if (!hit) return;
      /* it used to close the room and say so on the page behind — thrown out
         of somebody's den for looking at the one thing in it that waits */
      if (hit.kind === "capsule") {
        setCapsule(true);
        sound.current?.pick();
        return;
      }
      if (hit.kind === "sign") {
        setAdding(hit.accepts ?? { weight: 3, highlighted: false });
        sound.current?.pick();
        return;
      }
      if (hit.kind === "tv") {
        if (channels.length === 0) return;
        setTvOn(true);
        setTheatre(true);
        sound.current?.clack();
        return;
      }
      if (hit.entry !== null) {
        setOpened(hit.entry);
        setFlipped(false);
        sound.current?.pick();
      }
    },
    [channels.length],
  );

  /**
   * Everywhere the list can take you: the shelves, then the set (if anything
   * plays on it) and the capsule. The set and the capsule used to be
   * reachable only by steering at them, which at a low frame rate could mean
   * turning straight past.
   */
  const places = useMemo(
    () => [
      ...world.units.map((u) => ({ key: u.key, label: u.label, face: u as Face })),
      ...(world.hearth ? [{ key: "fireplace", label: world.hearth.label, face: world.hearth as Face }] : []),
      ...(channels.length ? [{ key: "set", label: world.screen.label, face: world.screen as Face }] : []),
      { key: "capsule", label: world.capsule.label, face: world.capsule as Face },
      { key: "board", label: world.board.label, face: world.board as Face },
    ],
    [world, channels.length],
  );

  /** Walk over to a place and face it — from the list, or its number key. */
  const goTo = useCallback(
    (unit: Face) => {
      const L = live.current;
      const to = viewpointFor(unit, world, window.innerWidth / Math.max(1, window.innerHeight));
      const from: Pose = { x: L.x, z: L.z, yaw: L.yaw, pitch: L.pitch };
      if (reduced.current) {
        Object.assign(L, { x: to.x, z: to.z, yaw: to.yaw, pitch: to.pitch, glide: null });
        return;
      }
      const way = routeTo(from, to, world.boxes, world.bounds);
      const distance = way.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - way[i]!.x, p.z - way[i]!.z), 0);
      const turn = Math.abs(turnTo(from.yaw, to.yaw));
      // a walk takes as long as the walk, a turn on the spot not much less
      const seconds = Math.min(2.8, Math.max(0.7, distance / 900 + turn / 260));
      L.keys.clear();
      L.look = { x: 0, y: 0 };
      L.glide = { from, to, way, t: 0, seconds };
    },
    [world],
  );

  /* ---------- build the scene ---------- */
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    reduced.current = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    touch.current = window.matchMedia("(pointer:coarse)").matches;
    setCoarse(touch.current);

    const L = live.current;

    const gone = new AbortController();

    const mount = (scans: Scans, bounce: Float32Array | null, software: boolean): (() => void) => {
      let stage: Stage;
      try {
        stage = buildStage(canvas, world, place, entries, providerFor, reduced.current, scans, bounce, software || touch.current);
      } catch {
        // the context was refused. the list is always there.
        setGl("failed");
        return () => {};
      }
      stageRef.current = stage;
      stage.setScreen(screenState.current);
      // whatever the reticle was holding belonged to the room that just went
      L.aim = null;
      setAimLabel(null);

      /* A rebuild — a different building, a different region — happens around
         you. It used to walk you back to the door every time. */
      [L.x, L.z] = standAt(L.x, L.z, world.boxes, world.bounds);
      L.glide = null;

      /* A driver reset, a laptop waking or a phone switching apps can take the
         gpu away mid-visit, and it is usually back a moment later. The curtain
         comes down until it is, and the room is built again around you. */
      let waiting = 0;
      const lost = (e: Event) => {
        e.preventDefault();
        cancelAnimationFrame(L.raf);
        away = true;
        if (++losses.current > LOSSES) return setGl("failed");
        setGl("loading");
        waiting = window.setTimeout(again, PATIENCE);
      };
      const again = () => {
        window.clearTimeout(waiting);
        // a phone in a pocket: nobody is waiting, and it would only be taken away again
        if (document.hidden) waiting = window.setTimeout(again, 1000);
        else setAttempt((n) => n + 1);
      };
      const restored = () => {
        if (losses.current <= LOSSES) again();
      };
      let away = false;
      canvas.addEventListener("webglcontextlost", lost);
      canvas.addEventListener("webglcontextrestored", restored);

      // cap the pixel ratio: a 3x phone display is three times the pixels for
      // no visible gain in a room this dim
      const sharpestNow = () => Math.min(window.devicePixelRatio || 1, 2);
      /* The picture starts as good as the machine is likely to manage: every
         pass on a desktop with a graphics card, bloom without occlusion on a
         phone, the plain room on a software rasteriser. Then it follows the
         frame rate: see pace.ts. */
      const pace = createPace({ sharpest: sharpestNow(), software, quality: software ? 0 : touch.current ? 1 : 2 });
      stage.setQuality(pace.picture.quality);
      // a new size empties the buffers: whatever was drawn last has to be drawn again
      let resized = false;
      const fit = () => {
        /* Asked every time: zooming the page, or taking the window to another
           monitor, changes how many pixels there are to a pixel. Read once, a
           page zoomed in was drawn small and stretched. */
        pace.setSharpest(sharpestNow());
        stage.resize(window.innerWidth, window.innerHeight, pace.picture.dpr);
        resized = true;
      };
      fit();
      // a window dragged to a denser monitor keeps its size, so nothing says "resize"
      let density: MediaQueryList | null = null;
      const watchDensity = () => {
        density?.removeEventListener("change", watchDensity);
        if (density) fit();
        density = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
        density.addEventListener("change", watchDensity);
      };
      watchDensity();

      /* ---------- the darkroom ----------
         Fetched the first time you stand still with stills on, not before. */
      let darkroom: Darkroom | null = null;
      let shown = "";
      const report = () => {
        const d = darkroom;
        const showing = d && (d.state === "developing" || d.state === "developed");
        // every pass while they are slow to come, then every few: a re-render a pass is not worth it
        const passes = Math.floor(d?.samples ?? 0);
        const key = showing ? `${d.state}:${passes < 16 ? passes : passes >> 2}` : "";
        if (key === shown) return;
        shown = key;
        // the tracer counts a pass a tile at a time; a print is in whole passes
        setPrint(showing ? { state: d.state, samples: Math.floor(d.samples) } : null);
      };
      const view = new THREE.Matrix4();
      // a resized window changes the lens without moving the eye
      const lens = new THREE.Matrix4();
      let seen = -1;
      let stillFor = 0;
      // was the last frame the tracer's? the time since it says nothing about the raster
      let tracing = false;
      window.addEventListener("resize", fit);

      const raycaster = new THREE.Raycaster();
      /**
       * The reticle is a ring on the screen, not a mathematical point, so the
       * pick samples the area it actually covers: the centre plus its rim. One
       * ray can thread a seam between two touching cases and report nothing
       * while the crosshair is plainly sitting on artwork.
       */
      const RETICLE = 0.022; // in NDC, about the radius the ring is drawn at
      const probes = [
        new THREE.Vector2(0, 0),
        new THREE.Vector2(RETICLE, 0),
        new THREE.Vector2(-RETICLE, 0),
        new THREE.Vector2(0, RETICLE),
        new THREE.Vector2(0, -RETICLE),
      ];
      /** whatever the reticle covers, nearest first */
      const aimed = new THREE.Vector2();
      let aimedWith = "";
      const pointerAt = new THREE.Vector2();
      /* what is under a point on the screen, asked once — for a click, which
         should take what the hand is on now, not what the last frame saw */
      pickRef.current = (x, y) => {
        stage.camera.updateMatrixWorld();
        const first = aimAt(pointerAt.set(x, y));
        return first ? hitOf(first.object) : null;
      };
      /* The middle decides if there is anything under it, and only then the
         rim: a label for the case beside the cursor, over a click that took
         nothing, came of asking them both at once. */
      const aimAt = (around: THREE.Vector2) =>
        stage.atRest(() => {
          let best: THREE.Intersection | null = null;
          for (const probe of probes) {
            raycaster.setFromCamera(aimed.set(around.x + probe.x, around.y + probe.y), stage.camera);
            const first = raycaster.intersectObjects(stage.targets, true)[0];
            if (first && first.distance < 1500 && (!best || first.distance < best.distance)) best = first;
            if (best && probe === probes[0]) break;
          }
          return best;
        });

      const step = (dt: number) => {
        let moving: number;
        if (L.glide) {
          /* Walking over to a shelf picked from the list, round the
             furniture. It used to walk the straight line and let collision
             push it aside, which held you against the near side of the sofa
             and then, half way through, put you on the far side of it. */
          const g = L.glide;
          g.t = Math.min(1, g.t + dt / g.seconds);
          const e = easeInOut(g.t);
          const { x: nx, z: nz } = alongWay(g.way, e);
          moving = dt > 0 ? Math.hypot(nx - L.x, nz - L.z) / dt : 0;
          L.x = nx;
          L.z = nz;
          L.yaw = g.from.yaw + turnTo(g.from.yaw, g.to.yaw) * e;
          L.pitch = g.from.pitch + (g.to.pitch - g.from.pitch) * e;
          L.vx = 0;
          L.vz = 0;
          if (g.t >= 1) L.glide = null;
        } else {
          // arrows first: where you are facing decides which way forward is
          if (L.look.x || L.look.y) {
            L.yaw += L.look.x * TURN * dt;
            L.pitch = Math.max(-42, Math.min(42, L.pitch + L.look.y * TURN * dt));
          }
          const f = (L.keys.has("w") ? 1 : 0) - (L.keys.has("s") ? 1 : 0) + L.stick.y;
          const r = (L.keys.has("d") ? 1 : 0) - (L.keys.has("a") ? 1 : 0) + L.stick.x;
          const yaw = (L.yaw * Math.PI) / 180;
          const ix = Math.sin(yaw) * f + Math.cos(yaw) * r;
          const iz = -Math.cos(yaw) * f + Math.sin(yaw) * r;
          const push = Math.hypot(ix, iz);
          // two keys at once are no faster than one; half way out on the pad is half the pace
          const mag = push < RESTING ? 0 : push;
          const speed = G.speed * Math.min(1, mag);
          const tx = mag ? (ix / mag) * speed : 0;
          const tz = mag ? (iz / mag) * speed : 0;
          const k = Math.min(1, dt * (reduced.current ? 40 : 9));
          L.vx += (tx - L.vx) * k;
          L.vz += (tz - L.vz) * k;
          // come to a stop, rather than creep towards one forever: standing still is a state
          if (!mag && Math.hypot(L.vx, L.vz) < 2) {
            L.vx = 0;
            L.vz = 0;
          }
          let [nx, nz] = collide(L.x + L.vx * dt, L.z + L.vz * dt, world.boxes, world.bounds);
          // wedged between two things that each push you into the other: stay where you were
          if (!clearAt(nx, nz, world.boxes, world.bounds)) [nx, nz] = [L.x, L.z];
          // the step you took, not the one you asked for: against a wall there is none
          moving = dt > 0 ? Math.hypot(nx - L.x, nz - L.z) / dt : 0;
          L.x = nx;
          L.z = nz;
        }

        L.sway += (Math.min(1, moving / G.speed) - L.sway) * Math.min(1, dt * 7);
        if (L.sway < 0.001) L.sway = 0;
        L.bob += moving * dt * 0.024;
        L.stride += moving * dt;
        if (L.stride > STRIDE) {
          L.stride = 0;
          sound.current?.step();
        }

        /* The way in: you arrive a few steps back, a little taller than you
           will stand once you are in, and settle onto your feet as the
           curtain lifts. Cubic ease-out, so it slows as it lands. */
        if (reduced.current) L.intro = 0;
        else if (L.intro > 0) L.intro = Math.max(0, L.intro - dt / 1.9);
        const arriving = L.intro * L.intro * L.intro;

        // world.ts measures +y down; the scene is built +y up (see scene.ts)
        const bob = reduced.current ? 0 : -Math.sin(L.bob) * 6 * L.sway;
        stage.camera.position.set(L.x, bob + arriving * 36, L.z + arriving * 210);
        stage.camera.rotation.set(0, 0, 0);
        stage.camera.rotateY((L.yaw * Math.PI) / -180);
        stage.camera.rotateX(((L.pitch - arriving * 5) * Math.PI) / 180);
        if (!reduced.current) stage.camera.rotateZ((Math.sin(L.bob * 0.5) * 0.45 * L.sway * Math.PI) / 180);
      };

      const loop = (t: number) => {
        // behind the big screen the room is paused, not torn down
        if (paused.current) {
          L.last = t;
          L.raf = requestAnimationFrame(loop);
          return;
        }
        /* Clamp only the pathological gap — a backgrounded tab coming back —
           and let an honestly slow frame integrate at its real length. Capping
           at a tenth of a second meant anything under 10fps walked in slow
           motion, which is exactly the machine that can least afford it. */
        const elapsed = Math.max(0.001, (t - L.last) / 1000);
        const dt = Math.min(0.5, elapsed);
        L.last = t;
        // in slices: half a second in one stride is long enough to land the far side of a lamp
        for (let left = dt; left > 0; left -= SLICE) step(Math.min(SLICE, left));

        // the reticle is a real ray now: no cones, no thresholds, no hysteresis.
        // every third frame, or every frame where a third one is a second away
        if (++L.frame % 3 === 0 || elapsed > 0.05) {
          // the camera is not in the scene graph, so nothing else refreshes it;
          // without this the ray is aimed a frame behind where you are looking
          stage.camera.updateMatrixWorld();
          // under the mouse if the mouse was used last, else the middle of the view
          const first = aimAt(L.pointer ? pointerAt.set(L.pointer.x, L.pointer.y) : pointerAt.set(0, 0));
          const hit = first ? hitOf(first.object) : null;
          // the target, and how you are pointing at it: the label names both
          const how = touch.current ? "tap" : L.pointer ? "click" : "key";
          if (hit?.key !== L.aim?.key || how !== aimedWith) {
            aimedWith = how;
            L.aim = hit ?? null;
            stage.highlight(hit && hit.kind === "sleeve" ? (first?.object ?? null) : null);
            // the cursor says it can be clicked; the label says what clicking does
            if (!document.pointerLockElement) {
              rootRef.current?.classList.toggle(styles.over!, !!hit && !!L.pointer);
            }
            const key = touch.current ? "TAP" : L.pointer ? "CLICK" : "E";
            const does =
              hit?.kind === "capsule"
                ? "SEALED UNTIL ITS DATE"
                : hit?.kind === "sign"
                  ? "ADD SOMETHING HERE"
                  : hit?.kind === "tv"
                    ? "SIT DOWN AND WATCH"
                    : "TAKE IT OFF THE SHELF";
            if (!hit) setAimLabel(null);
            else setAimLabel({ title: hit.label, hint: `${key} · ${does}` });
          }
          /* what you are looking at beats what happens to be nearest: a small
             crate in the middle of the floor is closer to most of the room than
             the bookcase you are standing at reading. */
          const near = nearestUnit(world.units, L);
          const close = near && Math.hypot(near.fx - L.x, near.fz - L.z) < NEAR_SHELF;
          // across the room from everything, you are simply in the room
          setAt(L.aim?.shelf ?? (close ? near.label : null));
        }

        stage.tick(t / 1000, dt);

        /* Standing still — nothing you are doing moves the view, nothing in
           the room is sliding about — for long enough, the darkroom takes
           over the frame. The first step hands it back. */
        stage.camera.updateMatrixWorld();
        const moved =
          resized ||
          !sameMatrix(stage.camera.matrixWorld, view) ||
          !sameMatrix(stage.camera.projectionMatrix, lens) ||
          stage.version !== seen;
        view.copy(stage.camera.matrixWorld);
        lens.copy(stage.camera.projectionMatrix);
        seen = stage.version;
        resized = false;
        stillFor = moved ? 0 : stillFor + dt;
        let developing = false;
        if (stillsRef.current && stillFor > STILL) {
          darkroom ??= createDarkroom(stage, report);
          developing = darkroom.develop(dt);
          if (developing && L.frame % 10 === 0) report();
        } else {
          darkroom?.stop();
        }
        // the tracer's frames are paced by the tracer: they say nothing about the raster
        const worked = tracing || developing;
        tracing = developing;
        const next = worked ? null : pace.frame(elapsed);
        if (next) {
          stage.setQuality(next.quality);
          fit();
        }
        stage.render(dt, developing && darkroom ? darkroom : undefined);
        L.raf = requestAnimationFrame(loop);
      };

      /* Compiling the shaders takes a graphics card a moment, and drawing with
         one that is not ready takes the whole page with it: the curtain stays
         down until they are, rather than sticking half way up. */
      void stage.warm().then(() => {
        if (gone.signal.aborted || away) return;
        L.last = performance.now();
        L.raf = requestAnimationFrame(loop);
        setGl("ready");
      }, () => {
        if (!gone.signal.aborted && !away) setGl("failed");
      });

      return () => {
        cancelAnimationFrame(L.raf);
        window.clearTimeout(waiting);
        window.removeEventListener("resize", fit);
        density?.removeEventListener("change", watchDensity);
        canvas.removeEventListener("webglcontextlost", lost);
        canvas.removeEventListener("webglcontextrestored", restored);
        pickRef.current = null;
        darkroom?.dispose();
        setPrint(null);
        stage.dispose();
        stageRef.current = null;
      };
    };

    /* The furniture is fetched and the room built behind the curtain. Two
       frames' grace lets "letting you in" actually reach the screen first,
       instead of a click that appears to do nothing. */
    setGl("loading");
    let unmount: (() => void) | null = null;
    const open = async () => {
      await new Promise((painted) => requestAnimationFrame(() => requestAnimationFrame(painted)));
      if (gone.signal.aborted) return;
      const graphics = graphicsHere();
      if (!graphics) {
        setGl("failed");
        return;
      }
      const carried = (done: number, of: number) =>
        curtainRef.current?.style.setProperty("--carried", String(done / of));
      const [scans, bounce] = await Promise.all([
        loadScans(wantedFor(place.id), {
          small: graphics === "software" || touch.current,
          onProgress: carried,
          signal: gone.signal,
        }),
        loadBounce(place.id, gone.signal),
      ]);
      if (gone.signal.aborted) {
        scans.dispose();
        return;
      }
      const leave = mount(scans, bounce, graphics === "software");
      unmount = () => {
        leave();
        scans.dispose();
      };
    };
    open().catch(() => {
      // nothing in there should throw; if something does, the list is always there
      if (!gone.signal.aborted) setGl("failed");
    });
    return () => {
      gone.abort();
      unmount?.();
      // what you were looking at went with the room: its name does not stay up on the curtain
      L.aim = null;
      setAimLabel(null);
    };
  }, [world, place, entries, providerFor, attempt]);

  /* The big screen pauses the room; nothing you were holding stays held.
     Paused only when there is a screen to look at: a canon with nothing
     embeddable used to freeze the room with nothing over it. */
  const watching = theatre && !!playing;
  useEffect(() => {
    paused.current = watching;
    if (watching) {
      live.current.keys.clear();
      live.current.look = { x: 0, y: 0 };
    }
  }, [watching]);

  useEffect(() => {
    stillsRef.current = stills;
    if (!stills) setPrint(null);
  }, [stills]);

  /* Anything over the room gives the pointer back. With the mouse still
     captured, the cursor stayed hidden and a card's own buttons could not
     be clicked. */
  const covering = opened !== null || watching || capsule || adding !== null;
  useEffect(() => {
    if (covering && document.pointerLockElement) document.exitPointerLock();
  }, [covering]);

  // the way out has focus from the moment you are in, not once the gpu is done
  useEffect(() => {
    exitRef.current?.focus({ preventScroll: true });
  }, []);

  /* The set shows what is playing: the channel in type at once, and its
     artwork if and when that arrives. It used to wait for the artwork, so a
     set switched on to a deleted video — or behind a blocked cdn — stayed
     dark while the hud said it was playing. */
  useEffect(() => {
    const show = (state: Screen) => {
      screenState.current = state;
      stageRef.current?.setScreen(state);
    };
    if (!playing) {
      show({ on: false });
      return;
    }
    const tuned = { on: true, channel: channelLabel(channel), title: playing.title } as const;
    show({ ...tuned, image: null });
    // the small picture, then the large one if there is one: this is the biggest screen in the room
    const pictures = [thumbnailFor(playing.videoId), posterFor(playing.videoId)];
    let image: HTMLImageElement | null = null;
    const next = () => {
      const src = pictures.shift();
      if (!src) return;
      const coming = (image = new Image());
      coming.crossOrigin = "anonymous";
      coming.onload = () => {
        if (coming.naturalWidth <= MISSING) return;
        show({ ...tuned, image: coming });
        next();
      };
      coming.src = src;
    };
    next();
    return () => {
      if (image) image.onload = null;
    };
  }, [playing, channel]);

  /* ---------- keyboard ---------- */
  useEffect(() => {
    const L = live.current;
    const down = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      // ctrl+p prints and cmd+d keeps a bookmark: those are the browser's, and a mac never says the key came up
      // (altgr is how half of europe types a square bracket, and calls itself ctrl and alt)
      if ((e.metaKey || e.ctrlKey || e.altKey) && !e.getModifierState("AltGraph")) return;
      // typing a link or a why is typing, not walking: the "w" in "why" stays in the box
      if (e.target instanceof Element && e.target.closest("input, textarea, [contenteditable]")) return;
      /* A focused control owns its own keys. Enter used to be taken for
         "take it off the shelf" everywhere, which meant a keyboard could not
         press the very button it had tabbed to. */
      const control =
        e.target instanceof Element && e.target.closest("button, a, select, input, textarea");
      if (control && (k === "enter" || k === " ")) return;
      // with a card in your hands, or the big screen up, you are not walking
      if ((opened !== null || theatre || capsule || adding) && (KEYMAP[k] || LOOKMAP[k] || /^[1-9]$/.test(k)))
        return;
      /* The keyboard is aiming now, from the middle — as of the press. A key
         held down repeats thirty times a second, and each one took the aim
         back from a mouse that was looking around while you walked. */
      if (!e.repeat && (KEYMAP[k] || LOOKMAP[k])) L.pointer = null;
      if (KEYMAP[k]) {
        L.glide = null; // your own feet win over a walk you asked for
        L.keys.add(KEYMAP[k]!);
        e.preventDefault();
        return;
      }
      const place = /^[1-9]$/.test(k) ? places[Number(k) - 1] : undefined;
      if (place) {
        goTo(place.face);
        e.preventDefault();
        return;
      }
      const look = LOOKMAP[k];
      if (look) {
        L.glide = null;
        L.look.x = look[0] || L.look.x;
        L.look.y = look[1] || L.look.y;
        e.preventDefault();
        return;
      }
      // held down, the rest of these would open and shut like a door in the wind
      if (e.repeat) return;
      if (k === "e" || k === "enter") {
        if (opened === null && !theatre && !capsule && !adding) activate(L.aim);
        e.preventDefault();
        return;
      }
      if (k === "t") {
        e.preventDefault();
        if (channels.length === 0) return;
        setTvOn(true);
        setTheatre((on) => !on);
        return;
      }
      if (k === "]" || k === ".") return tune(1);
      if (k === "[" || k === ",") return tune(-1);
      if (k === "l" && !touch.current) {
        e.preventDefault();
        if (document.pointerLockElement) document.exitPointerLock();
        else rootRef.current?.requestPointerLock?.();
        return;
      }
      if (k === "m") {
        setMuted((m) => !m);
        return;
      }
      if (k === "p") {
        toggleStills();
        return;
      }
      if (k === "escape") {
        // the Esc that let go of mouse look is not a request to leave the room
        if (performance.now() - releasedAt.current < 400) return;
        if (adding) setAdding(null);
        else if (capsule) setCapsule(false);
        else if (theatre) setTheatre(false);
        else if (opened !== null) setOpened(null);
        else if (document.pointerLockElement === rootRef.current) {
          releasedAt.current = performance.now();
          document.exitPointerLock();
        }
        else onLeave();
      }
    };
    const up = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      // anything let go of while cmd was down was never reported: let go of it all
      if (key === "meta") blur();
      const k = KEYMAP[key];
      if (k) L.keys.delete(k);
      const look = LOOKMAP[key];
      if (look) {
        if (look[0]) L.look.x = 0;
        if (look[1]) L.look.y = 0;
      }
    };
    const blur = () => {
      L.keys.clear();
      L.look = { x: 0, y: 0 };
      L.stick = { x: 0, y: 0 };
      if (nubRef.current) nubRef.current.style.transform = "";
    };
    // switching apps on a phone hides the page without blurring it
    const hidden = () => {
      if (document.hidden) blur();
    };
    document.addEventListener("keydown", down);
    document.addEventListener("keyup", up);
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("blur", blur);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      document.removeEventListener("keydown", down);
      document.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, [activate, adding, capsule, channels.length, goTo, onLeave, opened, places, theatre, toggleStills, tune]);

  /* ---------- the mouse ----------
     The mouse works the way it does on any page: point at something and it
     says what it is, click and you take it, drag and you turn your head. It
     used to capture the pointer on the first click anywhere in the room —
     the cursor vanished, the mouse only turned the camera, and the way back
     was an Esc that could also put you out of the room. Mouse look is still
     there for anyone who wants it, behind L or the hud, and only then. */
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const L = live.current;
    const clamp = (p: number) => Math.max(-42, Math.min(42, p));
    const locked = () => document.pointerLockElement === root;
    const ndc = (e: { clientX: number; clientY: number }) => {
      const box = root.getBoundingClientRect();
      return {
        x: ((e.clientX - box.left) / box.width) * 2 - 1,
        y: -(((e.clientY - box.top) / box.height) * 2 - 1),
      };
    };

    const lookLocked = (e: MouseEvent) => {
      if (!locked()) return;
      L.glide = null;
      L.yaw += e.movementX * 0.13;
      L.pitch = clamp(L.pitch - e.movementY * 0.104);
    };
    const onLock = () => {
      const on = locked();
      if (!on) releasedAt.current = performance.now();
      setCaptured(on);
      root.classList.toggle(styles.look!, on);
      // captured, you aim from the middle like any first-person view
      if (on) L.pointer = null;
    };

    /** a press becomes a look-around once it has moved further than a wobble */
    const DRAG = 5;
    let down: { x: number; y: number; id: number } | null = null;
    let dragged = false;
    let px = 0;
    let py = 0;
    const pointerDown = (e: PointerEvent) => {
      if (locked() || e.button > 0) return;
      down = { x: e.clientX, y: e.clientY, id: e.pointerId };
      dragged = false;
      px = e.clientX;
      py = e.clientY;
    };
    const pointerMove = (e: PointerEvent) => {
      if (locked()) return;
      if (e.pointerType === "mouse") L.pointer = ndc(e);
      if (!down || e.pointerId !== down.id) return;
      if (!dragged && Math.hypot(e.clientX - down.x, e.clientY - down.y) > DRAG) {
        dragged = true;
        root.classList.add(styles.dragging!);
        root.setPointerCapture?.(e.pointerId);
      }
      if (!dragged) return;
      L.glide = null;
      L.yaw += (e.clientX - px) * 0.22;
      L.pitch = clamp(L.pitch - (e.clientY - py) * 0.16);
      px = e.clientX;
      py = e.clientY;
    };
    // `dragged` outlives the press: the click that follows it asks
    const pointerUp = (e: PointerEvent) => {
      if (!down || e.pointerId !== down.id) return;
      down = null;
      root.classList.remove(styles.dragging!);
    };
    const leave = () => {
      L.pointer = null;
      root.classList.remove(styles.over!);
    };
    /* A click, or a tap: take whatever is under it, right now. On the click and
       not on the finger coming up — a phone sends its click after that, to
       whatever is under the finger by then, which was the card this had opened. */
    const click = (e: MouseEvent) => {
      if (locked()) return activate(L.aim);
      // what stands in for the room when it cannot be drawn has buttons of its own
      if (dragged || !(e.target instanceof HTMLCanvasElement)) return;
      const at = ndc(e);
      activate(pickRef.current?.(at.x, at.y) ?? (touch.current ? L.aim : null));
    };

    document.addEventListener("mousemove", lookLocked);
    document.addEventListener("pointerlockchange", onLock);
    root.addEventListener("pointerdown", pointerDown);
    root.addEventListener("pointermove", pointerMove);
    root.addEventListener("pointerup", pointerUp);
    root.addEventListener("pointercancel", pointerUp);
    root.addEventListener("pointerleave", leave);
    root.addEventListener("click", click);
    return () => {
      document.removeEventListener("mousemove", lookLocked);
      document.removeEventListener("pointerlockchange", onLock);
      root.removeEventListener("pointerdown", pointerDown);
      root.removeEventListener("pointermove", pointerMove);
      root.removeEventListener("pointerup", pointerUp);
      root.removeEventListener("pointercancel", pointerUp);
      root.removeEventListener("pointerleave", leave);
      root.removeEventListener("click", click);
      if (document.pointerLockElement === root) document.exitPointerLock();
    };
  }, [activate]);

  /* ---------- the page behind goes inert while you are in here ---------- */
  useEffect(() => {
    // read once, here: the ref is set before this scene mounts and never moves
    const back = opener.current;
    const others = Array.from(document.body.children).filter((child) => child !== host);
    for (const el of others) el.setAttribute("inert", "");
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // a phone on its side keeps the page clear of the notch: the strips either side are the room's dark, not paper
    document.documentElement.classList.add(styles.behind!);
    return () => {
      for (const el of others) el.removeAttribute("inert");
      document.body.style.overflow = overflow;
      document.documentElement.classList.remove(styles.behind!);
      if (back?.isConnected) back.focus({ preventScroll: true });
    };
  }, [host, opener]);

  const hold = (key: string) => ({
    onPointerDown: (e: React.PointerEvent) => {
      e.preventDefault();
      live.current.keys.add(key);
    },
    onPointerUp: () => live.current.keys.delete(key),
    onPointerLeave: () => live.current.keys.delete(key),
    onPointerCancel: () => live.current.keys.delete(key),
    /* a click from the keyboard (detail 0) has no pointer to hold down, so it
       takes one stride; these buttons used to do nothing at all from a key */
    onClick: (e: React.MouseEvent) => {
      if (e.detail !== 0) return;
      live.current.keys.add(key);
      window.setTimeout(() => live.current.keys.delete(key), 260);
    },
  });

  const push = (e: React.PointerEvent<HTMLDivElement>) => {
      e.stopPropagation();
      const box = e.currentTarget.getBoundingClientRect();
      let dx = e.clientX - (box.left + box.width / 2);
      let dy = e.clientY - (box.top + box.height / 2);
      const d = Math.hypot(dx, dy) || 1;
      if (d > 44) {
        dx = (dx / d) * 44;
        dy = (dy / d) * 44;
      }
      if (nubRef.current) nubRef.current.style.transform = `translate(${dx}px,${dy}px)`;
      live.current.glide = null; // your own feet win over a walk you asked for
      live.current.stick = { x: dx / 44, y: -dy / 44 };
  };
  // however the thumb goes — lifted, or taken by a swipe home or a call — you stop
  const letGo = () => {
    live.current.stick = { x: 0, y: 0 };
    if (nubRef.current) nubRef.current.style.transform = "";
  };
  const stickHandlers = {
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      push(e);
    },
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) push(e);
    },
    onPointerUp: letGo,
    onPointerCancel: letGo,
    onLostPointerCapture: letGo,
  };

  /** a card in your hands or the big screen up: what is behind is out of reach */
  const covered = covering;
  /** the way out is there from the start; the rest of what you steer with waits for a room to steer in */
  const inside = gl === "ready";
  const openedEntry = opened === null ? undefined : entries[opened];
  const offers = openedEntry ? (offersFor(openedEntry.work, region) ?? []) : [];
  const openedThumb = openedEntry ? thumbnailForEntry(openedEntry) : undefined;
  /** the large version of its picture, once it has turned up: this close, the small one is soft */
  const [poster, setPoster] = useState<{ of: string; src: string } | null>(null);
  const wantedPoster = openedEntry ? posterForEntry(openedEntry) : null;
  useEffect(() => {
    if (!wantedPoster || !openedThumb) return;
    const image = new Image();
    image.onload = () => {
      if (image.naturalWidth > MISSING) setPoster({ of: openedThumb, src: wantedPoster });
    };
    image.src = wantedPoster;
    return () => {
      image.onload = null;
    };
  }, [wantedPoster, openedThumb]);

  return (
    <>
      <div
        ref={rootRef}
        className={styles.room}
        data-venue={place.id}
        role="application"
        aria-label={`${displayName}'s ${place.noun}`}
      >
        {/* a canvas whose graphics were lost may never draw again: each attempt has its own */}
        <canvas key={attempt} ref={canvasRef} className={styles.canvas} />
        {gl === "failed" ? (
          <div className={styles.noGl}>
            <p>this browser would not draw the room.</p>
            <button onClick={onBrowseList}>☰ read it as a list instead</button>
          </div>
        ) : null}
        {curtainUp || gl === "failed" ? null : (
          <div
            ref={curtainRef}
            className={`${styles.curtain} ${gl === "ready" ? styles.curtainLift : ""}`}
            role={gl === "loading" ? "status" : undefined}
            aria-hidden={gl === "ready" ? true : undefined}
            onAnimationEnd={(e) => {
              if (e.target === e.currentTarget && gl === "ready") setCurtainUp(true);
            }}
          >
            <span className={styles.curtainName}>
              {displayName}&apos;s {place.noun}
            </span>
            <span className={styles.curtainNote}>letting you in…</span>
            <span className={styles.curtainLine} aria-hidden />
          </div>
        )}
      </div>

      {inside ? (
        <>
          <div className={styles.dust} />
          <div className={styles.vign} />
          <div className={`${styles.retic} ${aimLabel ? styles.reticHot : ""}`} />
        </>
      ) : null}
      {/* the darkroom's safelight: how far the print has come */}
      {print && !covered ? (
        <div className={styles.print} aria-hidden="true">
          <span className={`${styles.safelight} ${print.state === "developed" ? styles.safelightDone : ""}`} />
          {print.state === "developed" ? "ray traced" : "developing"} · {print.samples}{" "}
          {print.samples === 1 ? "pass" : "passes"}
          <span
            className={styles.printBar}
            style={{ transform: `scaleX(${Math.min(print.samples, FULL_EXPOSURE) / FULL_EXPOSURE})` }}
          />
        </div>
      ) : null}
      {aimLabel && !covered && inside ? (
        coarse ? (
          // on touch the label is the button: there is no E key to press
          <button
            key={aimLabel.title}
            className={`${styles.aimLabel} ${styles.aimTap}`}
            onClick={() => activate(live.current.aim)}
          >
            {aimLabel.title}
            <small>{aimLabel.hint.replace(/^E · /, "TAP · ")}</small>
          </button>
        ) : (
          <div key={aimLabel.title} className={styles.aimLabel}>
            {aimLabel.title}
            <small>{aimLabel.hint}</small>
          </div>
        )
      ) : null}

      {/* the shelves, and the way to each: click one, or press its number */}
      <nav className={`${styles.shelfList} ${inside ? "" : styles.waiting}`} aria-label="places in the room" inert={covered ? true : undefined}>
        {places.map((place, i) => (
          <button
            key={place.key}
            className={[
              styles.shelfRow,
              at === place.label ? styles.shelfOn : "",
              i === world.units.length ? styles.shelfBreak : "",
            ].join(" ")}
            aria-current={at === place.label ? "location" : undefined}
            onClick={() => goTo(place.face)}
            title={`walk over to ${place.label} (${i + 1})`}
          >
            <span className={styles.shelfDot} />
            <span className={styles.shelfName}>{place.label}</span>
            {i < 9 ? <kbd className={styles.shelfKey}>{i + 1}</kbd> : null}
          </button>
        ))}
      </nav>

      {coarse && inside ? (
        <div className={styles.stick} {...stickHandlers}>
          <i ref={nubRef} />
        </div>
      ) : null}

      <div className={`${styles.hud} ${styles.hudTop}`} inert={covered ? true : undefined}>
        <button ref={exitRef} className={styles.exit} onClick={onLeave}>
          ✕ let yourself out
          <span className={styles.exitHint}>OR PRESS ESC</span>
        </button>
        <span className={styles.hint}>
          {coarse
            ? "drag the pad to walk · drag the room to look · tap what you are aiming at"
            : captured
              ? "mouse look is on · esc gives the pointer back"
              : `wasd to walk · drag or arrows to look · click a thing to take it · 1–${Math.min(9, places.length)} walk you there`}
        </span>
        <span className={styles.now}>
          {playing
            ? `${channelLabel(channel)} · ${playing.title}`
            : (at ?? `${displayName}'s ${place.noun}`)}
        </span>
      </div>

      <div
        className={`${styles.hud} ${styles.hudBot} ${coarse ? styles.hudTouch : ""} ${inside ? "" : styles.waiting}`}
        inert={covered ? true : undefined}
      >
        {/* on a touch screen the stick walks you; the pad would sit under it */}
        {coarse ? null : (
          <div className={styles.pad} role="group" aria-label="walk">
            <button aria-label="step left" title="step left (a)" {...hold("a")}>◀</button>
            <button aria-label="step back" title="step back (s)" {...hold("s")}>▼</button>
            <button aria-label="step forward" title="step forward (w)" {...hold("w")}>▲</button>
            <button aria-label="step right" title="step right (d)" {...hold("d")}>▶</button>
          </div>
        )}
        <div className={styles.group} role="group" aria-label="the television">
          <button
            onClick={() => {
              setTvOn(true);
              setTheatre(true);
            }}
            disabled={channels.length === 0}
            title={channels.length ? "watch full size (t)" : "nothing on this canon plays on a screen"}
          >
            ▶ watch
          </button>
          <button
            onClick={() => setTvOn((on) => !on)}
            disabled={channels.length === 0}
            title={channels.length ? "the set in the room" : "nothing on this canon plays on a screen"}
            aria-pressed={tvOn}
          >
            {tvOn ? "◼ set off" : "◻ set on"}
          </button>
          {tvOn && channels.length > 0 ? (
            <>
              <button onClick={() => tune(-1)} aria-label="previous channel" title="previous channel ([)">
                ⏮
              </button>
              <button onClick={() => tune(1)} aria-label="next channel" title="next channel (])">
                ⏭
              </button>
              <button onClick={() => setMuted((m) => !m)} title="mute (m)" aria-pressed={!muted}>
                {muted ? "🔇 unmute" : "🔊 mute"}
              </button>
            </>
          ) : null}
        </div>
        <div className={styles.group}>
          {coarse ? null : (
            <button
              onClick={() =>
                captured ? document.exitPointerLock() : rootRef.current?.requestPointerLock?.()
              }
              title="mouse look: the pointer turns your head until you press esc (l)"
              aria-pressed={captured}
            >
              {captured ? "◉ mouse look" : "◎ mouse look"}
            </button>
          )}
          {/* a phone would spend its battery on it: the tracer is for machines on a desk */}
          {coarse ? null : (
            <button
              onClick={toggleStills}
              title="stand still for a moment and the room is path traced: real light, bounced round the room (p)"
              aria-pressed={stills}
            >
              {stills ? "◉ ray tracing" : "○ ray tracing"}
            </button>
          )}
          <button
            onClick={toggleSound}
            title="room sound — footsteps, not a soundtrack"
            aria-pressed={audible}
          >
            {audible ? "◉ sound" : "○ sound"}
          </button>
          <label className={styles.venuePick}>
            <span className={styles.venueLabel}>where</span>
            <select
              value={place.id}
              onChange={(e) => onVenue(e.target.value as VenueId)}
              aria-label="where you keep it"
            >
              {VENUES.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          </label>
          <button onClick={onBrowseList}>☰ read it as a list</button>
        </div>
      </div>

      {theatre && playing ? (
        <div
          className={styles.theatre}
          role="dialog"
          aria-modal="true"
          aria-label={`watching ${playing.title}`}
        >
          <Monitor
            playing={playing}
            channel={channel}
            channels={channels}
            muted={muted}
            onTune={tune}
            onTuneTo={(i) => {
              setTvOn(true);
              setChannel(i);
              sound.current?.clack();
            }}
            onMute={() => setMuted((m) => !m)}
            onBack={() => setTheatre(false)}
            onLeave={onLeave}
          />
        </div>
      ) : null}

      {adding ? (
        <AddLinkForm
          tone="room"
          accepts={adding}
          shelfNames={place.shelves}
          onSave={onAdd}
          onClose={() => setAdding(null)}
        />
      ) : null}

      {capsule ? (
        <div className={styles.inspect} role="dialog" aria-modal="true" aria-label="the capsule">
          <div className={styles.capsuleCard}>
            <span className={styles.seal} aria-hidden="true">
              ✦
            </span>
            <p className={styles.capsuleKicker}>the capsule · sealed</p>
            <h3 className={styles.capsuleTitle}>kept for the ones who come after</h3>
            <p className={styles.capsuleBody}>
              a shelf {displayName} can seal and address to named people, to be opened on a
              date — a birthday, a year from now, after they are gone. until then nobody sees
              what is inside, not even a blurred cover.
            </p>
            <p className={styles.capsuleNote}>
              sealing one needs accounts and the database, which come next. this one is empty
              and stays shut.
            </p>
          </div>
          <div className={styles.tools}>
            <button onClick={() => setCapsule(false)} autoFocus>
              ✕ leave it sealed
            </button>
          </div>
        </div>
      ) : null}

      {openedEntry ? (
        <div
          className={styles.inspect}
          role="dialog"
          aria-modal="true"
          aria-label={openedEntry.work.title}
        >
          {/* turned by the button under it; a click anywhere on it turns it too, except on a link */}
          <div
            className={`${styles.flip} ${flipped ? styles.flipped : ""}`}
            onClick={(e) => {
              if (!(e.target as Element).closest("a")) setFlipped((f) => !f);
            }}
          >
            <div className={styles.flipIn}>
              <div className={`${styles.face} ${styles.faceFront}`} inert={flipped}>
                <div
                  className={styles.big}
                  style={{
                    // the small one has black bars above and below: a third as tall again puts them out of sight
                    background: openedThumb
                      ? `${poster?.of === openedThumb ? `center / cover no-repeat url("${poster.src}"), ` : ""}center / auto 134% no-repeat url("${openedThumb}"), ${artFor(openedEntry.work.title)}`
                      : artFor(openedEntry.work.title),
                  }}
                >
                  <span>{openedEntry.work.title}</span>
                </div>
                {/* the why is the point of the product; it should not need a flip */}
                <p className={styles.frontWhy}>
                  <Written text={openedEntry.why} />
                </p>
                <div className={styles.strip}>
                  {openedEntry.work.runtime} ·{" "}
                  {isDraft(openedEntry)
                    ? "DRAFT · ON THIS DEVICE ONLY"
                    : (offers[0]?.provider.name.toUpperCase() ?? "NOT STREAMING HERE")}
                </div>
              </div>
              <div className={`${styles.face} ${styles.faceBack}`} inert={!flipped}>
                <h3>{openedEntry.work.title}</h3>
                <div className={styles.rt}>
                  {openedEntry.work.runtime} · {WEIGHT_LABEL[openedEntry.weight]} ·{" "}
                  {regionName(region)}
                </div>
                <p className={styles.quote}>{openedEntry.why}</p>
                <div className={styles.rt}>where to watch</div>
                <div className={styles.offers}>
                  {offers.length ? (
                    offers.map((offer) => (
                      <a
                        key={offer.provider.id}
                        className={styles.offer}
                        style={{ background: offer.provider.colour }}
                        href={offer.watchUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {offer.provider.name}
                        {paid.has(offer.provider.id) ? " ✓" : ""}
                      </a>
                    ))
                  ) : (
                    <span className={styles.rt}>not streaming in {regionName(region)}</span>
                  )}
                </div>
                {/* plan §6: the justwatch credit is per item, never a footer */}
                <div className={styles.rt}>{offers[0]?.attribution ?? "via JustWatch / TMDB"}</div>
              </div>
            </div>
          </div>
          <div className={styles.tools}>
            <button onClick={() => setFlipped((f) => !f)}>↻ turn it over</button>
            <button onClick={() => setOpened(null)} autoFocus>
              ✕ put it back
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
