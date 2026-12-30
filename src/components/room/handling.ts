import * as THREE from "three";
import type { Place, Stood } from "@/lib/arrange";
import type { Entry } from "@/lib/schema";
import { filing, halfWay, homeOf, inRoom, onYou, shelfWords, slotAt, slotNamed, withinWalls, type Filing } from "./arranging";
import type { Piece } from "./placed";
import { hitOf, type Hit, type Stage } from "./scene";
import { fits, G, into, isTakenUp, outOf, placeAt, sidle, type Unit, type World } from "./world";

/**
 * What is in somebody's arms, and where it would go if they let go of it now.
 *
 * There is one of these for a room that is up. It is told what has been picked
 * up, and then on every frame it matters where they are pointing. It turns
 * that into a place, asks world.ts whether it can be there, shows it there,
 * and says so in words. Whatever happens after they let go is up to Room.tsx.
 */
export type InArms =
  | { readonly kind: "thing"; readonly key: string; readonly label: string }
  | {
      readonly kind: "piece";
      readonly entry: Entry;
      /** what it goes by in an arrangement: see pieceNames */
      readonly name: string;
      /** which of the pieces in the room it is, or null if it has only just been added */
      readonly index: number | null;
      /** the case or the frame that is kept for it, by its key: there is a gap there while it is in your hands */
      readonly from: string | null;
      /** the shelf it was taken off, by its key, if it was on one and not standing about somewhere */
      readonly shelf: string | null;
      /** its shelf is theirs to choose */
      readonly own: boolean;
    };

/** What letting go would do, and how to say so. */
export type Verdict =
  | { readonly ok: true; readonly says: string; readonly to: Going }
  | { readonly ok: false; readonly says: string };
export type Going =
  | { readonly on: "floor"; readonly stood: Stood }
  | { readonly on: "place"; readonly place: Place }
  | { readonly on: "shelf"; readonly shelf: Unit | null; readonly filing: Exclude<Filing, { does: "refuse" }> };

/** Something in the room that could be picked up. */
export type Found = Hit | { readonly kind: "thing"; readonly key: string; readonly label: string; readonly entry: null; readonly shelf: null };

/** What the room is, as whoever is pointing at it needs it. */
export type Around = {
  /** as it is, less the piece in their hands */
  readonly world: World;
  /** as it came */
  readonly came: World;
  readonly entries: readonly Entry[];
  /**
   * The room there is going to be the moment they let go, if it is not this
   * one, and which piece this is in it. Something added is on no shelf in the
   * room they are standing in, and may be about to make one.
   */
  readonly soon: { readonly world: World; readonly index: number | null } | null;
  /** whose it is: "tumelo" */
  readonly whose: string;
};

/** The furthest off you can hold a thing you are carrying, and the nearest it comes to you past the edge of itself, in the room's measure. */
const FURTHEST = 1150;
const CLOSE = 125;
/** How far in front of you a piece is held while it has nowhere to go. */
const HELD = 330;
/** One press of a turn, in degrees. */
export const TURN = 15;

const tenth = (n: number) => Math.round(n * 10) / 10;
const rad = THREE.MathUtils.degToRad;
const UP = new THREE.Vector3(0, 1, 0);

export type Handling = ReturnType<typeof createHandling>;

export function createHandling(stage: Stage, still: boolean) {
  let held: InArms | null = null;
  /** a piece has two shapes, on a stand and in a frame, and each is made the first time it is wanted */
  let shapes: Partial<Record<Piece["mount"], Piece>> = {};
  let shown: THREE.Object3D | null = null;
  /** where a thing was when it was picked up, for if it is left there after all */
  let was: { readonly position: THREE.Vector3; readonly turn: number } | null = null;
  /** the way it has been turned */
  let rot = 0;
  /** turned by hand beside a wall: it stops being turned back until it has been away from it */
  let loose = false;
  /**
   * From where they are pointing to where the thing touches the floor, on the
   * glass. Somebody takes hold of a clock by its middle: with no more than
   * where they point, its foot jumped to the far wall as they did.
   */
  const grip = new THREE.Vector2();
  /** and what is left of that, for a hand on a mouse: the further it has moved, the more exactly it means where it points */
  const last = new THREE.Vector2(NaN, NaN);
  /** what a ray can land on. worked out when it is wanted, and again when the room has changed */
  let solid: THREE.Object3D[] | null = null;
  let verdict: Verdict | null = null;
  /** put down, and waiting for a room that has it in */
  let left: Piece | null = null;
  /**
   * What the last answer was an answer to, and what it cost. Finding what is
   * under a point goes through every triangle that way: standing still is
   * asking the same thing again, and on the move it gets a fifth of the time
   * there is and no more.
   */
  const asked = { x: NaN, y: NaN, from: new THREE.Matrix4(), around: null as Around | null, when: 0, took: 0 };
  /** a finger or a mouse was pointing when this was last asked, and not the middle of the view */
  let pointed = false;

  const raycaster = new THREE.Raycaster();
  const at = new THREE.Vector2();
  const normal = new THREE.Vector3();
  const goal = { position: new THREE.Vector3(), turn: new THREE.Quaternion() };

  /** Everything in the room that is there to be touched: not the dust, not the light in the air, and not what is in your arms. */
  const surfaces = () => {
    if (solid) return solid;
    const found: THREE.Object3D[] = [];
    const look = (object: THREE.Object3D) => {
      if (!object.visible || object === stage.air || object === shown || Object.values(shapes).some((shape) => shape.object === object)) return;
      const mesh = object as THREE.Mesh;
      const material = mesh.isMesh ? ([mesh.material].flat()[0] as THREE.Material) : null;
      // a shadow painted on, a pane, a beam: you point through those
      if (material && !(material.transparent && !material.depthWrite)) found.push(object);
      for (const child of object.children) look(child);
    };
    look(stage.scene);
    return (solid = found);
  };

  /** the first thing there is that way, and the way it faces there */
  const touch = (x: number, y: number) => {
    raycaster.setFromCamera(at.set(x, y), stage.camera);
    const first = raycaster.intersectObjects(surfaces(), false)[0];
    if (!first?.face) return null;
    normal.copy(first.face.normal).applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(first.object.matrixWorld)).normalize();
    // a sheet has a back, and whichever side you can see is its front
    if (normal.dot(raycaster.ray.direction) > 0) normal.negate();
    return { point: first.point, object: first.object };
  };

  /** the piece on a stand, or in a frame */
  const shape = (mount: Piece["mount"]): Piece | null => {
    if (held?.kind !== "piece") return null;
    const made = (shapes[mount] ??= stage.bring(held.entry, mount));
    if (shown !== made.object) {
      const before = shown;
      if (before) {
        before.visible = false;
        made.object.position.copy(before.position);
        made.object.quaternion.copy(before.quaternion);
      }
      made.object.visible = true;
      shown = made.object;
      stage.carry(shown);
    }
    return made;
  };
  /** with what holds it up, or without: on a shelf it is only the case */
  const bare = (piece: Piece, alone: boolean) => {
    for (const part of piece.object.children) if (part !== piece.print) part.visible = !alone;
    piece.object.scale.setScalar(1);
  };

  const carryThing = (thing: Extract<InArms, { kind: "thing" }>, x: number, y: number, { world, soon }: Around): Verdict => {
    const known = world.movable.find((m) => m.key === thing.key);
    if (!known || !shown) return { ok: false, says: "that does not move" };
    const eye = stage.camera.position;
    raycaster.setFromCamera(at.set(x + grip.x, y + grip.y), stage.camera);
    const { direction } = raycaster.ray;
    const flat = Math.hypot(direction.x, direction.z) || 1;
    // over the horizon there is no floor to point at: as far off as an arm and a shout
    const reaches = direction.y < -0.02 ? ((eye.y + G.floorY) / -direction.y) * flat : FURTHEST;
    const [ux, uz] = [direction.x / flat, direction.z / flat];
    const out = Math.min(FURTHEST, Math.max(halfWay(known, rot, ux, uz) + (known.flat ? 0 : CLOSE), reaches));
    const wanted: Stood = { x: eye.x + ux * out, z: eye.z + uz * out, rot };
    const against = sidle(world, thing.key, wanted);
    const beside = against.rot !== wanted.rot;
    if (!beside) loose = false;
    const to = loose ? withinWalls(known, wanted) : against;
    const stood: Stood = { x: tenth(to.x), z: tenth(to.z), rot: ((to.rot % 360) + 360) % 360 };
    goal.position.set(stood.x, shown.position.y, stood.z);
    goal.turn.setFromAxisAngle(UP, rad(stood.rot));
    if (onYou(known, stood, eye)) return { ok: false, says: "you are standing there" };
    const here = fits(world, thing.key, stood, eye);
    const answer = here.ok && soon ? fits(soon.world, thing.key, stood, eye) : here;
    if (!answer.ok) return { ok: false, says: answer.why };
    return { ok: true, says: beside && !loose ? "put it down against the wall" : "put it down here", to: { on: "floor", stood } };
  };

  /** in your hands, where you can see it, with nowhere to go */
  const inHand = (far: number, world?: World) => {
    const piece = shape(shown === shapes.wall?.object && shapes.wall ? "wall" : "stand")!;
    bare(piece, false);
    const { origin, direction } = raycaster.ray;
    goal.position.copy(origin).addScaledVector(direction, Math.min(HELD, Math.max(120, far - 40)));
    /* With its top edge under where you are pointing: held up any higher it is
       in front of the very thing you are looking for a place on. */
    const top = piece.print.position.y + piece.size.height / 2;
    const foot = piece.mount === "stand" ? 0 : top;
    // and over whatever you are standing at, not through it
    const half = piece.size.width / 2;
    let under = 0;
    for (const thing of world?.things ?? []) {
      if (thing.flat || thing.from) continue;
      const at = into(thing, goal.position.x, goal.position.z);
      // the top of a table, and not of the lamp on it. what is taller than you are is not to be held over
      const high = thing.top?.high ?? thing.height;
      if (high < 230 && Math.abs(at.x) < thing.width / 2 + half && Math.abs(at.z) < thing.depth / 2 + half) under = Math.max(under, high + 6);
    }
    goal.position.y = Math.max(foot + under - G.floorY, goal.position.y - top - 10);
    goal.turn.setFromAxisAngle(UP, Math.atan2(-direction.x, -direction.z));
  };

  /** only the case, held where it is about to be pushed in, and as `wide` as the ones it is going in with */
  const overShelf = (x: number, y: number, z: number, turn: THREE.Quaternion, wide?: number) => {
    const piece = shape("stand")!;
    bare(piece, true);
    if (wide) piece.object.scale.setScalar(wide / piece.size.width);
    // the case leans on its stand, and here it is upright: turned about its own middle, and not about the foot of the stand
    goal.turn.copy(turn).multiply(piece.print.quaternion.clone().invert());
    goal.position.set(x, y, z).sub(piece.print.position.clone().multiply(piece.object.scale).applyQuaternion(goal.turn));
  };

  const facingYou = (x: number, z: number) => {
    const eye = stage.camera.position;
    return new THREE.Quaternion().setFromAxisAngle(UP, Math.atan2(eye.x - x, eye.z - z));
  };

  const carryPiece = (piece: Extract<InArms, { kind: "piece" }>, x: number, y: number, { world, came, entries, soon, whose }: Around): Verdict => {
    const eye = stage.camera.position;
    const met = touch(x, y);
    if (!met) {
      inHand(Infinity, world);
      return { ok: false, says: "there is nothing there to put it on" };
    }
    const { point } = met;
    const far = point.distanceTo(eye);

    /* Its own frame over the fire, which is hanging there empty: it goes back
       in that, and not in a new one on top of it. Unless there is something
       else over the fire by now, and its frame has been taken down. */
    const home = piece.index === null ? null : homeOf(came, piece.index, piece.from ?? undefined);
    if (home?.locus && !isTakenUp(world, home.locus)) {
      const { locus } = home;
      const from = Math.hypot(point.x - locus.x, point.z - locus.z);
      if (Math.abs(-point.y - locus.y) < locus.height / 2 + 14 && from < locus.width / 2 + 14) {
        const turn = new THREE.Quaternion().setFromAxisAngle(UP, rad(locus.rot));
        const out = new THREE.Vector3(0, 0, 34).applyQuaternion(turn);
        overShelf(locus.x + out.x, -locus.y, locus.z + out.z, turn);
        return { ok: true, says: `put it back ${locus.mount === "wall" ? "over the fire" : "on the mantel"}`, to: { on: "shelf", shelf: null, filing: { does: "back" } } };
      }
    }

    const sign = hitOf(met.object);
    const slot = (sign?.kind === "sign" && sign.shelf ? slotNamed(world, came, sign.shelf, piece.index) : null) ?? slotAt(world, came, point);
    if (slot) {
      const { unit } = slot;
      const what = filing(slot, came, entries, { ...piece, from: piece.shelf });
      if (what.does === "refuse") {
        inHand(far, world);
        return { ok: false, says: `only ${whose} can put it there` };
      }
      hover(unit, came, what, piece.index);
      const words = shelfWords(unit.label);
      return { ok: true, says: what.does === "back" ? `put it back on ${words}` : what.last ? `put it at the end of ${words}` : `put it on ${words}`, to: { on: "shelf", shelf: unit, filing: what } };
    }

    const put = placeAt(world, point, normal, eye, piece.index ?? undefined);
    const then = put.ok && soon ? placeAt(soon.world, point, normal, eye, soon.index ?? undefined) : put;
    if (!put.ok || !then.ok) {
      inHand(far, world);
      return { ok: false, says: put.ok ? (then as { why: string }).why : put.why };
    }
    const { place } = put;
    const stood = inRoom(world, place)!;
    const made = shape(place.mount)!;
    bare(made, false);
    goal.position.set(stood.x, -place.y, stood.z);
    goal.turn.setFromAxisAngle(UP, rad(stood.rot));
    const on = place.on === undefined ? null : world.things.find((t) => t.key === place.on);
    const says = place.mount === "wall" ? "hang it here" : on ? `stand it on ${on.key === "fireplace" ? "the mantel" : on.label}` : "stand it here";
    return { ok: true, says, to: { on: "place", place } };
  };

  /** Over the shelf it would go on, at the place it would go in. */
  const hover = (unit: Unit, came: World, what: Extract<Filing, { does: "back" | "file" }>, index: number | null) => {
    const { sleeves, slot, width, height } = came.units.find((u) => u.key === unit.key)!;
    const shelf = { x: unit.fx, z: unit.fz, rot: unit.rot };
    if (unit.furniture === "table") {
      const top = outOf(shelf, 0, 0);
      overShelf(top.x, -unit.fy + 24 * sleeves.length + 92, top.z, facingYou(top.x, top.z));
      return;
    }
    const middle = (i: number) => {
      const s = sleeves[i]!;
      return { x: s.left + slot.w / 2 - width / 2, y: s.top + slot.h / 2 - height / 2 };
    };
    let along: { x: number; y: number };
    const mine = sleeves.findIndex((s) => s.entry === index);
    if (what.does === "back") along = middle(Math.max(0, mine));
    else {
      // between the one it goes after and the one it goes before, or half a case past the end of the row
      const [after, next] = [what.at > 0 ? middle(what.at - 1) : null, what.at < sleeves.length ? middle(what.at) : null];
      const half = slot.w / 2 + 6;
      along = after && next && after.y === next.y ? { x: (after.x + next.x) / 2, y: next.y } : next ? { x: next.x - half, y: next.y } : { x: after!.x + half, y: after!.y };
    }
    // a crate is one behind another: most of the way down into the front of it, and not in your face
    const crate = unit.furniture === "crate";
    // it is nearer to you than the shelf is, and looks further along it than it is
    const end = Math.max(0, ((width - slot.w) / 2) * 0.88);
    const place = outOf(shelf, Math.min(end, Math.max(-end, along.x)), crate ? 62 : 128);
    const turn = new THREE.Quaternion().setFromAxisAngle(UP, rad(unit.rot));
    overShelf(place.x, -(unit.fy + (crate ? along.y - slot.h * 0.3 : along.y)), place.z, turn, slot.w * (crate ? 0.8 : 0.96));
  };

  const forget = () => {
    for (const piece of Object.values(shapes)) piece.dispose();
    shapes = {};
  };

  return {
    /** The room has changed: what there is to point at has too. */
    changed() {
      solid = null;
    },
    /** This is in their arms now, or nothing is. `from` is where they were pointing when they took hold of it, if they were pointing. */
    hold(what: InArms | null, from?: { readonly x: number; readonly y: number } | null) {
      const { x, y } = from ?? { x: 0, y: 0 };
      if (what === held) return;
      if (what) this.tidy();
      if (held) {
        // left where it was, unless it has been put somewhere: then the room is told where, and goes by that
        if (shown && was) {
          shown.position.copy(was.position);
          shown.rotation.set(0, was.turn, 0);
        }
        stage.carry(null);
        forget();
      }
      [held, shown, was, verdict, solid, loose] = [what, null, null, null, null, false];
      grip.set(0, 0);
      last.set(NaN, NaN);
      pointed = !!from;
      if (!what) return;
      if (what.kind === "piece") {
        // it starts from in front of you, which is where your hands are
        raycaster.setFromCamera(at.set(0, -0.35), stage.camera);
        inHand(Infinity);
        shown!.position.copy(goal.position);
        shown!.quaternion.copy(goal.turn);
        return;
      }
      const thing = stage.movables.get(what.key);
      if (!thing) return;
      shown = thing;
      was = { position: thing.position.clone(), turn: thing.rotation.y };
      rot = Math.round(THREE.MathUtils.radToDeg(thing.rotation.y) * 10) / 10;
      stage.camera.updateMatrixWorld();
      const foot = thing.getWorldPosition(new THREE.Vector3()).project(stage.camera);
      if (Math.abs(foot.z) <= 1) grip.set(foot.x - x, foot.y - y);
      stage.carry(thing);
    },
    get held() {
      return held;
    },
    turn(by: number) {
      if (held?.kind !== "thing") return;
      loose = true;
      rot = (((rot + by) % 360) + 360) % 360;
    },
    /** They have pointed at a spot with a finger, and mean that one. */
    exactly() {
      grip.set(0, 0);
      pointed = true;
    },
    /**
     * Where they are pointing now, on the glass from -1 to 1, and what with: a
     * mouse, a finger that has been and gone, or their eyes, which is the
     * middle of the view. `exact` is for when they let go: that one is about
     * here, and not about a moment ago.
     */
    follow(x: number, y: number, around: Around, by: "mouse" | "finger" | "eyes", exact = false): Verdict | null {
      if (!held) return null;
      stage.camera.updateMatrixWorld();
      /* From the mouse to the keys, or back: it stays where it is, and is taken
         hold of from there. */
      const mouse = by === "mouse";
      const pointing = by !== "eyes";
      if (pointing !== pointed && verdict && held.kind === "thing") {
        const foot = goal.position.clone().project(stage.camera);
        if (Math.abs(foot.z) <= 1) grip.set(foot.x - x, foot.y - y);
        last.set(NaN, NaN);
      }
      pointed = pointing;
      if (mouse && last.x === last.x) {
        const gone = Math.hypot(x - last.x, y - last.y);
        grip.multiplyScalar(Math.max(0, 1 - gone * 1.6));
      }
      if (mouse) last.set(x, y);
      if (held.kind === "thing") return (verdict = carryThing(held, x, y, around));
      const from = stage.camera.matrixWorld;
      const start = performance.now();
      if (verdict && solid && asked.around === around) {
        if (asked.x === x && asked.y === y && asked.from.equals(from)) return verdict;
        if (!exact && start - asked.when < asked.took * 4) return verdict;
      }
      verdict = carryPiece(held, x, y, around);
      asked.from.copy(from);
      const when = performance.now();
      Object.assign(asked, { x, y, around, when, took: when - start });
      return verdict;
    },
    /** A frame's worth of the way to where it is going. */
    ease(dt: number) {
      if (!shown || !verdict) return;
      const much = still || dt <= 0 ? 1 : 1 - Math.exp(-17 * dt);
      shown.position.lerp(goal.position, much);
      shown.quaternion.slerp(goal.turn, much);
    },
    /**
     * It is staying where it was going: let go of it there, and leave it. The
     * room is told where everything is after that, or is built again with it in.
     */
    leave() {
      if (!shown) return;
      shown.position.copy(goal.position);
      shown.quaternion.copy(goal.turn);
      stage.carry(null);
      for (const piece of Object.values(shapes)) {
        if (piece.object === shown) left = piece;
        else piece.dispose();
      }
      shapes = {};
      [held, shown, was, verdict, solid] = [null, null, null, null, null];
    },
    /** There was no such room: what was left for it is taken away. */
    tidy() {
      left?.dispose();
      left = null;
    },
    /** What could be picked up that way: a piece, or a thing with everything on it. */
    find(x: number, y: number, world: World): Found | null {
      stage.camera.updateMatrixWorld();
      const met = touch(x, y);
      if (!met || met.point.distanceTo(stage.camera.position) > 2200) return null;
      const hit = hitOf(met.object);
      if (hit?.entry != null) return hit;
      for (let node: THREE.Object3D | null = met.object; node; node = node.parent) {
        const thing = world.movable.find((m) => m.key === node!.userData["movable"]);
        if (thing && stage.movables.has(thing.key)) return { kind: "thing", key: thing.key, label: thing.label, entry: null, shelf: null };
      }
      return null;
    },
  };
}
