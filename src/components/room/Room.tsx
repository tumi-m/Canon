"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import * as THREE from "three";
import { difference, isNothing, pieceNames, sameName, type Arrangement, type Keeps } from "@/lib/arrange";
import { addressIn } from "@/lib/links";
import { linkSchema, type Entry, type Region, type Weight } from "@/lib/schema";
import { typeset } from "@/lib/lettering";
import { channelLabel, channelsFrom, MISSING, posterFor, surf, thumbnailFor } from "@/lib/youtube";
import { createRoomSound, STRIDE, type RoomSound } from "@/lib/roomSound";
import { alongWay, behindWall, buildWorld, clearAt, collide, G, nearestUnit, noRoomFor, routeTo, standAt, viewpointFor, type Face, type Pose, type World } from "./world";
import { buildStage, hitOf, type Screen, type Stage } from "./scene";
import { createDarkroom, FULL_EXPOSURE, type Darkroom, type DarkroomState } from "./trace";
import { VENUES, venueById, type VenueId } from "./venues";
import { loadScans, wantedFor, type Scans } from "./scans";
import { loadBounce } from "./light";
import { createPace } from "./pace";
import { backWhereItWas, caseNow, homeOf, indexNow, isAsItCame, isInTwo, movedHere, placing, renamed, shelving, shelfWords, standing, theirsOf, whereItIs } from "./arranging";
import { createHandling, TURN as NOTCH, type Found, type Handling, type InArms, type Verdict } from "./handling";
import { Focus } from "./focus";
import Held from "./Held";
import { AddLinkForm } from "../AddLink";
import { paperOf } from "../cloth";
import { Door } from "../Doors";
import Monitor from "./Monitor";
import { isDraft, type newLinkSchema, type NewLink } from "@/lib/drafts";
import type { Accepts } from "./world";
import styles from "./Room.module.css";

/** What putting a piece on a shelf says about it, and where along it that is. */
export type Filed = {
  readonly entry: Entry;
  /** null if it was on that shelf already, and only its place on it is different */
  readonly says: Accepts | null;
  /** what it goes in front of, or null for the end */
  readonly before: Entry | null;
  /** it was put on the pile, which is in no order */
  readonly pile: boolean;
  /** how many of the ones that changed them are over the fire, and so before anything on the shelf */
  readonly overTheFire: number;
};

type Props = {
  entries: readonly Entry[];
  region: Region;
  displayName: string;
  /** where what is moved in it is kept, and how it is without that */
  keeps: Keeps;
  /** the person in it is the person whose it is */
  own: boolean;
  /** and it is theirs, and open to anyone with the link */
  open: boolean;
  /** the building a visitor's door stands at */
  door: VenueId;
  venue: VenueId;
  onVenue: (venue: VenueId) => void;
  onLeave: () => void;
  /** out to the list, and to one piece on it if there is one to be shown */
  onBrowseList: (piece?: Entry) => void;
  /** keep something added in the room, and say what it is now; null if it could not be kept */
  onAdd: (link: ReturnType<typeof newLinkSchema.parse>) => Entry | null;
  /** keep what putting a piece on a shelf says about it; false if it could not be */
  onFile: (filed: Filed) => boolean;
  /** the last thing there was to say about keeping any of it: the page it would be said on is behind the room */
  news?: { readonly key: number; readonly words: string } | undefined;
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
  aim: Found | null;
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
const NEAR_SHELF = 700;
/** how soon after something is put away another Esc is still about that, in ms */
const SAME_ESC = 500;

/** a thumb this near the middle of the pad is resting, not walking */
const RESTING = 0.12;

/** how long a lost graphics card has to come back before the room asks for it again on a fresh canvas, in ms */
const PATIENCE = 3000;

/** and how many times in one visit: past that, it is not coming back for long */
const LOSSES = 3;

/** how long the room goes on saying what has just happened in it, in ms: long enough to look up and read it */
const toRead = (words: string) => Math.max(6000, 1000 + 300 * words.split(" ").length);

/** seconds of standing still before the room starts to develop */
const STILL = 0.8;

/** and how many your eyes take to come off the room and on to what is in your hands */
const REFOCUS = 0.5;

/** how tall the board across the top is, at its tallest */
const BOARD = 50;
/** the least room there is between the name of a thing and the thing, and the edge of the window, in px */
const BESIDE = 12;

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

/** What you steer with, drawn: a triangle, turned to where it points. */
const Arrow = ({ way }: { way: "up" | "right" | "down" | "left" }) => (
  <svg className={styles.arrow} data-way={way} viewBox="0 0 10 10" aria-hidden="true">
    <path d="M0.8 8.6 5 1.4 9.2 8.6Z" />
  </svg>
);

/** Most of the way round, and an arrow on the end of it. */
const Turn = ({ way }: { way: "left" | "right" }) => (
  <svg className={styles.turn} data-way={way} viewBox="0 0 24 24" aria-hidden="true">
    <path d="M6.2 6.6A8.2 8.2 0 1 1 3.8 12.4" />
    <path d="M6.6 1.6 5.8 7.4 11.6 7.6" />
  </svg>
);

/** A switch, and what it is at: said in words, because a colour only says that something is. */
const Switch = ({ on, children }: { on: boolean; children: ReactNode }) => (
  <>
    {children}
    {/* whoever is listening is told by the button itself */}
    <span className={styles.state} aria-hidden="true">
      {on ? "on" : "off"}
    </span>
  </>
);

type Rect = { left: number; top: number; right: number; bottom: number };
const corner = new THREE.Vector3();
/** where a box in the room is in the window, or null if some of it is behind you */
const onScreen = (box: THREE.Box3, camera: THREE.PerspectiveCamera): Rect | null => {
  if (box.isEmpty()) return null;
  const at = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (let i = 0; i < 8; i++) {
    corner.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z);
    if (corner.applyMatrix4(camera.matrixWorldInverse).z > -1) return null;
    corner.applyMatrix4(camera.projectionMatrix);
    const [x, y] = [((corner.x + 1) / 2) * window.innerWidth, ((1 - corner.y) / 2) * window.innerHeight];
    at.left = Math.min(at.left, x);
    at.right = Math.max(at.right, x);
    at.top = Math.min(at.top, y);
    at.bottom = Math.max(at.bottom, y);
  }
  return at;
};

/** What is said when it is not put anywhere after all. */
const isBack = (what: InArms): string => {
  if (what.kind === "piece") return what.index === null ? "it is on its shelf." : "it is back where it was.";
  return / and /.test(what.label) ? `${what.label} are back where they were.` : `${what.label} is back where it was.`;
};

/** what they are pointing with: a mouse, a finger that has been and gone, or their eyes, which is the middle of the view */
type Pointing = "mouse" | "finger" | "eyes";
const pointingWith = (at: Live["pointer"], touch: boolean): Pointing => (!at ? "eyes" : touch ? "finger" : "mouse");

/** the case or the frame that has a gap in it, for what is in their arms */
const takenBy = (arms: InArms | null) => (arms?.kind === "piece" ? arms.from : null);

/** What you are looking at, and what pressing will do about it. */
type Aimed = { readonly title: string; readonly how: string; readonly does: string; readonly weight: Weight | null };

/** What has been moved in one building, how it was before it was all put back, and what has still to be written down under other names. */
type KeptThere = { readonly venue: VenueId; readonly now: Arrangement; readonly before: Arrangement | null; readonly renamed?: Arrangement };

/** All of that, by what each piece is called once the list of them is another one. */
function relisted(kept: KeptThere, was: readonly Entry[], is: readonly Entry[], keeps: Keeps): KeptThere {
  const now = keeps.renamed ? renamed(kept.now, was, is) : keeps.load(kept.venue);
  return { ...kept, now, before: kept.before && renamed(kept.before, was, is), ...(now === kept.now || !keeps.renamed ? {} : { renamed: now }) };
}

/**
 * The same array for as long as it says the same things. An owner's shelf is a
 * new one whenever the server answers, usually with what was already up, and
 * each new one takes the whole room down and builds it again around you.
 */
function useSettled(entries: readonly Entry[]): readonly Entry[] {
  // not the name the database gave each one, which is all that arrives with most answers
  const said = JSON.stringify(entries.map(({ work, why, weight, highlighted }) => ({ work, why, weight, highlighted })));
  return useMemo(() => JSON.parse(said) as readonly Entry[], [said]);
}

/**
 * The room is portalled to <body> rather than rendered where it is mounted.
 * It has to be: making the rest of the page inert means walking body's
 * children, and a room nested inside <main> is *inside* the thing it needs to
 * switch off — so focus walks straight out of the den into the canon behind it.
 */
export default function Room({ entries: given, ...props }: Props) {
  const entries = useSettled(given);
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
  return createPortal(<RoomScene {...props} entries={entries} host={host} opener={opener} />, host);
}

function RoomScene({
  entries: given, region, displayName, keeps, own, open, door, venue, onVenue,
  onLeave, onBrowseList, onAdd, onFile, news, host, opener,
}: Props & { host: HTMLElement; opener: React.RefObject<HTMLElement | null> }) {
  const place = useMemo(() => venueById(venue), [venue]);

  /* ---------- where everything is ---------- */
  /** what is in their arms: a thing, or a piece. they have only the one pair */
  const [arms, setArms] = useState<InArms | null>(null);
  /** pressing something picks it up, rather than taking it off the shelf to look at */
  const [arranging, setArranging] = useState(false);
  /** all of it is about to go back, for everybody it is kept for, and they have still to say so */
  const [asking, setAsking] = useState(false);
  /** what has been moved in this building, and how it was before it was all put back, for as long as that can be had again */
  const [kept, setKept] = useState<KeptThere>(() => ({ venue, now: keeps.load(venue), before: null }));
  /** the piece that is not on its shelf: in your hands, or on its way back from them. `place` is what the place it came from is called */
  const [inHand, setInHand] = useState<{ readonly entry: Entry; readonly place: string | null; readonly going: boolean } | null>(null);
  /** what has just happened, for a few seconds. `keeping` if where it is kept is part of it */
  const [said, setSaid] = useState<{ readonly words: string; readonly keeping?: boolean } | null>(null);
  if (kept.venue !== venue) {
    setKept({ venue, now: keeps.load(venue), before: null });
    // what was in their arms is where it was, in the building they have left, and so is whatever they were about to move next
    if (arms) setSaid({ words: isBack(arms) });
    setArms(null);
    setArranging(false);
  }
  /**
   * The pieces the room is built with. Something that has just been added is in
   * their arms and not on a shelf, and building the whole room again to put it
   * on one it is about to be taken off can wait until they have let go of it.
   *
   * Four things have to agree: this list, the world made from it, the room that
   * is drawn from that, and whatever is in somebody's hands. So this is the one
   * place where the list changes, and everything that was said in terms of the
   * old one is said in terms of the new one here, in the same breath.
   */
  const [entries, setEntries] = useState(given);
  if (!arms && entries !== given) {
    setEntries(given);
    setKept((was) => relisted(was, entries, given, keeps));
    if (inHand) {
      const piece = given[indexNow(given, entries, inHand.entry)];
      setInHand(piece ? { ...inHand, entry: piece } : null);
      // taken off in another tab while it was being looked at: there is nothing to put back
      if (!piece) setSaid({ words: `“${inHand.entry.work.title}” is not on the shelf any more.` });
    }
  }

  /* Two with one link are told apart by which of them comes first, so one of them can be called something else when the
     list changes. Only the room knew: the next visit read what had been kept under the old names, and a piece that had
     been stood somewhere was back on its shelf, or the other one was standing in its place. It is written down before
     anything can be pressed, or it would go over whatever that had moved. */
  useLayoutEffect(() => {
    if (kept.renamed) keeps.renamed?.(venue, kept.renamed);
  }, [kept.renamed, keeps, venue]);

  /** how it is when nothing they moved is: as its owner has it, for a visitor, and otherwise as it comes */
  const bare = keeps.bare(venue);

  /** the room as it comes. it is built like this, and then told where everything is: see arrange in scene.ts */
  const came = useMemo(() => buildWorld(entries, place.shelves, place.furnished, place.standing, place.plan), [entries, place]);
  /**
   * And as it is, less the piece in their arms if that was standing or hanging
   * somewhere. One off a shelf leaves a gap there that is counted either way,
   * and the room does not have to be put together again for it.
   */
  const lifted = arms?.kind === "piece" && arms.index !== null && (arms.name in kept.now.pieces || came.loci.some((l) => l.entry === arms.index)) ? arms.index : null;
  const world = useMemo(
    () => (lifted === null && isAsItCame(kept.now) ? came : buildWorld(entries, place.shelves, place.furnished, place.standing, place.plan, kept.now, lifted)),
    [came, entries, place, kept.now, lifted],
  );
  /** and as it is about to be, if the list has moved on while their hands are full: a new piece may want a shelf there was none of */
  const soon = useMemo(() => {
    if (!arms || given === entries) return null;
    const at = arms.kind === "piece" ? indexNow(given, entries, arms.entry) : -1;
    const index = at < 0 ? null : at;
    return { index, world: buildWorld(given, place.shelves, place.furnished, place.standing, place.plan, renamed(kept.now, entries, given), index) };
  }, [arms, given, entries, place, kept.now]);
  /** what they can walk into: not the thing they are carrying */
  const ground = useMemo(() => {
    const thing = arms?.kind === "thing" ? world.things.find((t) => t.key === arms.key) : null;
    return thing ? { ...world, boxes: world.boxes.filter((box) => !thing.boxes.includes(box)) } : world;
  }, [world, arms]);
  /** the same three, for the frame loop and whatever answers a press: always the ones on the screen now */
  const now = useRef({ world, came, entries, given, soon, ground, whose: displayName, arrangement: kept.now });
  const armsRef = useRef(arms);
  const arrangingRef = useRef(arranging);
  /** the room as it came that the one on the screen was built from */
  const builtFrom = useRef<World | null>(null);
  const hands = useRef<Handling | null>(null);
  /** what letting go would do. the same thing, once as it is drawn and once as it was last said */
  const verdictRef = useRef<Verdict | null>(null);
  const [verdict, setVerdict] = useState<{ readonly ok: boolean; readonly says: string; readonly how: Pointing } | null>(null);
  /** whoever moves something is told that it is kept, and where, until it has been up for long enough to be read. the first time in each building, because a visitor comes to the last one they move something in */
  const ofKeeping = useRef({ where: "", words: "", read: false });
  /** a finger is on one of the buttons that turn it: the next notch */
  const turningRef = useRef(0);

  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const exitRef = useRef<HTMLButtonElement>(null);
  const curtainRef = useRef<HTMLDivElement>(null);
  const nubRef = useRef<HTMLElement>(null);
  const stageRef = useRef<Stage | null>(null);
  /** what is under a point on the screen, while there is a room to ask */
  const pickRef = useRef<((x: number, y: number) => Found | null) | null>(null);
  /** the control that was last pressed with a key, if it was a control */
  const pressedRef = useRef<HTMLElement | null>(null);
  /** when mouse look last let go of the pointer: the Esc that did it is not a request to leave */
  const releasedAt = useRef(0);
  /** the card that names what you are looking at, and what puts it beside that */
  const tagRef = useRef<HTMLDivElement>(null);
  const hangRef = useRef<(() => void) | null>(null);
  const footRef = useRef<HTMLDivElement>(null);
  /** something is up in front of your face, and the room is what is behind it */
  const closeUp = useRef(false);
  /** what the set in the room is showing, kept so a rebuilt room shows it too */
  const screenState = useRef<Screen>({ on: false });

  const [at, setAt] = useState<string | null>(null);
  const [aimLabel, setAimLabel] = useState<Aimed | null>(null);
  const opened = inHand && !inHand.going ? inHand.entry : null;
  /** the case it is out of, in the room as it is now */
  const heldFrom = useMemo(() => (inHand ? caseNow(world, came, entries.indexOf(inHand.entry), inHand.place) : null), [inHand, world, came, entries]);
  /** what is off its shelf, kept for a room that is built again meanwhile */
  const handRef = useRef({ from: heldFrom, going: !!inHand?.going });
  const [coarse, setCoarse] = useState(false);
  /** a phone on its side: there is no floor to put a name on, only the shelf's own */
  const [low, setLow] = useState(false);
  /** mouse look: the pointer captured, first-person style — only if asked for */
  const [captured, setCaptured] = useState(false);
  const [theatre, setTheatre] = useState(false);
  /** the capsule's card: what it is, and why it stays shut */
  const [capsule, setCapsule] = useState(false);
  /** adding something from a sign, and the shelf it starts on if the sign was on one */
  const [adding, setAdding] = useState<{ readonly to: Accepts | null; readonly from?: Partial<NewLink> } | null>(null);
  /** the room is drawn on the gpu; say which of the three states it is in */
  const [gl, setGl] = useState<"loading" | "ready" | "failed">("loading");
  /** goes up when a lost graphics card comes back, and the room is built again where you stood */
  const [attempt, setAttempt] = useState(0);
  const losses = useRef(0);
  /** the address of the last thing added in here. where that went is only to be seen in a room that is */
  const [put, setPut] = useState<string | null>(null);
  const added = put === null ? undefined : given.find((e) => e.work.url === put);
  const instead =
    gl !== "failed"
      ? null
      : !added
        ? "everything in it is on the list as well, and you can add a link there too."
        : isDraft(added)
          ? `“${added.work.title}” is kept on this device. it is at the end of the list.`
          : `“${added.work.title}” is on the list now.`;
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
  /** the last picture of the room, over it while it is built again with something else in it */
  const pictureRef = useRef<HTMLCanvasElement>(null);
  /** which room is up. the same one again is built behind its picture, and any other behind the curtain */
  const upRef = useRef<{ readonly place: typeof place; readonly attempt: number } | null>(null);
  /** the curtain stays down while the room builds, then lifts rather than vanishing */
  const [curtainUp, setCurtainUp] = useState(false);
  /** on the way from one building to another */
  const movingRef = useRef(false);
  useEffect(() => {
    if (gl === "loading") setCurtainUp(false);
    else movingRef.current = false;
    if (gl !== "failed") return;
    // the last picture of the room was in front of the words that say there will not be another
    delete pictureRef.current?.dataset.up;
  }, [gl]);

  const reduced = useRef(false);
  const paused = useRef(false);
  const touch = useRef(false);
  const live = useRef<Live>({
    ...world.start, vx: 0, vz: 0, bob: 0, sway: 0,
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

  /* ---------- in their arms ---------- */
  const focusRoom = useCallback(() => rootRef.current?.focus({ preventScroll: true }), []);

  /** Keep it like this, and say so. `here` if it can only be kept in this browser, whoever moved it: a draft is only there itself. */
  const keep = useCallback(
    (to: Arrangement, words: string, before: Arrangement | null = null, here = false) => {
      setKept({ venue, now: to, before });
      // how it was, by what each piece is called now: the list may have moved on while their hands were full
      if (!keeps.save(venue, to, renamed(kept.now, entries, given))) {
        setSaid({ words: `${words} this browser would not keep it, so it is like that until you leave.` });
        return;
      }
      const where = !own || here ? "here" : open ? venue : "canon";
      if (ofKeeping.current.where !== where) {
        const found = open ? ` anyone with the link finds ${place.name} like this${door === venue ? "" : ", and it is the door they come to first"}.` : "";
        ofKeeping.current = { where, words: where === "here" ? "it is kept in this browser. only you see it there." : `what you move is kept with your canon.${found}`, read: false };
      }
      // of a room that has been put back there is nothing to keep
      const keeping = !ofKeeping.current.read && !isNothing(difference(bare, to));
      setSaid({ words: keeping ? `${words} ${ofKeeping.current.words}` : words, keeping });
    },
    [keeps, kept.now, entries, given, bare, own, open, door, place.name, venue],
  );

  const pickUp = useCallback(
    (what: InArms) => {
      setInHand(null);
      setSaid(null);
      setArms(what);
      sound.current?.pick();
      // whatever was pressed to do it is about to go, and enter on the way out would be the way out
      focusRoom();
    },
    [focusRoom],
  );
  /** A piece, by which it is, and the case or frame it was taken from if that is known. */
  const pickUpPiece = useCallback(
    (index: number, from?: string) => {
      const { came, entries } = now.current;
      const entry = entries[index];
      if (!entry) return;
      const name = pieceNames(entries.map((e) => e.work.url))[index]!;
      const home = homeOf(came, index, from);
      // off a shelf only if that is where it was: one that is standing on the floor leaves a gap on its shelf, and has not just been taken off it
      const shelf = (home?.key === from && home?.shelf?.key) || null;
      pickUp({ kind: "piece", entry, name, index, from: home?.key ?? null, shelf, own: own || isDraft(entry) });
    },
    [own, pickUp],
  );

  /** Let go of it here, if it can be here. */
  const putDown = useCallback(
    (going: Verdict | null) => {
      const what = armsRef.current;
      if (!what || !going?.ok) return;
      const { world, came, entries, given, arrangement } = now.current;
      const { to } = going;
      /* The list may have moved on while their hands were full. The room was
         built from the old one, and what is kept goes by the new one. */
      const at = what.kind === "piece" ? indexNow(given, entries, what.entry) : -1;
      const list = what.kind === "piece" && at < 0 ? [...given, what.entry] : given;
      const piece = at < 0 ? list.length - 1 : at;
      const name = pieceNames(list.map((e) => e.work.url))[piece] ?? "";
      const stands = renamed(arrangement, entries, given);
      if (what.kind === "thing") {
        if (to.on !== "floor") return;
        hands.current?.leave();
        keep(standing(stands, what.key, to.stood), `${what.label} ${/ and /.test(what.label) ? "are" : "is"} down.`);
      } else if (to.on === "place") {
        // a new one is not in the room as it was built: it is left standing there for the last picture of it
        if (what.index === null) hands.current?.leave();
        // off the pile, it goes from its shelf as well, and from the frame over the fire
        const both = what.index !== null && isInTwo(came, what.index) && !world.arrangement.pieces[what.name];
        keep(placing(stands, name, to.place), `it is ${whereItIs(world, to.place)}${both ? ", and nowhere else: there is only one of it" : ""}.`, null, isDraft(what.entry));
      } else if (to.on === "shelf") {
        const { filing, shelf } = to;
        if (filing.does === "file") {
          const filed = onFile({
            entry: list[piece]!,
            says: filing.says,
            before: filing.before === null ? null : (entries[filing.before] ?? null),
            pile: !!shelf?.accepts.highlighted,
            overTheFire: came.loci.length,
          });
          if (!filed) {
            setSaid({ words: at < 0 ? `“${what.entry.work.title}” has not gone on the shelf.` : "this browser would not keep it there." });
            return;
          }
          hands.current?.leave();
        }
        const last = filing.does === "file" && filing.last ? ", at the end" : "";
        const words = shelf ? `it is on ${shelfWords(shelf.label)}${last}.` : "it is back where it was.";
        if (what.name in kept.now.pieces) keep(shelving(stands, name), words, null, isDraft(what.entry));
        else {
          setKept((was) => relisted(was, entries, given, keeps));
          setSaid({ words });
        }
      }
      setEntries(given);
      setArms(null);
      sound.current?.pick();
      focusRoom();
    },
    [focusRoom, keep, keeps, kept.now, onFile],
  );

  /** Not after all: back where it was, or on its shelf if it has never been anywhere. */
  const letGo = useCallback(() => {
    const what = armsRef.current;
    if (!what) return;
    setSaid({ words: isBack(what) });
    setArms(null);
    focusRoom();
  }, [focusRoom]);

  /* The room is one room, however many tabs it is open in. What was in their
     arms in this one is put back first: it may not be there to be moved. */
  useEffect(
    () =>
      keeps.onElsewhere(venue, (there) => {
        // most of what an owner hears is what they moved in here, on its way back
        if (isNothing(difference(now.current.arrangement, there))) return;
        letGo();
        setKept({ venue, now: there, before: null });
      }),
    [keeps, venue, letGo],
  );

  // whatever they do instead of answering, the answer is no
  useEffect(() => setAsking(false), [arms, arranging, venue]);

  // there is nowhere to put anything down in a room that cannot be drawn, and no shelf to be told it is back on
  useEffect(() => {
    if (gl !== "failed") return;
    setArms(null);
    setArranging(false);
  }, [gl]);

  /* What is in their arms can go while they are holding it: taken off in
     another tab, or never let on to the shelf at all. A new one is not on the
     list for a moment, so it has to have been there to have gone. */
  const listed = useRef(false);
  useEffect(() => {
    if (arms?.kind !== "piece") {
      listed.current = false;
      return;
    }
    const there = indexNow(given, entries, arms.entry) >= 0;
    if (listed.current && !there) {
      setArms(null);
      setSaid((was) => was ?? { words: `“${arms.entry.work.title}” is not on the shelf any more.` });
      focusRoom();
    }
    listed.current = there;
  }, [arms, entries, given, focusRoom]);

  /** Let go of it where they are pointing at this moment, and not where they were when it was last drawn. */
  const putDownThere = useCallback(() => {
    const at = live.current.pointer;
    const how = pointingWith(at, touch.current);
    const answer = hands.current?.follow(at?.x ?? 0, at?.y ?? 0, now.current, how, true) ?? null;
    verdictRef.current = answer;
    setVerdict(answer && { ok: answer.ok, says: answer.says, how });
    putDown(answer);
  }, [putDown]);

  const activate = useCallback(
    (hit: Found | null) => {
      if (armsRef.current) return putDownThere();
      if (!hit) return;
      if (hit.kind === "thing") return pickUp({ kind: "thing", key: hit.key, label: hit.label });
      if (arrangingRef.current) {
        if (hit.entry !== null) pickUpPiece(hit.entry, hit.key);
        return;
      }
      /* it used to close the room and say so on the page behind — thrown out
         of somebody's den for looking at the one thing in it that waits */
      if (hit.kind === "capsule") {
        setCapsule(true);
        sound.current?.pick();
        return;
      }
      if (hit.kind === "sign") {
        /* A shelf's own sign says which shelf. The noticeboard is for all of
           them, and used to have "changed me" picked before you had said so. */
        setAdding({ to: hit.accepts ?? null });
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
      const entry = hit.entry === null ? undefined : now.current.entries[hit.entry];
      if (entry) {
        setInHand({ entry, place: hit.shelf, going: false });
        sound.current?.pick();
      }
    },
    [channels.length, pickUp, pickUpPiece, putDownThere],
  );
  const putBack = useCallback(() => {
    setInHand((held) => (held ? { ...held, going: true } : null));
    // it had the keyboard, and the room has it now
    rootRef.current?.focus({ preventScroll: true });
  }, []);
  const onShelf = useCallback(() => setInHand((held) => (held?.going ? null : held)), []);
  // a room that is about to go was built from another list, and calls its cases something else
  const theStage = useCallback(() => (builtFrom.current === now.current.came ? stageRef.current : null), []);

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

  const facesRef = useRef<readonly (Face & { readonly label: string })[]>([]);
  useLayoutEffect(() => {
    facesRef.current = places.map(({ face, label }) => ({ ...face, label }));
  }, [places]);

  /** Walk over to a place and face it — from the list, or its number key. */
  const goTo = useCallback(
    (unit: Face) => {
      const L = live.current;
      const to = viewpointFor(unit, ground, window.innerWidth / Math.max(1, window.innerHeight));
      const from: Pose = { x: L.x, z: L.z, yaw: L.yaw, pitch: L.pitch };
      if (reduced.current) {
        Object.assign(L, { x: to.x, z: to.z, yaw: to.yaw, pitch: to.pitch, glide: null });
        return;
      }
      const way = routeTo(from, to, ground.boxes, ground.bounds);
      const distance = way.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - way[i]!.x, p.z - way[i]!.z), 0);
      const turn = Math.abs(turnTo(from.yaw, to.yaw));
      // a walk takes as long as the walk, a turn on the spot not much less
      const seconds = Math.min(2.8, Math.max(0.7, distance / 900 + turn / 260));
      L.keys.clear();
      L.look = { x: 0, y: 0 };
      L.glide = { from, to, way, t: 0, seconds };
    },
    [ground],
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
        stage = buildStage(canvas, came, place, entries, reduced.current, scans, bounce, software || touch.current);
      } catch {
        // the context was refused. the list is always there.
        setGl("failed");
        return () => scans.dispose();
      }
      stageRef.current = stage;
      builtFrom.current = came;
      // built as it came, and then put as it was left
      if (now.current.world !== came) stage.arrange(now.current.world);
      stage.setScreen(screenState.current);
      const carrying = (hands.current = createHandling(stage, reduced.current));
      // whatever the reticle was holding belonged to the room that just went
      L.aim = null;
      setAimLabel(null);

      /* A rebuild — a different building, a different region — happens around
         you. It used to walk you back to the door every time. */
      {
        const { boxes, bounds, start } = now.current.ground;
        // but another building is somewhere else, and you come into that by its door
        if (movingRef.current) Object.assign(L, { ...start, vx: 0, vz: 0, bob: 0, sway: 0, intro: 1 });
        [L.x, L.z] = standAt(L.x, L.z, boxes, bounds, start);
      }
      L.glide = null;
      stage.take(handRef.current.from ?? takenBy(armsRef.current), handRef.current.going);

      /* A driver reset, a laptop waking or a phone switching apps can take the
         gpu away mid-visit, and it is usually back a moment later. The curtain
         comes down until it is, and the room is built again around you. */
      let waiting = 0;
      const lost = (e: Event) => {
        e.preventDefault();
        cancelAnimationFrame(L.raf);
        away = true;
        if (++losses.current > LOSSES) return setGl("failed");
        // whatever it was doing was too much for it, and this is the most that it can be asked for
        stillsRef.current = false;
        setStills(false);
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
      const shaken = losses.current > 0;
      const pace = createPace({
        sharpest: sharpestNow(),
        software,
        quality: software || shaken ? 0 : touch.current ? 1 : 2,
        gently: shaken,
        // a phone has pixels enough already, and a battery
        spare: software || shaken || touch.current ? 1 : 1.5,
      });
      stage.setQuality(pace.picture.quality);
      // a new size empties the buffers: whatever was drawn last has to be drawn again
      let resized = false;
      const fit = () => {
        /* Asked every time: zooming the page, or taking the window to another
           monitor, changes how many pixels there are to a pixel. Read once, a
           page zoomed in was drawn small and stretched. */
        pace.setSharpest(sharpestNow());
        setLow(window.innerHeight <= 520);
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

      /* ---------- your eyes ----------
         On the room, or on what you are holding up in front of it. */
      let focus: Focus | null = null;
      /** how far they have come off the room, 0 to 1. a room built again behind what is in your hands is as you left it */
      let far = closeUp.current ? 1 : 0;
      // a page that comes back from behind another may have had its picture taken away
      const seenAgain = () => (resized ||= !document.hidden);
      document.addEventListener("visibilitychange", seenAgain);

      /** what is being pointed at, and the name board of the shelf it is on, in the room */
      const aimBox = new THREE.Box3();
      const signBox = new THREE.Box3();
      /**
       * The name of a thing goes under it, in the middle. If that is where the
       * shelf's own name is, it goes over it: one of the two was always being
       * read through the other. Never off the edge of the window, and never
       * under the boards.
       */
      const hang = (hangRef.current = () => {
        const tag = tagRef.current;
        if (!tag) return;
        const at = onScreen(aimBox, stage.camera);
        const [wide, high] = [window.innerWidth, window.innerHeight];
        const { offsetWidth: w, offsetHeight: h } = tag;
        // the lower board is two boards deep on a narrow window with something on
        const [roof, floor] = [BOARD + BESIDE, (footRef.current?.getBoundingClientRect().top ?? high) - BESIDE - h];
        const across = at ? (at.left + at.right) / 2 : wide / 2;
        const x = Math.max(BESIDE, Math.min(wide - BESIDE - w, across - w / 2));
        const under = at ? at.bottom + BESIDE : floor;
        const over = at ? at.top - BESIDE - h : floor;
        const taken = [onScreen(signBox, stage.camera), nubRef.current?.parentElement?.getBoundingClientRect()];
        const clear = (y: number) =>
          y >= roof && y <= floor &&
          !taken.some((r) => r && x < r.right && x + w > r.left && y < r.bottom + 4 && y + h > r.top - 4);
        const y = [under, over].find(clear) ?? [floor, roof].find(clear) ?? floor;
        const to = `${Math.round(x)}px ${Math.round(y)}px`;
        if (tag.style.translate !== to) tag.style.translate = to;
      });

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
      /** what was last said about letting go, and whether anything has been drawn yet */
      let ruled = "";
      let drawn = false;
      const pointerAt = new THREE.Vector2();
      /* what is under a point on the screen, asked once — for a click, which
         should take what the hand is on now, not what the last frame saw */
      pickRef.current = (x, y) => {
        if (arrangingRef.current) return movedBy(pointerAt.set(x, y));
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
            // whatever a wall is in front of, everything behind it is behind the wall as well
            if (first && first.distance < 1500 && (!best || first.distance < best.distance) && !behindWall(now.current.world, stage.camera.position, first.point)) best = first;
            if (best && probe === probes[0]) break;
          }
          return best;
        });
      /* What there is to pick up that way. A piece is as easy to hit as it is
         when nothing is being moved: from where you are put to look at the fire,
         the middle of the view is a finger's width under the picture over it,
         and there was no taking that down without a mouse. */
      const movedBy = (around: THREE.Vector2) => {
        const found = carrying.find(around.x, around.y, now.current.world);
        if (found) return found;
        const first = aimAt(around);
        const near = first && hitOf(first.object);
        return near && near.entry !== null ? near : null;
      };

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
          const { boxes, bounds } = now.current.ground;
          let [nx, nz] = collide(L.x + L.vx * dt, L.z + L.vz * dt, boxes, bounds);
          // wedged between two things that each push you into the other: stay where you were
          if (!clearAt(nx, nz, boxes, bounds)) [nx, nz] = [L.x, L.z];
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
        const close = closeUp.current;
        // in slices: half a second in one stride is long enough to land the far side of a lamp
        for (let left = dt; left > 0; left -= SLICE) step(Math.min(SLICE, left));

        // the reticle is a real ray now: no cones, no thresholds, no hysteresis.
        // every third frame, or every frame where a third one is a second away
        L.frame++;
        const carried = armsRef.current;
        if (carried) {
          /* Where it would go is where you are pointing now. A press asks again
             for itself; this is what you see before you press. */
          const at = L.pointer ?? { x: 0, y: 0 };
          const how = pointingWith(L.pointer, touch.current);
          const answer = carrying.follow(at.x, at.y, now.current, how);
          verdictRef.current = answer;
          carrying.ease(dt);
          // what to press is part of what is said: the mouse was told to press e for as long as the words were the same
          const words = answer ? `${how} ${answer.ok} ${answer.says}` : "";
          if (words !== ruled) {
            ruled = words;
            setVerdict(answer && { ok: answer.ok, says: answer.says, how });
          }
        } else if (ruled) {
          ruled = "";
          setVerdict(null);
        }
        /* what you are looking at beats what happens to be nearest: a small
           crate in the middle of the floor is closer to most of the room than
           the bookcase you are standing at reading. */
        const beside = () => {
          const over = carried ? verdictRef.current : null;
          const shelf = over?.ok && over.to.on === "shelf" ? (over.to.shelf ?? now.current.world.hearth) : null;
          // turned round, or across the room from everything, you are simply in the room
          // something can be standing anywhere, and most of that is nowhere on the list of places
          const seen = facesRef.current.find(({ label }) => label === L.aim?.shelf);
          setAt(shelf?.label ?? seen?.label ?? nearestUnit(facesRef.current, L, NEAR_SHELF)?.label ?? null);
        };
        if (close || carried) {
          // your eyes are not on the room, and nothing in it comes out to meet them
          if (L.aim) {
            L.aim = null;
            stage.highlight(null);
            setAimLabel(null);
            rootRef.current?.classList.remove(styles.over!);
          }
          // though you may be walking about with it
          if (carried && L.frame % 3 === 0) beside();
        } else if (L.frame % 3 === 0 || elapsed > 0.05) {
          // the camera is not in the scene graph, so nothing else refreshes it;
          // without this the ray is aimed a frame behind where you are looking
          stage.camera.updateMatrixWorld();
          // under the mouse if the mouse was used last, else the middle of the view
          const where = pointerAt.set(L.pointer?.x ?? 0, L.pointer?.y ?? 0);
          const sorting = arrangingRef.current;
          const first = sorting ? null : aimAt(where);
          const hit = sorting ? movedBy(where) : first ? hitOf(first.object) : null;
          // the target, and how you are pointing at it: the label names both
          const how = touch.current ? "tap" : L.pointer ? "click" : "key";
          const asking = `${how} ${sorting}`;
          if (hit?.key !== L.aim?.key || asking !== aimedWith) {
            aimedWith = asking;
            rootRef.current?.classList.toggle(styles.pointed!, how === "click");
            L.aim = hit ?? null;
            stage.highlight(hit && hit.kind === "sleeve" ? (first?.object ?? null) : null);
            aimBox.makeEmpty();
            signBox.makeEmpty();
            if (hit?.kind === "thing") aimBox.setFromObject(stage.movables.get(hit.key)!);
            else for (const target of hit ? stage.targets : []) {
              const other = hitOf(target);
              if (other?.key === hit!.key) aimBox.setFromObject(target);
              else if (other?.kind === "sign" && other.shelf === hit!.shelf) signBox.setFromObject(target);
            }
            // the cursor says it can be clicked; the label says what clicking does
            if (!document.pointerLockElement) {
              rootRef.current?.classList.toggle(styles.over!, !!hit && !!L.pointer);
            }
            if (!hit) setAimLabel(null);
            else
              setAimLabel({
                title: hit.label,
                how: how === "key" ? "e" : how,
                does: sorting
                  ? "pick it up"
                  : hit.kind === "capsule"
                    ? "read its label"
                    : hit.kind === "sign"
                      ? "add something here"
                      : hit.kind === "tv"
                        ? "sit down and watch"
                        : !hit.key.startsWith("locus-")
                          ? "take it off the shelf"
                          : now.current.world.loci.find((l) => `locus-${l.key}` === hit.key)?.mount === "wall"
                            ? "take it down"
                            : "pick it up",
                weight: hit.entry === null ? null : (entries[hit.entry]?.weight ?? null),
              });
          }
          beside();
        }

        if (L.aim) hang();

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
        const was = far;
        const to = close ? 1 : 0;
        if (reduced.current || software) far = to;
        else far = to > far ? Math.min(1, far + dt / REFOCUS) : Math.max(0, far - dt / REFOCUS);
        /* While something is in your hands the room behind it is a picture,
           and once it has gone soft it is not drawn again: nothing for a phone
           to get warm over. */
        if (far === 1 && was === 1 && !moved) {
          // the time since the last frame says nothing about what a frame costs
          tracing = true;
          L.raf = requestAnimationFrame(loop);
          return;
        }
        let developing = false;
        if (stillsRef.current && stillFor > STILL && far === 0 && !carried) {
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
        if (far > 0) (focus ??= new Focus()).draw(stage.renderer, far * far * (3 - 2 * far));
        // there is a room to look at again: the picture of it gives way
        if (!drawn) {
          drawn = true;
          delete pictureRef.current?.dataset.up;
        }
        L.raf = requestAnimationFrame(loop);
      };

      // the graphics went and came back with something in their arms: it still is
      if (armsRef.current) {
        step(0);
        carrying.hold(armsRef.current);
      }

      /* Compiling the shaders takes a graphics card a moment, and drawing with
         one that is not ready takes the whole page with it: the curtain stays
         down until they are, rather than sticking half way up. */
      void stage.warm().then(() => {
        if (gone.signal.aborted || away) return;
        L.last = performance.now();
        L.raf = requestAnimationFrame(loop);
        upRef.current = { place, attempt };
        setGl("ready");
      }, () => {
        if (!gone.signal.aborted && !away) setGl("failed");
      });

      return () => {
        cancelAnimationFrame(L.raf);
        /* The last picture of it, for if it is about to be built again. It has
           to be drawn now to be copied: what a canvas shows is gone from it by
           the time anybody asks. */
        const picture = pictureRef.current;
        if (picture && canvas.isConnected && !away && drawn) {
          [picture.width, picture.height] = [canvas.width, canvas.height];
          stage.render(0);
          if (far > 0) (focus ??= new Focus()).draw(stage.renderer, far * far * (3 - 2 * far));
          picture.getContext("2d")?.drawImage(canvas, 0, 0);
        }
        /* After that picture, and before the renderer that put them on the card.
           Taken off first, they were put back on to be drawn once more, and
           there was nobody left who knew how to take them off again. */
        scans.dispose();
        window.clearTimeout(waiting);
        window.removeEventListener("resize", fit);
        density?.removeEventListener("change", watchDensity);
        canvas.removeEventListener("webglcontextlost", lost);
        canvas.removeEventListener("webglcontextrestored", restored);
        document.removeEventListener("visibilitychange", seenAgain);
        pickRef.current = null;
        hangRef.current = null;
        focus?.dispose();
        darkroom?.dispose();
        setPrint(null);
        stage.dispose();
        /* A canvas that is going for good gives its graphics back now. three
           holds on to every renderer it ever made, so each visit used to keep
           one until the page was reloaded. */
        if (!canvas.isConnected) stage.renderer.forceContextLoss();
        stageRef.current = null;
        hands.current = null;
        builtFrom.current = null;
      };
    };

    /* The furniture is fetched and the room built behind the curtain. Two
       frames' grace lets "letting you in" actually reach the screen first,
       instead of a click that appears to do nothing. */
    if (upRef.current?.place === place && upRef.current.attempt === attempt) {
      if (pictureRef.current) pictureRef.current.dataset.up = "";
    } else {
      if (upRef.current && upRef.current.place !== place) movingRef.current = true;
      upRef.current = null;
      delete pictureRef.current?.dataset.up;
      setGl("loading");
    }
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
      unmount = mount(scans, bounce, graphics === "software");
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
      /* And so did the pad. A thumb that was on it as it went was never seen
         to lift, and you walked off by yourself into the next room. */
      L.stick = { x: 0, y: 0 };
      L.keys.clear();
      L.look = { x: 0, y: 0 };
    };
  }, [came, place, entries, attempt]);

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
    if (!covering) return;
    if (document.pointerLockElement) document.exitPointerLock();
    /* And you stop where you are. A key that was down as it opened went on
       walking you about behind it, and one let go of over a form was never
       seen to come up. */
    const L = live.current;
    L.keys.clear();
    L.look = { x: 0, y: 0 };
    L.stick = { x: 0, y: 0 };
    L.vx = L.vz = 0;
    L.glide = null;
  }, [covering]);

  /* Everything is where it has been put, in the same frame as it is on the
     page. The room on the screen may still be the one before a piece was added
     or filed: that one is about to go, and is left as it is. */
  useLayoutEffect(() => {
    const { world: was, ground: stood } = now.current;
    now.current = { world, came, entries, given, soon, ground, whose: displayName, arrangement: kept.now };
    if (builtFrom.current !== came) return;
    if (was !== world) {
      stageRef.current?.arrange(world);
      hands.current?.changed();
    }
    if (stood === ground) return;
    /* It may have been put down where you were standing, or across the way you
       were going. So may something you did not put anywhere: what you carry is
       not in your way, and you can be standing where it was when you let go. */
    const L = live.current;
    if (was === world && clearAt(L.x, L.z, ground.boxes, ground.bounds)) return;
    [L.x, L.z] = standAt(L.x, L.z, ground.boxes, ground.bounds, ground.start);
    L.glide = null;
  }, [world, came, entries, given, soon, ground, displayName, kept.now]);
  useLayoutEffect(() => {
    armsRef.current = arms;
    arrangingRef.current = arranging;
    const at = live.current.pointer;
    hands.current?.hold(arms, at);
    if (!arms) verdictRef.current = null;
  }, [arms, arranging]);
  // before the next frame is drawn: the case goes from its shelf in the one that it turns up in your hands
  useLayoutEffect(() => {
    handRef.current = { from: heldFrom, going: !!inHand?.going };
    closeUp.current = opened !== null || capsule;
    if (builtFrom.current === came) stageRef.current?.take(heldFrom ?? takenBy(arms), inHand?.going);
  }, [inHand, heldFrom, opened, capsule, arms, came]);
  /* Esc twice, quickly, is somebody getting rid of what is in front of them,
     and not somebody on their way out: whatever has just been put away, a
     moment has to pass before the next one is the door. */
  const putAwayAt = useRef(-Infinity);
  const busy = covering || !!arms || arranging;
  useEffect(() => {
    if (!busy) return;
    return () => void (putAwayAt.current = performance.now());
  }, [busy, covering, arms]);

  // and a new name is beside its thing before it is first seen
  useLayoutEffect(() => hangRef.current?.(), [aimLabel, low]);

  /* Which rings to draw is for whoever is going from one control to the next
     with tab. Walking is done with keys as well, and is not that. */
  useEffect(() => {
    const tabbing = (e: KeyboardEvent) => {
      if (e.key === "Tab") host.dataset.tabbing = "";
      // in a list of places the arrows go up and down the list
      else if (e.target instanceof HTMLSelectElement) return;
      else if (KEYMAP[e.key.toLowerCase()] || /^[1-9]$/.test(e.key)) delete host.dataset.tabbing;
    };
    const not = () => delete host.dataset.tabbing;
    const pressed = (e: MouseEvent) => {
      const control = e.target instanceof Element ? e.target.closest("button") : null;
      if (!control?.closest("[role=dialog]")) pressedRef.current = e.detail === 0 ? control : null;
    };
    document.addEventListener("keydown", tabbing, true);
    document.addEventListener("pointerdown", not, true);
    document.addEventListener("click", pressed, true);
    return () => {
      document.removeEventListener("click", pressed, true);
      document.removeEventListener("keydown", tabbing, true);
      document.removeEventListener("pointerdown", not, true);
    };
  }, [host]);

  /* The board has other buttons on it now, and the one that was pressed is
     gone. Whoever was on it is in the room, and not nowhere. */
  useEffect(() => {
    if (host.contains(document.activeElement)) return;
    // back to what they had pressed to get there, if it was with a key; otherwise enter would only press it again
    const from = pressedRef.current;
    if (!covering && from?.isConnected) from.focus({ preventScroll: true });
    if (!host.contains(document.activeElement)) focusRoom();
  }, [arranging, arms, covering, host, focusRoom]);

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
      /* A list of buildings or of places is worked with the arrows and with
         letters: down is the next one, and l is the library. */
      if (control instanceof HTMLSelectElement) {
        if (k === "escape") focusRoom();
        return;
      }
      // with a card in your hands, or the big screen up, you are not walking
      if ((opened !== null || theatre || capsule || adding) && (KEYMAP[k] || LOOKMAP[k] || /^[1-9]$/.test(k)))
        return;
      // with no room there is only the way out of it: t put the television up over the words that say so
      if (gl !== "ready" && !theatre && k !== "escape") return;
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
      // these two are held down to go on turning
      if (arms?.kind === "thing" && (k === "[" || k === "]")) {
        hands.current?.turn(k === "[" ? NOTCH : -NOTCH);
        e.preventDefault();
        return;
      }
      // held down, the rest of these would open and shut like a door in the wind
      if (e.repeat) return;
      if (k === "r") {
        e.preventDefault();
        if (theatre || capsule || adding || arms) return;
        // with a piece in your hands it is that one that is to go somewhere else
        if (inHand && !inHand.going) pickUpPiece(entries.indexOf(inHand.entry), heldFrom ?? undefined);
        else setArranging((on) => !on);
        return;
      }
      if (k === "e" || k === "enter") {
        // just after something was put back nothing has been looked at yet: a press looks for itself
        e.preventDefault();
        if (opened !== null || theatre || capsule || adding) return;
        const hit = L.aim ?? pickRef.current?.(L.pointer?.x ?? 0, L.pointer?.y ?? 0) ?? null;
        // pressed at the floor or the ceiling, it did nothing and said nothing, and might have been broken
        if (!hit && !arms && pickRef.current) setSaid({ words: arranging ? "there is nothing there to pick up." : "there is nothing there. look at something first." });
        else activate(hit);
        return;
      }
      if (k === "t") {
        e.preventDefault();
        if (channels.length === 0 || arms || arranging || opened !== null || capsule || adding) return;
        setTvOn(true);
        setTheatre((on) => !on);
        return;
      }
      // the same two that turn a chair: with no chair in their arms, somebody rearranging turned the set on
      const channel = k === "]" || k === "." ? 1 : k === "[" || k === "," ? -1 : 0;
      if (channel) {
        if (theatre || !busy) tune(channel);
        return;
      }
      if (k === "l" && !touch.current) {
        e.preventDefault();
        if (covering) return;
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
        else if (arms) letGo();
        else if (capsule) setCapsule(false);
        else if (theatre) setTheatre(false);
        else if (opened !== null) putBack();
        else if (document.pointerLockElement === rootRef.current) {
          releasedAt.current = performance.now();
          document.exitPointerLock();
        }
        else if (arranging) setArranging(false);
        // pressed twice while a piece is on its way back: that was about the piece, and not the way out
        else if (inHand || e.timeStamp - putAwayAt.current < SAME_ESC) return;
        // and nobody has changed their mind about the whole place while they are on their way to another room of it
        else if (!movingRef.current) onLeave();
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
  }, [
    activate, adding, arms, arranging, busy, capsule, channels.length, covering, entries, focusRoom, gl, goTo, heldFrom, inHand, letGo, onLeave, opened, pickUpPiece, places, putBack, theatre,
    toggleStills, tune,
  ]);

  /* A link pasted anywhere in the room is something to add, the same as on the
     page. Whatever was in their hands is put back first: they have only two. */
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      if (e.target instanceof Element && e.target.closest("input, textarea, [contenteditable]")) return;
      const text = e.clipboardData?.getData("text") ?? "";
      const url = addressIn(text);
      if (adding || !/https?:\/\//i.test(text) || !linkSchema.safeParse(url).success) return;
      letGo();
      if (opened !== null) putBack();
      setCapsule(false);
      setTheatre(false);
      setAdding({ to: null, from: { url } });
    };
    document.addEventListener("paste", paste);
    return () => document.removeEventListener("paste", paste);
  }, [adding, letGo, opened, putBack]);

  /* The same for whoever is listening. Pointed about with, a thing fits and
     does not fit several times a second: it is said once it has stopped. */
  const holding = arms ? (arms.kind === "piece" ? arms.entry.work.title : arms.label) : null;
  const fitting = verdict?.says;
  const [aloud, setAloud] = useState("");
  useEffect(() => {
    const words = holding ? (fitting ? `${holding}: ${fitting}.` : `you have ${holding}.`) : (said?.words ?? instead ?? "");
    if (!words) return;
    const settled = window.setTimeout(() => setAloud(words), holding && fitting ? 500 : 0);
    return () => window.clearTimeout(settled);
  }, [holding, fitting, said, instead]);

  const somethingMoved = movedHere(world, entries, kept.now, bare);

  /* Whose doing it is, once, when they come in: how an owner has it was not to be told from how it comes, nor what a
     visitor had moved themselves the last time from how its owner has it. */
  const greeted = useRef(new Set<VenueId>());
  useEffect(() => {
    if (own || gl !== "ready" || greeted.current.has(venue)) return;
    greeted.current.add(venue);
    const theirs = !isAsItCame(bare);
    const words = somethingMoved ? `some of it is where you moved it, and only you see that.${theirs ? ` the rest is how ${displayName} has it.` : ""}` : theirs ? `it is how ${displayName} has it.` : null;
    if (words) setSaid({ words });
  }, [own, gl, venue, bare, somethingMoved, displayName]);

  /* A room does not always have the space it had: something added since may
     have wanted a shelf where the sofa is. Then it is back where it came from,
     and that is said. A visitor's is kept like that, so that it does not go
     there again by itself the day there is space, and is only of what they
     moved themselves: they have nothing to do about something of the owner's
     that will not go. What an owner put somewhere is how it is for everybody,
     and is not undone by coming in, on a device with a draft on it that nobody
     else has. */
  const crowded = useRef<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (arms || gl !== "ready") return;
    const names = pieceNames(entries.map((e) => e.work.url));
    const lacking = (inside: World) => noRoomFor(theirsOf(kept.now, bare), inside, (name) => entries[names.indexOf(sameName(name))]?.work.title ?? name);
    const all = lacking(world);
    const back = all.filter((what) => !crowded.current.has(`${venue} ${what}`));
    crowded.current = new Set(all.map((what) => `${venue} ${what}`));
    if (!back.length) return;
    const several = back.length > 1 || /^[^“]* and | pieces$/.test(back[0]!);
    const onlyHere = own && entries.some(isDraft) && !lacking(buildWorld(entries.filter((e) => !isDraft(e)), place.shelves, place.furnished, place.standing, place.plan, kept.now)).length;
    const words = `${back.join(" and ")} ${several ? "are" : "is"} back where ${several ? "they" : "it"} came from. ${onlyHere ? `with what is only on this device there is no room there: everywhere else ${several ? "they are" : "it is"} where you put ${several ? "them" : "it"}.` : "there is no room there now."}`;
    setSaid((was) => ({ ...was, words: was ? `${was.words} ${words}` : words }));
    if (own) return;
    const left = backWhereItWas(kept.now, world.arrangement, bare);
    setKept((was) => ({ ...was, now: left }));
    keeps.save(venue, left, kept.now);
  }, [arms, gl, kept.now, world, bare, keeps, venue, entries, own, place]);

  /* It is said where they are. "it is on the good shelf" was the last anybody
     heard of a piece the server had refused, until they were out of the room. */
  const heard = useRef(news?.key);
  useEffect(() => {
    if (!news || news.key === heard.current) return;
    heard.current = news.key;
    setSaid({ words: news.words });
  }, [news]);

  // what has just happened is said for a moment, and not for the rest of the evening. nobody has read any of it through the curtain
  const lifting = gl === "ready" && !curtainUp;
  useEffect(() => {
    // and where what they move is kept waits for them, if they have gone to look at something else
    if (!said || lifting || (covering && said.keeping)) return;
    const quiet = window.setTimeout(() => {
      if (said.keeping) ofKeeping.current.read = true;
      setSaid(null);
    }, toRead(said.words));
    return () => window.clearTimeout(quiet);
  }, [said, lifting, covering]);
  // and if nothing came of what was left for the next room to have in it, it goes
  useEffect(() => {
    // nor does a button go on turning what is not there any more, with the finger that was on it
    window.clearTimeout(turningRef.current);
    const tidy = arms ? 0 : window.setTimeout(() => hands.current?.tidy(), 3000);
    return () => {
      window.clearTimeout(tidy);
      window.clearTimeout(turningRef.current);
    };
  }, [arms]);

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
      // a finger that looks round is not pointing at anything: what it carries goes with the middle of the view
      if (e.pointerType !== "mouse") L.pointer = null;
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
      // gone to press a button about what they are carrying: that stays where they had it
      if (armsRef.current) return;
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
      if (armsRef.current) {
        L.pointer = at;
        if (touch.current) hands.current?.exactly();
      }
      activate(armsRef.current ? null : pickRef.current?.(at.x, at.y) ?? (touch.current ? L.aim : null));
    };

    /* A wheel turns what they are carrying, a notch at a time. A trackpad says
       the same thing in crumbs, which are saved up until there is a notch of them. */
    let wound = 0;
    const wheel = (e: WheelEvent) => {
      if (armsRef.current?.kind !== "thing") return;
      e.preventDefault();
      wound += e.deltaY * (e.deltaMode ? 30 : 1);
      while (Math.abs(wound) >= 60) {
        hands.current?.turn(wound > 0 ? -NOTCH : NOTCH);
        wound = Math.abs(wound) >= 90 ? 0 : wound - Math.sign(wound) * 60;
      }
    };

    document.addEventListener("mousemove", lookLocked);
    document.addEventListener("pointerlockchange", onLock);
    root.addEventListener("wheel", wheel, { passive: false });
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
      root.removeEventListener("wheel", wheel);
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
      live.current.pointer = null;
      live.current.stick = { x: dx / 44, y: -dy / 44 };
  };
  // however the thumb goes — lifted, or taken by a swipe home or a call — you stop
  const thumbOff = () => {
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
    onPointerUp: thumbOff,
    onPointerCancel: thumbOff,
    onLostPointerCapture: thumbOff,
  };

  /* What is in their arms, what letting go would do, or why it cannot go there.
     Not on the piece's own paper: one that changed me would be saying no in red. */
  const carried = arms ? (
    <div className={`${styles.aimLabel} ${styles.carried} ${styles.plate}`} data-fits={verdict?.ok}>
      <b>{typeset(arms.kind === "piece" ? arms.entry.work.title : arms.label)}</b>
      <small>
        {verdict?.ok ? (
          <>
            <kbd>{verdict.how === "eyes" && !coarse ? "e" : verdict.how === "mouse" ? "click" : "tap"}</kbd> {verdict.says}
          </>
        ) : (
          `${verdict?.says ?? "hold on"}.`
        )}
      </small>
      {arms.kind === "piece" && !verdict?.ok ? <small>point at {arms.own ? "a" : "its own"} shelf, a table, the floor or a wall.</small> : null}
    </div>
  ) : null;
  const allBack = () =>
    keep(bare, `${isAsItCame(bare) ? "everything is back where it came from." : `it is how ${displayName} has it.`} “how you had it” undoes that, until you move something or leave.`, kept.now);
  const leaving = arms?.kind === "thing" ? "leave it where it was" : arms?.index === null ? "put it on its shelf" : "put it back";
  /** a notch when it is pressed, and then on and on while it is held */
  const turning = (by: number) => {
    const on = () => {
      hands.current?.turn(by);
      turningRef.current = window.setTimeout(on, 90);
    };
    return {
      onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        hands.current?.turn(by);
        turningRef.current = window.setTimeout(on, 380);
      },
      onLostPointerCapture: () => window.clearTimeout(turningRef.current),
      onClick: (e: React.MouseEvent) => void (e.detail === 0 && hands.current?.turn(by)),
    };
  };

  /** Chosen with a mouse, a list has done its job, and w is for walking again. With the keyboard they may be on their way to the next in it. */
  const chosen = () => {
    if (host.dataset.tabbing === undefined) focusRoom();
  };

  /** a card in your hands or the big screen up: what is behind is out of reach */
  const covered = covering;
  /** the way out is there from the start; the rest of what you steer with waits for a room to steer in */
  const inside = gl === "ready";
  const naming = `${styles.aimLabel} ${aimLabel?.weight ? paperOf(aimLabel.weight) : styles.plate}`;
  /** what names a thing, and says what pressing does. keyed, so that it is a new card for each new thing */
  const named =
    !aimLabel || covered || !inside || arms ? null : coarse ? (
      // on touch the card is the button: there is no key to press
      <button key={aimLabel.title} className={naming} onClick={() => activate(live.current.aim)}>
        <b>{typeset(aimLabel.title)}</b>
        <small>tap, {aimLabel.does}</small>
      </button>
    ) : (
      <div key={aimLabel.title} className={naming}>
        <b>{typeset(aimLabel.title)}</b>
        <small>
          <kbd>{aimLabel.how}</kbd> {aimLabel.does}
        </small>
      </div>
    );

  return (
    <>
      <div
        ref={rootRef}
        className={styles.room}
        data-venue={place.id}
        role="application"
        tabIndex={-1}
        aria-label={`${displayName}'s ${place.noun}`}
      >
        {/* a canvas whose graphics were lost may never draw again: each attempt has its own */}
        <canvas key={attempt} ref={canvasRef} className={styles.canvas} />
        {/* the last picture of it, over it while it is built again with one more thing in it */}
        <canvas ref={pictureRef} className={styles.picture} aria-hidden="true" />
        {gl === "failed" ? (
          <div className={styles.noGl}>
            <p>this browser would not draw the room.</p>
            <p className={styles.instead} dir="auto">{instead}</p>
            <button className={styles.act} onClick={() => onBrowseList(added)}>
              {added ? "see it on the list" : "read it as a list instead"}
            </button>
          </div>
        ) : null}
        {curtainUp || gl === "failed" ? null : (
          /* the door you picked, in the dark: its light comes up as the
             furniture is carried in, and then you go through it */
          <div
            ref={curtainRef}
            className={`${styles.curtain} ${gl === "ready" ? styles.curtainLift : ""}`}
            role={gl === "loading" ? "status" : undefined}
            aria-hidden={gl === "ready" ? true : undefined}
            onAnimationEnd={(e) => {
              if (e.target === e.currentTarget && gl === "ready") setCurtainUp(true);
            }}
          >
            <Door venue={place.id} className={styles.curtainDoor} />
            <span className={styles.curtainWords}>
              <span className={styles.curtainName}>{typeset(`${displayName}'s ${place.noun}`)}</span>
              <span className={styles.curtainNote}>
                {coarse
                  ? "the pad walks you about. drag the room to look round it, and tap what you want."
                  : "w a s d to walk, drag to look round, click what you want."}
              </span>
            </span>
          </div>
        )}
      </div>

      {inside ? (
        <>
          <div className={styles.vign} />
          {/* a thing in your arms is its own mark: it is where it is going */}
          {covered || arms?.kind === "thing" ? null : <div className={`${styles.retic} ${aimLabel ? styles.reticHot : ""}`} />}
        </>
      ) : null}
      {/* the darkroom: how far the print has come */}
      {print && !covered ? (
        <div className={styles.print} aria-hidden="true">
          {print.state === "developed" ? "ray traced" : "developing"}, {print.samples}{" "}
          {print.samples === 1 ? "pass" : "passes"}
          <span
            className={`${styles.printBar} ${print.state === "developed" ? styles.printDone : ""}`}
            style={{ transform: `scaleX(${Math.min(print.samples, FULL_EXPOSURE) / FULL_EXPOSURE})` }}
          />
        </div>
      ) : null}

      {/* what has just happened, over the room for a moment */}
      {said && !covered ? <p className={styles.said}>{said.words}</p> : null}
      <p className="sr-only" aria-live="polite">
        {aloud}
      </p>

      {/* what you are looking at, named beside it */}
      {named && (!coarse || low) ? (
        <div ref={tagRef} className={styles.tag}>
          {named}
        </div>
      ) : null}

      {/* the two boards a page hangs between, and here a room does */}
      <div className={`${styles.board} ${styles.hudTop}`} inert={covered ? true : undefined}>
        <button ref={exitRef} className={styles.exit} onClick={onLeave}>
          <span>
            <span className={styles.whole}>let yourself </span>out
          </span>
          <kbd>esc</kbd>
        </button>
        {/* the shelves, and the way to each: click one, or press its number */}
        <nav className={`${styles.places} ${inside ? "" : styles.waiting}`} aria-label="places in the room">
          {places.map((place, i) => (
            <button
              key={place.key}
              aria-current={at === place.label ? "location" : undefined}
              onClick={() => goTo(place.face)}
              title={`walk over to ${place.label} (${i + 1})`}
            >
              {i < 9 ? <kbd aria-hidden="true">{i + 1}</kbd> : null}
              {place.label}
            </button>
          ))}
        </nav>
        {/* the same, where there is not the width to lay them out */}
        <select
          className={`${styles.walkTo} ${inside ? "" : styles.waiting}`}
          aria-label="walk to"
          value={places.some((p) => p.label === at) ? (at ?? "") : ""}
          onChange={(e) => {
            const to = places.find((p) => p.label === e.target.value);
            if (to) goTo(to.face);
            chosen();
          }}
        >
          <option value="" disabled>
            walk to
          </option>
          {places.map((p) => (
            <option key={p.key} value={p.label}>
              {p.label}
            </option>
          ))}
        </select>
        <select
          value={place.id}
          onChange={(e) => {
            onVenue(e.target.value as VenueId);
            chosen();
          }}
          aria-label="where you keep it"
        >
          {VENUES.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </select>
      </div>

      <div className={`${styles.foot} ${inside ? "" : styles.waiting}`} inert={covered ? true : undefined}>
        <div className={`${styles.reach} ${coarse ? styles.thumbs : ""}`}>
          {/* gone while your hands are full: it lay under what you had in them */}
          {coarse && inside && !covered ? (
            <div className={styles.stick} {...stickHandlers}>
              <i ref={nubRef} />
            </div>
          ) : null}
          {/* under the other thumb, where there is the height for it */}
          {carried ?? (coarse && !low ? named : null)}
        </div>

        <div ref={footRef} className={`${styles.board} ${styles.hudBot}`}>
          {/* on a touch screen the stick walks you */}
          {coarse ? null : (
            <div className={styles.pad} role="group" aria-label="walk">
              <button aria-label="step left" title="step left (a)" {...hold("a")}><Arrow way="left" /></button>
              <button aria-label="step back" title="step back (s)" {...hold("s")}><Arrow way="down" /></button>
              <button aria-label="step forward" title="step forward (w)" {...hold("w")}><Arrow way="up" /></button>
              <button aria-label="step right" title="step right (d)" {...hold("d")}><Arrow way="right" /></button>
            </div>
          )}
          {/* what there is to do about what is in your arms, and nothing else while it is */}
          {arms ? (
            <div className={`${styles.group} ${styles.doing}`} role="group" aria-label="what is in your arms">
              {arms.kind === "thing" ? (
                <>
                  <button aria-label="turn it to the left" title="turn it to the left ([)" {...turning(NOTCH)}>
                    <Turn way="left" />
                    {coarse ? null : <kbd aria-hidden="true">[</kbd>}
                  </button>
                  <button aria-label="turn it to the right" title="turn it to the right (])" {...turning(-NOTCH)}>
                    <Turn way="right" />
                    {coarse ? null : <kbd aria-hidden="true">]</kbd>}
                  </button>
                </>
              ) : null}
              <button onClick={letGo}>
                <span className={styles.whole}>{leaving}</span>
                <span className={styles.brief} aria-hidden="true">{arms.kind === "piece" && arms.index === null ? "shelve it" : "leave it"}</span>
                {coarse ? null : <kbd>esc</kbd>}
              </button>
              <button className={styles.down} onClick={putDownThere} aria-disabled={verdict?.ok ? undefined : true}>
                put it down
                {coarse ? null : <kbd>e</kbd>}
              </button>
            </div>
          ) : arranging ? (
            <div className={`${styles.group} ${styles.doing}`} role="group" aria-label="rearranging the room">
              <span className={`${styles.asks} ${asking ? styles.question : ""}`} role="status">
                {asking ? (
                  open ? "put it back for everybody?" : "put it all back?"
                ) : (
                  <>
                    <span className={styles.whole}>pick something up.</span>
                    <span className={styles.brief} aria-hidden="true">pick one up.</span>
                  </>
                )}
              </span>
              {asking ? (
                <button
                  onClick={() => {
                    setAsking(false);
                    allBack();
                    focusRoom();
                  }}
                >
                  <span>
                    yes<span className={styles.whole}>{open ? ", for everybody" : ", all of it"}</span>
                  </span>
                </button>
              ) : null}
              {/* one press of this did it for everybody who comes in, a thumb's width from "done". so an owner is asked, and
                  this is the same button saying no, and no narrower: pressed twice, or by somebody after the other one, it has done nothing */}
              {asking ? (
                <button onClick={() => setAsking(false)}>leave it as it is</button>
              ) : kept.before ? (
                <button onClick={() => keep(kept.before!, "it is how you had it.")}>how you had it</button>
              ) : (
                <button onClick={() => (own ? setAsking(true) : allBack())} disabled={!somethingMoved}>
                  put it all back
                </button>
              )}
              <button className={styles.down} onClick={() => setArranging(false)}>
                done
                {coarse ? null : <kbd>esc</kbd>}
              </button>
            </div>
          ) : (
            <>
              <div className={styles.group} role="group" aria-label="the television">
                <button
                  onClick={() => {
                    setTvOn(true);
                    setTheatre(true);
                  }}
                  disabled={channels.length === 0}
                  title={channels.length ? "watch full size (t)" : "nothing on this canon plays on a screen"}
                >
                  <span>
                    <span className={styles.whole}>sit down and </span>watch
                  </span>
                </button>
                <button
                  onClick={() => setTvOn((on) => !on)}
                  disabled={channels.length === 0}
                  title={channels.length ? "the set in the room" : "nothing on this canon plays on a screen"}
                >
                  <span className={styles.whole}>turn the set {tvOn ? "off" : "on"}</span>
                  <span className={styles.brief} aria-hidden="true">
                    set: {tvOn ? "on" : "off"}
                  </span>
                </button>
              </div>
              {/* what is on, when something is; otherwise where you are, which the top board shows */}
              <div className={playing ? styles.tuner : "sr-only"} role="group" aria-label="the channel">
                {playing ? (
                  <button onClick={() => tune(-1)} aria-label="previous channel" title="previous channel ([)">
                    <Arrow way="left" />
                  </button>
                ) : null}
                <span className={styles.now}>
                  {playing ? `${channelLabel(channel)} ${playing.title}` : (at ?? `${displayName}'s ${place.noun}`)}
                </span>
                {playing ? (
                  <>
                    <button onClick={() => tune(1)} aria-label="next channel" title="next channel (])">
                      <Arrow way="right" />
                    </button>
                    <button onClick={() => setMuted((m) => !m)} title="mute (m)">
                      {muted ? "unmute" : "mute"}
                    </button>
                  </>
                ) : null}
              </div>
              <div className={`${styles.group} ${styles.switches}`} role="group" aria-label="how the room behaves">
                <button onClick={() => setArranging(true)} title="pick things up and put them somewhere else (r)">
                  rearrange
                </button>
                {coarse ? null : (
                  <button
                    onClick={() =>
                      captured ? document.exitPointerLock() : rootRef.current?.requestPointerLock?.()
                    }
                    title="mouse look: the pointer turns your head until you press esc (l)"
                    aria-pressed={captured}
                  >
                    <Switch on={captured}>mouse look:</Switch>
                  </button>
                )}
                {/* a phone would spend its battery on it: the tracer is for machines on a desk */}
                {coarse ? null : (
                  <button
                    onClick={toggleStills}
                    title="stand still for a moment and the room is path traced: real light, bounced round the room (p)"
                    aria-pressed={stills}
                  >
                    <Switch on={stills}>ray tracing:</Switch>
                  </button>
                )}
                <button onClick={toggleSound} title="room sound: footsteps, not a soundtrack" aria-pressed={audible}>
                  <Switch on={audible}>sound:</Switch>
                </button>
                <button onClick={() => onBrowseList()}>
                  <span>
                    <span className={styles.whole}>read it as a </span>list
                  </span>
                </button>
              </div>
            </>
          )}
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
          {...(adding.to ? { accepts: adding.to } : {})}
          shelfNames={place.shelves}
          from={adding.from}
          onSave={(link, another) => {
            const entry = onAdd(link);
            if (!entry) return false;
            /* Something added is a new piece, and nobody has said yet where it goes.
               One with the same address may have been taken off the shelf since it
               was stood somewhere, and its place is still being kept for it. */
            const name = pieceNames([...given.map((e) => e.work.url), entry.work.url]).pop()!;
            if (name in kept.now.pieces) {
              const without = shelving(kept.now, name);
              setKept({ ...kept, now: without });
              keeps.save(venue, without, kept.now);
            }
            setPut(entry.work.url);
            // one of several goes on its shelf. the last of them, or the only one, is in their arms
            if (another) return true;
            // in a room that cannot be drawn nobody can see what is in their arms
            if (gl !== "failed") pickUp({ kind: "piece", entry, name, index: null, from: null, shelf: null, own: true });
            return true;
          }}
          onClose={() => {
            setAdding(null);
            focusRoom();
          }}
        />
      ) : null}

      {capsule ? (
        <div className={styles.inspect} role="dialog" aria-modal="true" aria-label="the capsule">
          {/* brown paper and string, and a label on it */}
          <div className={styles.parcel}>
            <div className={styles.parcelLabel}>
              <h2>kept for the ones who come after</h2>
              <p>
                a shelf {displayName} can seal and address to named people, to be opened on a date: a birthday, a
                year from now, after they are gone. until then nobody sees what is inside, not even a blurred cover.
              </p>
              <p>nobody can seal one yet. this one is empty, and stays shut.</p>
            </div>
          </div>
          <button className={styles.act} onClick={() => setCapsule(false)} autoFocus>
            leave it sealed
          </button>
        </div>
      ) : null}

      {inHand ? (
        <Held
          key={inHand.entry.work.id}
          entry={inHand.entry}
          from={heldFrom ?? ""}
          region={region}
          stage={theStage}
          going={inHand.going}
          onMove={() => pickUpPiece(entries.indexOf(inHand.entry), heldFrom ?? undefined)}
          onPutBack={putBack}
          onBack={onShelf}
        />
      ) : null}
    </>
  );
}
