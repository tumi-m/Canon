import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Fitted, Site } from "./fitout";
import { finished, PAINTED, put, rod, sheet, slab, weld } from "./joinery";
import { bareLamp, coneLamp } from "./light";
import { METRE } from "./scans";
import { lightSource } from "./trace";
import { venueById } from "./venues";
import { G, SET } from "./world";

/**
 * The vault: two rooms with a metre of concrete between them.
 *
 * You are let in to the first, which is painted ministry green and lit by one
 * lamp over a round doorway as wide as the wall is high. The door that shuts it
 * is standing open on its hinge at your left hand, bolts out, and through the
 * hole it leaves is the strongroom: a steel case in the middle of the floor with
 * the pieces that matter most, under two lines of tubes, and round the walls
 * more deposit boxes than anybody has counted lately.
 *
 * Everything is as large as it would be, so everything is in metres somewhere
 * underneath: a tube is 38 millimetres, a small box is 150 by 100.
 */

const FLOOR = -G.floorY;
const PLAN = venueById("vault").plan!;
const ROOF = -PLAN.ceiling!;

/** The wall between the two rooms, and the hole in it: its middle and how wide it is, at the mouth and at the throat. */
const WALL = { out: -100, in: -210 } as const;
const HOLE = { y: -PLAN.hole!.y, r: PLAN.hole!.r + 14, throat: PLAN.hole!.r } as const;

type Keep = <T extends { dispose(): void }>(thing: T) => T;

/* ---------- what a tube looks like in things ---------- */

/** Two lines of tubes: how far either side of the middle, how high, where they start, and how many fittings of what length. */
const LINE = { x: 430, y: 330, from: -1506, bay: 302, bays: 4 } as const;
/** Each line lights the room from two places along it, and the first of these does the back half. */
const HALVES = [-1204, -600] as const;

const glsl = (n: number) => (Number.isInteger(n) ? `${n}.0` : String(n));

/**
 * How many things on the floor can hide a tube's reflection from you when you
 * stand on the far side of them: the case in the middle, the desk, the trolley
 * and the strongbox. Each is a box, turned the way it is turned, and nearly all
 * of them can be picked up: so the floor is told where they are as it is drawn.
 */
const STOOD = 4;
/** a box that is nowhere */
const NOWHERE = () => new THREE.Matrix4().makeScale(0, 0, 0).setPosition(9, 9, 9);

/**
 * The lamps that light this room are points, and a point leaves a round white
 * spot in anything polished. What a line of tubes leaves is a line: a bar down
 * the glass of the set, a long soft streak in a sealed floor, a band across a
 * wall of steel doors. It is the first thing the eye checks in a room like this.
 *
 * So a surface marked with `mirrors` forgets the spots, and works out how much
 * of what it reflects is tube. A finish is a spread of tiny facets, tilted this
 * way and that; the ones that would show you the tube make a thin strip in that
 * spread, and how much of a spread lies in a strip has an exact answer. The
 * lamps' shadows still say which half of which line a surface can see.
 */
const TUBES = /* glsl */ `
#ifdef TUBES
	float tubeSeen[ 4 ];
	float tubeUnshaded;
	vec3 tubeShone;

	// how much of the spread lies to one side of a line, and how much of that line is one side of a point on it
	float tubeAcross( const in float t ) { return 0.5 * t / sqrt( 1.0 + t * t ); }
	float tubeAlong( const in float t, const in float c ) { return ( t * c / ( c * c + t * t ) + atan( t, c ) ) / PI; }

	// the tilt a facet needs to show you what is over there, counted in how rough the surface is
	vec2 tubeTilt( const in vec3 there, const in vec3 view, const in mat3 frame, const in vec2 rough ) {
		vec3 facet = ( normalize( there ) + view ) * frame;
		return facet.xy / ( max( facet.z, 0.02 ) * rough );
	}

	#if TUBES > 1
	// one where nothing stands between, and soft about it: a rough floor does not reflect an edge.
	// the two ends are measured from the thing, in halves of it, so that it is always the same box
	float tubePast( const in vec3 from, const in vec3 to ) {
		vec3 way = to - from;
		way += vec3( lessThan( abs( way ), vec3( 1e-4 ) ) ) * 2e-4;
		vec3 a = ( - 1.0 - from ) / way;
		vec3 b = ( 1.0 - from ) / way;
		vec3 first = min( a, b );
		vec3 last = max( a, b );
		float in_ = max( max( first.x, first.y ), first.z );
		float out_ = min( min( last.x, last.y ), last.z );
		return 1.0 - smoothstep( - 0.02, 0.06, out_ - max( in_, 0.0 ) ) * step( 0.0, out_ );
	}
	uniform mat4 tubeStood[ ${STOOD} ];
	float tubeBlocked( const in vec3 from, const in vec3 to ) {
		float past = 1.0;
		for ( int i = 0; i < ${STOOD}; i ++ ) past *= tubePast( ( tubeStood[ i ] * vec4( from, 1.0 ) ).xyz, ( tubeStood[ i ] * vec4( to, 1.0 ) ).xyz );
		return past;
	}
	#endif

	vec3 tubesIn( const in vec3 normal, const in vec3 view, const in PhysicalMaterial material ) {
		float rough = pow2( material.roughness );
		vec2 spread = vec2( rough );
		#ifdef USE_ANISOTROPY
			spread.x = material.alphaT;
			mat3 frame = mat3( material.anisotropyT, material.anisotropyB, normal );
		#else
			vec3 side = normalize( cross( normal, abs( normal.y ) < 0.9 ? vec3( 0.0, 1.0, 0.0 ) : vec3( 1.0, 0.0, 0.0 ) ) );
			mat3 frame = mat3( side, cross( normal, side ), normal );
		#endif
		vec3 across = viewMatrix[ 0 ].xyz;
		vec3 up = viewMatrix[ 1 ].xyz;
		vec3 along = viewMatrix[ 2 ].xyz;
		float facing = max( dot( normal, view ), 0.02 );
		vec3 sum = vec3( 0.0 );
		for ( int row = 0; row < 2; row ++ ) {
			vec3 start = ( viewMatrix * vec4( row == 0 ? ${glsl(-LINE.x)} : ${glsl(LINE.x)}, ${glsl(LINE.y - 7)}, ${glsl(LINE.from)}, 1.0 ) ).xyz + vViewPosition;
			// only as much of the line as is in front of the surface
			float over = dot( normal, start );
			float climb = dot( normal, along );
			float low = 0.0;
			float high = ${glsl(LINE.bay * LINE.bays)};
			if ( max( over, over + climb * high ) < 2.0 ) continue;
			if ( over < 1.0 ) low = ( 1.0 - over ) / climb;
			else if ( over + climb * high < 1.0 ) high = ( 1.0 - over ) / climb;
			/* where along it a perfect mirror would look, or as near as the line
			   goes. counted as an angle from its nearest point: counted in length,
			   a line running away from you never ends, and the search for the
			   place left a curve across every steel door */
			float foot = - dot( start, along );
			vec3 square_ = start + along * foot;
			float gap = max( length( square_ ), 1.0 );
			square_ /= gap;
			float first = atan( low - foot, gap );
			float last = atan( high - foot, gap );
			vec3 ray = reflect( - view, normal );
			float at = clamp( atan( dot( ray, along ), dot( ray, square_ ) ), first, last );
			vec2 tilt;
			vec2 drift;
			for ( int k = 0; k < 4; k ++ ) {
				tilt = tubeTilt( square_ * cos( at ) + along * sin( at ), view, frame, spread );
				drift = ( tubeTilt( square_ * cos( at + 0.004 ) + along * sin( at + 0.004 ), view, frame, spread ) - tilt ) / 0.004;
				if ( k < 3 ) at = clamp( at - clamp( dot( tilt, drift ) / max( dot( drift, drift ), 1e-6 ), - 0.5, 0.5 ), first, last );
			}
			vec2 way = drift / max( length( drift ), 1e-6 );
			vec2 off = vec2( - way.y, way.x );
			float aside = dot( off, tilt );
			float here = dot( way, tilt );
			vec3 there = square_ * gap + along * gap * tan( at );
			float pair = abs( dot( off, tubeTilt( there + across * 14.5, view, frame, spread ) - tilt ) );
			float thick = abs( dot( off, tubeTilt( there + up * 3.5, view, frame, spread ) - tilt ) );
			float tubes = pair + thick;
			float wings = pair * 2.9 + thick;
			float share = ( tubeAcross( aside + tubes ) - tubeAcross( aside - tubes ) ) * 19.0 + ( tubeAcross( aside + wings ) - tubeAcross( aside - wings ) ) * 4.0;
			// the two halves of it, each as far as its lamp says this surface can see
			float deep = sqrt( 1.0 + aside * aside );
			float middle = atan( clamp( ${glsl((LINE.bay * LINE.bays) / 2)}, low, high ) - foot, gap );
			float a = tubeAlong( here - distance( tubeTilt( start + along * low, view, frame, spread ), tilt ), deep );
			float b = tubeAlong( here + sign( middle - at ) * distance( tubeTilt( square_ * cos( middle ) + along * sin( middle ), view, frame, spread ), tilt ), deep );
			float c = tubeAlong( here + distance( tubeTilt( start + along * high, view, frame, spread ), tilt ), deep );
			share *= ( b - a ) * tubeSeen[ row * 2 ] + ( c - b ) * tubeSeen[ row * 2 + 1 ];
			// and how much of it comes back, at that angle
			vec3 towards = normalize( there );
			vec3 facet = normalize( towards + view );
			float met = saturate( dot( view, facet ) );
			float level = saturate( dot( normal, towards ) );
			float back = 4.0 * V_GGX_SmithCorrelated( rough, level, facing ) * level * met / max( dot( normal, facet ), 0.05 );
			#if TUBES > 1
				vec3 stood = cameraPosition + ( vec4( - vViewPosition, 0.0 ) * viewMatrix ).xyz;
				share *= tubeBlocked( stood, stood + ( vec4( there, 0.0 ) * viewMatrix ).xyz );
			#endif
			sum += F_Schlick( material.specularColor, material.specularF90, met ) * share * min( back, 2.0 );
		}
		return sum * tubeColour * TUBES_DULL;
	}
#endif
`;

/**
 * Sees the tubes as tubes. A `floor` also has things standing on it that get in the way,
 * and keeps where they are in its `userData`; `dull` is glass that has been treated not to.
 *
 * Steel is only what it reflects, and the room's photograph of itself is taken
 * before there is anything to reflect: every steel thing came out black in it,
 * and then in everything else. So it sits for that picture as plain grey.
 */
export function mirrors<M extends THREE.MeshStandardMaterial>(material: M, { floor = false, dull = 1 } = {}): M {
  teach();
  const { metalness } = material;
  if (metalness) {
    material.onBeforeRender = (_renderer, _scene, camera) => {
      const sitting = camera.parent instanceof THREE.CubeCamera;
      material.metalness = sitting ? 0 : metalness;
      // whatever is behind you when it is over is not drawn again, but is still steel
      if (sitting) queueMicrotask(() => void (material.metalness = metalness));
    };
  }
  const marked = material as M & { defines?: Record<string, string> };
  marked.defines = { ...marked.defines, TUBES: floor ? "2" : "1", TUBES_DULL: dull.toFixed(2) };
  if (floor) {
    const tubeStood = { value: Array.from({ length: STOOD }, NOWHERE) };
    material.userData["stood"] = tubeStood.value;
    material.onBeforeCompile = (shader) => void Object.assign(shader.uniforms, { tubeStood });
  }
  return material;
}

let taught = false;
/** Put it where three looks for how light meets a surface, behind a define nothing but `mirrors` sets. */
function teach() {
  if (taught) return;
  taught = true;
  const chunks = THREE.ShaderChunk as Record<string, string>;
  const light = new THREE.Color(venueById("vault").palette.light);
  const [before, after] = TUBES.split("\tvec3 tubesIn(") as [string, string];
  chunks["lights_physical_pars_fragment"] += `${before}
	const vec3 tubeColour = vec3( ${light.r.toFixed(4)}, ${light.g.toFixed(4)}, ${light.b.toFixed(4)} );
	vec3 tubesIn(${after}`;
  /* The photograph the room takes for its reflections is taken from in front of
     the canon's own shelf, which is mostly red, and it is handed to steel that
     faces the other way: every door in the back wall blushed. What steel makes
     of the lamps keeps its colour; what it makes of the picture gives most of
     its up. */
  chunks["lights_fragment_maps"] += `
#if defined( TUBES ) && defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
	radiance = mix( radiance, vec3( dot( radiance, vec3( 0.2126, 0.7152, 0.0722 ) ) ), 0.8 );
	/* It was taken in the strongroom, and the floor of the first room is a big
	   dull mirror: that one was blue in front of a brown wall. A floor gives it
	   back in the colour of whatever light there is where the floor is. */
	#if TUBES > 1 && defined( ROOM_LIGHT )
		radiance *= mix( vec3( 1.0 ), roomFlat / max( dot( roomFlat, vec3( 0.2126, 0.7152, 0.0722 ) ), 1e-4 ), 0.85 );
	#endif
#endif
`;
  // only the spotlights, and only the four that stand for the tubes: the lamp on the desk keeps its own spot
  const begin = chunks["lights_fragment_begin"]!;
  const spots = begin.indexOf("getSpotLightInfo(");
  const direct = begin.indexOf("RE_Direct(", spots);
  const end = begin.indexOf(";", direct) + 1;
  const measured = begin.indexOf(";", spots) + 1;
  if (spots < 0 || direct < 0) throw new Error("three has changed how it goes round its spotlights: see vault.ts");
  chunks["lights_fragment_begin"] =
    `${begin.slice(0, measured)}
		#if defined( TUBES ) && UNROLLED_LOOP_INDEX < 4
			tubeUnshaded = directLight.color.g;
			tubeShone = reflectedLight.directSpecular;
		#endif
${begin.slice(measured, direct)}${begin.slice(direct, end)}
		#if defined( TUBES ) && UNROLLED_LOOP_INDEX < 4
			tubeSeen[ i ] = tubeUnshaded > 1e-6 ? directLight.color.g / tubeUnshaded : 1.0;
			reflectedLight.directSpecular = tubeShone;
		#endif
${begin.slice(end)}
#ifdef TUBES
	reflectedLight.directSpecular += tubesIn( geometryNormal, geometryViewDir, material );
#endif
`;
}

/* ---------- steel ---------- */

/** How many metres of steel the brushing below covers before it repeats. */
const BRUSHED = 0.9;

/** The same numbers every time, so the room is the same room. */
function dice(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Brushed steel, by its finish rather than its colour. A sheet of it is one
 * even grey; what the eye reads is that it is a little shinier here than
 * there, in long fine lines the way the belt went, and hazed in soft patches
 * where it has been wiped. Green is roughness and blue is metal, where three
 * looks for them, and the lines run up the picture like every grain here.
 */
function brushing(): THREE.DataTexture {
  const size = 512;
  const random = dice(71);
  const lines = new Float32Array(size * size);
  for (let i = 0; i < 5200; i++) {
    const x = Math.floor(random() * size);
    const from = Math.floor(random() * size);
    const length = 60 + Math.floor(random() ** 2 * 420);
    const deep = (random() - 0.5) * 0.9;
    for (let k = 0; k < length; k++) lines[((from + k) % size) * size + x]! += deep * Math.sin((Math.PI * k) / length);
  }
  const waves = Array.from({ length: 9 }, () => ({ x: Math.round(random() * 6 - 3), y: Math.round(random() * 4 - 2), at: random() * 6.28 }));
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const haze = waves.reduce((sum, w) => sum + Math.sin(((w.x * x + w.y * y) / size) * Math.PI * 2 + w.at), 0) / waves.length;
      const line = Math.max(-1, Math.min(1, lines[y * size + x]! * 0.55));
      data.set([255, 255 * Math.min(1, Math.max(0.42, 0.78 + line * 0.24 + haze * 0.2)), 255, 255], (y * size + x) * 4);
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.setScalar(1 / BRUSHED);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

/** Cabinet steel: hand it a colour and it hands back a sheet. */
export function satin(keep: Keep) {
  const finish = keep(brushing());
  return (colour: THREE.ColorRepresentation, { rough = 0.48, tinted = false, turned = false } = {}) =>
    keep(mirrors(
      new THREE[turned ? "MeshPhysicalMaterial" : "MeshStandardMaterial"]({
        color: colour,
        metalness: 1,
        metalnessMap: finish,
        roughness: rough,
        roughnessMap: finish,
        vertexColors: tinted,
        // turned on a lathe, the highlight opens into a fan
        ...(turned ? { anisotropy: 0.62 } : {}),
      }),
    ));
}

/* ---------- making things ---------- */

/** Something turned with crisp corners: each is broken by `ease`, and only the break is shaded round. */
function spun(profile: readonly (readonly [number, number])[], sides = 48, ease = 1.2, from = 0, sweep = Math.PI * 2): THREE.BufferGeometry {
  const points: THREE.Vector2[] = [];
  profile.forEach(([r, y], i) => {
    const here = new THREE.Vector2(r, y);
    const [before, after] = [profile[i - 1], profile[i + 1]];
    if (!before || !after) return void points.push(here);
    const a = here.clone().sub(new THREE.Vector2(...before));
    const b = new THREE.Vector2(...after).sub(here);
    const e = Math.min(ease, a.length() / 3.4, b.length() / 3.4);
    a.normalize();
    b.normalize();
    for (const [along, much] of [[a, -1.6], [a, -1], [b, 1], [b, 1.6]] as const) points.push(here.clone().addScaledVector(along, much * e));
  });
  const geometry = new THREE.LatheGeometry(points, sides, from, sweep);
  geometry.normalizeNormals();
  // brushed the way it turned: the lines run round, a whole number of times
  const widest = Math.max(...profile.map(([r]) => r));
  const round = Math.max(1, Math.round((widest * sweep) / METRE / BRUSHED)) * BRUSHED;
  const uv = geometry.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i <= sides; i++) {
    let run = 0;
    points.forEach((p, j) => {
      if (j) run += p.distanceTo(points[j - 1]!);
      uv.setXY(i * points.length + j, run / METRE, (i / sides) * round);
    });
  }
  return geometry;
}

/**
 * Which way the brushing runs across something turned, corner by corner. Left
 * to work it out from the uvs, three gets one answer per triangle, and a
 * polished ring is a fan of flat blades.
 */
function fanned(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  const tangent = new Float32Array(position.count * 4);
  for (let i = 0; i < position.count; i++) {
    const [x, z] = [position.getX(i), position.getZ(i)];
    const r = Math.hypot(x, z) || 1;
    const outward = (normal.getX(i) * x + normal.getZ(i) * z) / r;
    tangent.set([(-normal.getY(i) * x) / r, outward, (-normal.getY(i) * z) / r, 1], i * 4);
  }
  return geometry.setAttribute("tangent", new THREE.BufferAttribute(tangent, 4));
}

/**
 * What polished things make of the tubes is worked out line by line, so they
 * are all but off in the photograph the room takes for its reflections: a tube
 * is narrower than a pixel of it, and came out as a smear.
 */
function dimmed(lamp: THREE.Mesh) {
  const material = lamp.material as THREE.MeshStandardMaterial;
  let own = 0;
  lamp.onBeforeRender = (_renderer, _scene, camera) => {
    own = material.emissiveIntensity;
    if (camera.parent instanceof THREE.CubeCamera) material.emissiveIntensity = own * 0.06;
  };
  lamp.onAfterRender = () => void (material.emissiveIntensity = own);
}

/** Colour every corner of a piece the same, for a material that is tinted piece by piece. */
function tinted(geometry: THREE.BufferGeometry, tone: number): THREE.BufferGeometry {
  const count = geometry.getAttribute("position").count;
  return geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(count * 3).fill(tone), 3));
}

const turn = new THREE.Matrix4();
const euler = new THREE.Euler();
const where = new THREE.Vector3();
const life = new THREE.Vector3(1, 1, 1);

/**
 * A stretch of the building made off site and brought in as one: every piece
 * is cut where it goes, and pieces of one material leave the bench welded.
 */
class Bench {
  private readonly pieces = new Map<THREE.Material, THREE.BufferGeometry[]>();
  readonly group = new THREE.Group();
  constructor(x = 0, y = 0, z = 0, facing = 0) {
    this.group.position.set(x, y, z);
    this.group.rotation.y = facing;
  }
  fix(material: THREE.Material, piece: THREE.BufferGeometry, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): void {
    const geometry = piece.index ? piece.toNonIndexed() : piece;
    if (geometry !== piece) piece.dispose();
    if ((material as THREE.MeshStandardMaterial).vertexColors && !geometry.getAttribute("color")) tinted(geometry, 1);
    geometry.applyMatrix4(turn.compose(where.set(x, y, z), new THREE.Quaternion().setFromEuler(euler.set(rx, ry, rz, "YXZ")), life));
    const others = this.pieces.get(material);
    if (others) others.push(geometry);
    else this.pieces.set(material, [geometry]);
  }
  /** `quiet` pieces are too small for their shadow to be worth drawing */
  hang(scene: THREE.Object3D, quiet: readonly THREE.Material[] = []): THREE.Group {
    for (const [material, pieces] of this.pieces) {
      const mesh = put(mergeGeometries(pieces), material);
      mesh.castShadow = !quiet.includes(material);
      this.group.add(mesh);
      for (const g of pieces) g.dispose();
    }
    this.pieces.clear();
    scene.add(this.group);
    return this.group;
  }
}

/* ---------- the number plates ---------- */

const PLATE = { across: 21, down: 21, w: 96, h: 48 } as const;

/**
 * Every number in the building on one sheet of brass, and in the last square
 * the face of a lock. Engraved and filled with black, a little rubbed.
 */
function plates(): { colour: THREE.Texture; finish: THREE.Texture; at(cell: number, geometry: THREE.BufferGeometry): THREE.BufferGeometry } {
  const { across, down, w, h } = PLATE;
  const draw = (brass: string, ink: string, edge: string, wear: boolean) => {
    const canvas = document.createElement("canvas");
    canvas.width = 2048;
    canvas.height = 1024;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2d context unavailable — the vault cannot number its boxes");
    ctx.fillStyle = brass;
    ctx.fillRect(0, 0, 2048, 1024);
    const random = dice(5);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = "600 27px Georgia, 'Times New Roman', serif";
    for (let i = 0; i < across * down - 1; i++) {
      const x = (i % across) * w;
      const y = Math.floor(i / across) * h;
      if (wear) {
        ctx.fillStyle = `rgba(${random() < 0.5 ? "60,38,12" : "255,236,190"},${random() * 0.16})`;
        ctx.fillRect(x, y, w, h);
      }
      ctx.strokeStyle = edge;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x + 6, y + 6, w - 12, h - 12);
      ctx.fillStyle = ink;
      ctx.fillText(String(i + 1), x + w / 2, y + h / 2 + 2);
      for (const s of [9.5, w - 9.5]) {
        ctx.beginPath();
        ctx.arc(x + s, y + h / 2, 2.4, 0, 7);
        ctx.fill();
      }
    }
    // the last square: a keyhole in the face of a lock, turned, with its plug let in
    const x = (across - 1) * w;
    const y = (down - 1) * h;
    if (wear) {
      const turned = ctx.createRadialGradient(x + w / 2, y + 24, 2, x + w / 2, y + 24, 24);
      for (const [at, tone] of [[0, "#e2bd7c"], [0.58, "#c29448"], [0.62, "#5a3d18"], [0.68, "#dcb572"], [0.9, "#c79a52"], [1, "#8a6530"]] as const) turned.addColorStop(at, tone);
      ctx.fillStyle = turned;
      ctx.fillRect(x, y, w, h);
    }
    ctx.fillStyle = ink;
    ctx.beginPath();
    ctx.arc(x + w / 2, y + 19, 5, 0, 7);
    ctx.fill();
    ctx.fillRect(x + w / 2 - 2, y + 19, 4, 17);
    const texture = new THREE.CanvasTexture(canvas);
    texture.anisotropy = 8;
    return texture;
  };
  const colour = draw("#c79a52", "#140e07", "rgba(50,32,12,0.75)", true);
  colour.colorSpace = THREE.SRGBColorSpace;
  /* the filled numbers are not metal, and the brass is under old lacquer: some
     of its colour is its own, so a number can be read whatever it reflects */
  const finish = draw("#ff64b8", "#ffb400", "#ff8c80", false);
  return {
    colour,
    finish,
    at(cell, geometry) {
      const uv = geometry.getAttribute("uv") as THREE.BufferAttribute;
      const x = (cell % across) * w;
      const y = Math.floor(cell / across) * h;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, (x + uv.getX(i) * w) / 2048, 1 - (y + (1 - uv.getY(i)) * h) / 1024);
      return geometry;
    },
  };
}

/**
 * The strip of film ahead of the film, stopped in the gate: a clock hand going
 * round a number, for whoever is working the machine to count in by. The number
 * is how many there are to show. It is painted over what a television would
 * have had on its glass.
 */
function countIn(over: THREE.Texture, channels: number): void {
  const canvas = over.image as HTMLCanvasElement;
  const { width: w, height: h } = canvas;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const [cx, cy] = [w / 2, h / 2];
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, w, h);
  ctx.save();
  // the gate has round corners, and the lamp behind it is brightest in the middle
  ctx.beginPath();
  ctx.roundRect(5, 5, w - 10, h - 10, 22);
  ctx.clip();
  const lamp = ctx.createRadialGradient(cx - 14, cy + 8, 30, cx, cy, w * 0.6);
  for (const [at, tone] of [[0, "#a89f89"], [0.5, "#8f8671"], [1, "#575040"]] as const) lamp.addColorStop(at, tone);
  ctx.fillStyle = lamp;
  ctx.fillRect(0, 0, w, h);
  // how far round the hand has got
  ctx.fillStyle = "rgba(24,20,14,0.34)";
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.arc(cx, cy, w, -Math.PI / 2, Math.PI * 0.72);
  ctx.fill();
  ctx.filter = "blur(0.8px)";
  ctx.strokeStyle = "rgba(22,18,12,0.72)";
  ctx.lineWidth = 3;
  ctx.strokeRect(cx, -10, 0, h + 20);
  ctx.strokeRect(-10, cy, w + 20, 0);
  ctx.lineWidth = 6;
  for (const r of [212, 236]) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, 7);
    ctx.stroke();
  }
  const face = getComputedStyle(document.documentElement).getPropertyValue("--spine").trim() || "system-ui, sans-serif";
  ctx.fillStyle = "rgba(18,14,9,0.92)";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const said = channels ? String(channels) : "no film";
  ctx.font = `800 ${channels ? (said.length > 2 ? 200 : 270) : 88}px ${face}`;
  ctx.fillText(said, cx, cy + (channels ? 6 : 0));
  // it has been through the gate a good many times: dust, and a scratch or two down the length of it
  const random = dice(16);
  for (let i = 0; i < 70; i++) {
    ctx.fillStyle = random() < 0.7 ? `rgba(16,12,8,${0.15 + random() * 0.4})` : `rgba(236,226,200,${0.2 + random() * 0.4})`;
    ctx.beginPath();
    ctx.ellipse(random() * w, random() * h, 0.7 + random() * 2.4, 0.7 + random() * 1.4, random() * 3, 0, 7);
    ctx.fill();
  }
  ctx.lineWidth = 1.3;
  for (const x of [178, 183, 741, 902]) {
    ctx.strokeStyle = `rgba(240,232,208,${0.18 + random() * 0.22})`;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.bezierCurveTo(x + 3, h * 0.3, x - 3, h * 0.6, x + 2, h);
    ctx.stroke();
  }
  ctx.restore();
  // its grain, without which so gentle a slope of light comes out in rings
  const film = ctx.getImageData(0, 0, w, h);
  for (let i = 0; i < film.data.length; i += 4) {
    if (film.data[i]! < 14) continue;
    const grain = (random() + random() - 1) * 11;
    for (let k = 0; k < 3; k++) film.data[i + k]! += grain;
  }
  ctx.putImageData(film, 0, 0);
  over.needsUpdate = true;
}

/** What it says on the bottle: stamped brass, the ground of it blacked and the letters rubbed bright again. */
function directions(): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = 384;
  canvas.height = 416;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d context unavailable — nobody will know which way up to hold it");
  ctx.fillStyle = "#c39a58";
  ctx.fillRect(0, 0, 384, 416);
  ctx.fillStyle = "#2a2118";
  ctx.beginPath();
  ctx.roundRect(16, 16, 352, 384, 16);
  ctx.fill();
  ctx.fillStyle = "#cfa766";
  ctx.textAlign = "center";
  for (const [size, y, words] of [[104, 122, "fire"], [27, 176, "soda and acid"], [33, 250, "turn it over"], [33, 292, "and stand back"], [21, 356, "two gallons"]] as const) {
    ctx.font = `600 ${size}px Georgia, 'Times New Roman', serif`;
    ctx.fillText(words, 192, y);
  }
  ctx.fillRect(60, 200, 264, 3);
  ctx.fillRect(60, 320, 264, 3);
  const random = dice(1949);
  for (let i = 0; i < 260; i++) {
    ctx.fillStyle = `rgba(${random() < 0.6 ? "24,16,8" : "255,226,170"},${random() * 0.2})`;
    ctx.fillRect(random() * 384, random() * 416, 1 + random() * 26, 1 + random() * 1.6);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/* ---------- paint ---------- */

/**
 * Where paint is and where it has worn off, as light and dark: a line on a
 * floor that is walked on, or lettering on a wall cast against boards, which
 * took it better on some of them than on others.
 */
function worn(width: number, height: number, seed: number, draw?: (ctx: CanvasRenderingContext2D) => void): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d context unavailable — the vault cannot be painted");
  ctx.fillStyle = draw ? "#000" : "#e6e6e6";
  ctx.fillRect(0, 0, width, height);
  draw?.(ctx);
  const random = dice(seed);
  for (let i = 0; i < 260; i++) {
    const [x, y, r] = [random() * width, random() * height, 1 + random() ** 4 * 16];
    ctx.fillStyle = `rgba(0,0,0,${0.12 + random() * 0.5})`;
    ctx.beginPath();
    // long scuffs on a floor, long streaks down a wall
    ctx.ellipse(x, y, draw ? r * 0.3 : r, draw ? r * 3.4 : r * 0.5, draw ? 0 : random() * 3, 0, 7);
    ctx.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

/**
 * What the shuttering left in the walls: the seam where two boards of it met,
 * and the hollow at each tie that held them together. The light is all from
 * above, so the top lip of a hollow is in shadow and the bottom one is not.
 */
function shuttering(): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d context unavailable — the vault cannot be cast");
  const chipped = ctx.createRadialGradient(64, 64, 34, 64, 64, 60);
  chipped.addColorStop(0, "rgba(24,22,20,0.3)");
  chipped.addColorStop(1, "rgba(24,22,20,0)");
  ctx.fillStyle = chipped;
  ctx.fillRect(0, 0, 128, 128);
  const hollow = ctx.createLinearGradient(0, 24, 0, 104);
  for (const [at, tone] of [[0, "rgba(14,13,12,0.86)"], [0.45, "rgba(44,42,38,0.72)"], [1, "rgba(128,124,116,0.6)"]] as const) hollow.addColorStop(at, tone);
  ctx.fillStyle = hollow;
  ctx.beginPath();
  ctx.arc(64, 64, 40, 0, 7);
  ctx.fill();
  ctx.fillStyle = "rgba(8,7,6,0.85)";
  ctx.beginPath();
  ctx.arc(64, 62, 13, 0, 7);
  ctx.fill();
  ctx.strokeStyle = "rgba(236,232,224,0.4)";
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(64, 65, 41, 0.45, Math.PI - 0.45);
  ctx.stroke();
  // the seam: tight here, and there a little grout got through
  const random = dice(44);
  for (let y = 0; y < 128; y++) {
    const open = 0.5 + 0.5 * Math.sin((y / 128) * Math.PI * 4 + 1) * Math.sin((y / 128) * Math.PI * 2) + (random() - 0.5) * 0.3;
    const seam = ctx.createLinearGradient(160, 0, 224, 0);
    for (const [at, tone] of [[0, "rgba(20,18,16,0)"], [0.4, `rgba(20,18,16,${0.24 + open * 0.2})`], [0.5, `rgba(12,11,10,${0.55 + open * 0.3})`], [0.62, `rgba(20,18,16,${0.18 + open * 0.2})`], [0.74, "rgba(230,226,218,0.2)"], [1, "rgba(230,226,218,0)"]] as const) seam.addColorStop(at, tone);
    ctx.fillStyle = seam;
    ctx.fillRect(128, y, 128, 1);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

/** How a duct is made: one long strip of zinc wound into a tube, folded over itself where the edges meet. */
function wound(): THREE.DataTexture {
  const across = 64;
  const data = new Uint8Array(across * 4 * 4);
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < across; x++) {
      const t = (x + 0.5) / across;
      // up one side of the fold, down the other, and a slight belly to the strip between
      const lean = t < 0.09 ? Math.sin((t / 0.09) * Math.PI * 2) * 0.75 : (t - 0.545) * 0.1;
      const n = new THREE.Vector3(-lean, 0, 1).normalize();
      data.set([n.x * 127 + 128, 128, n.z * 127 + 128, 255], (y * across + x) * 4);
    }
  }
  const texture = new THREE.DataTexture(data, across, 4);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

/** The hand truck was scanned under a coat of red. Everything that is painted in here is green, chips, rust and all. */
function greened(from: THREE.Texture): THREE.Texture {
  const { width, height } = from.image as ImageBitmap;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return from.clone();
  ctx.drawImage(from.image as ImageBitmap, 0, 0);
  const picture = ctx.getImageData(0, 0, width, height);
  const { data } = picture;
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
    // how red it is, for how light: rust is brown, and stays
    const much = Math.min(1, Math.max(0, (r - (g + b) / 2 - 26) / 44));
    const grey = r * 0.52 + g * 0.3 + b * 0.18;
    data[i] = r + (grey * 0.62 - r) * much;
    data[i + 1] = g + (grey * 0.8 - g) * much;
    data[i + 2] = b + (grey * 0.66 - b) * much;
  }
  ctx.putImageData(picture, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  // a model's pictures are the other way up from a canvas's
  texture.flipY = from.flipY;
  texture.colorSpace = from.colorSpace;
  texture.wrapS = from.wrapS;
  texture.wrapT = from.wrapT;
  texture.anisotropy = from.anisotropy;
  return texture;
}

/**
 * Hammered enamel: it was sprayed on thick, and drew itself up into dimples as
 * it dried. From across a room it is paint; from an arm's length it is what
 * every filing cabinet, safe and boiler of its day was finished in.
 */
function hammered(): THREE.DataTexture {
  const size = 256;
  const random = dice(1951);
  const high = new Float32Array(size * size).fill(9);
  // how far it is to the middle of the nearest dimple, all the way round the edges
  const middles = Array.from({ length: 620 }, () => [random() * size, random() * size] as const);
  for (const [cx, cy] of middles) {
    for (let y = Math.floor(cy) - 14; y < cy + 14; y++) {
      for (let x = Math.floor(cx) - 14; x < cx + 14; x++) {
        const at = ((y + size) % size) * size + ((x + size) % size);
        high[at] = Math.min(high[at]!, Math.hypot(x - cx, y - cy));
      }
    }
  }
  const at = (x: number, y: number) => {
    const d = high[((y + size) % size) * size + ((x + size) % size)]!;
    return Math.min(1, (d / 7.5) ** 2);
  };
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = new THREE.Vector3(at(x - 1, y) - at(x + 1, y), at(x, y - 1) - at(x, y + 1), 1.5).normalize();
      data.set([n.x * 127 + 128, n.y * 127 + 128, n.z * 127 + 128, 255], (y * size + x) * 4);
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.setScalar(1 / 0.07);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

/** Where paint has been knocked off an edge: thickest along the bottom of the picture, grey steel in a ring of primer. */
function chipped(): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d context unavailable — nothing in the vault has been knocked");
  const random = dice(407);
  for (let i = 0; i < 230; i++) {
    const near = random() ** 3.2;
    // in clumps, where the same trolley has hit it for years
    const x = (Math.floor(random() * 7) * 146 + (random() - 0.5) * 170 * random() + 1024) % 1024;
    const y = 128 - near * 104;
    const r = (1 + random() ** 3 * 11) * (1.15 - near * 0.7);
    const corners = Array.from({ length: 9 }, (_, k) => {
      const a = (k / 9) * Math.PI * 2;
      const out = r * (0.55 + random() * 0.6);
      return [x + Math.cos(a) * out * 1.5, y + Math.sin(a) * out] as const;
    });
    for (const [tone, grow] of [["rgba(58,44,36,0.7)", 1.16], ["rgba(128,130,128,0.95)", 1]] as const) {
      ctx.fillStyle = tone;
      ctx.beginPath();
      for (const [cx, cy] of corners) ctx.lineTo(x + (cx - x) * grow, y + (cy - y) * grow);
      ctx.fill();
    }
  }
  for (let i = 0; i < 36; i++) {
    const [x, y] = [random() * 1024, 30 + random() * 92];
    ctx.strokeStyle = `rgba(150,154,152,${0.12 + random() * 0.4})`;
    ctx.lineWidth = 0.7 + random();
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (random() - 0.3) * 90, y + (random() - 0.5) * 22);
    ctx.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

/** A page of the book everybody signs: ruled, headed, and filled in down to today, in ink, by people in a hurry. */
function signedIn(): THREE.Texture {
  const [w, h] = [1024, 560];
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d context unavailable — nobody can sign for a box");
  ctx.fillStyle = "#e9e0c8";
  ctx.fillRect(0, 0, w, h);
  const random = dice(88);
  for (let i = 0; i < 900; i++) {
    ctx.fillStyle = `rgba(${random() < 0.5 ? "120,96,56" : "255,250,235"},${random() * 0.05})`;
    ctx.fillRect(random() * w, random() * h, 2 + random() * 60, 1 + random() * 3);
  }
  for (const page of [0, 1]) {
    const from = page * 512;
    // darker into the fold, and thumbed at the corner
    const fold = ctx.createLinearGradient(page ? 512 : 512 - 90, 0, page ? 512 + 90 : 512, 0);
    fold.addColorStop(page ? 0 : 1, "rgba(70,52,28,0.42)");
    fold.addColorStop(page ? 1 : 0, "rgba(70,52,28,0)");
    ctx.fillStyle = fold;
    ctx.fillRect(from, 0, 512, h);
    ctx.strokeStyle = "rgba(92,112,104,0.42)";
    ctx.lineWidth = 1;
    for (let y = 74; y < h - 18; y += 19) {
      ctx.beginPath();
      ctx.moveTo(from + 14, y);
      ctx.lineTo(from + 498, y);
      ctx.stroke();
    }
    ctx.strokeStyle = "rgba(122,86,58,0.6)";
    for (const x of [26, 96, 300, 396, 486]) {
      ctx.beginPath();
      ctx.moveTo(from + x, 40);
      ctx.lineTo(from + x, h - 16);
      ctx.stroke();
    }
    ctx.fillStyle = "rgba(48,40,30,0.86)";
    ctx.font = "italic 17px Georgia, 'Times New Roman', serif";
    ctx.textAlign = "center";
    for (const [x, word] of [[61, "box"], [198, "signed"], [348, "in"], [441, "out"]] as const) ctx.fillText(word, from + x, 60);
    // the right-hand page is only part filled: that is as far as it has got
    const last = page ? 11 : 24;
    for (let line = 0; line < last; line++) {
      const y = 90 + line * 19;
      ctx.strokeStyle = ctx.fillStyle = `rgba(${random() < 0.8 ? "28,34,52" : "40,30,24"},${0.62 + random() * 0.3})`;
      ctx.lineWidth = 1 + random() * 0.7;
      ctx.font = `italic ${13 + random() * 3}px Georgia, 'Times New Roman', serif`;
      ctx.fillText(String(1 + Math.floor(random() * 440)), from + 60 + (random() - 0.5) * 12, y);
      ctx.fillText(`${8 + Math.floor(random() * 9)}.${10 + Math.floor(random() * 49)}`, from + 348 + (random() - 0.5) * 14, y);
      if (page && line === last - 1) break;
      ctx.fillText(`${9 + Math.floor(random() * 9)}.${10 + Math.floor(random() * 49)}`, from + 441 + (random() - 0.5) * 14, y);
      // a name nobody could read, which is what a signature is
      const [long, slant] = [70 + random() * 110, 0.3 + random() * 0.5];
      let x = from + 108 + random() * 14;
      const end = x + long;
      ctx.beginPath();
      ctx.moveTo(x, y);
      while (x < end) {
        const tall = random() < 0.2 ? 13 : 4 + random() * 3;
        ctx.bezierCurveTo(x + tall * slant, y - tall, x + tall * slant + 5, y - tall, x + 4 + random() * 2, y + (random() < 0.1 ? 5 : 0));
        x += 5 + random() * 4;
      }
      ctx.stroke();
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** A stack of boxes behind one steel frame: rows from the top, each so many hands high and so many across. */
type Nest = readonly (readonly [high: number, across: number])[];
const HAND = 18;
const NEST = 109;
/** Every stack is this many hands high, on a foot, under a head, whatever is in it. */
const STACK = { hands: 29, foot: 30, head: 26 } as const;
const row = (times: number, high: number, across: number): Nest => Array.from({ length: times }, () => [high, across] as const);
const NESTS = {
  small: [...row(12, 1, 4), ...row(4, 2, 4), ...row(2, 2, 2), ...row(1, 5, 2)],
  mixed: [...row(7, 2, 3), ...row(3, 3, 3), ...row(1, 6, 1)],
  wide: [...row(9, 1, 2), ...row(4, 2, 2), ...row(4, 3, 1)],
  square: [...row(6, 2, 2), ...row(3, 3, 2), ...row(2, 4, 2)],
  tall: [...row(5, 3, 2), ...row(2, 7, 2)],
  strong: [...row(3, 3, 1), ...row(5, 4, 1)],
} satisfies Record<string, Nest>;

/**
 * One of a thousand little doors: a face, a break all round it that catches the
 * tubes, and enough of an edge to be sheet steel. No more than that: there are
 * a great many of them, and nobody will ever see the back of one.
 */
function hatch(w: number, h: number, tone: number, at: number): THREE.BufferGeometry {
  const [e, d] = [1.3, 7];
  const [x, y] = [w / 2, h / 2];
  const faces: [corners: number[][], normal: number[]][] = [
    [[[-x + e, -y + e, 0], [x - e, -y + e, 0], [x - e, y - e, 0], [-x + e, y - e, 0]], [0, 0, 1]],
    [[[-x, -y, -e], [x, -y, -e], [x - e, -y + e, 0], [-x + e, -y + e, 0]], [0, -0.707, 0.707]],
    [[[x - e, y - e, 0], [x, y, -e], [-x, y, -e], [-x + e, y - e, 0]], [0, 0.707, 0.707]],
    [[[-x, -y, -e], [-x + e, -y + e, 0], [-x + e, y - e, 0], [-x, y, -e]], [-0.707, 0, 0.707]],
    [[[x - e, -y + e, 0], [x, -y, -e], [x, y, -e], [x - e, y - e, 0]], [0.707, 0, 0.707]],
    [[[-x, -y, -d], [x, -y, -d], [x, -y, -e], [-x, -y, -e]], [0, -1, 0]],
    [[[x, y, -d], [-x, y, -d], [-x, y, -e], [x, y, -e]], [0, 1, 0]],
    [[[-x, -y, -d], [-x, -y, -e], [-x, y, -e], [-x, y, -d]], [-1, 0, 0]],
    [[[x, -y, -d], [x, y, -d], [x, y, -e], [x, -y, -e]], [1, 0, 0]],
  ];
  const [position, normal, uv, color]: number[][] = [[], [], [], []];
  for (const [c, n] of faces) {
    for (const k of [0, 1, 2, 0, 2, 3]) {
      const p = c[k]!;
      position!.push(...p);
      normal!.push(...n);
      // the belt went across it, and no two came off the same length of sheet
      uv!.push(p[1]! / METRE + at, p[0]! / METRE + at * 1.7);
      color!.push(tone, tone, tone);
    }
  }
  const g = new THREE.BufferGeometry();
  for (const [name, list, size] of [["position", position, 3], ["normal", normal, 3], ["uv", uv, 2], ["color", color, 3]] as const) g.setAttribute(name, new THREE.Float32BufferAttribute(list!, size));
  return g;
}

/** A shape cut out of a wall, its picture in metres and in line with the wall's own. */
function cutOut(outline: readonly (readonly [number, number])[], round?: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  if (round) shape.holes.push(new THREE.Path().absarc(0, HOLE.y, round, 0, Math.PI * 2, true));
  const g = new THREE.ShapeGeometry(shape, 64);
  const uv = g.getAttribute("uv") as THREE.BufferAttribute;
  const p = g.getAttribute("position");
  for (let i = 0; i < uv.count; i++) uv.setXY(i, p.getX(i) / METRE, p.getY(i) / METRE);
  return g;
}

/** How bright the inside of a reflector is, from beside the tube (the left of the picture) to its lip. */
function fallOff(): THREE.DataTexture {
  const data = new Uint8Array(64 * 4);
  for (let i = 0; i < 64; i++) {
    const t = i / 63;
    const v = 255 * (0.12 + 0.88 / (1 + (t * 3.4) ** 2));
    data.set([v, v, v, 255], i * 4);
  }
  const texture = new THREE.DataTexture(data, 64, 1);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/** The raised bars on a steel tread: pairs of them, each pair lying across the last. */
function chequer(): THREE.DataTexture {
  const size = 128;
  const high = new Float32Array(size * size);
  for (const [cx, cy, a] of [[32, 32, 0.785], [96, 96, 0.785], [96, 32, -0.785], [32, 96, -0.785]] as const) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const [dx, dy] = [x - cx, y - cy];
        const [u, v] = [(dx * Math.cos(a) + dy * Math.sin(a)) / 27, (dy * Math.cos(a) - dx * Math.sin(a)) / 7.5];
        const d = 1 - (u * u + v * v);
        if (d > 0) high[y * size + x] = Math.sqrt(d) * 5;
      }
    }
  }
  const data = new Uint8Array(size * size * 4);
  const at = (x: number, y: number) => high[((y + size) % size) * size + ((x + size) % size)]!;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = new THREE.Vector3(at(x - 1, y) - at(x + 1, y), at(x, y - 1) - at(x, y + 1), 2.4).normalize();
      data.set([n.x * 127 + 128, n.y * 127 + 128, n.z * 127 + 128, 255], (y * size + x) * 4);
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

/**
 * What shoes and trolleys leave along a kick plate. Hands used to leave
 * something as well, round every pull: prints you could count looked like
 * confetti, and a soft dull patch looked like a photograph out of focus laid
 * over one that was not. Somebody wipes this place down.
 */
function kicked(): THREE.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d context unavailable — nobody has touched the vault");
  const random = dice(23);
  for (let i = 0; i < 90; i++) {
    const [x, y] = [random() * 512, 46 + random() ** 0.7 * 196];
    const long = 8 + random() ** 3 * 150;
    ctx.strokeStyle = random() < 0.7 ? `rgba(18,19,20,${0.08 + random() * 0.34})` : `rgba(226,228,228,${0.1 + random() * 0.24})`;
    ctx.lineWidth = 0.8 + random() ** 3 * 6;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + long / 2, y + (random() - 0.5) * 12, x + long, y + (random() - 0.5) * 16);
    ctx.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** The side of a ramp: a wedge of plate, tall end at nought and gone by `run`. */
function cheek(run: number, high: number, thick: number): THREE.BufferGeometry {
  const wedge = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(-run, 0), new THREE.Vector2(0, high)]);
  return new THREE.ExtrudeGeometry(wedge, { depth: thick, bevelEnabled: false }).translate(0, 0, -thick / 2).rotateY(Math.PI / 2);
}

export function fitVault({ scene, world, palette, scans, keep }: Site): Fitted {
  /** what is built into the first room and never moves: welded, at the end, into one piece of each material */
  const built: THREE.Object3D[] = [];
  /** and what shines, the same way: there is one kind of tube in here, however many of them there are */
  const shining: THREE.Object3D[] = [];
  const stays = (group: THREE.Group) => void built.push(...group.children);
  /** where the room has something now, which is not always where the plan put it */
  const stands = (key: string) => world.things.find((t) => t.key === key)!;
  /** what is between you and the tubes in the floor: how big, and how far off its own middle */
  const between: { of: THREE.Object3D; size: THREE.Vector3; at: THREE.Vector3 }[] = [];
  const hides = (of: THREE.Object3D, w: number, h: number, d: number, z = 0) => between.push({ of, size: new THREE.Vector3(w / 2, (h - 24) / 2, d / 2), at: new THREE.Vector3(0, (h + 24) / 2, z) });
  const steel = satin(keep);
  const cabinet = steel("#8f9495", { rough: 0.5 });
  /** sheet that was belted along its length: what it reflects is drawn out across the grain */
  const belted = steel("#a6abac", { rough: 0.44, turned: true });
  const doors = steel("#b9bcbc", { rough: 0.5, tinted: true });
  const face = steel("#bfc1c1", { rough: 0.42, turned: true });
  const bright = keep(mirrors(new THREE.MeshStandardMaterial({ color: "#d3d5d5", metalness: 1, roughness: 0.24 })));
  const brass = keep(new THREE.MeshStandardMaterial({ color: "#bd9350", metalness: 1, roughness: 0.34 }));
  const dark = keep(new THREE.MeshStandardMaterial({ color: "#2f3436", metalness: 0, roughness: 0.46 }));
  const shadow = keep(new THREE.MeshStandardMaterial({ color: "#141617", metalness: 0, roughness: 0.8 }));
  const white = keep(new THREE.MeshStandardMaterial({ color: "#dfe0dc", metalness: 0, roughness: 0.38 }));
  const zinc = keep(mirrors(new THREE.MeshStandardMaterial({ color: "#b0b4b6", metalness: 1, roughness: 0.6 })));
  /* oxide primer, which is brown: the pipe was a clear red until it was noticed that in here only one thing may be */
  const redLead = keep(new THREE.MeshStandardMaterial({ color: "#4a2c20", metalness: 0, roughness: 0.42 }));
  const cast = keep(finished(scans, "poured-wall", { colour: palette.ceiling, relief: 1.4 }));
  const concrete = keep(finished(scans, "board-marked", { colour: palette.wall, relief: 2 }));
  /** hammered enamel, the green of every filing cabinet of its day */
  const dimples = keep(hammered());
  const enamel = keep(mirrors(new THREE.MeshStandardMaterial({ color: "#4c5a51", metalness: 0, roughness: 0.4, normalMap: dimples, normalScale: new THREE.Vector2(0.28, 0.28) })));
  /* Knocks along an edge of something painted: `h` is how far up from the edge
     they go. Laid just off the face, with the edge along the bottom of it. */
  const chips = keep(new THREE.MeshStandardMaterial({ map: keep(chipped()), roughness: 0.5, metalness: 0.4, transparent: true, depthWrite: false }));
  let knock = 0;
  const knocked = (long: number, h: number) => {
    const g = new THREE.PlaneGeometry(long, h);
    const uv = g.getAttribute("uv") as THREE.BufferAttribute;
    knock += 0.37;
    for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * (long / (h * 8)) + knock);
    return g;
  };

  /* ---------- the tubes: two lines of them, the length of the strongroom ---------- */
  // a tube is far and away the brightest thing in a room it lights: it burns out to white
  const tube = keep(lightSource(palette.light, 7));
  /* Enamel a hand's breadth from a tube is nearly as bright as the tube, and
     the lip of the same reflector is a good deal less: how much is written
     into its corners, and the light it is given is multiplied by it. */
  const falling = keep(fallOff());
  const lit = keep(new THREE.MeshStandardMaterial({ color: "#e6e8e6", emissive: new THREE.Color(palette.light), emissiveIntensity: 1.5, emissiveMap: falling, roughness: 0.5, side: THREE.DoubleSide }));
  lit.userData["source"] = true;
  const batten = (line: Bench, long: number, z: number, y = 0, x = 0) => {
    // the spine it is wired through, and the reflector: two wings folded down either side of the tubes
    line.fix(white, slab(30, 13, long - 1.6, { ease: 2 }), x, y + 6.5, z);
    for (const s of [-1, 1]) {
      const wing = new THREE.PlaneGeometry(22, long - 5).rotateX(Math.PI / 2);
      const uv = wing.getAttribute("uv") as THREE.BufferAttribute;
      if (s < 0) for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - uv.getX(i));
      line.fix(lit, wing, x + s * 21.5, y - 4.6, z, 0, 0, -s * 0.42);
      line.fix(white, slab(23, 1.6, long - 3, { ease: 0.6 }), x + s * 21.7, y - 3.3, z, 0, 0, -s * 0.42);
      line.fix(tube, new THREE.CylinderGeometry(3.5, 3.5, long - 34, 12, 1, true), x + s * 11, y - 7, z, Math.PI / 2);
      for (const end of [-1, 1]) {
        // the holder it plugs into, and the metal cap on the end of the glass
        line.fix(white, slab(10, 15, 6, { ease: 1.6 }), x + s * 11, y - 5.5, z + end * (long / 2 - 9));
        line.fix(cabinet, new THREE.CylinderGeometry(3.7, 3.7, 6, 14, 1, true), x + s * 11, y - 7, z + end * (long / 2 - 15), Math.PI / 2);
      }
    }
    const roof = new THREE.PlaneGeometry(26, long - 5);
    const mid = roof.getAttribute("uv") as THREE.BufferAttribute;
    for (let i = 0; i < mid.count; i++) mid.setX(i, 0.02);
    line.fix(lit, roof, x, y - 0.4, z, Math.PI / 2);
    // the plate that closes each end of it
    for (const end of [-1, 1]) line.fix(white, slab(62, 13, 1.8, { ease: 0.6 }), x, y - 4, z + end * (long / 2 - 1));
  };
  for (const side of [-1, 1]) {
    const line = new Bench(side * LINE.x, LINE.y, LINE.from);
    for (let i = 0; i < LINE.bays; i++) {
      const z = (i + 0.5) * LINE.bay;
      batten(line, LINE.bay - 6, z);
      for (const s of [-1, 1]) {
        line.fix(cabinet, rod(2.1, ROOF - LINE.y - 13, 10), 0, (ROOF - LINE.y + 13) / 2, z + s * (LINE.bay / 2 - 46));
        line.fix(cabinet, spun([[0, 0], [9, 0], [9, 2], [4, 5], [0, 5]], 18, 0.6), 0, ROOF - LINE.y - 5, z + s * (LINE.bay / 2 - 46));
      }
    }
    for (const part of line.hang(scene, [white, lit, tube, cabinet]).children as THREE.Mesh[]) (part.material === lit || part.material === tube ? shining : built).push(part);
    for (const z of HALVES) {
      const down = coneLamp({
        colour: palette.light,
        candela: 700_000,
        at: new THREE.Vector3(side * LINE.x, LINE.y - 14, z),
        to: new THREE.Vector3(side * LINE.x, FLOOR, z),
        /* Half of what it was. It hangs a hand's breadth over the end of the
           block, and from a lamp any wider than this some of what is in the way
           is right under it and some of it is on the floor: there is no one
           distance to soften an edge by, and it broke into saw teeth. */
        size: 29,
        /* And the end of the block is not to be gone looking for from across the
           room. This map is stretched over a whole strongroom: with the search
           as wide as that corner asks for, one reading in sixteen fell on it or
           did not, square by square, and drew teeth on the cases at either side
           and a patch of squares under the trolley. What throws a shadow down
           there is further from the lamp than this. High on the back wall it is
           not: that is lit past the end of the block, a hand's breadth lower
           than the lamp, and with only 160 to go by its great soft shadow there
           was a dark band with an edge to it. */
        clear: 160,
        within: 0.3,
        angle: 1.47,
        soft: 0.12,
        map: 2048,
      });
      scene.add(down, down.target);
    }
  }

  /* ---------- the wall between, and the hole in it ---------- */
  const MOUTH = HOLE.r + 60;
  const through = new Bench();
  // the hole is in the middle of it, so the far face is the near one turned round
  for (const [r, z, facing] of [[HOLE.r + 1, WALL.out, 0], [HOLE.throat + 6, WALL.in, Math.PI]] as const) {
    through.fix(concrete, cutOut([[G.roomX, FLOOR], [G.roomX, ROOF], [-G.roomX, ROOF], [-G.roomX, FLOOR]], r), 0, 0, z, 0, facing);
  }
  stays(through.hang(scene));

  const out = Math.PI / 2; // what is turned about y faces the room
  const frame = new Bench(0, HOLE.y, 0);
  {
    // what it is lined with, narrowing by steps to where the door shuts against it
    const [a, b] = [-WALL.out, -WALL.in];
    /* In the corner of each step is the packing the door closes on to: a black
       bead as thick as a thumb. It is there because it would be, and because a
       bright ledge no wider than that is a dozen squares of a lamp's shadow
       map, and the shadow ran along it in saw teeth. */
    for (const [r, from, to] of [[HOLE.r, -a + 10, -a - 34], [HOLE.r - 7, -a - 34, -a - 74], [HOLE.throat, -a - 74, -b - 12]] as const) {
      frame.fix(face, fanned(spun([[r, from], [r, to]], 160)), 0, 0, 0, out);
    }
    for (const [r, z] of [[HOLE.r, -a - 34], [HOLE.r - 7, -a - 74]] as const) {
      const bead = Array.from({ length: 9 }, (_, i) => new THREE.Vector2(r + 0.6 - 8.6 * Math.sin((i / 8) * out), z - 0.6 + 11 * Math.cos((i / 8) * out)));
      // greased rubber: next to nothing comes off it, whatever is shining on it
      frame.fix(shadow, new THREE.LatheGeometry(bead, 160), 0, 0, 0, out);
    }
    // and the ring round each end of it, bolted to the concrete
    frame.fix(face, fanned(spun([[MOUTH, WALL.out], [MOUTH, WALL.out + 13], [HOLE.r + 32, WALL.out + 13], [HOLE.r + 20, WALL.out + 18], [HOLE.r + 9, WALL.out + 18], [HOLE.r - 0.5, WALL.out + 10]], 160, 2.6)), 0, 0, 0, out);
    frame.fix(face, fanned(spun([[HOLE.throat - 0.5, WALL.in - 12], [HOLE.throat + 46, WALL.in - 12], [HOLE.throat + 46, WALL.in]], 128, 2.2)), 0, 0, 0, out);
    for (let i = 0; i < 28; i++) {
      const t = ((i + 0.5) / 28) * Math.PI * 2;
      const [x, y] = [Math.cos(t) * (MOUTH - 22), Math.sin(t) * (MOUTH - 22)];
      if (y + HOLE.y < FLOOR + 8) continue;
      frame.fix(cabinet, spun([[0, 0], [9.4, 0], [9.4, 2.2], [0, 2.2]], 24, 0.6), x, y, WALL.out + 13, out);
      frame.fix(bright, new THREE.CylinderGeometry(5.8, 6.3, 5, 6), x, y, WALL.out + 17, out, 0, t);
      frame.fix(cabinet, new THREE.CylinderGeometry(4.6, 5, 4, 6), Math.cos(t) * (HOLE.throat + 27), Math.sin(t) * (HOLE.throat + 27), WALL.in - 14, -out);
    }
    // where the bolts go when it is shut
    for (let i = 0; i < 16; i++) {
      const t = ((i + 0.5) / 16) * Math.PI * 2;
      const [c, s] = [Math.cos(t), Math.sin(t)];
      const r = HOLE.throat - 0.6;
      if (s * r + HOLE.y < FLOOR + 40) continue;
      frame.fix(shadow, new THREE.CylinderGeometry(11, 11, 1, 20), c * r, s * r, WALL.in + 14, 0, 0, t - Math.PI / 2);
      frame.fix(brass, spun([[11, -1.4], [15, -1.4], [15, 1.4], [11, 1.4]], 24, 0.5), c * r, s * r, WALL.in + 14, 0, 0, t - Math.PI / 2);
    }
  }
  stays(frame.hang(scene));

  /* A round hole has no floor: a deck across the bottom of it, and a ramp up to
     that from each side, in the plate with the raised bars that boots like. */
  const tread = keep(mirrors(new THREE.MeshStandardMaterial({ color: "#8b9092", metalness: 1, roughness: 0.52, normalMap: keep(chequer()), normalScale: new THREE.Vector2(0.8, 0.8) })));
  const bridge = new Bench();
  {
    const up = 34;
    const half = 92;
    const treads = (w: number, d: number) => {
      const g = new THREE.PlaneGeometry(w, d);
      const uv = g.getAttribute("uv") as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * w) / 26, (uv.getY(i) * d) / 26);
      return g;
    };
    const [z0, z1] = [WALL.in - 16, WALL.out + 20];
    bridge.fix(cabinet, slab(half * 2, 5, z1 - z0, { ease: 1 }), 0, FLOOR + up - 2.7, (z0 + z1) / 2);
    bridge.fix(tread, treads(half * 2 - 3, z1 - z0 - 2), 0, FLOOR + up, (z0 + z1) / 2, -out);
    for (const [z, s] of [[z1, 1], [z0, -1]] as const) {
      const run = 138;
      const slope = Math.atan2(up - 2, run);
      const long = Math.hypot(run, up - 2);
      bridge.fix(cabinet, slab(half * 2, 4, long, { ease: 1 }), 0, FLOOR + up / 2 - 1.6, z + (s * run) / 2, s * slope);
      bridge.fix(tread, treads(half * 2 - 3, long - 2), 0, FLOOR + up / 2 + 0.7, z + (s * run) / 2, -out + s * slope);
      for (const x of [-half + 2, half - 2]) bridge.fix(cabinet, cheek(run, up - 4, 3), x, FLOOR, z, 0, s > 0 ? 0 : Math.PI);
      // the hinge it folds up on
      for (let k = -3; k <= 3; k++) bridge.fix(cabinet, new THREE.CylinderGeometry(2.8, 2.8, 22, 12), k * 25, FLOOR + up - 0.4, z, 0, 0, out);
    }
  }
  stays(bridge.hang(scene, [tread]));

  /* ---------- the door, standing open ----------
     Hung on a post at the side of the hole, and swung back until you can see
     what it does when it is shut: the works are on the inside of it. */
  const HINGE = { x: -(HOLE.r + 72), z: WALL.out + 34 } as const;
  const swung = (stands("round-door").rot * Math.PI) / 180;
  const leaf = new Bench(HINGE.x, HOLE.y, HINGE.z, swung);
  {
    const middle = -(HOLE.r + 72);
    // the plug: a fat stepped disc, narrower towards the works, ground to fit the steps in the wall
    leaf.fix(face, fanned(spun([[0, -84], [HOLE.r - 16, -84], [HOLE.r - 2, -76], [HOLE.r - 2, -42], [HOLE.r - 7, -42], [HOLE.r - 7, -14], [HOLE.throat + 2, -14], [HOLE.throat + 2, 12], [HOLE.throat - 2, 12], [HOLE.throat - 2, 34], [HOLE.throat - 20, 34]], 128, 2)), middle, 0, 0, out);
    // it is hung from behind, on two arms as thick as a leg that come round to the post
    for (const y of [-122, 122]) {
      leaf.fix(enamel, slab(262, 54, 34, { ease: 5 }), middle + 172, y, -100);
      leaf.fix(enamel, slab(44, 54, 96, { ease: 5 }), 14, y, -62);
      leaf.fix(enamel, spun([[17.6, -36], [33, -36], [33, 36], [17.6, 36]], 40, 3), 0, y, 0);
      for (const x of [70, 120, 170]) leaf.fix(cabinet, new THREE.CylinderGeometry(9, 9.6, 6, 6), middle + x, y, -120, out);
      for (const e of [-1, 1]) leaf.fix(brass, spun([[17.4, -3], [24, -3], [24, 3], [17.4, 3]], 32, 1), 0, y + e * 40, 0);
    }
  }
  stays(leaf.hang(scene));
  {
    // the works, made at their own size and let into the face of it
    const works = new Bench(-(HOLE.r + 72), 0, 0, 0);
    const k = (HOLE.throat - 4) / 186.4;
    const w = works;
    w.fix(face, fanned(spun([[186.4, 20], [186.4, 30], [170, 30], [170, 42], [20, 42]], 128, 2)), 0, 0, 0, out);
    const BOLTS = 16;
    for (let i = 0; i < BOLTS; i++) {
      const a = (i / BOLTS) * Math.PI * 2 + Math.PI / BOLTS;
      const [c, s] = [Math.cos(a), Math.sin(a)];
      const spin = a - Math.PI / 2;
      const on = (r: number): [number, number] => [c * r, s * r];
      const [bx, by] = on(158);
      // drawn back, as they have to be with the door open: a thumb's length of each shows past the rim
      w.fix(bright, spun([[0, -46], [8.4, -46], [8.4, 40], [7, 42], [0, 42]], 24, 1.6), bx, by, 55, 0, 0, spin);
      const [gx, gy] = on(152);
      w.fix(cabinet, slab(30, 26, 25, { ease: 2.4 }), gx, gy, 54, 0, 0, spin);
      for (const r of [166.5, 137.5]) {
        const [x, y] = on(r);
        w.fix(brass, spun([[8.8, -2], [11.6, -2], [11.6, 2], [8.8, 2]], 24, 0.8), x, y, 55, 0, 0, spin);
      }
      // the arm that throws it, from the ring in the middle
      const [ax, ay] = on(92);
      w.fix(bright, slab(9, 46, 5, { ease: 1.4 }), ax, ay, 62, 0, 0, spin);
      for (const r of [73, 111]) {
        const [x, y] = on(r);
        w.fix(brass, spun([[0, 0], [4.4, 0], [4.4, 4], [0, 4]], 14, 0.8), x, y, 64, out);
      }
      for (const s2 of [-1, 1]) w.fix(shadow, new THREE.CylinderGeometry(1.9, 1.9, 2, 6), gx - s * s2 * 11.4, gy + c * s2 * 11.4, 67, out);
    }
    w.fix(cabinet, spun([[82, 41], [82, 60], [60, 60], [60, 41]], 72, 1.6), 0, 0, 0, out);
    // the boss, and a wheel to turn it by
    w.fix(bright, spun([[0, 41], [34, 41], [34, 58], [22, 62], [15, 66], [15, 92], [20, 94], [20, 106], [0, 106]], 48, 2), 0, 0, 0, out);
    w.fix(brass, spun([[0, 0], [13, 0], [13, 3], [9, 6], [0, 7]], 32, 1.2), 0, 0, 106, out);
    w.fix(bright, new THREE.TorusGeometry(66, 4.6, 14, 72), 0, 0, 100);
    for (let i = 0; i < 5; i++) {
      const spin = (i / 5) * Math.PI * 2 + 0.31 - Math.PI / 2;
      w.fix(bright, spun([[0, 16], [4.6, 16], [3.4, 62], [3.6, 72], [0, 72]], 14, 1), 0, 0, 100, 0, 0, spin);
      w.fix(brass, spun([[0, 70], [4.4, 70], [6.4, 80], [5.4, 99], [0, 101]], 16, 2.4), 0, 0, 100, 0, 0, spin);
    }
    w.hang(leaf.group);
    w.group.scale.setScalar(k);
    stays(w.group);
  }
  // the post it all hangs from, fixed to the wall top and bottom
  const post = new Bench(HINGE.x, HOLE.y, HINGE.z);
  {
    post.fix(cabinet, spun([[0, FLOOR - HOLE.y], [17, FLOOR - HOLE.y], [17, 214], [0, 214]], 32, 2));
    for (const y of [-196, 196]) {
      post.fix(enamel, slab(56, 40, 40, { ease: 4 }), 0, y, -15);
      post.fix(enamel, slab(92, 74, 9, { ease: 2 }), 0, y, -29);
      for (const x of [-34, 34]) for (const t of [-24, 24]) post.fix(bright, new THREE.CylinderGeometry(5, 5.4, 5, 6), x, y + t, -22, out);
    }
  }
  stays(post.hang(scene));

  /* ---------- safe-deposit boxes ---------- */
  const brasses = plates();
  const plate = keep(
    new THREE.MeshStandardMaterial({ map: keep(brasses.colour), metalnessMap: keep(brasses.finish), roughnessMap: brasses.finish, metalness: 1, roughness: 1 }),
  );
  const LOCK = PLATE.across * PLATE.down - 1;
  let number = 0;
  const wear = dice(1931);
  /** everything made of steel that never moves: welded, at the end, into one piece of each kind */
  const standing: THREE.Object3D[] = [];
  const KINDS = Object.keys(NESTS) as (keyof typeof NESTS)[];
  const CROWN = STACK.foot + STACK.hands * HAND;

  /**
   * A run of nests in its steel surround, filling a stretch of wall this long.
   * `open` is the box somebody has got out: which nest, and which door in it.
   * `back` is how far its foot stops short of each end, where it turns a corner.
   */
  const bank = (x: number, z: number, facing: number, run: number, open?: readonly [number, number], back = 0) => {
    const count = Math.floor((run - 8) / NEST);
    if (count < 1) return;
    const b = new Bench(x, FLOOR, z, facing);
    const wide = count * NEST;
    const tall = STACK.hands * HAND;
    const { foot, head } = STACK;
    const deep = 34;
    b.fix(shadow, slab(run - back * 2, foot, deep - 12, { ease: 1 }), 0, foot / 2, (deep - 12) / 2);
    b.fix(shadow, slab(wide + 3, tall + 10, deep, { ease: 1.6 }), 0, foot + tall / 2 + 3, deep / 2);
    // the surround: a stile either side to make up the length, a sill, a head
    const spare = (run - wide) / 2;
    for (const s of [-1, 1]) b.fix(cabinet, slab(spare - 0.6, tall + 18, deep + 8, { ease: 1.8, grain: "y" }), s * (wide / 2 + spare / 2 + 0.3), foot + tall / 2 + 5, (deep + 8) / 2);
    b.fix(belted, slab(run - 0.6, 8, deep + 14, { ease: 1.8 }), 0, foot - 2.5, (deep + 14) / 2);
    b.fix(belted, slab(run - 0.6, head, deep + 14, { ease: 2.4 }), 0, foot + tall + head / 2 + 2, (deep + 14) / 2);
    let last = -1;
    for (let n = 0; n < count; n++) {
      let pick = Math.floor(wear() * KINDS.length);
      if (pick === last) pick = (pick + 1) % KINDS.length;
      last = pick;
      const kind = KINDS[pick]!;
      const left = -wide / 2 + n * NEST;
      if (n) b.fix(cabinet, slab(3.4, tall, 9, { ease: 0.9 }), left, foot + tall / 2, deep + 4);
      let top = foot + tall;
      let nth = 0;
      for (const [high, across] of NESTS[kind]) {
        const h = high * HAND;
        const inner = NEST - 4.6;
        const w = inner / across;
        for (let i = 0; i < across; i++) {
          const cx = left + 2.3 + w * (i + 0.5);
          const cy = top - h / 2;
          const mine = number++;
          const ajar = open && open[0] === n && open[1] === nth;
          nth++;
          // where it is hung, and how far round it has swung: never quite none, and no two show you the same bit of a tube
          const swing = ajar ? -1.72 : (wear() - 0.5) * 0.022;
          const lean = (wear() - 0.5) * 0.016;
          const [px, pz] = [cx - w / 2 + 1, deep + 6];
          const on = (material: THREE.Material, piece: THREE.BufferGeometry, dx: number, dy: number, dz: number) => {
            piece.translate(w / 2 - 1 + dx, dy, dz);
            b.fix(material, piece, px, cy, pz, lean, swing);
          };
          const [dw, dh] = [w - 1.9, h - 1.9];
          // a few have been replaced since, and are newer than their neighbours
          on(doors, hatch(dw, dh, (0.74 + wear() * 0.26) * (wear() < 0.04 ? 0.72 : 1), wear() * 9), 0, 0, 0);
          const small = w < 40;
          const plateAt = small ? -w / 2 + 7.4 : -w / 2 + 12;
          on(plate, brasses.at(mine % LOCK, new THREE.PlaneGeometry(small ? 10.6 : 14, small ? 5.3 : 7)), plateAt, h > 40 ? h / 2 - 13 : 0, 0.4);
          const r = small ? 2 : 2.4;
          for (const dx of small ? [-9.4, -4.4] : [-15, -7.5]) {
            const nose = new THREE.CylinderGeometry(r, r * 1.12, 1.6, 12, 1, true);
            const around = nose.getAttribute("uv") as THREE.BufferAttribute;
            for (let k = 0; k < around.count; k++) around.setXY(k, 0.03, 0.03);
            on(plate, brasses.at(LOCK, nose.rotateX(Math.PI / 2)), w / 2 + dx, 0, 0.8);
            const front = new THREE.CircleGeometry(r, 12);
            const pic = front.getAttribute("uv") as THREE.BufferAttribute;
            // a square's worth out of an oblong cell
            for (let k = 0; k < pic.count; k++) pic.setX(k, 0.25 + pic.getX(k) * 0.5);
            on(plate, brasses.at(LOCK, front), w / 2 + dx, 0, 1.6);
          }
          if (w > 50) for (const s of [-1, 1]) on(dark, rod(1.5, 10, 6), -dw / 2 + 0.6, s * (h / 2 - 11), -0.4);
          if (ajar) {
            // its tin, drawn a hand's breadth out
            b.fix(cabinet, slab(w - 9, h - 8, 44, { ease: 1.4 }), cx, cy - 1, deep + 0.5);
            b.fix(bright, new THREE.TorusGeometry(5.5, 1.1, 8, 20, Math.PI), cx, cy + 1, deep + 23, 0, 0, Math.PI);
          }
        }
        top -= h;
      }
    }
    /* the carcass throws the shadow, from just inside its own edges: a flat run
       of doors lit along its face has only a ragged one of its own to add */
    standing.push(...b.hang(scene, [plate, bright, doors, cabinet]).children);
  };

  /* ---------- the canon's own steel ----------
     Pressed and folded, not joined: two-millimetre sheet with its edges turned
     back, flush doors you put your fingers into, a plate to kick, and a strip
     of light in the hood. The boards are where the cases already are. */
  /* Half as bright as the tubes overhead, which is as white, and with half the
     glow round it: any more and it lay over the top row like a veil, and black
     card was grey. */
  const strip = keep(lightSource(palette.light, 2.5));
  /* The back of a bay is sprayed, not bare. Bare, it was a mirror with nothing
     in front of it but the backs of the cases, and the gap over the lower row
     was a slot cut through to nothing. */
  const liner = steel("#aeb3b0", { rough: 0.7 });
  liner.metalness = 0.12;
  liner.onBeforeRender = () => {};
  const scuffed = steel("#83888a", { rough: 0.66 });
  const cases = world.units.filter((u) => u.furniture === "shelf");
  const grime = keep(new THREE.MeshStandardMaterial({ map: keep(kicked()), roughness: 0.62, transparent: true, depthWrite: false }));
  const scuffs = (w: number, h: number, turn_ = 0) => {
    const g = new THREE.PlaneGeometry(w, h);
    const uv = g.getAttribute("uv") as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, turn_ ? 1 - uv.getX(i) : uv.getX(i), uv.getY(i) * 0.96 + 0.02);
    return g;
  };
  for (const unit of cases) {
    const { width: w, height: h, rows } = unit;
    const s0 = new Bench(unit.fx, -unit.fy, unit.fz, (unit.rot * Math.PI) / 180);
    const front = 75;
    const foot = FLOOR + unit.fy;
    const top = h / 2;
    /* Two cheeks from the floor to the hood, and the flange each has turned in
       along its front. The flange keeps its shadow to itself: a finger in front
       of the last case in a row and under a lamp that is nearly over it, what it
       threw was one square of the lamp's map wide, and broken: a row of dashes
       down the end of the band, like a fault in the printing. */
    const turnedIn = new Bench(unit.fx, -unit.fy, unit.fz, (unit.rot * Math.PI) / 180);
    for (const s of [-1, 1]) {
      s0.fix(belted, slab(6, top + 10 - foot, 150, { ease: 1, grain: "z" }), s * (w / 2 + 6), (top + 10 + foot) / 2, 0);
      turnedIn.fix(belted, slab(19, top + 6 - foot - 9, 5, { ease: 1.4, grain: "x" }), s * (w / 2 + 0.5), (top + 6 + foot + 9) / 2, front + 1);
      // spot welds down it, ground nearly flush
      for (let y = foot + 60; y < top - 10; y += 58) s0.fix(cabinet, spun([[2.8, 0], [2.4, 0.7], [0, 1]], 12, 0.2), s * (w / 2 + 3), y, front + 3.4, out);
    }
    // one against a side wall is let into it: its back is in front of the concrete, not buried behind it
    const deepest = unit.rot ? -22 : -69;
    s0.fix(liner, sheet(w + 6, h + 8), 0, 0, deepest);
    for (let i = 1; i < Math.round(w / 82); i++) s0.fix(liner, slab(5, h, 3, { ease: 1.4 }), -w / 2 + (w * i) / Math.round(w / 82), 0, deepest + 1.6);
    // a board under every row: a tray, with its front edge folded down and back so that nobody cuts a hand on it
    for (let r = 0; r < rows; r++) {
      const last = r === rows - 1;
      const y = top - (h / rows) * (r + 1) + (last ? 8 : 6);
      s0.fix(belted, slab(w + 4, 4, 142, { ease: 0.8, grain: "x" }), 0, y - 2, 1);
      s0.fix(belted, slab(w - 17, 19, 3.4, { ease: 1.2, grain: "x" }), 0, y - 9, front + 1.6);
      // and every place on it has a number, stamped
      const cols = Math.ceil(unit.sleeves.length / rows);
      for (let c = 0; c < cols; c++) {
        const sleeve = unit.sleeves[r * cols + c];
        // the lowest board is nearly all behind the sill: its numbers are on the panel under that
        if (sleeve) s0.fix(plate, brasses.at((number++ * 7) % LOCK, new THREE.PlaneGeometry(22, 11)), sleeve.left + unit.slot.w / 2 - w / 2, last ? -top - 10.5 : y - 8.5, front + (last ? 10.9 : 3.5));
      }
    }
    // the hood: it stands out over the top row, and the light is in it
    const deep = 206;
    const over = front + 44;
    s0.fix(belted, slab(w + 22, 5, deep, { ease: 1.4, grain: "x" }), 0, top + 32, over - deep / 2);
    s0.fix(belted, slab(w + 22, 17, 4.4, { ease: 1.4, grain: "x" }), 0, top + 26, over - 1);
    for (const s of [-1, 1]) s0.fix(belted, slab(4.4, 26, 50, { ease: 1.2 }), s * (w / 2 + 9), top + 21, over - 25);
    // the inside of the hood is the same enamel as a reflector's, half way out to its lip
    const under = new THREE.PlaneGeometry(w + 12, 40);
    const from_ = under.getAttribute("uv") as THREE.BufferAttribute;
    for (let i = 0; i < from_.count; i++) from_.setX(i, 0.46);
    s0.fix(lit, under, 0, top + 29, over - 24, out);
    s0.fix(white, slab(w - 6, 7, 11, { ease: 1.4 }), 0, top + 25, over - 14);
    s0.fix(strip, new THREE.CylinderGeometry(3.6, 3.6, w - 34, 12, 1, true), 0, top + 15.5, over - 14, 0, 0, out);
    for (const s of [-1, 1]) {
      s0.fix(white, slab(7, 16, 11, { ease: 1.6 }), s * (w / 2 - 9), top + 18, over - 14);
      s0.fix(cabinet, new THREE.CylinderGeometry(3.8, 3.8, 7, 14, 1, true), s * (w / 2 - 16), top + 15.5, over - 14, 0, 0, out);
    }
    // a low one leaves a gap in the wall of boxes: a blank panel, and the head carried across it
    if (unit.rot) {
      const [from, to] = [top + 35, FLOOR + CROWN + STACK.head + 2 + unit.fy];
      if (to - from > 40) {
        s0.fix(belted, slab(w + 22, to - from - STACK.head, 6, { ease: 1.6, grain: "x" }), 0, (from + to - STACK.head) / 2, 6);
        s0.fix(belted, slab(w + 23, STACK.head, 48, { ease: 2.4 }), 0, to - STACK.head / 2, -6);
        for (const x of [-w / 2 + 4, w / 2 - 4]) for (const y of [from + 14, to - STACK.head - 14]) s0.fix(bright, spun([[0, 0], [4, 0], [3.4, 1.4], [0, 2.2]], 16, 0.4), x, y, 9, out);
      }
    }
    // under the last board: a front that comes out to take the name, doors in it if there is the height, and the plate to kick
    const sill = -top + 2;
    const panel = sill - foot;
    s0.fix(belted, slab(w + 18, 4, 20, { ease: 1.2, grain: "x" }), 0, sill, front + 3);
    const named = Math.min(panel - 8, 100);
    s0.fix(belted, slab(w + 18, named, 5, { ease: 1.4, grain: "x" }), 0, sill - named / 2, front + 8);
    const lower = panel - named - 34;
    if (lower > 40) {
      const leaves = Math.max(2, Math.round(w / 200));
      const wide = (w + 18) / leaves;
      for (let i = 0; i < leaves; i++) {
        const x = -(w + 18) / 2 + wide * (i + 0.5);
        const y = foot + 32 + lower / 2;
        s0.fix(belted, slab(wide - 2.6, lower - 2.6, 5, { ease: 1.4, grain: "x" }), x, y, front + 8);
        const pull = x + (i % 2 ? -1 : 1) * (wide / 2 - 26);
        s0.fix(shadow, slab(24, 11, 1.4, { ease: 0.5 }), pull, y + lower * 0.22, front + 10.2);
        s0.fix(bright, slab(27, 3, 4, { ease: 1 }), pull, y + lower * 0.22 + 6.6, front + 11.4);
        s0.fix(grime, scuffs(wide - 8, 30, i % 2), x, foot + 48, front + 10.7);
      }
    }
    if (panel - named > 12) s0.fix(scuffed, slab(w + 8, Math.min(30, panel - named), 5, { ease: 1.2, grain: "x" }), 0, foot + Math.min(30, panel - named) / 2, front - 2);
    s0.fix(grime, scuffs(w + 14, 34), 0, foot + Math.max(panel - named, 8) + 16, front + 10.6);
    s0.fix(shadow, slab(w + 4, 12, 130, { ease: 1 }), 0, foot + 6, 0);
    s0.hang(scene, [plate, lit, strip, white, grime]);
    standing.push(...turnedIn.hang(scene, [belted]).children);
    for (const part of s0.group.children as THREE.Mesh[]) (part.material === lit || part.material === strip ? shining : standing).push(part);
    /* What the strip gives the top row, which is close under the ceiling and
       had the least of the tubes. Too near and too small to need a shadow. */
    const lamps = w > 420 ? 2 : 1;
    for (let i = 0; i < lamps; i++) {
      const glow = new THREE.PointLight(new THREE.Color(palette.light), 5_500, 420, 2);
      glow.position.set(lamps === 1 ? 0 : (i - 0.5) * w * 0.5, top + 14, over + 6).applyAxisAngle(new THREE.Vector3(0, 1, 0), s0.group.rotation.y).add(s0.group.position);
      scene.add(glow);
    }
  }

  /* The walls of the strongroom are boxes from the floor to the pipes, with the
     canon's own cases let into them: what a case leaves of its wall is filled. */
  const [z0, z1] = [G.backZ + 36, WALL.in - 14];
  for (const s of [-1, 1]) {
    const here = cases.find((u) => u.rot !== 0 && Math.sign(u.fx) === s);
    const spans = here ? [[z0, here.fz - here.width / 2 - 12], [here.fz + here.width / 2 + 12, z1]] as const : [[z0, z1]] as const;
    for (const [a, b] of spans) bank(s * G.roomX, (a + b) / 2, (-s * Math.PI) / 2, b - a, s < 0 && b === z1 ? [1, 9] : undefined);
  }
  bank(0, G.backZ, 0, G.roomX * 2 - 80);
  for (const s of [-1, 1]) bank(s * (HOLE.throat + 60 + (G.roomX - 60 - HOLE.throat - 60) / 2), WALL.in, Math.PI, G.roomX - 60 - HOLE.throat - 60);
  // the old ones, from before there was a round door, are still out here
  bank(650, G.frontZ, Math.PI, 566);

  /* The case in the middle is let into a block of them: a stack either side of
     it if it leaves the room, two down each end, and all of the back. */
  const island = cases.find((u) => u.rot === 0);
  if (island) {
    const block = stands("block");
    const [far, near] = [block.z - block.depth / 2 + 42, island.fz + 40];
    const core = put(slab(block.width - 90, CROWN - 8, near - far - 60, { ease: 1 }), shadow, 0, FLOOR + CROWN / 2 - 4, (near - 150 + far) / 2);
    core.scale.z = 0.62;
    scene.add(core);
    const middle = new THREE.Object3D();
    middle.position.set(block.x, FLOOR, block.z);
    scene.add(middle);
    hides(middle, block.width - 46, 580, 250, 20);
    bank(0, far, Math.PI, block.width - 84);
    const beside = (block.width - island.width - 24) / 2;
    for (const s of [-1, 1]) {
      bank(s * (block.width / 2 - 42), (near + far) / 2 - 1, (s * Math.PI) / 2, near - far + 80, undefined, 18);
      const x = s * (island.width / 2 + 12 + beside / 2);
      if (beside > NEST + 8) bank(x, near, 0, beside);
      else if (beside > 2) scene.add(put(slab(beside, CROWN + STACK.head, 42, { ease: 2, grain: "y" }), belted, x, FLOOR + (CROWN + STACK.head) / 2 + 1, near + 21));
    }
  }

  built.push(...standing);
  weld(scene, shining);
  for (const o of scene.children) if ([lit, tube, strip].some((m) => m === (o as THREE.Mesh).material)) dimmed(o as THREE.Mesh);

  /* ---------- what the loose ones came down in ----------
     A steel trolley, low, with a rail to push it by. */
  const loose = world.units.find((u) => u.furniture === "crate");
  if (loose) {
    const { width: w, height: h } = loose;
    const t = new Bench(loose.fx, -loose.fy, loose.fz, (loose.rot * Math.PI) / 180);
    const deck = -h / 2 + 19;
    const [wide, deep] = [w + 22, 104];
    t.fix(cabinet, slab(wide, 5, deep, { ease: 1.4, grain: "x" }), 0, deck, 0);
    for (const s of [-1, 1]) t.fix(enamel, slab(wide + 2, 13, 4, { ease: 1.4 }), 0, deck - 1, s * (deep / 2 - 1));
    // sheet sides, cut down towards the front so that you can get at what is in it
    const high = h * 0.86;
    t.fix(enamel, slab(wide, high, 3, { ease: 1 }), 0, deck + high / 2, -deep / 2 + 4);
    t.fix(cabinet, spun([[0, -wide / 2 - 2], [3.6, -wide / 2 - 2], [3.6, wide / 2 + 2], [0, wide / 2 + 2]], 14, 1), 0, deck + high, -deep / 2 + 4, 0, 0, out);
    for (const s of [-1, 1]) {
      const side = new THREE.Shape([[-deep / 2 + 4, 0], [deep / 2 - 2, 0], [deep / 2 - 2, 34], [deep / 2 - 30, high * 0.6], [-deep / 2 + 4, high]].map(([a, b]) => new THREE.Vector2(a, b)));
      t.fix(enamel, new THREE.ExtrudeGeometry(side, { depth: 2.4, bevelEnabled: true, bevelSize: 0.8, bevelThickness: 0.8, bevelSegments: 1 }).rotateY(-out).translate(1.2, 0, 0), s * (wide / 2 - 1.4), deck + 2, 0);
    }
    t.fix(enamel, slab(wide, 26, 3, { ease: 1.2 }), 0, deck + 13, deep / 2 - 3);
    t.fix(chips, knocked(wide - 4, 13), 0, deck + 6, deep / 2 - 1.2);
    for (const s of [-1, 1]) {
      t.fix(chips, knocked(deep - 8, 20), s * (wide / 2 + 1), deck + 13, 0, 0, s * out);
      t.fix(grime, scuffs(deep - 14, 30, s > 0 ? 1 : 0), s * (wide / 2 + 1.2), deck + 20, 0, 0, s * out);
    }
    // the card's own rail, up from the sides
    const card = h / 2 + 14;
    for (const s of [-1, 1]) t.fix(cabinet, rod(2.6, card - deck - 20, 12), s * (wide / 2 + 3), (card + deck + 20) / 2, 24);
    t.fix(cabinet, rod(2.6, wide + 8, 12), 0, card, 24, 0, 0, out);
    // four castors, none of them pointing quite the same way
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const [x, z, turned_] = [sx * (wide / 2 - 14), sz * (deep / 2 - 14), sx * 0.5 + sz * 0.9 + 0.3];
        t.fix(cabinet, slab(15, 3, 15, { ease: 0.8 }), x, deck - 4, z, 0, turned_);
        for (const s of [-1, 1]) t.fix(cabinet, slab(1.6, 13, 11, { ease: 0.5 }), x + Math.cos(turned_) * s * 4.6, deck - 10, z - Math.sin(turned_) * s * 4.6, 0, turned_);
        t.fix(shadow, new THREE.CylinderGeometry(7.6, 7.6, 6, 20).rotateZ(out), x, -h / 2 + 7.6, z, 0, turned_);
      }
    }
    // the rail
    const [rx, ry] = [-wide / 2 - 26, -h / 2 + 184];
    const bend = new THREE.CatmullRomCurve3([[-wide / 2 + 4, deck + 6, -deep / 2 + 10], [-wide / 2 - 14, deck + 90, -deep / 2 + 10], [rx, ry - 14, -deep / 2 + 10], [rx - 2, ry, -deep / 2 + 24], [rx - 2, ry, deep / 2 - 24], [rx, ry - 14, deep / 2 - 10], [-wide / 2 - 14, deck + 90, deep / 2 - 10], [-wide / 2 + 4, deck + 6, deep / 2 - 10]].map(([x, y, z]) => new THREE.Vector3(x, y, z)), false, "catmullrom", 0.12);
    t.fix(cabinet, new THREE.TubeGeometry(bend, 90, 3.4, 12));
    t.group.userData["movable"] = "crate";
    t.hang(scene, [chips, grime]);
    // its middle is half its height up
    const under = new THREE.Object3D();
    under.position.y = -h / 2;
    t.group.add(under);
    hides(under, wide, 200, deep);
  }

  /* ---------- the first room ----------
     Lit by one lamp over the round doorway: warm, and not much
     of it, so that what is beyond is what you look at. */
  const filament = keep(lightSource("#ffd09a", 9));
  const lining = keep(new THREE.MeshStandardMaterial({ color: "#efe6d4", emissive: "#ffd6a0", emissiveIntensity: 2.3, emissiveMap: falling, roughness: 0.5, side: THREE.DoubleSide }));
  lining.userData["source"] = true;
  /** how far from the bulb each corner of a lining is, from beside it (0) to the lip (1) */
  const away = (piece: THREE.BufferGeometry, far: (u: number) => number) => {
    const uv = piece.getAttribute("uv") as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setX(i, far(uv.getX(i)));
    return piece;
  };
  /* An opal globe is brightest where you look straight through it at the lamp,
     and goes down towards its edge, and warmer, where you look through the most
     glass. Without that it is a hole in the picture. */
  const opalled = (strength: number) => {
    const glass = keep(lightSource("#ffdcb0", strength));
    glass.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <emissivemap_fragment>",
        /* glsl */ `#include <emissivemap_fragment>
	float through = pow( saturate( dot( normal, normalize( vViewPosition ) ) ), 1.3 );
	totalEmissiveRadiance *= mix( vec3( 0.26, 0.19, 0.12 ), vec3( 1.0 ), through );`,
      );
    };
    return glass;
  };
  const opal = opalled(2.8);
  {
    // a dish of enamelled iron on a bent pipe, the kind that hangs over a loading bay
    const at = { y: 296, z: WALL.out + 84 } as const;
    const lamp = new Bench(0, at.y, at.z);
    const dish = [[45, 0], [45, 1.6], [40, 9], [27, 19], [13, 26], [11, 40], [0, 42]] as const;
    lamp.fix(enamel, spun(dish, 48, 1.2));
    const shell = spun(dish.slice(1, 5).map(([r, y]) => [r - 1.2, y - 1] as const).reverse(), 48, 1);
    const run = Math.max(...Array.from({ length: shell.getAttribute("uv").count }, (_, i) => shell.getAttribute("uv").getX(i)));
    lamp.fix(lining, away(shell, (u) => u / run));
    // it is closed at the top, round the lampholder, and rolled over a wire at the lip
    lamp.fix(lining, away(new THREE.CircleGeometry(12.4, 32), () => 0.1), 0, 25.4, 0, out);
    lamp.fix(enamel, new THREE.TorusGeometry(45, 1.7, 10, 64), 0, 0.6, 0, out);
    lamp.fix(filament, new THREE.SphereGeometry(9.5, 24, 16).scale(1, 1.2, 1), 0, 13, 0);
    const neck = new THREE.CatmullRomCurve3([[0, 40, 0], [0, 54, 0], [0, 62, -14], [0, 58, -46], [0, 46, -84]].map(([x, y, z]) => new THREE.Vector3(x, y, z)));
    lamp.fix(enamel, new THREE.TubeGeometry(neck, 32, 4, 14));
    lamp.fix(enamel, spun([[0, 0], [17, 0], [17, 4], [8, 8], [0, 8]], 28, 1), 0, 46, -84, out);
    stays(lamp.hang(scene, [filament, lining, enamel]));
    const down = coneLamp({ colour: "#ffd2a0", candela: 260_000, at: new THREE.Vector3(0, at.y + 8, at.z), to: new THREE.Vector3(0, FLOOR, at.z + 40), size: 22, angle: 1.3, soft: 0.45, map: 1024, clear: 45 });
    scene.add(down, down.target);

    /* What lights the room itself is an opal globe on a rod, the kind that was
       in every bank and every school: it shines every way there is, the walls
       and the ceiling included, and what stands under it stands on its shadow. */
    const ball = { x: 40, y: 262, z: 440, r: 34 } as const;
    const pendant = new Bench(ball.x, ball.y, ball.z);
    pendant.fix(opal, new THREE.SphereGeometry(ball.r, 40, 26, 0, Math.PI * 2, 0.34).scale(1, 0.94, 1));
    pendant.fix(brass, spun([[0, 26], [15.4, 26], [16.6, 28], [16.6, 33], [12, 40], [5, 43], [3, 47], [0, 47]], 36, 1));
    pendant.fix(brass, rod(2.4, ROOF - ball.y - 50, 12), 0, (ROOF - ball.y + 46) / 2, 0);
    pendant.fix(brass, spun([[0, 0], [5, 0], [17, 8], [17, 11], [0, 11]], 32, 1), 0, ROOF - ball.y - 11, 0);
    stays(pendant.hang(scene, [opal, brass]));
    scene.add(bareLamp({ colour: "#ffd6a6", candela: 210_000, at: new THREE.Vector3(ball.x, ball.y, ball.z), size: ball.r, map: 1024, clear: 60 }));

    // and a little one over the noticeboard, so that you can read what is on it
    const { board } = world;
    const over = new Bench(board.fx, -board.fy + board.height / 2 + 36, board.fz, (board.rot * Math.PI) / 180);
    over.fix(brass, spun([[0, 0], [9, 0], [9, 2.4], [4, 4], [0, 4]], 22, 0.6), 0, 0, 0, out);
    over.fix(brass, rod(2, 40, 10), 0, 0, 22, out);
    over.fix(brass, new THREE.CylinderGeometry(7.5, 7.5, 130, 20, 1, true, -out, Math.PI).rotateZ(out), 0, -2, 44);
    for (const s of [-1, 1]) over.fix(brass, new THREE.CylinderGeometry(7.5, 7.5, 2, 20).rotateZ(out), s * 65, -2, 44);
    over.fix(filament, new THREE.CylinderGeometry(2.6, 2.6, 118, 12).rotateZ(out), 0, -3, 44);
    stays(over.hang(scene, [brass, filament]));
    // turned down at the card. shining every way there is, it lit the wall behind it more than what it was hung there for
    const reading = new THREE.SpotLight(new THREE.Color("#ffd3a0"), 105_000, 620, 1.12, 0.9, 2);
    over.group.updateWorldMatrix(true, false);
    over.group.localToWorld(reading.position.set(0, -12, 54));
    over.group.localToWorld(reading.target.position.set(0, -36 - board.height * 1.05, 6));
    scene.add(reading, reading.target);
  }

  /* ---------- the way in ---------- */
  const entry = new Bench(0, FLOOR, G.frontZ, Math.PI);
  {
    const [w, h] = [226, 432];
    for (const s of [-1, 1]) entry.fix(cabinet, slab(22, h + 2, 26, { ease: 2.4 }), s * (w / 2 + 11), (h + 2) / 2, 13);
    entry.fix(cabinet, slab(w + 44, 22, 26.8, { ease: 2.4 }), 0, h + 13, 13.4);
    // the stop it shuts against: without it the crack round the door is a line of lit wall
    entry.fix(dark, slab(w + 6, h + 6, 3), 0, (h + 6) / 2, 3.4);
    entry.fix(enamel, slab(w - 3, h - 4, 14, { ease: 2 }), 0, h / 2, 9);
    for (const y of [70, 216, 362]) entry.fix(enamel, slab(w - 34, 116, 5, { ease: 2 }), 0, y, 17);
    entry.fix(scuffed, slab(w - 16, 34, 2.4, { ease: 0.8, grain: "x" }), 0, 22, 20.4);
    entry.fix(grime, scuffs(w - 18, 32), 0, 22, 21.8);
    entry.fix(chips, knocked(h - 60, 20), w / 2 - 12, h / 2 + 18, 16.4, 0, 0, out);
    entry.fix(chips, knocked(w - 20, 16), 0, 47, 19.7);
    // the plate you push it by, brass once and brass still where people push it
    entry.fix(brass, slab(26, 92, 2, { ease: 1 }), w / 2 - 24, 214, 19.6);
    // three hinges, each a pin through five knuckles
    for (const y of [64, 216, 368]) {
      for (let k = -2; k <= 2; k++) entry.fix(cabinet, spun([[0, -4.4], [4.6, -4.4], [4.6, 4.4], [0, 4.4]], 18, 0.7), -w / 2 - 0.5, y + k * 9.4, 19);
      entry.fix(bright, spun([[0, -26], [2.6, -26], [2.6, 26], [0, 26]], 12, 0.6), -w / 2 - 0.5, y, 19);
    }
    // a lever, on the side away from the hinges
    entry.fix(brass, spun([[0, 0], [15, 0], [15, 3], [7, 5], [7, 16], [0, 16]], 28, 1), w / 2 - 24, 196, 19.5, Math.PI / 2);
    entry.fix(brass, slab(50, 9, 7, { ease: 3 }), w / 2 - 44, 196, 36);
  }
  // a lever is too thin to have a shadow you would call one
  stays(entry.hang(scene, [brass, chips, grime]));

  /* Either side of it, what anybody who comes down here needs: a light in a
     cage, and on the one side the keys. */
  {
    const by = new Bench(0, FLOOR, G.frontZ, Math.PI);
    for (const s of [-1, 1]) {
      const [x, y] = [s * 204, 392];
      by.fix(enamel, spun([[0, 0], [27, 0], [27, 5], [22, 8], [22, 13], [0, 13]], 36, 1.6), x, y, 0, out);
      by.fix(opal, new THREE.SphereGeometry(18, 28, 14, 0, Math.PI * 2, 0, out).scale(1, 1.15, 1), x, y, 12, out);
      for (const spin of [0, out]) by.fix(dark, new THREE.TorusGeometry(21.5, 1.6, 8, 28, Math.PI).scale(1, 1.1, 1).rotateX(out), x, y, 12, 0, 0, spin);
      by.fix(dark, new THREE.TorusGeometry(19.5, 1.7, 8, 36), x, y, 22);
      by.fix(zinc, rod(3.2, ROOF - FLOOR - y - 24, 12), x, (ROOF - FLOOR + y + 24) / 2, 5);
      for (let k = y + 70; k < ROOF - FLOOR; k += 90) by.fix(zinc, slab(17, 4, 3, { ease: 0.8 }), x, k, 6);
      /* It has next to nothing near it to throw a shadow, and the room has as
         many lamps with shadows as a small card can hold. It goes no further
         than the wall with the hole in it. */
      const glow = new THREE.PointLight(new THREE.Color("#ffd2a0"), 52_000, 880, 2);
      glow.position.set(-x, FLOOR + y, G.frontZ - 44);
      scene.add(glow);
    }
    // a key to every box on this floor, on its own hook, but for the ones that are out
    const [kx, ky, kw, kh] = [560, 292, 236, 176];
    by.fix(shadow, slab(kw, kh, 2), kx, ky, 2);
    for (const s of [-1, 1]) {
      by.fix(enamel, slab(5, kh + 6, 17, { ease: 1.4 }), kx + (s * kw) / 2, ky, 8.5);
      by.fix(enamel, slab(kw + 5, 5, 17, { ease: 1.4 }), kx, ky + (s * kh) / 2, 8.5);
    }
    // its door, folded right back against the wall
    by.fix(enamel, slab(kw, kh + 6, 4, { ease: 1.4 }), kx + kw + 6, ky, 13, 0, 0.09);
    by.fix(brass, spun([[0, 0], [6, 0], [6, 2], [3, 4], [0, 4]], 20, 0.6), kx + kw * 1.44, ky, 6, -out);
    const hung = dice(67);
    for (let r = 0; r < 5; r++) {
      by.fix(cabinet, slab(kw - 8, 5, 3, { ease: 0.8 }), kx, ky + 74 - r * 33, 5);
      for (let c = 0; c < 14; c++) {
        const [x, y] = [kx - kw / 2 + 14 + c * 16, ky + 71 - r * 33];
        by.fix(brass, rod(0.9, 7, 6), x, y, 8, out);
        if (hung() < 0.16) continue;
        const [tilt, z] = [(hung() - 0.5) * 0.24, 9.4];
        const key = mergeGeometries([
          new THREE.TorusGeometry(3.1, 0.9, 6, 14).translate(0, -3.4, 0).toNonIndexed(),
          new THREE.BoxGeometry(1.7, 13, 1.2).translate(0, -12.6, 0).toNonIndexed(),
          new THREE.BoxGeometry(4.2, 3.6, 1).translate(1.6, -17, 0).toNonIndexed(),
        ]);
        by.fix(hung() < 0.3 ? bright : brass, key, x, y + 0.8, z, 0, (hung() - 0.5) * 0.5, tilt);
      }
    }
    stays(by.hang(scene, [opal, zinc]));
  }

  /* ---------- overhead ---------- */
  const over = new Bench();
  // downstands across the strongroom, clear of the tubes, and one in the first room
  for (const z of [-1311, -860, 340]) over.fix(cast, slab(G.roomX * 2 + 8, 40, 52, { ease: 2.4 }), 0, ROOF - 16, z);
  const length = G.frontZ - G.backZ;
  /** where a pipe goes through a wall there is a sleeve, and a flange to cover how rough the hole is */
  const walls_ = [[G.backZ, 1], [WALL.in, -1], [WALL.out, 1], [G.frontZ, -1]] as const;
  // the air: a zinc duct down the left, on straps
  const DUCT = { x: -735, y: 322, r: 31 } as const;
  const pipe = new THREE.CylinderGeometry(DUCT.r, DUCT.r, length, 56, 1, true, Math.PI);
  const coil = pipe.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < coil.count; i++) coil.setXY(i, coil.getY(i) * Math.round(length / 24) + coil.getX(i), coil.getX(i));
  const strapped = keep(mirrors(new THREE.MeshStandardMaterial({ color: "#b0b4b6", metalness: 1, roughness: 0.5, normalMap: keep(wound()), normalScale: new THREE.Vector2(0.7, 0.7) })));
  over.fix(strapped, pipe, DUCT.x, DUCT.y, (G.frontZ + G.backZ) / 2, Math.PI / 2);
  for (const [z, s] of walls_) over.fix(zinc, spun([[DUCT.r + 15, 0], [DUCT.r + 15, 3], [DUCT.r + 3, 3], [DUCT.r + 3, 9], [DUCT.r, 9]], 40, 0.8), DUCT.x, DUCT.y, z, (s * Math.PI) / 2);
  for (let z = G.backZ + 170; z < G.frontZ - 60; z += 272) {
    over.fix(zinc, spun([[DUCT.r - 1, -7], [DUCT.r + 1.7, -7], [DUCT.r + 1.7, 7], [DUCT.r - 1, 7]], 40, 0.7), DUCT.x, DUCT.y, z, Math.PI / 2);
    if (z + 110 > WALL.in - 20 && z + 110 < WALL.out + 20) continue;
    over.fix(zinc, spun([[DUCT.r - 1, -3], [DUCT.r + 2.6, -3], [DUCT.r + 2.6, 3], [DUCT.r - 1, 3]], 40, 0.7), DUCT.x, DUCT.y, z + 110, Math.PI / 2);
    for (const s of [-1, 1]) over.fix(zinc, rod(1.8, ROOF - DUCT.y, 8), DUCT.x + s * (DUCT.r + 1.6), (ROOF + DUCT.y) / 2, z + 110);
  }
  // the sprinklers, on the other side
  const PIPE = { x: 705, y: 338 } as const;
  over.fix(redLead, new THREE.CylinderGeometry(6, 6, length, 18, 1, true), PIPE.x, PIPE.y, (G.frontZ + G.backZ) / 2, Math.PI / 2);
  for (const [z, s] of walls_) over.fix(redLead, spun([[18, 0], [18, 3], [9, 3], [9, 10], [6, 10]], 24, 0.8), PIPE.x, PIPE.y, z, (s * Math.PI) / 2);
  for (let z = G.backZ + 190; z < G.frontZ - 60; z += 330) {
    over.fix(redLead, spun([[5.6, -9], [8.4, -9], [8.4, 9], [5.6, 9]], 16, 1.2), PIPE.x, PIPE.y, z, Math.PI / 2);
    over.fix(brass, spun([[0, 0], [2.6, 0], [2.6, 5], [1.5, 6], [1.5, 12], [0, 12]], 12, 0.5), PIPE.x, PIPE.y - 17, z);
    over.fix(brass, spun([[0, 0], [6.5, 0.6], [6.5, 1.6], [0, 2]], 14, 0.3), PIPE.x, PIPE.y - 18.5, z);
    over.fix(zinc, rod(1.8, ROOF - PIPE.y, 8), PIPE.x, (ROOF + PIPE.y) / 2, z + 60);
    over.fix(zinc, spun([[5, -3], [7.6, -3], [7.6, 3], [5, 3]], 16, 0.6), PIPE.x, PIPE.y, z + 60, Math.PI / 2);
  }
  // the wiring, in a tray, and a steel throat for it wherever it meets a wall
  const TRAY = { x: 850, y: 322, wide: 46 } as const;
  for (const s of [-1, 1]) over.fix(zinc, slab(2.4, 11, length, { ease: 0.6 }), TRAY.x + (s * TRAY.wide) / 2, TRAY.y, (G.frontZ + G.backZ) / 2);
  for (let z = G.backZ + 30; z < G.frontZ; z += 46) over.fix(zinc, slab(TRAY.wide, 2, 7, { ease: 0.6 }), TRAY.x, TRAY.y - 3.6, z);
  for (const [z, s] of walls_) {
    for (const e of [-1, 1]) {
      over.fix(zinc, slab(TRAY.wide + 34, 12, 5, { ease: 1 }), TRAY.x, TRAY.y + 2 + e * 17, z + s * 2.5);
      over.fix(zinc, slab(12, 24, 5, { ease: 1 }), TRAY.x + e * (TRAY.wide / 2 + 11), TRAY.y + 2, z + s * 2.5);
    }
    over.fix(shadow, slab(TRAY.wide + 12, 24, 1), TRAY.x, TRAY.y + 2, z + s * 0.6);
  }
  for (let z = G.backZ + 122; z < G.frontZ; z += 368) for (const s of [-1, 1]) over.fix(zinc, rod(1.8, ROOF - TRAY.y, 8), TRAY.x + s * (TRAY.wide / 2 + 2), (ROOF + TRAY.y) / 2, z);
  const lay = dice(12);
  for (let i = 0; i < 6; i++) {
    const r = 2.2 + lay() * 2;
    const at = -TRAY.wide / 2 + 6 + i * 6.8;
    const run = Array.from({ length: 11 }, (_, k) => new THREE.Vector3(TRAY.x + at + (lay() - 0.5) * 5, TRAY.y - 2.6 + r, G.backZ - 4 + (k / 10) * (length + 8)));
    over.fix(i === 2 ? redLead : shadow, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(run), 44, r, 6), 0, 0, 0);
  }
  // and down the wall from it, in conduit, to the set
  for (const [z, foot] of [[-52, FLOOR + 118], [650, 30]] as const) {
    const wall = G.roomX - 4.4;
    over.fix(zinc, rod(3.4, TRAY.y - 9 - foot, 12), wall, (TRAY.y - 9 + foot) / 2, z);
    const bend = new THREE.CatmullRomCurve3([[wall, TRAY.y - 10], [wall - 1, TRAY.y - 2], [wall - 8, TRAY.y + 4], [wall - 20, TRAY.y + 5.4], [TRAY.x + TRAY.wide / 2 + 1, TRAY.y + 5.4]].map(([x, y]) => new THREE.Vector3(x, y, z)));
    over.fix(zinc, new THREE.TubeGeometry(bend, 24, 3.4, 12));
    for (let y = TRAY.y - 46; y > foot + 30; y -= 92) over.fix(zinc, slab(2.6, 4, 17, { ease: 0.8 }), G.roomX - 6.4, y, z);
    over.fix(cabinet, slab(15, 40, 32, { ease: 2 }), G.roomX - 7.5, foot - 16, z);
    over.fix(cabinet, slab(2, 34, 26, { ease: 0.8 }), G.roomX - 15.4, foot - 16, z);
  }
  // all of it is level with the lamps or above them, and throws no shadow to speak of
  const above = over.hang(scene, [zinc, strapped, redLead, brass, shadow]);
  stays(above);
  for (const part of above.children) {
    // and a round thing level with a lamp is half in its own shadow, which is only its shading
    const { material } = part as THREE.Mesh;
    part.receiveShadow = material !== zinc && material !== strapped && material !== redLead;
  }

  /* ---------- the walls of the first room ----------
     Cast in three lifts against boards, and painted up to the first seam in
     the green every ministry bought: gloss, because it has to be washed. */
  const seams = [FLOOR + 217, FLOOR + 440] as const;
  const gloss = keep(mirrors(finished(scans, "board-marked", { colour: "#66756b", relief: 1.5, rough: 0.55 })));
  const marks = keep(new THREE.MeshStandardMaterial({ map: keep(shuttering()), roughness: 0.9, transparent: true, depthWrite: false }));
  const walls = new Bench();
  const lobby = G.frontZ - WALL.out;
  for (const [run, panels, x, z, facing, hole] of [
    [lobby, 4, -G.roomX, (G.frontZ + WALL.out) / 2, Math.PI / 2, false],
    [lobby, 4, G.roomX, (G.frontZ + WALL.out) / 2, -Math.PI / 2, false],
    [G.roomX * 2, 9, 0, WALL.out, 0, true],
    [G.roomX * 2, 9, 0, G.frontZ, Math.PI, false],
  ] as const) {
    const [c, s] = [Math.cos(facing), Math.sin(facing)];
    const at = (material: THREE.Material, piece: THREE.BufferGeometry, along: number, y: number, off: number, rz = 0) =>
      walls.fix(material, piece, x + c * along + s * off, y, z - s * along + c * off, 0, facing, rz);
    /** how far from the middle the wall starts, at this height */
    const clear = (y: number) => (hole ? Math.sqrt(Math.max(0, (MOUTH - 6) ** 2 - (y - HOLE.y) ** 2)) : 0);
    const high = seams[0] - FLOOR;
    if (hole) {
      const edge = Array.from({ length: 25 }, (_, i) => FLOOR + (high * i) / 24);
      for (const side of [-1, 1]) {
        const outline = [...edge.map((y) => [side * clear(y), y] as const), [side * run / 2, seams[0]] as const, [side * run / 2, FLOOR] as const];
        at(gloss, cutOut(side < 0 ? outline.reverse() : outline), 0, 0, 1.6);
      }
    } else at(gloss, sheet(run, high, [0, FLOOR]), 0, FLOOR + high / 2, 1.6);
    const seam = (long: number) => {
      const g = new THREE.PlaneGeometry(9, long);
      const uv = g.getAttribute("uv") as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.625 + uv.getX(i) * 0.25, (uv.getY(i) * long) / 300);
      return g;
    };
    for (const y of seams) {
      const from = clear(y);
      if (from) for (const side of [-1, 1]) at(marks, seam(run / 2 - from), (side * (run / 2 + from)) / 2, y, 2.6, -Math.PI / 2);
      else at(marks, seam(run - 4), 0, y, 2.6, -Math.PI / 2);
    }
    const wide = run / panels;
    for (let i = 0; i < panels; i++) {
      const middle = -run / 2 + (i + 0.5) * wide;
      const line = middle - wide / 2;
      if (i && Math.abs(line) > (hole ? MOUTH : 0)) at(marks, seam(ROOF - FLOOR), line, (ROOF + FLOOR) / 2, 2.6);
      else if (i && hole) at(marks, seam(ROOF - HOLE.y - Math.sqrt(MOUTH ** 2 - line ** 2)), line, (ROOF + HOLE.y + Math.sqrt(MOUTH ** 2 - line ** 2)) / 2, 2.6);
      for (const y of [FLOOR + 54, FLOOR + 163, FLOOR + 272, FLOOR + 384, FLOOR + 496, FLOOR + 612]) {
        for (const side of [-1, 1]) {
          const along = middle + (side * wide) / 4;
          if (hole && Math.hypot(along, y - HOLE.y) < MOUTH + 12) continue;
          const tie = new THREE.PlaneGeometry(14, 14);
          const uv = tie.getAttribute("uv") as THREE.BufferAttribute;
          for (let k = 0; k < uv.count; k++) uv.setX(k, uv.getX(k) * 0.5);
          at(marks, tie, along, y, 2.6);
        }
      }
    }
  }
  for (const part of walls.hang(scene).children) part.castShadow = false;

  /* ---------- where the floor meets things ---------- */
  const low = new Bench();
  const skirt = (run: number, x: number, z: number, facing: number) => {
    const [c, s] = [Math.cos(facing), Math.sin(facing)];
    low.fix(dark, slab(run, 20, 5, { ease: 1.4 }), x + s * 2.5, FLOOR + 10, z + c * 2.5, 0, facing);
  };
  for (const s of [-1, 1]) {
    skirt(lobby, s * G.roomX, (G.frontZ + WALL.out) / 2, (-s * Math.PI) / 2);
    const from = Math.sqrt(MOUTH ** 2 - (FLOOR + 10 - HOLE.y) ** 2) + 2;
    skirt(G.roomX - from, (s * (G.roomX + from)) / 2, WALL.out, 0);
    skirt(G.roomX - 136, (s * (G.roomX + 136)) / 2, G.frontZ, Math.PI);
  }
  // the joints it was poured in, filled with mastic
  const flat = (w: number, d: number, x: number, z: number) => low.fix(shadow, new THREE.PlaneGeometry(w, d), x, FLOOR + 0.5, z, -Math.PI / 2);
  for (const z of [-1180, -640, 200, 540]) flat(G.roomX * 2 - 12, 2.8, 0, z);
  for (const x of [-560, 160]) {
    flat(2.8, WALL.in - G.backZ - 40, x, (WALL.in + G.backZ) / 2);
    flat(2.8, lobby - 12, x, (G.frontZ + WALL.out) / 2);
  }
  stays(low.hang(scene, [shadow]));

  /* Painted on: how far the round door swings, a line to stand behind while
     somebody has their box out, and which floor you are on. */
  const rubbed = keep(worn(512, 512, 9));
  const yellow = keep(new THREE.MeshStandardMaterial({ color: "#a8863a", roughness: 0.55, alphaMap: rubbed, transparent: true, depthWrite: false }));
  const paint = new Bench();
  const stripe = (w: number, d: number, x: number, z: number) => paint.fix(yellow, sheet(w, d, [x, z]), x, FLOOR + 0.8, z, -Math.PI / 2);
  const [near, far, edge] = [-560, -230, -G.roomX + 150];
  stripe(8, far - near, edge, (near + far) / 2);
  for (const z of [near + 4, far - 4]) stripe(96, 8, edge - 52, z);
  const reach_ = HOLE.r * 2 + 84;
  const arc = new THREE.RingGeometry(reach_, reach_ + 9, 96, 1, -(Math.PI - swung) + 0.02, Math.PI - swung - 0.04);
  const arcUv = arc.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < arcUv.count; i++) arcUv.setXY(i, (arcUv.getX(i) * reach_ * 2) / METRE, (arcUv.getY(i) * reach_ * 2) / METRE);
  paint.fix(yellow, arc, HINGE.x, FLOOR + 0.8, HINGE.z, -Math.PI / 2);
  const letters = keep(
    worn(1024, 768, 33, (ctx) => {
      ctx.fillStyle = "#ececec";
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      ctx.font = `800 860px ${getComputedStyle(document.documentElement).getPropertyValue("--spine").trim() || "system-ui, sans-serif"}`;
      ctx.fillText("b2", 512, 706);
    }),
  );
  const pale = keep(new THREE.MeshStandardMaterial({ color: "#d9d5ca", roughness: 0.8, alphaMap: letters, transparent: true, depthWrite: false }));
  paint.fix(pale, new THREE.PlaneGeometry(232, 174), 470, 66, WALL.out + 2.9);
  const painted = paint.hang(scene);
  for (const mark of painted.children) mark.castShadow = false;

  /* The set's cabinet: a plinth to stand on, and doors to be a cabinet with. */
  const { set } = world;
  const under = new Bench(set.x + 6, FLOOR, set.z, -Math.PI / 2);
  under.fix(shadow, slab(set.length - 30, 26, set.depth - 44, { ease: 1 }), 0, 13, -4);
  for (let i = 0; i < 4; i++) {
    const across = (set.length - 12) / 4;
    const x = (i - 1.5) * across;
    under.fix(belted, slab(across - 3, 131, 5, { ease: 1.4, grain: "x" }), x, 95, set.depth / 2 - 5.5);
    const pull = x + (i % 2 ? -1 : 1) * (across / 2 - 26);
    under.fix(shadow, slab(24, 11, 1.4, { ease: 0.5 }), pull, 128, set.depth / 2 - 3.2);
    under.fix(bright, slab(27, 3, 4, { ease: 1 }), pull, 134.6, set.depth / 2 - 2);
    under.fix(grime, scuffs(across - 8, 34, i % 2), x, 48, set.depth / 2 - 2.8);
  }
  /* On top of it, what there is to put on: film, in the cans it came back from
     the laboratory in, stacked by somebody who was talking at the time. */
  const reel = [[0, 0], [30, 0], [31, 0.8], [31, 5.6], [30.2, 6.4], [27.6, 6.7], [27, 6], [9, 6], [8, 5.3], [0, 5.3]] as const;
  for (const [x, z, k, off] of [[244, 6, 0, 0], [246, 4, 1, 0.3], [242, 8, 2, -0.5], [245, 5, 3, 0.9], [-250, 14, 0, 0.2], [-247, 10, 1, -0.4]] as const) {
    under.fix(cabinet, spun(reel, 56, 0.6), x, SET.sideboard + k * 6.9, z, 0, off);
    under.fix(white, slab(22, 0.4, 9, { ease: 0.15 }), x + Math.sin(off) * 16, SET.sideboard + k * 6.9 + 6.1, z + Math.cos(off) * 16, 0, off);
  }
  stays(under.hang(scene, [bright, grime, white]));

  /* There were no flat panels. What a place like this had was a screen that
     pulls down out of a steel case, for the inspectors' films and for training:
     matte white cloth with a black edge, and a batten to hold it straight. This
     is the case and the batten; `hangs`, at the end, is the cloth. */
  const SCREEN = { x: G.roomX - 22, y: FLOOR + SET.sideboard + SET.foot + SET.height / 2 } as const;
  {
    const [w, h] = [SET.width, SET.height];
    const roll = new Bench(SCREEN.x, SCREEN.y, set.z, -out);
    const up = h / 2 + 50;
    roll.fix(enamel, slab(w + 84, 27, 25, { ease: 8 }), 0, up, 2);
    for (const s of [-1, 1]) {
      roll.fix(dark, slab(5, 29, 27, { ease: 6 }), s * (w / 2 + 43), up, 2);
      roll.fix(cabinet, slab(9, 46, 17, { ease: 1.6 }), s * (w / 2 - 40), up + 5, -11);
      roll.fix(bright, spun([[0, -2], [2.6, -2], [3.6, 0], [3.6, 7], [2.4, 9], [0, 9]], 16, 0.6), s * (w / 2 + 14), -h / 2 - 10, 0, 0, 0, (-s * Math.PI) / 2);
    }
    roll.fix(cabinet, rod(3.1, w + 28, 14), 0, -h / 2 - 10, 0, 0, 0, out);
    stays(roll.hang(scene));
  }

  /* It is thrown from the other side of the room: a projector on an iron
     bracket, high enough for the picture to go over everybody's head. */
  const lens = keep(lightSource("#fff1d8", 9));
  {
    const [z, high] = [420, 214];
    const bracket = new Bench(-G.roomX, high, z, out);
    bracket.fix(dark, slab(84, 4, 82, { ease: 1.2 }), 0, -2, 42);
    for (const s of [-1, 1]) {
      bracket.fix(dark, slab(7, 58, 5, { ease: 1.2 }), s * 30, -31, 2.6);
      const brace = new THREE.CatmullRomCurve3([[s * 30, -56, 4], [s * 30, -44, 12], [s * 30, -16, 52], [s * 30, -5, 66]].map(([a, b, c]) => new THREE.Vector3(a, b, c)));
      bracket.fix(dark, new THREE.TubeGeometry(brace, 16, 2.6, 8));
      for (const y of [-12, -50]) bracket.fix(bright, new THREE.CylinderGeometry(3, 3.4, 3, 6), s * 30, y, 6, out);
    }
    // its lead, up the wall in a pipe like everything else's
    bracket.fix(zinc, rod(2.6, ROOF - high - 14, 10), -36, (ROOF - high + 14) / 2, 5);
    bracket.fix(cabinet, slab(20, 26, 11, { ease: 2 }), -36, 15, 5.6);
    const machine = scans.model("projector", 1.5);
    if (machine) {
      machine.position.set(4, 0, 46);
      machine.rotation.y = 0.07;
      bracket.group.add(machine);
      bracket.fix(lens, new THREE.CircleGeometry(3.4, 24), 4, 0, 46, 0, 0.07);
    }
    stays(bracket.hang(scene, [bright, zinc, lens]));
  }

  /* The strongbox: enamelled, the way a safe was, with skids under it, a lid
     with a lip, rivets down its straps, a dial and a handle. */
  const box = world.capsule;
  const strong = new Bench(box.fx, FLOOR, box.fz, (box.rot * Math.PI) / 180);
  const japanned = keep(mirrors(new THREE.MeshStandardMaterial({ color: "#26382f", metalness: 0, roughness: 0.33, normalMap: dimples, normalScale: new THREE.Vector2(0.26, 0.26) })));
  strong.fix(japanned, slab(box.width + 3.2, box.height - 5, 179.2, { ease: 6 }), 0, box.height / 2 + 4, 0);
  /* Near its ends, clear of the card propped against it. Seen exactly from the
     side a face is a line, and how far away a line that thin is can come out as
     anything: from anywhere in the plane of a strap's side, that side was drawn
     over the card in front of it, a row of dashes down through the words. */
  const straps = [-152, 152];
  for (const x of straps) {
    strong.fix(shadow, slab(26, 9, 150, { ease: 1.4 }), x, 4.5, 0);
    strong.fix(cabinet, slab(24, box.height + 1.6, 184, { ease: 4.4, grain: "y" }), x, box.height / 2 + 4, 0);
  }
  for (const s of [-1, 1]) {
    strong.fix(cabinet, slab(box.width + 5, 7, 5, { ease: 1.6 }), 0, 158, s * 88.5);
    strong.fix(cabinet, slab(5, 7, 180, { ease: 1.6 }), s * (box.width / 2 + 0.5), 158, 0);
    strong.fix(shadow, slab(box.width - 8, 2, 1.6, { ease: 0.5 }), 0, 152, s * 89.4);
  }
  for (const x of straps) for (let y = 22; y < 208; y += 27) strong.fix(bright, spun([[4.4, 0], [3.8, 1.8], [2, 2.9], [0, 3.2]], 14, 0.6), x, y, 91.8, Math.PI / 2);
  // the dial, ticked like a safe's
  strong.fix(cabinet, spun([[25, 0], [25, 3], [19, 4.6], [0, 4.6]], 40, 1), -58, 112, 88, Math.PI / 2);
  strong.fix(shadow, spun([[17, 0], [17, 4], [12, 7], [0, 7]], 40, 1), -58, 112, 92, Math.PI / 2);
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * Math.PI * 2;
    const long = i % 5 ? 2 : 3.6;
    strong.fix(white, slab(0.5, long, 0.5, { ease: 0.1 }), -58 + Math.sin(a) * (16.2 - long / 2), 112 + Math.cos(a) * (16.2 - long / 2), 96.1, 0, 0, -a);
  }
  strong.fix(bright, spun([[8, 0], [8, 13], [6.4, 15], [0, 15]], 28, 1), -58, 112, 98, Math.PI / 2);
  strong.fix(cabinet, spun([[15, 0], [15, 3], [8, 5], [8, 13], [0, 13]], 32, 1), -6, 112, 88, Math.PI / 2);
  strong.fix(bright, slab(11, 62, 8, { ease: 3.4 }), -6, 94, 104, 0, 0, 0.12);
  // and something to lift it by
  for (const s of [-1, 1]) {
    strong.fix(bright, new THREE.TorusGeometry(24, 3, 10, 24, Math.PI), s * (box.width / 2 + 5.5), 118, 0, 0, Math.PI / 2, Math.PI);
    for (const z of [-24, 24]) strong.fix(cabinet, slab(8, 14, 12, { ease: 1.6 }), s * (box.width / 2 + 3), 118, z);
  }
  // it has been slid about on its skids, and bumped into
  for (const s of [-1, 1]) {
    const face_ = s > 0 ? 0 : Math.PI;
    strong.fix(chips, knocked(box.width - 10, 26), 0, 21, s * 90, 0, face_);
    strong.fix(chips, knocked(box.width - 10, 15), 0, 169, s * 90, 0, face_);
    strong.fix(chips, knocked(166, 26), s * (box.width / 2 + 2), 21, 0, 0, s * out);
    strong.fix(grime, scuffs(170, 34, s > 0 ? 1 : 0), s * (box.width / 2 + 2.2), 26, 0, 0, s * out);
  }
  strong.fix(grime, scuffs(box.width - 12, 40), 0, 28, 90.2);
  strong.group.userData["movable"] = "capsule";
  strong.hang(scene, [chips, grime]);
  hides(strong.group, box.width, box.height, 178);

  /* ---------- the desk, and what is on it ---------- */
  const spot = stands("desk");
  const desk = new Bench(spot.x, FLOOR, spot.z, (spot.rot * Math.PI) / 180);
  // the lamp, the stool and the tin go where it goes
  desk.group.userData["movable"] = "desk";
  const SCALE = 1.1;
  let top = 0.788 * METRE * SCALE;
  const back = -spot.depth / 2 + 0.47 * METRE * SCALE;
  const made = scans.model("steel-desk", SCALE);
  if (made) {
    made.position.z = back;
    // it was scanned waxed, and has been leaned on ever since
    made.traverse((o) => {
      if (o instanceof THREE.Mesh) mirrors(o.material as THREE.MeshStandardMaterial).roughness = 1.5;
    });
    desk.group.add(made);
    // the top was laid with lino, let in to a steel edge
    const { min, max } = new THREE.Box3().setFromObject(made);
    const lino = keep(mirrors(finished(scans, "linen", { colour: "#3d4a42", relief: 0.25, rough: 0.62 })));
    desk.fix(lino, slab(max.x - min.x - 15, 3, max.z - min.z - 15, { ease: 1 }), (min.x + max.x) / 2, top, (min.z + max.z) / 2);
    top += 1.5;
  } else {
    desk.fix(dark, slab(spot.width - 4, 9, 170, { ease: 2 }), 0, top - 4.5, back);
    for (const s of [-1, 1]) desk.fix(dark, slab(92, top - 9, 160, { ease: 2 }), s * (spot.width / 2 - 50), (top - 9) / 2, back);
  }
  const stool = scans.model("steel-stool", SCALE);
  if (stool) {
    stool.position.set(-22, 0, spot.depth / 2 - 48);
    stool.rotation.y = 0.5;
    desk.group.add(stool);
  }
  // the lamp: a brass stem and a green glass shade, white inside
  const LAMP = { x: -118, z: back - 34 } as const;
  const glass = keep(
    new THREE.MeshPhysicalMaterial({ color: "#0a3a27", roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.05, emissive: "#1a7a4a", emissiveIntensity: 0.14, side: THREE.DoubleSide }),
  );
  glass.userData["source"] = true;
  const bulbY = top + 58;
  desk.fix(brass, spun([[0, 0], [21, 0], [21, 3], [16, 5.4], [5, 7.5], [3, 12], [3, 52], [5, 54], [5, 70], [0, 73]], 36, 1), LAMP.x, top, LAMP.z);
  const half = (r: number, long: number, material: THREE.Material) => {
    // a little more than half a tube, open below
    const g = new THREE.CylinderGeometry(r, r, long, 28, 1, true, -Math.PI * 0.56, Math.PI * 1.12);
    if (material === lining) away(g, (u) => Math.abs(u * 2 - 1));
    desk.fix(material, g.rotateY(Math.PI).rotateZ(Math.PI / 2).rotateX(Math.PI / 2), LAMP.x, bulbY - 2, LAMP.z + 6);
  };
  half(15.5, 58, glass);
  half(14.2, 57, lining);
  // its ends are glass as well, cut to the same curve
  for (const s of [-1, 1]) {
    desk.fix(glass, new THREE.CircleGeometry(15.5, 28, -Math.PI * 0.06, Math.PI * 1.12).rotateY((s * Math.PI) / 2), LAMP.x + s * 29, bulbY - 2, LAMP.z + 6);
    desk.fix(brass, spun([[0, 0], [2.4, 0], [2.4, 2.6], [0, 3.4]], 14, 0.6), LAMP.x + s * 29, bulbY + 3, LAMP.z + 6, 0, 0, (-s * Math.PI) / 2);
  }
  desk.fix(filament, new THREE.CapsuleGeometry(4.2, 26, 4, 12).rotateZ(Math.PI / 2), LAMP.x, bulbY, LAMP.z + 6);

  const paper = keep(new THREE.MeshStandardMaterial({ color: "#d4c9ae", roughness: 0.9 }));
  const cloth = keep(finished(scans, "linen", { colour: "#3b2b20", rough: 0.9 }));
  // the tin out of box forty, open, and what was in it
  const tin = (x: number, z: number, spin: number) => {
    const [w, h, d, t] = [34, 15, 92, 1.1];
    const t2 = new Bench(x, top, z, spin);
    t2.fix(cabinet, slab(w, t, d, { ease: 0.4 }), 0, t / 2, 0);
    for (const s of [-1, 1]) {
      t2.fix(cabinet, slab(t, h, d, { ease: 0.4 }), s * (w / 2 - t / 2), h / 2, 0);
      t2.fix(cabinet, slab(w, h, t, { ease: 0.4 }), 0, h / 2, s * (d / 2 - t / 2));
    }
    /* A third of its lid is fixed. The rest is hinged to the edge of that, as
       long as the hole it shuts, with its three free sides turned down to go
       over the outside of the tin; and it is lying back past upright. */
    const [hinge, open, shut] = [-d * 0.12, -1.86, d * 0.62 + 1];
    t2.fix(cabinet, slab(w + 1.6, t, d * 0.38, { ease: 0.4 }), 0, h + 0.6, -d * 0.31);
    const lid = (piece: THREE.BufferGeometry, x2: number, y2: number, z2: number) => t2.fix(cabinet, piece.translate(x2, y2, z2), 0, h + 1.2, hinge, open);
    lid(slab(w + 2.6, t, shut, { ease: 0.4 }), 0, 0, shut / 2 + 0.6);
    for (const s of [-1, 1]) lid(slab(t, 5, shut, { ease: 0.4 }), s * (w / 2 + 0.8), -2.4, shut / 2 + 0.6);
    lid(slab(w + 2.6, 5, t, { ease: 0.4 }), 0, -2.4, shut);
    lid(new THREE.TorusGeometry(4, 0.7, 8, 20, Math.PI).rotateX(-out), 0, 0.9, shut - 9);
    for (let k = -3; k <= 3; k++) t2.fix(cabinet, new THREE.CylinderGeometry(1.1, 1.1, 4.6, 12), k * 4.9, h + 1.2, hinge, 0, 0, out);
    t2.fix(paper, slab(26, 6, 38, { ease: 0.8 }), 1, 4.4, 18, 0, 0.05);
    t2.fix(paper, slab(24, 3, 34, { ease: 0.6 }), -1, 9.2, 19, 0, -0.09);
    t2.fix(cloth, slab(25, 0.8, 3, { ease: 0.3 }), -1, 11.2, 19, 0, -0.09);
    t2.hang(desk.group, [cabinet, paper, cloth]);
  };
  tin(74, back + 2, 0.22);

  /* The book, open at today, and the pen it is signed with: this is what the
     desk is for. */
  {
    const b = new Bench(-30, top, back + 33, 0.07);
    const [pw, pd] = [62, 68];
    const pages = keep(new THREE.MeshStandardMaterial({ map: keep(signedIn()), roughness: 0.86 }));
    const ribbon = keep(new THREE.MeshStandardMaterial({ color: "#2c4a3a", roughness: 0.6, side: THREE.DoubleSide }));
    b.fix(cloth, slab(pw * 2 + 8, 1.3, pd + 6, { ease: 0.6 }), 0, 0.7, 0);
    /** how high the paper stands, from the fold (0) to its edge (1) */
    const swell = (t: number) => 2.2 + 5.2 * Math.sin(Math.PI * Math.min(1, t * 0.86 + 0.02)) ** 0.62 * (1 - t * 0.28);
    for (const s of [-1, 1]) {
      const page = new THREE.PlaneGeometry(pw, pd, 22, 1).rotateX(-out);
      const p = page.getAttribute("position") as THREE.BufferAttribute;
      const uv = page.getAttribute("uv") as THREE.BufferAttribute;
      const rim: THREE.Vector2[] = [];
      for (let i = 0; i < p.count; i++) {
        const t = s > 0 ? p.getX(i) / pw + 0.5 : 0.5 - p.getX(i) / pw;
        p.setY(i, swell(t));
        uv.setX(i, s > 0 ? 0.5 + uv.getX(i) / 2 : uv.getX(i) / 2);
        if (i < 23) rim.push(new THREE.Vector2(p.getX(i), swell(t) - 0.15));
      }
      page.computeVertexNormals();
      b.fix(pages, page, (s * pw) / 2, 0, 0);
      // the rest of the pages, under that one
      const leaves = new THREE.Shape([new THREE.Vector2(-pw / 2, 1.2), ...rim, new THREE.Vector2(pw / 2, 1.2)]);
      b.fix(paper, new THREE.ExtrudeGeometry(leaves, { depth: pd - 0.6, bevelEnabled: false }).translate(0, 0, -pd / 2 + 0.3), (s * pw) / 2, 0, 0);
    }
    // a tape to keep the place, and out of the bottom of it
    const tape = new THREE.PlaneGeometry(2.6, 1, 1, 40);
    const lay = tape.getAttribute("position") as THREE.BufferAttribute;
    const edge_ = pd / 2;
    const falls = new THREE.CatmullRomCurve3(
      // down the fold, over the edge of the paper and the board, and on to the desk with a bend in it
      [[0, 4.1, -edge_ + 1], [0.1, 4, 0], [0.2, 4, edge_ - 4], [0.3, 3.9, edge_ - 0.6], [0.5, 2.9, edge_ + 1.2], [0.7, 1.75, edge_ + 2.6], [1, 1.5, edge_ + 3.8], [1.5, 0.45, edge_ + 6], [2.4, 0.3, edge_ + 8.4], [3.8, 0.3, edge_ + 11]].map(([x, y, z]) => new THREE.Vector3(x, y, z)),
      false, "centripetal",
    );
    for (let i = 0; i <= 40; i++) {
      const at = falls.getPointAt(i / 40);
      const along = falls.getTangentAt(i / 40);
      const flat_ = Math.hypot(along.x, along.z) || 1;
      for (const s of [0, 1]) lay.setXYZ(i * 2 + s, at.x + ((s - 0.5) * 2.6 * along.z) / flat_, at.y, at.z - ((s - 0.5) * 2.6 * along.x) / flat_);
    }
    tape.computeVertexNormals();
    b.fix(ribbon, tape);
    // the pen, down the fold of the page it was last used on
    const ink = keep(new THREE.MeshStandardMaterial({ color: "#15171a", roughness: 0.22 }));
    const [px, py, pz, spin] = [38, 8.6, 12, 0.5];
    b.fix(ink, spun([[0, -13], [1.1, -12.6], [1.5, -4], [1.5, 9], [1.1, 12.4], [0, 13]], 18, 0.5), px, py, pz, out, spin);
    for (const at of [-4, 1.2]) b.fix(brass, spun([[1.5, -0.6], [1.75, -0.6], [1.75, 0.6], [1.5, 0.6]], 18, 0.2), px + Math.sin(spin) * at, py, pz + Math.cos(spin) * at, out, spin);
    b.fix(brass, slab(0.7, 0.5, 9, { ease: 0.2 }), px + Math.sin(spin) * -8, py + 1.8, pz + Math.cos(spin) * -8, 0, spin);
    b.hang(desk.group, [cloth, paper, pages, ink, brass, ribbon]);

    // and what says it has been signed: a rubber stamp, and the tin its ink is in
    const wood = keep(finished(scans, "worn-timber", { colour: "#5b3a22", rough: 0.7 }));
    const st = new Bench(-150, top, back + 44, -0.3);
    st.fix(cabinet, slab(34, 4.4, 22, { ease: 1.2 }), 0, 2.2, 0);
    st.fix(shadow, slab(29, 0.6, 17, { ease: 0.2 }), 0, 4.6, 0);
    st.fix(cabinet, slab(35, 1.6, 23, { ease: 0.8 }), 0, 13.6, -14.6, -1.2);
    st.fix(wood, spun([[0, 3], [7, 3], [7, 7.5], [3, 11], [2.6, 17], [5.4, 22], [5.6, 26], [3, 29.4], [0, 30]], 26, 1), 31, 0, 6);
    st.fix(shadow, new THREE.CylinderGeometry(6.8, 6.8, 3, 24), 31, 1.5, 6);
    // its shadow is four squares wide in a tube's map of the whole strongroom, and had a corner on it
    st.hang(desk.group, [cabinet, shadow, wood]);
  }
  desk.hang(scene, [brass, glass, lining, filament]);
  hides(desk.group, spot.width - 12, 156, 170, back);
  /* The room has as many lamps with shadows as a small card can hold. This one
     is hung so low over the desk that what it shines on is the desk: it goes no
     further than that, and so never has to be stopped from shining through it. */
  const lamp = new THREE.SpotLight(new THREE.Color("#ffc98c"), 34_000, 196, 1.2, 0.35, 2);
  lamp.position.set(LAMP.x, bulbY - 4, LAMP.z + 6);
  lamp.target.position.set(LAMP.x, 0, LAMP.z + 14);
  desk.group.add(lamp, lamp.target);

  /* ---------- somewhere to wait, and what they fetch it on ---------- */
  /* A deed box: black japanned tin with a lid that laps over, a handle that
     lies down along the top of it, a hasp, and the number it is under. */
  const tinned = keep(mirrors(new THREE.MeshStandardMaterial({ color: "#23282a", metalness: 0, roughness: 0.36 })));
  function deedBox(b: Bench, x: number, y: number, z: number, spin: number, size = 1) {
    const [w, h, d] = [76 * size, 46 * size, 54 * size];
    const [c, s] = [Math.cos(spin), Math.sin(spin)];
    const on = (material: THREE.Material, piece: THREE.BufferGeometry, dx: number, dy: number, dz: number, rx = 0) => b.fix(material, piece, x + c * dx + s * dz, y + dy, z - s * dx + c * dz, rx, spin);
    on(tinned, slab(w, h - 10, d, { ease: 1.4 }), 0, (h - 10) / 2, 0);
    on(tinned, slab(w + 2.6, 13, d + 2.6, { ease: 2 }), 0, h - 6.5, 0);
    // the edge of the lid is rolled round a wire
    for (const e of [-1, 1]) on(tinned, rod(1.2, w + 2.6, 8).rotateZ(out), 0, h - 13, e * (d / 2 + 1.3));
    on(brass, slab(9, 15, 2, { ease: 0.7 }), 0, h - 14, d / 2 + 2);
    on(brass, spun([[0, 0], [4.6, 0], [4.6, 1.6], [0, 2.4]], 18, 0.5), 0, h - 23, d / 2, out);
    on(plate, brasses.at(Math.floor(wear() * LOCK), new THREE.PlaneGeometry(17, 8.5)), -w * 0.29, h - 24, d / 2 + 0.5);
    const grip = new THREE.CatmullRomCurve3([[-15, 0, 0], [-15, 2.6, 3], [-12, 3, 9], [12, 3, 9], [15, 2.6, 3], [15, 0, 0]].map(([a, b2, c2]) => new THREE.Vector3(a, b2, c2)), false, "catmullrom", 0.2);
    on(brass, new THREE.TubeGeometry(grip, 30, 1.3, 7), 0, h, 0);
    for (const e of [-1, 1]) on(brass, slab(7, 1.4, 7, { ease: 0.5 }), e * 15, h + 0.6, 0);
  }

  const waiting = scans.model("reading-chair");
  if (waiting) {
    const { x, z, rot } = stands("chair");
    waiting.position.set(x, FLOOR, z);
    waiting.rotation.y = (rot * Math.PI) / 180;
    waiting.userData["movable"] = "chair";
    scene.add(waiting);
  }
  const truck = scans.model("hand-truck");
  if (truck) {
    const { x, z, rot } = stands("hand-truck");
    const load = new Bench(x, FLOOR, z, (rot * Math.PI) / 180);
    load.group.userData["movable"] = "hand-truck";
    truck.children.forEach((c) => c.position.set(0, 0, -0.25));
    truck.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const own = keep((o.material as THREE.MeshStandardMaterial).clone());
      if (own.map) own.map = keep(greened(own.map));
      o.material = own;
    });
    load.group.add(truck);
    // three deed boxes, and the last man was in a hurry
    deedBox(load, 0, 5, 26, 0.02);
    deedBox(load, 2, 52, 25, -0.05);
    deedBox(load, -3, 99, 27, 0.11, 0.86);
    load.hang(scene);
  }

  /* ---------- on the walls ---------- */
  /* What they put a fire out with before there were gauges: soda and acid in a
     copper bottle, with a brass cap, a hose, and what to do with it on a plate. */
  {
    const [r, high] = [15.8, 88];
    const bottle = new Bench(G.roomX, FLOOR + 96, 708, -out);
    const copper = keep(mirrors(new THREE.MeshStandardMaterial({ color: "#97683f", metalness: 1, roughness: 0.36 })));
    const rubber = keep(new THREE.MeshStandardMaterial({ color: "#17171a", metalness: 0, roughness: 0.55 }));
    const z = r + 7;
    bottle.fix(copper, spun([[0, 0], [r - 1, 0], [r + 0.8, 2], [r + 0.8, 5], [r, 6.4], [r, high - 6], [r + 0.8, high - 5], [r + 0.8, high - 2], [r - 0.6, high], [r - 4, high + 6], [r - 9, high + 9], [0, high + 9]], 56, 1.4), 0, 0, z);
    bottle.fix(brass, spun([[0, high + 8.4], [8.4, high + 8.4], [8.4, high + 11], [9.6, high + 12], [9.6, high + 17], [7.6, high + 19.4], [0, high + 20.4]], 40, 1), 0, 0, z);
    for (const s of [-1, 1]) bottle.fix(brass, slab(7, 4, 4.4, { ease: 1.4 }), s * 11.6, high + 14.6, z);
    bottle.fix(brass, new THREE.TorusGeometry(6.4, 1.2, 10, 28), 0, high + 23.6, z);
    // its plate, wrapped a third of the way round it
    const plate_ = keep(new THREE.MeshStandardMaterial({ map: keep(directions()), metalness: 0.65, roughness: 0.42 }));
    bottle.fix(plate_, new THREE.CylinderGeometry(r + 0.4, r + 0.4, 33, 24, 1, true, -0.95, 1.9), 0, 52, z);
    // the hose: out of the shoulder, down beside it, and its nozzle in a clip
    const falls = new THREE.CatmullRomCurve3([[-7, high + 5, z + 5], [-15, high + 5, z + 5], [-21.4, high - 3, z + 4], [-22.4, high - 24, z + 3], [-20.8, 44, z + 2], [-20, 17, z + 2]].map(([a, b2, c]) => new THREE.Vector3(a, b2, c)));
    bottle.fix(rubber, new THREE.TubeGeometry(falls, 40, 2.5, 10));
    bottle.fix(brass, spun([[0, 0], [1.4, 0], [1.9, 9], [3.2, 12], [3.2, 18], [0, 18]], 18, 0.6), -20, 0, z + 2);
    bottle.fix(brass, spun([[2.4, -2.4], [3.6, -2.4], [3.6, 2.4], [2.4, 2.4]], 18, 0.5), -9, high + 5, z + 5, 0, 0, out);
    for (const y of [22, high - 10]) bottle.fix(dark, spun([[r + 0.3, -2.2], [r + 1.4, -2.2], [r + 1.4, 2.2], [r + 0.3, 2.2]], 44, 0.4), 0, y, z);
    bottle.fix(dark, slab(17, 92, 3, { ease: 1.2 }), 0, 52, 2.4);
    for (const y of [22, high - 10]) bottle.fix(dark, slab(12, 4.4, 8, { ease: 1 }), 0, y, 5);
    stays(bottle.hang(scene, [brass, rubber, plate_]));
  }

  /* The clock over the door, telling the real time. It was scanned at eight
     minutes past ten, all its hands turning about one middle. */
  const clock = scans.model("wall-clock", 1.35);
  const hands: { hand: THREE.Object3D; found: number; turns(now: Date): number }[] = [];
  if (clock) {
    clock.position.set(0, 268, G.frontZ - 1);
    clock.rotation.y = Math.PI;
    scene.add(clock);
    for (const [name, found, turns] of [
      ["hours", 306, (d: Date) => ((d.getHours() % 12) + d.getMinutes() / 60) / 12],
      ["minute", 57, (d: Date) => (d.getMinutes() + d.getSeconds() / 60) / 60],
      ["second", 173, (d: Date) => d.getSeconds() / 60],
    ] as const) {
      const hand = clock.children.find((c) => c.name.includes(name));
      if (!hand) continue;
      hands.push({ hand, found, turns });
      // it was scanned with a red one, and in here only one thing may be
      if (name === "second") (hand as THREE.Mesh).material = dark;
    }
  }
  const tell = () => {
    const now = new Date();
    for (const { hand, found, turns } of hands) hand.rotation.z = THREE.MathUtils.degToRad(found - turns(now) * 360);
  };
  tell();

  /* ---------- the dark along the bottom of things ----------
     The floor meets every wall in a line of shade. Past the round door it is
     more than that: the lamps by the way in throw no shadows of their own, and
     tons of steel stood in the corner with a bright floor behind it. It never
     moves, so what it keeps off each square of the floor there is worked out
     here, the once, and laid down like paint. */
  const gloom = keep(new THREE.MeshBasicMaterial({ color: "#070605", vertexColors: true, transparent: true, depthWrite: false }));
  {
    const shade = new Bench(0, FLOOR + 1.3, 0);
    const darkened = (piece: THREE.BufferGeometry, much: (x: number, z: number) => number) => {
      const p = piece.getAttribute("position");
      return piece.setAttribute("color", new THREE.Float32BufferAttribute(Array.from({ length: p.count }, (_, i) => [1, 1, 1, much(p.getX(i), p.getZ(i))]).flat(), 4));
    };
    /** along the foot of something this long that faces this way: from it, out to `wide`, and gone */
    const foot = (run: number, x: number, z: number, facing: number, wide: number, much: number) =>
      shade.fix(gloom, darkened(new THREE.PlaneGeometry(run, wide, 1, 7).rotateX(-out).translate(0, 0, wide / 2), (_, d) => much * (1 - d / wide) ** 2.4), x, 0, z, 0, facing);
    const first = (G.frontZ + WALL.out) / 2;
    const beside = Math.sqrt(MOUTH ** 2 - (FLOOR - HOLE.y) ** 2);
    const within = [G.backZ, WALL.in] as const;
    for (const s of [-1, 1]) {
      foot(lobby, s * (G.roomX - 5), first, (-s * Math.PI) / 2, 74, 0.7);
      foot(G.roomX - beside, (s * (G.roomX + beside)) / 2, WALL.out + 5, 0, 74, 0.7);
      foot(within[1] - within[0], s * (G.roomX - 22), (within[0] + within[1]) / 2, (-s * Math.PI) / 2, 84, 0.6);
      foot(G.roomX - beside - 40, (s * (G.roomX + beside)) / 2, WALL.in - 22, Math.PI, 84, 0.6);
    }
    foot(G.roomX * 2, 0, G.frontZ - 5, Math.PI, 74, 0.7);
    foot(G.roomX * 2, 0, G.backZ + 22, 0, 84, 0.6);
    foot(set.length - 30, set.x + 6 - (set.depth - 44) / 2 + 4, set.z, -out, 70, 0.7);

    // the door is a disc: where it is, and which way it faces
    const middle = new THREE.Vector3(-(HOLE.r + 72), 0, -20).applyAxisAngle(new THREE.Vector3(0, 1, 0), swung).add(new THREE.Vector3(HINGE.x, HOLE.y, HINGE.z));
    const faces = new THREE.Vector3(Math.sin(swung), 0, Math.cos(swung));
    const from = new THREE.Vector3();
    const hit = new THREE.Vector3();
    const stops = (to: THREE.Vector3) => {
      const way = to.clone().sub(from);
      const t = middle.clone().sub(from).dot(faces) / way.dot(faces);
      return t > 0 && t < 1 && hit.copy(from).addScaledVector(way, t).distanceTo(middle) < HOLE.r - 2;
    };
    const cages = [-204, 204].flatMap((x) => Array.from({ length: 9 }, (_, i) => new THREE.Vector3(x + Math.cos(i * 2.4) * 9 * Math.sqrt(i), FLOOR + 392 + Math.sin(i * 2.4) * 9 * Math.sqrt(i), G.frontZ - 44)));
    const sky = Array.from({ length: 40 }, (_, i) => new THREE.Vector3(-940 + (i % 8) * 268, ROOF, WALL.out + 60 + Math.floor(i / 8) * 180));
    const [x0, x1, z0_, z1_] = [-G.roomX + 5, -220, WALL.out + 5, 470];
    shade.fix(
      gloom,
      darkened(new THREE.PlaneGeometry(x1 - x0, z1_ - z0_, 44, 26).rotateX(-out).translate((x0 + x1) / 2, 0, (z0_ + z1_) / 2), (x, z) => {
        from.set(x, FLOOR, z);
        let [had, kept_] = [0, 0];
        const count = (to: THREE.Vector3, much: number) => {
          had += much;
          if (stops(to)) kept_ += much;
        };
        for (const at of cages) {
          const d = at.distanceTo(from);
          count(at, ((52_000 / 9) * (at.y - FLOOR)) / d ** 3);
        }
        const weights = sky.map((at) => 1 / at.distanceToSquared(from) ** 2);
        const whole = weights.reduce((sum, v) => sum + v, 0);
        sky.forEach((at, i) => count(at, (0.2 * weights[i]!) / whole));
        // and nothing at its own edges, which are only where the sum stops
        const rim = Math.min(1, (x1 - x) / 60, (z1_ - z) / 60);
        return Math.min(0.94, (1.15 * kept_) / had) * Math.max(0, rim);
      }),
    );
    for (const mesh of shade.hang(scene).children as THREE.Mesh[]) {
      mesh.castShadow = mesh.receiveShadow = false;
      // after the paint on the floor, which it falls on as well
      mesh.renderOrder = 1;
    }
  }

  // the walls the building came with are welded in with the rest of it
  for (const part of built) if ((part as THREE.Mesh).material === zinc) part.receiveShadow = false;
  weld(scene, [...built, ...scene.children]);
  // and what is on the desk to the desk
  const kept: THREE.Object3D[] = [];
  desk.group.traverse((o) => void (o.parent !== made && o.parent !== stool && kept.push(o)));
  weld(desk.group, kept);
  /* What is laid on a surface is not a surface. The pass that darkens corners
     took every sheet of scuffs for a plate standing off the steel, and left its
     outline on doors and along the shelves in ruler-straight steps. */
  const laid = new Set<THREE.Material>([grime, chips, marks, yellow, pale, gloom]);
  scene.traverse((o) => {
    if (laid.has((o as THREE.Mesh).material as THREE.Material)) o.layers.set(PAINTED);
  });

  let stood: THREE.Matrix4[] = [];
  scene.traverse((o) => void (stood = ((o as THREE.Mesh).material as THREE.Material | undefined)?.userData?.["stood"] ?? stood));
  const straight = new THREE.Quaternion();
  const told = () =>
    between.forEach(({ of, size, at }, i) => {
      of.updateWorldMatrix(true, false);
      stood[i]?.multiplyMatrices(of.matrixWorld, turn.compose(at, straight, size)).invert();
    });
  told();

  /** the picture, once it has been hung, and what it shows with nobody watching */
  let shown: THREE.MeshStandardMaterial | null = null;
  let leader: THREE.Texture | null = null;
  let thrown: THREE.PointLight | null = null;

  return {
    shelved: true,
    tick() {
      // a clock that is right is not movement
      tell();
      told();
      if (!shown) return;
      // white cloth in a lit room, and with a film on it something so bright that the room is by comparison dark
      shown.color.setScalar(shown.emissiveMap === leader ? 0.3 : 0.06);
      // film is lit by a lamp, not by phosphor: what comes back off the cloth is white, and less of it
      thrown?.color.setRGB(0.36, 0.34, 0.3);
    },
    // the set goes back in its box, and the picture on to the cloth
    hangs(tv, picture, channels, glow) {
      for (const part of tv.children.filter((c) => c !== picture)) {
        part.removeFromParent();
        (part as THREE.Mesh).geometry.dispose();
      }
      const { width: w, height: h } = picture.geometry.parameters;
      tv.position.x = SCREEN.x;
      (tv.userData["hit"] as { label: string }).label = "the screen";
      picture.position.z = 1.2;
      picture.receiveShadow = true;
      shown = picture.material;
      leader = shown.emissiveMap;
      thrown = glow;
      // out where it lights the room, and not the middle of the picture
      glow.position.x -= 200;
      if (leader) countIn(leader, channels);
      shown.roughness = 0.95;
      // cloth shows you no tubes
      (shown as THREE.MeshStandardMaterial & { defines?: Record<string, string> }).defines = { STANDARD: "" };
      const edging = keep(finished(scans, "linen", { colour: "#1b1b1b", rough: 1, relief: 0.4 }));
      tv.add(put(slab(w + 26, h + 52, 0.8, { ease: 0.3 }), edging, 0, 13, 0));
    },
  };
}
