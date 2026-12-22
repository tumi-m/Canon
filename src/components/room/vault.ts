import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Fitted, Site } from "./fitout";
import { finished, put, rod, sheet, slab } from "./joinery";
import { coneLamp } from "./light";
import { METRE } from "./scans";
import { lightSource } from "./trace";
import { venueById } from "./venues";
import { G } from "./world";

/**
 * The vault: board-marked concrete, steel, a little brass.
 *
 * Two lines of fluorescent tubes run the length of the room to a round door in
 * the back wall, shut, with its bolts thrown. Down the left is a wall of
 * safe-deposit boxes, one of them open; in the middle a steel desk where
 * somebody has been going through theirs, under the only warm lamp in the
 * place. Everything is as large as it would be, so everything is in metres
 * somewhere underneath: a tube is 38 millimetres, a small box is 150 by 100.
 */

const FLOOR = -G.floorY;
const ROOF = -G.ceilY;

type Keep = <T extends { dispose(): void }>(thing: T) => T;

/* ---------- what a tube looks like in things ---------- */

/** Two lines of tubes: how far either side of the middle, how high, where they start, and how many fittings of what length. */
const LINE = { x: 400, y: 238, from: -1420, bay: 290, bays: 7 } as const;
/** Each line lights the room from two places along it, and the first of these does the back half. */
const HALVES = [-930, 50] as const;

const glsl = (n: number) => (Number.isInteger(n) ? `${n}.0` : String(n));

/** What on the floor hides a tube's reflection from you when you stand on the far side: the desk, and the crate. */
const hides = () => {
  const desk = venueById("vault").standing!.find((s) => s.key === "desk")!;
  const box = (x: number, z: number, w: number, d: number, h: number) =>
    `tubePast( from, to, vec3( ${glsl(x - w / 2)}, ${glsl(FLOOR + 24)}, ${glsl(z - d / 2)} ), vec3( ${glsl(x + w / 2)}, ${glsl(FLOOR + h)}, ${glsl(z + d / 2)} ) )`;
  return `${box(desk.x, desk.z - 30, desk.width - 12, 170, 156)} * ${box(-430, -120, 190, 110, 230)}`;
};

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

	// one where nothing stands between, and soft about it: a rough floor does not reflect an edge
	float tubePast( const in vec3 from, const in vec3 to, const in vec3 low, const in vec3 high ) {
		vec3 way = to - from;
		way += vec3( lessThan( abs( way ), vec3( 0.01 ) ) ) * 0.02;
		vec3 a = ( low - from ) / way;
		vec3 b = ( high - from ) / way;
		vec3 first = min( a, b );
		vec3 last = max( a, b );
		float in_ = max( max( first.x, first.y ), first.z );
		float out_ = min( min( last.x, last.y ), last.z );
		return 1.0 - smoothstep( - 0.02, 0.06, out_ - max( in_, 0.0 ) ) * step( 0.0, out_ );
	}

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
 * Sees the tubes as tubes. A `floor` also has things standing on it that get in the way; `dull` is glass that has been treated not to.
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
	float tubeBlocked( const in vec3 from, const in vec3 to ) { return ${hides()}; }
	vec3 tubesIn(${after}`;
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
      data.set([255, 255 * Math.min(1, Math.max(0.5, 0.82 + line * 0.15 + haze * 0.13)), 255, 255], (y * size + x) * 4);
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

/** The darkness under something oblong: whole beneath it, and gone at the edge of the picture. */
function pool(shape: number, edgeX: number, edgeY: number): THREE.DataTexture {
  const [w, h] = [Math.max(16, Math.round(64 * shape)), 64];
  const data = new Uint8Array(w * h * 4);
  const ease = (t: number) => THREE.MathUtils.smootherstep(t, 0, 1);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [u, v] = [(x + 0.5) / w, (y + 0.5) / h];
      const dark = ease(Math.min(u, 1 - u) / edgeX / 1.15) * ease(Math.min(v, 1 - v) / edgeY / 1.15);
      data.set([0, 255 * dark ** 1.6, 0, 255], (y * w + x) * 4);
    }
  }
  const texture = new THREE.DataTexture(data, w, h);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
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

/** A stack of boxes behind one steel frame: rows from the top, each so many hands high and so many across. */
type Nest = readonly (readonly [high: number, across: number])[];
const HAND = 18;
const NEST = 109;
const row = (times: number, high: number, across: number): Nest => Array.from({ length: times }, () => [high, across] as const);
const NESTS = {
  small: [...row(9, 1, 4), ...row(3, 2, 4), ...row(2, 2, 2), ...row(1, 4, 2)],
  mixed: [...row(5, 2, 3), ...row(2, 3, 3), ...row(1, 7, 1)],
  wide: [...row(8, 1, 2), ...row(2, 3, 2), ...row(3, 3, 1)],
  square: [...row(4, 2, 2), ...row(3, 3, 2), ...row(1, 6, 2)],
  tall: [...row(3, 3, 2), ...row(2, 7, 2)],
  strong: [...row(2, 4, 1), ...row(3, 5, 1)],
} satisfies Record<string, Nest>;

export function fitVault({ scene, world, palette, scans, keep }: Site): Fitted {
  const steel = satin(keep);
  const cabinet = steel("#a9adae", { rough: 0.5 });
  const doors = steel("#bcbfbf", { rough: 0.5, tinted: true });
  const face = steel("#bfc1c1", { rough: 0.42, turned: true });
  const bright = keep(mirrors(new THREE.MeshStandardMaterial({ color: "#d3d5d5", metalness: 1, roughness: 0.2 })));
  const brass = keep(new THREE.MeshStandardMaterial({ color: "#bd9350", metalness: 1, roughness: 0.3 }));
  const dark = keep(new THREE.MeshStandardMaterial({ color: "#2f3436", metalness: 0, roughness: 0.46 }));
  const shadow = keep(new THREE.MeshStandardMaterial({ color: "#141617", metalness: 0, roughness: 0.8 }));
  const white = keep(new THREE.MeshStandardMaterial({ color: "#dfe0dc", metalness: 0, roughness: 0.38 }));
  const zinc = keep(mirrors(new THREE.MeshStandardMaterial({ color: "#b0b4b6", metalness: 1, roughness: 0.6 })));
  const redLead = keep(new THREE.MeshStandardMaterial({ color: "#7e1d15", metalness: 0, roughness: 0.42 }));
  const cast = keep(finished(scans, "poured-wall", { colour: palette.ceiling, relief: 1.4 }));

  /* ---------- the light: two lines of tubes, the length of the room ---------- */
  const tube = keep(lightSource(palette.light, 2.4));
  // enamel a hand's breadth from a tube is nearly as bright as the tube
  const lit = keep(new THREE.MeshStandardMaterial({ color: "#e6e8e6", emissive: new THREE.Color(palette.light), emissiveIntensity: 0.7, roughness: 0.5, side: THREE.DoubleSide }));
  lit.userData["source"] = true;
  for (const side of [-1, 1]) {
    const line = new Bench(side * LINE.x, LINE.y, LINE.from);
    for (let i = 0; i < LINE.bays; i++) {
      const z = (i + 0.5) * LINE.bay;
      line.fix(white, slab(30, 13, LINE.bay - 1.6, { ease: 2 }), 0, 6.5, z);
      // the reflector: two wings folded down either side of the tubes
      for (const s of [-1, 1]) {
        line.fix(lit, new THREE.PlaneGeometry(22, LINE.bay - 5).rotateX(Math.PI / 2), s * 21.5, -4.6, z, 0, 0, -s * 0.42);
        line.fix(white, slab(23, 1.3, LINE.bay - 3, { ease: 0.5 }), s * 21.7, -3.4, z, 0, 0, -s * 0.42);
        line.fix(tube, new THREE.CylinderGeometry(3.5, 3.5, LINE.bay - 24, 12, 1, true), s * 11, -7, z, Math.PI / 2);
        for (const end of [-1, 1]) {
          line.fix(white, slab(11, 13, 5, { ease: 1.4 }), s * 11, -5.5, z + end * (LINE.bay / 2 - 7));
          line.fix(bright, new THREE.CylinderGeometry(3.6, 3.6, 5, 12, 1, true), s * 11, -7, z + end * (LINE.bay / 2 - 12), Math.PI / 2);
        }
        line.fix(bright, rod(1.5, ROOF - LINE.y - 13, 8), 0, (ROOF - LINE.y + 13) / 2, z + s * (LINE.bay / 2 - 40));
      }
      line.fix(lit, new THREE.PlaneGeometry(29, LINE.bay - 5), 0, -0.4, z, Math.PI / 2);
    }
    line.hang(scene, [white, lit, tube, bright]);
    for (const part of line.group.children as THREE.Mesh[]) if (part.material === lit || part.material === tube) dimmed(part);
    for (const z of HALVES) {
      const down = coneLamp({
        colour: palette.light,
        candela: 820_000,
        at: new THREE.Vector3(side * LINE.x, LINE.y - 14, z),
        to: new THREE.Vector3(side * LINE.x, FLOOR, z),
        size: 58,
        angle: 1.47,
        soft: 0.12,
        map: 2048,
      });
      scene.add(down, down.target);
    }
  }

  /* ---------- the round door ----------
     Seen from inside, which is where you are: the works are on this side. */
  const door = new Bench(778, FLOOR + 236, G.backZ);
  {
    const R = 222;
    const out = Math.PI / 2; // what is turned about y faces the room
    // the front it hangs in: a steel plate on the concrete, bolted round its edge
    const painted = keep(mirrors(new THREE.MeshStandardMaterial({ color: "#465049", metalness: 0, roughness: 0.46 })));
    door.fix(painted, slab(486, 466, 8, { ease: 2 }), 0, 0, 4);
    for (const s of [-1, 1]) {
      door.fix(painted, slab(28, 466, 7, { ease: 1.8 }), s * 229, 0, 10);
      door.fix(painted, slab(429, 28, 7, { ease: 1.8 }), 0, s * 219, 10);
      for (let i = 0; i < 5; i++) {
        door.fix(cabinet, new THREE.CylinderGeometry(5.6, 6, 4, 6), s * 229, -200 + i * 100, 15, out);
        if (i % 4) door.fix(cabinet, new THREE.CylinderGeometry(5.6, 6, 4, 6), -200 + i * 100, s * 219, 15, out);
      }
    }
    // the ring let into it, and the step the door shuts against
    door.fix(face, fanned(spun([[R, 8], [R, 34], [196, 34], [196, 26], [188, 26], [188, 8]], 96, 2)), 0, 0, 0, out);
    // the door: a stepped rim, a broad face, a well for the works
    door.fix(face, fanned(spun([[186.4, 8], [186.4, 30], [170, 30], [170, 42], [20, 42]], 96, 2)), 0, 0, 0, out);
    // the bolts, each through a guide and into the ring
    const BOLTS = 16;
    for (let i = 0; i < BOLTS; i++) {
      const a = (i / BOLTS) * Math.PI * 2 + Math.PI / BOLTS;
      const [c, s] = [Math.cos(a), Math.sin(a)];
      const spin = a - Math.PI / 2;
      const on = (r: number): [number, number] => [c * r, s * r];
      const [bx, by] = on(158);
      door.fix(bright, spun([[0, -46], [8.4, -46], [8.4, 46], [0, 46]], 20, 1.6), bx, by, 55, 0, 0, spin);
      const [gx, gy] = on(152);
      door.fix(cabinet, slab(30, 26, 25, { ease: 2.4 }), gx, gy, 54, 0, 0, spin);
      for (const [r, wide] of [[166.5, 11.6], [137.5, 11.6]] as const) {
        const [x, y] = on(r);
        door.fix(brass, spun([[8.8, -2], [wide, -2], [wide, 2], [8.8, 2]], 24, 0.8), x, y, 55, 0, 0, spin);
      }
      // the arm that throws it, from the ring in the middle
      const [ax, ay] = on(92);
      door.fix(bright, slab(9, 46, 5, { ease: 1.4 }), ax, ay, 62, 0, 0, spin);
      for (const r of [73, 111]) {
        const [x, y] = on(r);
        door.fix(brass, spun([[0, 0], [4.4, 0], [4.4, 4], [0, 4]], 14, 0.8), x, y, 64, out);
      }
      for (const s2 of [-1, 1]) door.fix(shadow, new THREE.CylinderGeometry(1.9, 1.9, 2, 6), gx - s * s2 * 11.4, gy + c * s2 * 11.4, 67, out);
    }
    door.fix(cabinet, spun([[82, 41], [82, 60], [60, 60], [60, 41]], 72, 1.6), 0, 0, 0, out);
    // the boss, and a wheel to turn it by
    door.fix(bright, spun([[0, 41], [34, 41], [34, 58], [22, 62], [15, 66], [15, 92], [20, 94], [20, 106], [0, 106]], 48, 2), 0, 0, 0, out);
    door.fix(brass, spun([[0, 0], [13, 0], [13, 3], [9, 6], [0, 7]], 32, 1.2), 0, 0, 106, out);
    door.fix(bright, new THREE.TorusGeometry(66, 4.6, 14, 72), 0, 0, 100);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + 0.31;
      const spin = a - Math.PI / 2;
      door.fix(bright, spun([[0, 16], [4.6, 16], [3.4, 62], [3.6, 72], [0, 72]], 14, 1), 0, 0, 100, 0, 0, spin);
      door.fix(brass, spun([[0, 70], [4.4, 70], [6.4, 80], [5.4, 99], [0, 101]], 16, 2.4), 0, 0, 100, 0, 0, spin);
    }
    // the hinge: a post as tall as the door, and two arms across it
    const post = -226;
    door.fix(cabinet, spun([[0, -150], [15, -150], [15, 150], [0, 150]], 28, 2), post, 0, 40);
    for (const y of [-150, -58, 58, 150]) door.fix(brass, spun([[14, -5], [18, -5], [18, 5], [14, 5]], 28, 1.2), post, y * 0.98, 40);
    for (const y of [-102, 102]) {
      door.fix(cabinet, slab(76, 62, 26, { ease: 4 }), post + 26, y, 49);
      door.fix(cabinet, spun([[0, -40], [22, -40], [22, 40], [0, 40]], 28, 3), post, y, 40);
      for (const x of [22, 50]) for (const s of [-1, 1]) door.fix(bright, new THREE.CylinderGeometry(4.6, 5, 4, 6), post + x, y + s * 20, 63, out);
    }
    // the step in front of it
    door.fix(cabinet, slab(420, 12, 74, { ease: 2.4 }), 0, -230, 37);
  }
  door.hang(scene);

  /* ---------- safe-deposit boxes ---------- */
  const brasses = plates();
  const plate = keep(
    new THREE.MeshStandardMaterial({ map: keep(brasses.colour), metalnessMap: keep(brasses.finish), roughnessMap: brasses.finish, metalness: 1, roughness: 1 }),
  );
  const LOCK = PLATE.across * PLATE.down - 1;
  let number = 0;
  const wear = dice(1931);

  /** A run of nests in its steel surround. `open` is the box somebody has got out: which nest, and which door in it. */
  const bank = (x: number, z: number, facing: number, nests: readonly (keyof typeof NESTS)[], open?: readonly [number, number]) => {
    const b = new Bench(x, FLOOR, z, facing);
    const wide = nests.length * NEST;
    const tall = 23 * HAND;
    const foot = 30;
    const deep = 34;
    b.fix(shadow, slab(wide + 4, foot, deep - 12, { ease: 1 }), 0, foot / 2, (deep - 12) / 2);
    b.fix(dark, slab(wide + 3, tall + 10, deep, { ease: 1.6 }), 0, foot + tall / 2 + 3, deep / 2);
    // the surround: cheeks, a sill, a head
    for (const s of [-1, 1]) b.fix(cabinet, slab(9, tall + 18, deep + 12, { ease: 1.8 }), s * (wide / 2 + 6), foot + tall / 2 + 5, (deep + 12) / 2);
    b.fix(cabinet, slab(wide + 21, 8, deep + 14, { ease: 1.8 }), 0, foot - 2.5, (deep + 14) / 2);
    b.fix(cabinet, slab(wide + 21, 26, deep + 14, { ease: 2.4 }), 0, foot + tall + 15, (deep + 14) / 2);
    nests.forEach((kind, n) => {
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
          // where it is hung, and how far round it has swung: never quite none
          const swing = ajar ? -1.72 : (wear() - 0.5) * 0.006;
          const lean = (wear() - 0.5) * 0.004;
          const [px, pz] = [cx - w / 2 + 1, deep + 3];
          const on = (material: THREE.Material, piece: THREE.BufferGeometry, dx: number, dy: number, dz: number) => {
            piece.translate(w / 2 - 1 + dx, dy, dz);
            b.fix(material, piece, px, cy, pz, lean, swing);
          };
          const [dw, dh] = [w - 1.5, h - 1.5];
          on(doors, tinted(slab(dw, dh, 6, { ease: 1.1, grain: "y" }), 0.9 + wear() * 0.14), 0, 0, 0);
          const small = w < 40;
          const plateAt = small ? -w / 2 + 7 : -w / 2 + 12;
          on(plate, brasses.at(mine % LOCK, new THREE.PlaneGeometry(small ? 9.6 : 13, small ? 4.8 : 6.5)), plateAt, h > 40 ? h / 2 - 13 : 0, 3.5);
          const r = small ? 1.9 : 2.15;
          for (const dx of small ? [-9.4, -4.4] : [-15, -7.5]) {
            const nose = new THREE.CylinderGeometry(r, r * 1.1, 1, 16, 1, true);
            const around = nose.getAttribute("uv") as THREE.BufferAttribute;
            for (let k = 0; k < around.count; k++) around.setXY(k, 0.03, 0.03);
            on(plate, brasses.at(LOCK, nose.rotateX(Math.PI / 2)), w / 2 + dx, 0, 3.4);
            const front = new THREE.CircleGeometry(r, 16);
            const pic = front.getAttribute("uv") as THREE.BufferAttribute;
            // a square's worth out of an oblong cell
            for (let k = 0; k < pic.count; k++) pic.setX(k, 0.25 + pic.getX(k) * 0.5);
            on(plate, brasses.at(LOCK, front), w / 2 + dx, 0, 3.9);
          }
          if (w > 50) for (const s of [-1, 1]) on(dark, rod(1.3, 9, 8), -dw / 2 + 0.4, s * (h / 2 - 11), 2.4);
          if (ajar) {
            // its tin, drawn a hand's breadth out
            b.fix(cabinet, slab(w - 9, h - 8, 44, { ease: 1.4 }), cx, cy - 1, deep + 0.5);
            b.fix(bright, new THREE.TorusGeometry(5.5, 0.9, 8, 20, Math.PI), cx, cy + 1, deep + 23, 0, 0, Math.PI);
          }
        }
        top -= h;
      }
    });
    /* the carcass throws the shadow, from just inside its own edges: a flat run
       of doors lit along its face has only a ragged one of its own to add */
    b.hang(scene, [plate, bright, doors, cabinet]);
  };
  bank(-G.roomX, 112, Math.PI / 2, ["wide", "small", "square", "mixed", "small", "wide"], [2, 5]);
  bank(610, G.frontZ, Math.PI, ["strong", "square", "tall", "mixed", "strong", "tall"]);
  bank(-610, G.frontZ, Math.PI, ["tall", "strong", "wide", "square", "tall", "strong"]);

  /* ---------- the way in ---------- */
  const entry = new Bench(0, FLOOR, G.frontZ, Math.PI);
  // the same green as the walls are painted, a coat or two deeper
  const enamel = keep(new THREE.MeshStandardMaterial({ color: "#5c6b62", metalness: 0, roughness: 0.42 }));
  {
    const [w, h] = [226, 432];
    for (const s of [-1, 1]) entry.fix(cabinet, slab(22, h + 2, 26, { ease: 2.4 }), s * (w / 2 + 11), (h + 2) / 2, 13);
    entry.fix(cabinet, slab(w + 44, 22, 26.8, { ease: 2.4 }), 0, h + 13, 13.4);
    // the stop it shuts against: without it the crack round the door is a line of lit wall
    entry.fix(dark, slab(w + 6, h + 6, 3), 0, (h + 6) / 2, 3.4);
    entry.fix(enamel, slab(w - 3, h - 4, 14, { ease: 2 }), 0, h / 2, 9);
    for (const y of [70, 216, 362]) entry.fix(enamel, slab(w - 34, 116, 5, { ease: 2 }), 0, y, 17);
    entry.fix(cabinet, slab(w - 16, 34, 2.4, { ease: 0.8 }), 0, 22, 17.4);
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
  entry.hang(scene, [brass]);

  /* ---------- overhead ---------- */
  const over = new Bench();
  // two downstands across the room, clear of the shelves either side
  for (const z of [-1311, -203]) over.fix(cast, slab(G.roomX * 2 + 8, 46, 50, { ease: 2.4 }), 0, ROOF - 22, z);
  // the air: a zinc duct down the left, on straps
  const DUCT = { x: -735, y: 214, r: 31 } as const;
  const length = G.frontZ - G.backZ;
  const pipe = new THREE.CylinderGeometry(DUCT.r, DUCT.r, length, 56, 1, true, Math.PI);
  const coil = pipe.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < coil.count; i++) coil.setXY(i, coil.getY(i) * Math.round(length / 24) + coil.getX(i), coil.getX(i));
  const strip = keep(mirrors(new THREE.MeshStandardMaterial({ color: "#b0b4b6", metalness: 1, roughness: 0.5, normalMap: keep(wound()), normalScale: new THREE.Vector2(0.7, 0.7) })));
  over.fix(strip, pipe, DUCT.x, DUCT.y, (G.frontZ + G.backZ) / 2, Math.PI / 2);
  for (const z of [G.backZ, G.frontZ]) {
    const s = z < 0 ? 1 : -1;
    over.fix(zinc, spun([[DUCT.r + 13, 0], [DUCT.r + 13, 3], [DUCT.r, 3], [DUCT.r, 0]], 40, 1), DUCT.x, DUCT.y, z, (s * Math.PI) / 2);
  }
  for (let z = G.backZ + 170; z < G.frontZ - 60; z += 272) {
    over.fix(zinc, spun([[DUCT.r - 1, -7], [DUCT.r + 1.7, -7], [DUCT.r + 1.7, 7], [DUCT.r - 1, 7]], 40, 0.7), DUCT.x, DUCT.y, z, Math.PI / 2);
    over.fix(zinc, spun([[DUCT.r - 1, -2.4], [DUCT.r + 2.6, -2.4], [DUCT.r + 2.6, 2.4], [DUCT.r - 1, 2.4]], 40, 0.7), DUCT.x, DUCT.y, z + 110, Math.PI / 2);
    for (const s of [-1, 1]) over.fix(zinc, rod(1.3, ROOF - DUCT.y, 6), DUCT.x + s * (DUCT.r + 1.6), (ROOF + DUCT.y) / 2, z + 110);
  }
  // the sprinklers, on the other side
  const PIPE = { x: 705, y: 262 } as const;
  over.fix(redLead, new THREE.CylinderGeometry(5.4, 5.4, length, 16, 1, true), PIPE.x, PIPE.y - 24, (G.frontZ + G.backZ) / 2, Math.PI / 2);
  for (let z = G.backZ + 190; z < G.frontZ - 60; z += 330) {
    over.fix(redLead, spun([[5, -9], [7.6, -9], [7.6, 9], [5, 9]], 16, 1.2), PIPE.x, PIPE.y - 24, z, Math.PI / 2);
    over.fix(brass, spun([[0, 0], [2.4, 0], [2.4, 5], [1.3, 6], [1.3, 12], [0, 12]], 12, 0.5), PIPE.x, PIPE.y - 24 - 17, z);
    over.fix(brass, spun([[0, 0], [6, 0.6], [6, 1.4], [0, 1.8]], 14, 0.3), PIPE.x, PIPE.y - 24 - 18.5, z);
    over.fix(zinc, rod(1.3, ROOF - PIPE.y + 24, 6), PIPE.x, (ROOF + PIPE.y - 24) / 2, z + 60);
    over.fix(zinc, spun([[5, -2.4], [6.8, -2.4], [6.8, 2.4], [5, 2.4]], 16, 0.6), PIPE.x, PIPE.y - 24, z + 60, Math.PI / 2);
  }
  // the wiring, in a tray over the set
  const TRAY = { x: 838, y: 243, wide: 46 } as const;
  for (const s of [-1, 1]) over.fix(zinc, slab(2, 11, length - 8, { ease: 0.6 }), TRAY.x + (s * TRAY.wide) / 2, TRAY.y, (G.frontZ + G.backZ) / 2);
  for (let z = G.backZ + 30; z < G.frontZ; z += 46) over.fix(zinc, slab(TRAY.wide, 2, 7, { ease: 0.6 }), TRAY.x, TRAY.y - 3.6, z);
  for (let z = G.backZ + 122; z < G.frontZ; z += 368) for (const s of [-1, 1]) over.fix(zinc, rod(1.3, ROOF - TRAY.y, 6), TRAY.x + s * (TRAY.wide / 2 + 2), (ROOF + TRAY.y) / 2, z);
  const lay = dice(12);
  for (let i = 0; i < 6; i++) {
    const r = 2.2 + lay() * 2;
    const at = -TRAY.wide / 2 + 6 + i * 6.8;
    const run = Array.from({ length: 11 }, (_, k) => new THREE.Vector3(TRAY.x + at + (lay() - 0.5) * 5, TRAY.y - 2.6 + r, G.backZ - 4 + (k / 10) * (length + 8)));
    over.fix(i === 2 ? redLead : shadow, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(run), 44, r, 6), 0, 0, 0);
  }
  // and down the wall from it, in conduit
  for (const [z, foot] of [[-284, FLOOR + 118], [528, 8]] as const) {
    const wall = G.roomX - 4.4;
    over.fix(zinc, rod(3.4, TRAY.y - 9 - foot, 12), wall, (TRAY.y - 9 + foot) / 2, z);
    const bend = new THREE.CatmullRomCurve3([[wall, TRAY.y - 10], [wall - 1, TRAY.y - 2], [wall - 8, TRAY.y + 4], [wall - 20, TRAY.y + 5.4], [TRAY.x + TRAY.wide / 2 + 1, TRAY.y + 5.4]].map(([x, y]) => new THREE.Vector3(x, y, z)));
    over.fix(zinc, new THREE.TubeGeometry(bend, 24, 3.4, 12));
    for (let y = TRAY.y - 46; y > foot + 30; y -= 92) over.fix(zinc, slab(2.6, 4, 17, { ease: 0.8 }), G.roomX - 6.4, y, z);
    over.fix(cabinet, slab(15, 40, 32, { ease: 2 }), G.roomX - 7.5, foot - 16, z);
    over.fix(cabinet, slab(2, 34, 26, { ease: 0.8 }), G.roomX - 15.4, foot - 16, z);
  }
  // all of it is level with the lamps or above them, and throws no shadow to speak of
  for (const part of over.hang(scene, [zinc, strip, redLead, brass, shadow]).children) {
    // and a round thing level with a lamp is half in its own shadow, which is only its shading
    const { material } = part as THREE.Mesh;
    part.receiveShadow = material !== zinc && material !== strip && material !== redLead;
  }

  /* ---------- the walls ----------
     Cast in three lifts against boards, and painted up to the first seam in
     the green every ministry bought: gloss, because it has to be washed. */
  const seams = [FLOOR + 217, FLOOR + 440] as const;
  const gloss = keep(mirrors(finished(scans, "board-marked", { colour: "#717e75", relief: 1.5, rough: 0.55 })));
  const marks = keep(new THREE.MeshStandardMaterial({ map: keep(shuttering()), roughness: 0.9, transparent: true, depthWrite: false }));
  const walls = new Bench();
  for (const [run, panels, x, z, facing] of [
    [length, 10, -G.roomX, (G.frontZ + G.backZ) / 2, Math.PI / 2],
    [length, 10, G.roomX, (G.frontZ + G.backZ) / 2, -Math.PI / 2],
    [G.roomX * 2, 9, 0, G.backZ, 0],
    [G.roomX * 2, 9, 0, G.frontZ, Math.PI],
  ] as const) {
    const [c, s] = [Math.cos(facing), Math.sin(facing)];
    const at = (material: THREE.Material, piece: THREE.BufferGeometry, along: number, y: number, off: number, rz = 0) =>
      walls.fix(material, piece, x + c * along + s * off, y, z - s * along + c * off, 0, facing, rz);
    const high = seams[0] - FLOOR;
    at(gloss, sheet(run, high, [0, FLOOR]), 0, FLOOR + high / 2, 1.6);
    const seam = (long: number) => {
      const g = new THREE.PlaneGeometry(9, long);
      const uv = g.getAttribute("uv") as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.625 + uv.getX(i) * 0.25, (uv.getY(i) * long) / 300);
      return g;
    };
    for (const y of seams) at(marks, seam(run - 4), 0, y, 2.6, -Math.PI / 2);
    const wide = run / panels;
    for (let i = 0; i < panels; i++) {
      const middle = -run / 2 + (i + 0.5) * wide;
      if (i) at(marks, seam(ROOF - FLOOR), middle - wide / 2, (ROOF + FLOOR) / 2, 2.6);
      for (const y of [FLOOR + 54, FLOOR + 163, FLOOR + 272, FLOOR + 384, FLOOR + 496]) {
        for (const side of [-1, 1]) {
          const tie = new THREE.PlaneGeometry(14, 14);
          const uv = tie.getAttribute("uv") as THREE.BufferAttribute;
          for (let k = 0; k < uv.count; k++) uv.setX(k, uv.getX(k) * 0.5);
          at(marks, tie, middle + (side * wide) / 4, y, 2.6);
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
  skirt(length, G.roomX, (G.frontZ + G.backZ) / 2, -Math.PI / 2);
  skirt(length, -G.roomX, (G.frontZ + G.backZ) / 2, Math.PI / 2);
  skirt(778 - 243 + G.roomX, (778 - 243 - G.roomX) / 2, G.backZ, 0);
  // the joints it was poured in, filled with mastic
  const flat = (w: number, d: number, x: number, z: number) => low.fix(shadow, new THREE.PlaneGeometry(w, d), x, FLOOR + 0.5, z, -Math.PI / 2);
  for (const z of [-980, -400, 180]) flat(G.roomX * 2 - 12, 2.6, 0, z);
  for (const x of [-560, 160]) flat(2.6, length - 12, x, (G.frontZ + G.backZ) / 2);
  low.hang(scene, [shadow]);

  /* Painted on: how far the round door would swing, a line to stand behind
     while somebody has their box out, and which floor you are on. */
  const rubbed = keep(worn(512, 512, 9));
  const yellow = keep(new THREE.MeshStandardMaterial({ color: "#b08d3c", roughness: 0.55, alphaMap: rubbed, transparent: true, depthWrite: false }));
  const paint = new Bench();
  const stripe = (w: number, d: number, x: number, z: number) => paint.fix(yellow, sheet(w, d, [x, z]), x, FLOOR + 0.8, z, -Math.PI / 2);
  const [near, far, out] = [-242, 452, -G.roomX + 150];
  stripe(8, far - near, out, (near + far) / 2);
  for (const z of [near + 4, far - 4]) stripe(96, 8, out - 52, z);
  const arc = new THREE.RingGeometry(424, 432, 72, 1, -Math.PI / 2, Math.PI / 2 - 0.02);
  const arcUv = arc.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < arcUv.count; i++) arcUv.setXY(i, (arcUv.getX(i) * 864) / METRE, (arcUv.getY(i) * 864) / METRE);
  paint.fix(yellow, arc, 552, FLOOR + 0.8, G.backZ + 40, -Math.PI / 2);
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
  paint.fix(pale, new THREE.PlaneGeometry(232, 174), -760, 58, G.backZ + 0.9);
  const painted = paint.hang(scene);
  for (const mark of painted.children) mark.castShadow = false;

  /* The set's cabinet: a plinth to stand on, and doors to be a cabinet with. */
  const { set } = world;
  const under = new Bench(set.x + 6, FLOOR, set.z, -Math.PI / 2);
  under.fix(shadow, slab(set.length - 30, 26, set.depth - 44, { ease: 1 }), 0, 13, -4);
  for (let i = 0; i < 4; i++) {
    const across = (set.length - 12) / 4;
    const x = (i - 1.5) * across;
    under.fix(cabinet, slab(across - 3, 131, 5, { ease: 1.2, grain: "y" }), x, 95, set.depth / 2 - 5.5);
    under.fix(bright, slab(4, 34, 5, { ease: 1.4 }), x + (i % 2 ? -1 : 1) * (across / 2 - 13), 112, set.depth / 2 - 0.5);
  }
  under.hang(scene, [bright]);

  /* The strongbox: enamelled, the way a safe was, with skids under it, a lid
     with a lip, rivets down its straps, a dial and a handle. */
  const box = world.capsule;
  const strong = new Bench(box.fx, FLOOR, box.fz, (box.rot * Math.PI) / 180);
  const japanned = keep(mirrors(new THREE.MeshStandardMaterial({ color: "#26382f", metalness: 0, roughness: 0.34 })));
  strong.fix(japanned, slab(box.width + 3.2, box.height - 5, 179.2, { ease: 6 }), 0, box.height / 2 + 4, 0);
  const straps = [-0.3, 0.3].map((f) => f * box.width);
  for (const x of straps) strong.fix(shadow, slab(30, 9, 150, { ease: 1.4 }), x, 4.5, 0);
  for (const s of [-1, 1]) {
    strong.fix(cabinet, slab(box.width + 5, 7, 5, { ease: 1.6 }), 0, 158, s * 88.5);
    strong.fix(cabinet, slab(5, 7, 180, { ease: 1.6 }), s * (box.width / 2 + 0.5), 158, 0);
    strong.fix(shadow, slab(box.width - 8, 2, 1.6, { ease: 0.5 }), 0, 152, s * 89.4);
  }
  for (const x of straps) for (let y = 22; y < 208; y += 27) strong.fix(bright, spun([[4.4, 0], [3.8, 1.8], [2, 2.9], [0, 3.2]], 14, 0.6), x, y, 90.8, Math.PI / 2);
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
  strong.hang(scene);

  /* ---------- the desk, and what is on it ---------- */
  const spot = venueById("vault").standing!.find((s) => s.key === "desk")!;
  const desk = new Bench(spot.x, FLOOR, spot.z);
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
  const lining = keep(new THREE.MeshStandardMaterial({ color: "#efe6d4", emissive: "#ffd6a0", emissiveIntensity: 1.6, roughness: 0.5, side: THREE.DoubleSide }));
  lining.userData["source"] = true;
  const filament = keep(lightSource("#ffd09a", 9));
  const bulbY = top + 58;
  desk.fix(brass, spun([[0, 0], [21, 0], [21, 3], [16, 5.4], [5, 7.5], [3, 12], [3, 52], [5, 54], [5, 70], [0, 73]], 36, 1), LAMP.x, top, LAMP.z);
  const half = (r: number, long: number, material: THREE.Material) => {
    // a little more than half a tube, open below
    const g = new THREE.CylinderGeometry(r, r, long, 28, 1, true, -Math.PI * 0.56, Math.PI * 1.12);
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

  // the tin out of box forty, open, and what was in it
  const tin = (x: number, z: number, spin: number) => {
    const [w, h, d, t] = [34, 15, 92, 1.1];
    const t2 = new Bench(x, top, z, spin);
    t2.fix(cabinet, slab(w, t, d, { ease: 0.4 }), 0, t / 2, 0);
    for (const s of [-1, 1]) {
      t2.fix(cabinet, slab(t, h, d, { ease: 0.4 }), s * (w / 2 - t / 2), h / 2, 0);
      t2.fix(cabinet, slab(w, h, t, { ease: 0.4 }), 0, h / 2, s * (d / 2 - t / 2));
    }
    // the lid hinges a third of the way back
    t2.fix(cabinet, slab(w + 1.6, t, d * 0.62, { ease: 0.4 }), 0, h + 21, d * 0.02, 0.86);
    t2.fix(cabinet, slab(w + 1.6, t, d * 0.38, { ease: 0.4 }), 0, h + 0.6, -d * 0.31);
    const paper = keep(new THREE.MeshStandardMaterial({ color: "#cfc4a8", roughness: 0.9 }));
    t2.fix(paper, slab(26, 6, 38, { ease: 0.8 }), 1, 4.4, 18, 0, 0.05);
    t2.fix(paper, slab(24, 3, 34, { ease: 0.6 }), -1, 9.2, 19, 0, -0.09);
    t2.fix(redLead, slab(25, 0.8, 3, { ease: 0.3 }), -1, 11.2, 19, 0, -0.09);
    t2.hang(desk.group, [cabinet, paper, redLead]);
    /* Lit by a line of tubes on each side, a thing this size has no shadow with
       an edge to it: only a darkness under it, that goes in a hand's breadth. */
    const under = new THREE.Mesh(sheet(w + 44, d + 44), keep(new THREE.MeshStandardMaterial({ color: 0x000000, roughness: 1, alphaMap: keep(pool((w + 44) / (d + 44), 22 / (w + 44), 22 / (d + 44))), transparent: true, opacity: 0.55, depthWrite: false })));
    const flat = under.geometry.getAttribute("uv") as THREE.BufferAttribute;
    for (let i = 0; i < flat.count; i++) flat.setXY(i, i % 2, i < 2 ? 1 : 0);
    under.position.set(x, top + 0.35, z);
    under.rotation.set(-Math.PI / 2, 0, spin);
    desk.group.add(under);
  };
  tin(66, back + 6, 0.22);
  desk.hang(scene, [brass, glass, lining, filament]);
  const lamp = coneLamp({
    colour: "#ffc98c",
    candela: 34_000,
    at: new THREE.Vector3(spot.x + LAMP.x, FLOOR + bulbY - 4, spot.z + LAMP.z + 6),
    to: new THREE.Vector3(spot.x + LAMP.x, FLOOR, spot.z + LAMP.z + 14),
    size: 8,
    angle: 1.2,
    soft: 0.35,
    map: 1024,
  });
  scene.add(lamp, lamp.target);

  /* ---------- on the walls ---------- */
  const watch = scans.model("security-camera", 1.25);
  if (watch) {
    watch.position.set(G.roomX - 2, 214, G.backZ + 480);
    watch.rotation.y = -Math.PI / 2;
    scene.add(watch);
  }
  const fire = scans.model("extinguisher", 1.15);
  if (fire) {
    /* It was scanned standing in a tray with its name on it. Here it hangs on
       the wall, so the tray goes: it is low down, and touches nothing else. */
    fire.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const own = keep((o.geometry as THREE.BufferGeometry).clone());
      const p = own.getAttribute("position");
      const all = Array.from(own.getIndex()!.array);
      const place = Array.from({ length: p.count }, (_, i) => [p.getX(i), p.getY(i), p.getZ(i)].map((v) => v.toFixed(4)).join());
      const hung = new Set(place.filter((_, i) => p.getY(i) > 0.13));
      for (let before = 0; before < hung.size; ) {
        before = hung.size;
        for (let i = 0; i < all.length; i += 3) {
          const corners = all.slice(i, i + 3).map((c) => place[c]!);
          if (corners.some((c) => hung.has(c))) for (const c of corners) hung.add(c);
        }
      }
      own.setIndex(all.filter((_, i) => hung.has(place[all[i - (i % 3)]!]!)));
      o.geometry = own;
    });
    fire.position.set(G.roomX - 20, FLOOR + 96, 644);
    fire.rotation.y = -Math.PI / 2;
    scene.add(fire);
    const hook = new Bench(G.roomX, FLOOR + 96, 644, -Math.PI / 2);
    hook.fix(dark, slab(17, 92, 3, { ease: 1.2 }), 0, 70, 3.4);
    hook.fix(dark, slab(26, 5, 12, { ease: 1.2 }), 0, 88, 7);
    hook.hang(scene);
  }

  /* The clock over the door, telling the real time. It was scanned at eight
     minutes past ten, all its hands turning about one middle. */
  const clock = scans.model("wall-clock", 1.35);
  const hands: { hand: THREE.Object3D; found: number; turns(now: Date): number }[] = [];
  if (clock) {
    clock.position.set(0, 226, G.frontZ - 1);
    clock.rotation.y = Math.PI;
    scene.add(clock);
    for (const [name, found, turns] of [
      ["hours", 306, (d: Date) => ((d.getHours() % 12) + d.getMinutes() / 60) / 12],
      ["minute", 57, (d: Date) => (d.getMinutes() + d.getSeconds() / 60) / 60],
      ["second", 173, (d: Date) => d.getSeconds() / 60],
    ] as const) {
      const hand = clock.children.find((c) => c.name.includes(name));
      if (hand) hands.push({ hand, found, turns });
    }
  }
  const tell = () => {
    const now = new Date();
    for (const { hand, found, turns } of hands) hand.rotation.z = THREE.MathUtils.degToRad(found - turns(now) * 360);
  };
  tell();

  return {
    tick() {
      // a clock that is right is not movement
      tell();
    },
  };
}
