import * as THREE from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";
import { G } from "./world";
import { PATIENCE } from "./scans";
import type { VenueId } from "./venues";

/**
 * How light behaves in the room.
 *
 * A lamp lights what it shines on, and what it shines on lights everything
 * else: the underside of a table is lit by the floor, a ceiling by the rug
 * below it, the dark side of a sofa by the wall it faces. A game's usual
 * stand-in is one flat "ambient" colour everywhere, and it is most of why a
 * room drawn by one looks drawn. Three things here take its place:
 *
 * - bounced light, worked out beforehand at a few hundred points through each
 *   building (scripts/room-light.mjs) and read back by every pixel, so it
 *   changes from place to place and from one side of a thing to the other;
 * - reflections of this room: the scene photographed from its own middle and
 *   projected back onto its own walls, so the lamp in a varnished board is
 *   where the lamp is;
 * - shadows from lamps that have a size: sharp where a chair leg meets the
 *   floor, soft by the time they reach the wall.
 *
 * They go in by way of three's own shader chunks, behind a define only the
 * materials handed to `RoomLight.light` carry.
 */

/** Where the bounced light was measured: a grid through the room, an arm's length in from its walls. */
export const PROBES = { x: 9, y: 4, z: 10 } as const;
const INSET = 55;
/** three's axes: +y up */
export const SHELL = {
  min: new THREE.Vector3(-G.roomX, -G.floorY, G.backZ),
  max: new THREE.Vector3(G.roomX, -G.ceilY, G.frontZ),
};
const GRID = {
  min: SHELL.min.clone().addScalar(INSET),
  max: SHELL.max.clone().addScalar(-INSET),
};
/** Where the room is photographed from for its reflections. */
export const EYE = new THREE.Vector3(60, 0, -330);

/** three.js coordinates of a probe. */
export const probeAt = (x: number, y: number, z: number, out = new THREE.Vector3()) =>
  out.set(x / (PROBES.x - 1), y / (PROBES.y - 1), z / (PROBES.z - 1)).multiply(GRID.max.clone().sub(GRID.min)).add(GRID.min);

/** Every spotlight's shadow is drawn between these, so a depth can be turned back into a distance. */
const SPOT_NEAR = 20;
const SPOT_FAR = 6000;

/* ---------- three's shaders, taught about the room ---------- */

const ROOM_FUNCTIONS = /* glsl */ `
#ifdef ROOM_LIGHT
  uniform highp sampler3D roomBounce;
  uniform vec3 roomGridMin;
  uniform vec3 roomGridSize;
  uniform vec3 roomMin;
  uniform vec3 roomMax;
  uniform vec3 roomEye;
  uniform vec3 roomEyeLight[ 4 ];
  uniform float roomFilm;

  bool roomRead = false;
  vec3 roomFlat;
  vec3 roomX;
  vec3 roomY;
  vec3 roomZ;

  vec3 roomPosition() {
    return cameraPosition + ( vec4( - vViewPosition, 0.0 ) * viewMatrix ).xyz;
  }

  // the bounced light around this point: an average, and how it leans along each axis
  void readRoom( const in vec3 worldNormal ) {
    if ( roomRead ) return;
    roomRead = true;
    // read a little off the surface, so a wall is lit by the room and not by the brick behind it
    vec3 at = ( roomPosition() + worldNormal * 45.0 - roomGridMin ) / roomGridSize;
    vec3 cells = vec3( textureSize( roomBounce, 0 ) );
    float layers = cells.z / 3.0;
    vec3 cell = clamp( at, 0.0, 1.0 ) * ( vec3( cells.xy, layers ) - 1.0 ) + 0.5;
    vec3 uvw = cell / vec3( cells.xy, cells.z );
    vec4 a = texture( roomBounce, uvw );
    vec4 b = texture( roomBounce, uvw + vec3( 0.0, 0.0, 1.0 / 3.0 ) );
    vec4 c = texture( roomBounce, uvw + vec3( 0.0, 0.0, 2.0 / 3.0 ) );
    roomFlat = a.rgb;
    roomX = vec3( a.a, b.rg );
    roomY = vec3( b.ba, c.r );
    roomZ = c.gba;
  }

  vec3 roomToward( const in vec3 direction ) {
    return max( roomFlat + roomX * direction.x + roomY * direction.y + roomZ * direction.z, roomFlat * 0.06 );
  }
#endif
`;

const patchEnvironment = (chunk: string) =>
  chunk
    .replace("vec3 getIBLIrradiance(", `${ROOM_FUNCTIONS}\n\tvec3 getIBLIrradiance(`)
    .replace(
      "vec4 envMapColor = textureCubeUV( envMap, envMapRotation * worldNormal, 1.0 );",
      /* glsl */ `
			#ifdef ROOM_LIGHT
				readRoom( worldNormal );
				return roomToward( worldNormal );
			#endif
			vec4 envMapColor = textureCubeUV( envMap, envMapRotation * worldNormal, 1.0 );`,
    )
    .replace(
      "vec4 envMapColor = textureCubeUV( envMap, envMapRotation * reflectVec, roughness );",
      /* glsl */ `
			#ifdef ROOM_LIGHT
				vec3 from = roomPosition();
				readRoom( inverseTransformDirection( normal, viewMatrix ) );
				/* The photograph was taken from the middle of the room. From here a
				   dark corner is darker than it looked from there, and the floor by
				   the fire brighter: scaled by the light that is actually around. */
				const vec3 grey = vec3( 0.2126, 0.7152, 0.0722 );
				float here = dot( roomToward( reflectVec ), grey );
				float there = dot( max( roomEyeLight[ 0 ] + roomEyeLight[ 1 ] * reflectVec.x + roomEyeLight[ 2 ] * reflectVec.y + roomEyeLight[ 3 ] * reflectVec.z, vec3( 1e-4 ) ), grey );
				float scale = mix( 1.0, clamp( here / there, 0.1, 2.5 ), smoothstep( 0.08, 0.5, roughness ) );
				// follow the reflection to the wall it lands on, and look that up
				vec3 far = max( ( roomMax - from ) / reflectVec, ( roomMin - from ) / reflectVec );
				reflectVec = from + reflectVec * min( min( far.x, far.y ), far.z ) - roomEye;
				return textureCubeUV( envMap, reflectVec, roughness ).rgb * scale * envMapIntensity;
			#endif
			vec4 envMapColor = textureCubeUV( envMap, envMapRotation * reflectVec, roughness );`,
    );

/** How far below a bulb its own shade ends, which is the first thing that could be in its way. */
const SHADE = 55;

/** How many ways to look for what is in the way of a lamp, and how many more there are close in for one that shines every way. */
const LOOKS = 16;
const CLOSER = 3;
/**
 * Where those are. Closer together towards the middle, where a chair leg would
 * slip between two of them, and seven all round the rim. With gaps in the rim a
 * shadow was a sixth of the way in before anything saw it, and it began on the
 * ceiling as a line. The last few are the ones close in: see softPointShadow.
 *
 * They are the same at every pixel, so they are worked out here and not there:
 * a sine, a cosine and a power for each, for every lamp, was a good part of
 * what a frame took.
 */
const LOOK_AT = Array.from({ length: LOOKS + CLOSER }, (_, i) => {
  const [turn, out] = i >= LOOKS ? [(i * 2 * Math.PI) / CLOSER, 1] : i >= LOOKS - 7 ? [(i * 2 * Math.PI) / 7, 1] : [i * 2.3999632, 1.24 * ((i + 0.5) / LOOKS) ** 1.1];
  return `vec2( ${(out * Math.cos(turn)).toFixed(7)}, ${(out * Math.sin(turn)).toFixed(7)} )`;
});

/**
 * Percentage-closer soft shadows: look for what is in the way, work out from
 * how far away it is how blurred its edge has got by here, and blur by that.
 * `shadowRadius` is the size of the lamp. Each reading is compared with where
 * this surface would be along that ray, not with where this pixel is, or a
 * wide blur would find a floor shading itself.
 *
 * The looking is done in the same pattern at every pixel, so neighbours agree
 * on whether they are at the edge of a shadow at all; only the blurring is
 * turned a little from pixel to pixel, and only by the gap between readings.
 * Turned freely, every soft edge in the room was a band of dots. Pixels with
 * nothing in the way, or nothing but, stop after looking: most of them.
 */
const SOFT_SHADOWS = /* glsl */ `
	uniform int roomTaps;
	const int ROOM_LOOKS = ${LOOKS};
	const vec2 ROOM_LOOK[ ${LOOK_AT.length} ] = vec2[ ${LOOK_AT.length} ]( ${LOOK_AT.join(", ")} );
	float roomGrain() {
		return fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
	}
	// how the depth of this surface changes across the map
	vec2 roomSlope( const in vec3 dx, const in vec3 dy ) {
		float area = dx.x * dy.y - dx.y * dy.x;
		return abs( area ) > 1e-12 ? clamp( vec2( dy.y * dx.z - dx.y * dy.z, dx.x * dy.z - dy.x * dx.z ) / area, - 1.5, 1.5 ) : vec2( 0.0 );
	}
	// readings spread evenly over a disc: each is this much further round than the last, and that is a turn and not a sine
	const mat2 ROOM_TURN = mat2( ${Math.cos(2.3999632).toFixed(7)}, ${Math.sin(2.3999632).toFixed(7)}, ${(-Math.sin(2.3999632)).toFixed(7)}, ${Math.cos(2.3999632).toFixed(7)} );
	vec2 roomFirst( const in float turn ) {
		float a = turn * 2.3999632;
		return vec2( cos( a ), sin( a ) );
	}
	/* How much a thing found that far round counts: is it really between here and
	   some part of the lamp? The nearer it is to here, the nearer the middle it
	   has to be. A beam close under the ceiling was found from a yard away and
	   taken for what threw the shadow, and where one reading saw it and the next
	   did not, the edge of the mantel's shadow broke into rectangles. Never quite
	   nothing: a thing only just out of the way is still what to measure by. */
	float roomBetween( const in float off, const in float there, const in float here, const in float lamp, const in float texel ) {
		float wide = lamp * max( 1.0 / there - 1.0 / here, 0.0 ) + texel;
		return 1.002 - smoothstep( wide, wide * 1.6, off );
	}
	float roomSpotDistance( const in float depth ) {
		return ${SPOT_NEAR}.0 * ${SPOT_FAR}.0 / ( ${SPOT_FAR}.0 - depth * ${SPOT_FAR - SPOT_NEAR}.0 );
	}
	/* clear is how far in front of the lamp the first thing that could cast a
	   shadow is: it sets how far round to look. Looking further than that is not
	   caution. The moon, asked about half the sky, found nothing in the way of
	   things it could not see, and every edge round the window glittered. What is
	   left of it after the whole number is \`within\`: see coneLamp. */
	float softSpotShadow( sampler2D shadowMap, vec2 mapSize, float bias, float lamp, float clear, vec3 at, vec2 slope ) {
		float here = roomSpotDistance( at.z );
		// depth is not even: this is a unit of distance, in it, from here
		float unit = ${SPOT_NEAR}.0 * ${SPOT_FAR}.0 / ( ${SPOT_FAR - SPOT_NEAR}.0 * here * here );
		// bias is how wide a texel of the map is, a unit away: nothing closer than one can be told apart
		float slack = - ( 0.8 + 1.2 * bias * here ) * unit;
		/* Nothing leans more steeply than this and is still seen. An edge rounded
		   off in less than a pixel says it does, and found itself lit. */
		float steep = 4.0 * bias * mapSize.x * here * unit;
		slope = clamp( slope, - steep, steep );
		float within = fract( clear );
		if ( within > 0.0 ) clear = clamp( here * within, ${SHADE}.0, clear );
		float search = max( lamp * ( 1.0 / clear - 1.0 / max( here, clear * 1.1 ) ), 1.4 / mapSize.x );
		float found = 0.0;
		float hid = 0.0;
		float stray = 9.0;
		float sum = 0.0;
		for ( int i = 0; i < ROOM_LOOKS; i ++ ) {
			vec2 offset = ROOM_LOOK[ i ] * search;
			float depth = unpackRGBAToDepth( texture2D( shadowMap, at.xy + offset ) );
			if ( depth < at.z + dot( slope, offset ) + slack ) {
				float there = roomSpotDistance( depth );
				hid += 1.0;
				float much = roomBetween( length( offset ), there, here, lamp, 1.4 / mapSize.x );
				if ( much < 0.5 ) stray = min( stray, length( offset ) );
				sum += there * much;
				found += much;
			}
		}
		if ( hid < 0.5 ) return 1.0;
		float blocker = sum / found;
		float blur = clamp( lamp * max( here - blocker, 0.0 ) / ( blocker * here ), 1.4 / mapSize.x, search );
		// dark whichever way it looked, and none of that was something off to one side. well off: only a few of the looks are inside a narrow edge
		if ( hid > float( ROOM_LOOKS ) - 0.5 && stray > blur * 2.0 ) return 0.0;
		// a curved surface leaves its own tangent the further out it is read
		slack -= blur * here * 0.1 * unit;
		float lit = 0.0;
		float turn = roomGrain();
		// the wider the edge, the more it takes to draw it smooth
		int taps = blur > 0.03 ? roomTaps * 2 : roomTaps;
		vec2 way = roomFirst( turn );
		for ( int i = 0; i < 64; i ++ ) {
			if ( i >= taps ) break;
			vec2 offset = way * sqrt( ( float( i ) + 0.2 + 0.6 * turn ) / float( taps ) ) * blur;
			way = ROOM_TURN * way;
			lit += step( at.z + dot( slope, offset ) + slack, unpackRGBAToDepth( texture2D( shadowMap, at.xy + offset ) ) );
		}
		return lit / float( taps );
	}
	float softPointShadow( sampler2D shadowMap, vec2 mapSize, float bias, float lamp, float clear, vec3 out_, vec3 face, float near, float far ) {
		float here = length( out_ );
		if ( here > far ) return 1.0;
		vec3 along = out_ / here;
		float lean = dot( out_, face );
		vec3 side = normalize( abs( along.y ) < 0.9 ? cross( along, vec3( 0.0, 1.0, 0.0 ) ) : cross( along, vec3( 1.0, 0.0, 0.0 ) ) );
		vec3 over = cross( along, side );
		float texel = 1.0 / ( mapSize.y * 2.0 );
		float search = clamp( lamp * ( 1.0 / clear - 1.0 / max( here, clear * 1.1 ) ), 2.8 / mapSize.x, 0.3 );
		// a texel of the map is this wide by here, and that much steeper the more it is seen edge-on
		float slack = - bias * ( far - near ) + 1.5 + here * 3.0 / mapSize.x;
		float found = 0.0;
		float hid = 0.0;
		float stray = 9.0;
		float sum = 0.0;
		/* From across the room the nearest of those looks is a hand's breadth to
		   one side. A throw against a sofa was missed by all of them down by its
		   corner, and its shadow stopped short there, in a step. So there are
		   three more, close in: as near as an edge is ever drawn. */
		for ( int i = 0; i < ROOM_LOOKS + ${CLOSER}; i ++ ) {
			vec2 disc = ROOM_LOOK[ i ] * ( i < ROOM_LOOKS ? search : 2.8 / mapSize.x );
			vec3 ray = normalize( along + side * disc.x + over * disc.y );
			float depth = near + unpackRGBAToDepth( texture2D( shadowMap, cubeToUV( ray, texel ) ) ) * ( far - near );
			float grazing = dot( ray, face );
			float surface = abs( grazing ) > 0.02 ? clamp( lean / grazing, here * 0.75, here * 1.3 ) : here;
			if ( depth < surface - slack ) {
				hid += 1.0;
				float much = roomBetween( length( disc ), depth, here, lamp, 2.8 / mapSize.x );
				if ( much < 0.5 ) stray = min( stray, length( disc ) );
				sum += depth * much;
				found += much;
			}
		}
		if ( hid < 0.5 ) return 1.0;
		float blocker = sum / found;
		float blur = clamp( lamp * max( here - blocker, 0.0 ) / ( blocker * here ), 2.8 / mapSize.x, search );
		if ( hid > float( ROOM_LOOKS ) + ${CLOSER - 0.5} && stray > blur * 2.0 ) return 0.0;
		slack += blur * here * 0.12;
		float lit = 0.0;
		float turn = roomGrain();
		int taps = blur > 0.06 ? roomTaps * 2 : roomTaps;
		vec2 way = roomFirst( turn );
		for ( int i = 0; i < 64; i ++ ) {
			if ( i >= taps ) break;
			vec2 disc = way * sqrt( ( float( i ) + 0.2 + 0.6 * turn ) / float( taps ) ) * blur;
			way = ROOM_TURN * way;
			vec3 ray = normalize( along + side * disc.x + over * disc.y );
			float depth = near + unpackRGBAToDepth( texture2D( shadowMap, cubeToUV( ray, texel ) ) ) * ( far - near );
			float grazing = dot( ray, face );
			float surface = abs( grazing ) > 0.02 ? clamp( lean / grazing, here * 0.75, here * 1.3 ) : here;
			lit += step( surface - slack, depth );
		}
		return lit / float( taps );
	}
`;

const patchShadows = (chunk: string) =>
  chunk
    .replace("float getShadow( sampler2D", `#ifdef ROOM_LIGHT\n${SOFT_SHADOWS.split("float softPointShadow")[0]}\n#endif\n\tfloat getShadow( sampler2D`)
    .replace(
      "float getPointShadow( sampler2D",
      `#ifdef ROOM_LIGHT\n\tfloat softPointShadow${SOFT_SHADOWS.split("float softPointShadow")[1]}\n#endif\n\tfloat getPointShadow( sampler2D`,
    );

/**
 * Where three asks whether a lamp is in shadow, in the room's own way. How a
 * surface leans is worked out here, before deciding whether to ask at all: a
 * derivative taken inside a branch is anybody's guess, and on some cards the
 * guess is a white dot. `shadowIntensity` is a dial of three's that nothing in
 * the room turns, so it carries a lamp's `clear`.
 */
const patchLamps = (chunk: string) => {
  const swap = (from: RegExp, to: string) => {
    if (!from.test(chunk)) throw new Error("three has changed how it asks about shadows: see light.ts");
    chunk = chunk.replace(from, (was) => `#ifdef ROOM_LIGHT\n${to}\n#else\n${was}\n#endif`);
  };
  // turned well away from the lamp: in its own shadow. a curved thing's facets get the benefit of the doubt
  const faces = "directLight.visible && receiveShadow && dot( roomFacing, directLight.direction ) > - 0.25";
  swap(
    /directLight\.color \*= [^\n]*getPointShadow\([^\n]*/,
    /* glsl */ `{
			vec3 from = vPointShadowCoord[ i ].xyz;
			vec3 face = normalize( cross( dFdx( from ), dFdy( from ) ) + 1e-9 );
			directLight.color *= ${faces} ? softPointShadow( pointShadowMap[ i ], pointLightShadow.shadowMapSize, pointLightShadow.shadowBias, pointLightShadow.shadowRadius, pointLightShadow.shadowIntensity, from, face, pointLightShadow.shadowCameraNear, pointLightShadow.shadowCameraFar ) : float( ! receiveShadow );
		}`,
  );
  swap(
    /directLight\.color \*= [^\n]*getShadow\( spotShadowMap[^\n]*/,
    /* glsl */ `{
			vec3 at = vSpotLightCoord[ i ].xyz / vSpotLightCoord[ i ].w;
			vec2 slope = roomSlope( dFdx( at ), dFdy( at ) );
			bool inside = all( greaterThan( at, vec3( 0.0 ) ) ) && all( lessThan( at, vec3( 1.0 ) ) );
			directLight.color *= ${faces} && inside ? softSpotShadow( spotShadowMap[ i ], spotLightShadow.shadowMapSize, spotLightShadow.shadowBias, spotLightShadow.shadowRadius, spotLightShadow.shadowIntensity, at, slope ) : float( ! receiveShadow );
		}`,
  );
  return `#ifdef ROOM_LIGHT
	vec3 roomFacing = normalize( cross( dFdx( vViewPosition ), dFdy( vViewPosition ) ) + 1e-9 );
#endif
${chunk}`;
};

/**
 * The film the room is shot on: AgX, which lets a lamp burn out to white
 * through its own colour instead of clipping to orange, printed with a little
 * more contrast and colour than it comes with. three has a place for a tone
 * curve of your own; this puts AgX in it with the print step filled in.
 */
const patchFilm = (chunk: string) => {
  const agx = /vec3 AgXToneMapping\( vec3 color \) \{[\s\S]*?\n\}/.exec(chunk)?.[0];
  if (!agx) return chunk;
  const film = agx
    .replace("AgXToneMapping", "CustomToneMapping")
    .replace(
      "// Apply AgX look",
      /* glsl */ `color = pow( max( color, 0.0 ), vec3( 1.22 ) );
	color = max( mix( vec3( dot( color, vec3( 0.2126, 0.7152, 0.0722 ) ) ), color, 1.24 ), 0.0 );`,
    );
  return chunk.replace(/vec3 CustomToneMapping\( vec3 color \) \{[^}]*\}/, film);
};

/** Undoes what `film(true)` does to a colour, once its samples have been averaged. */
export const EXPAND = /* glsl */ `
  vec3 expand(vec3 c) { return c / max(1.0 - max(c.r, max(c.g, c.b)), 0.004); }
`;

/** How near a lamp its light stops getting stronger. */
const NEARNESS = 48;
/**
 * A lamp may say for itself how near that is (`spread`). A fire is as big as
 * its grate: it lights the bricks beside it no more than it lights the rug.
 * It travels in the decay, which is the only number three hands the shader
 * that nothing else here uses: a two and a few thousandths of a hundredth.
 */
const SPREAD = 1_000_000;

let taught = false;
function teach() {
  if (taught) return;
  taught = true;
  const chunks = THREE.ShaderChunk as Record<string, string>;
  /* An edge is rounded over a few millimetres, and from across the room those
     are less than a pixel wide. Four samples find it, but it is shaded once,
     at the middle of the pixel, which it does not reach: the way it faces was
     guessed at from outside it, and every such edge was a row of dots, black
     and bright by turns. It is asked about somewhere it is. */
  for (const side of ["normal_pars_vertex", "normal_pars_fragment"])
    chunks[side] = chunks[side]!.replace("varying vec3 vNormal;", "#ifdef ROOM_LIGHT\n\t\tcentroid\n\t#endif\n\tvarying vec3 vNormal;");
  chunks["envmap_physical_pars_fragment"] = patchEnvironment(chunks["envmap_physical_pars_fragment"]!);
  chunks["shadowmap_pars_fragment"] = patchShadows(chunks["shadowmap_pars_fragment"]!);
  chunks["lights_fragment_begin"] = patchLamps(chunks["lights_fragment_begin"]!);
  /* A lamp is not a point: right up against one, light stops climbing. The
     logs in a grate would otherwise be lit as if they were touching the sun. */
  chunks["lights_pars_begin"] = chunks["lights_pars_begin"]!.replace(
    "float distanceFalloff = 1.0 / max( pow( lightDistance, decayExponent ), 0.01 );",
    /* glsl */ `#ifdef ROOM_LIGHT
			float roomNear = max( ${NEARNESS}.0, ( decayExponent - 2.0 ) * ${SPREAD}.0 );
			float distanceFalloff = 1.0 / ( lightDistance * lightDistance + roomNear * roomNear );
		#else
			float distanceFalloff = 1.0 / max( pow( lightDistance, decayExponent ), 0.01 );
		#endif`,
  );
  /* Four samples a pixel are averaged into one, and a bulb is sixty times
     brighter than the wall behind it: averaged as they are, one sample of bulb
     is the whole pixel and every lit edge is a staircase. So what goes into
     the samples is squeezed under one, and `EXPAND` lets it out again after. */
  chunks["tonemapping_fragment"] += /* glsl */ `
#if defined( ROOM_LIGHT ) && ! defined( TONE_MAPPING )
	gl_FragColor.rgb = max( gl_FragColor.rgb, 0.0 );
	gl_FragColor.rgb /= 1.0 + roomFilm * max( gl_FragColor.r, max( gl_FragColor.g, gl_FragColor.b ) );
#endif
`;
  chunks["tonemapping_pars_fragment"] = patchFilm(chunks["tonemapping_pars_fragment"]!);
}

/* ---------- lamps with a size ---------- */

type Lamp = {
  colour: THREE.ColorRepresentation;
  candela: number;
  at: THREE.Vector3;
  size: number;
  map?: number;
  /** how near it its light stops getting stronger, where that is further than a bulb's: a fire's own size */
  spread?: number;
  /** how far from it the first thing that could cast a shadow is: its own shade, unless it is said to be further */
  clear?: number;
};

/**
 * A lamp that throws a cone: a shade, a downlight, the moon through a window.
 *
 * One that lights the floor under it and the tops of the walls as well has no
 * one `clear`. That is measured straight down: what shades the floor is most of
 * the way there, but the top of a wall is lit almost sideways, past things
 * hardly lower than the lamp. So for whatever is close under it, `clear` can be
 * a share of the way down to that instead, which is `within`.
 */
export function coneLamp({ colour, candela, at, size, to, angle, soft = 0.5, map = 1024, clear = SHADE, within = 0 }: Lamp & { to: THREE.Vector3; angle: number; soft?: number; within?: number }): THREE.SpotLight {
  const light = new THREE.SpotLight(new THREE.Color(colour), candela, SPOT_FAR, angle, soft, 2);
  light.position.copy(at);
  light.target.position.copy(to);
  light.castShadow = true;
  light.shadow.mapSize.set(map, map);
  light.shadow.camera.near = SPOT_NEAR;
  // not a bias, or not three's: how wide a texel of the map is a unit away. see softSpotShadow
  light.shadow.bias = (2 * Math.tan(angle)) / map;
  // in the shadow map's own units: see softSpotShadow
  light.shadow.radius = size / (2 * Math.tan(angle));
  // not an intensity: see patchLamps. a whole number and a share, and the shader takes them apart again
  light.shadow.intensity = clear + within;
  // the path tracer's idea of the same thing
  return Object.assign(light, { radius: size });
}

/** A lamp that shines every way: a fire, a bulb under a shade that lets it out all round. */
export function bareLamp({ colour, candela, at, size, map = 1024, clear = SHADE, spread = 0 }: Lamp): THREE.PointLight {
  const light = new THREE.PointLight(new THREE.Color(colour), candela, 5200, 2 + spread / SPREAD);
  light.position.copy(at);
  light.castShadow = true;
  light.shadow.mapSize.set(map, map);
  light.shadow.camera.near = 4;
  light.shadow.bias = -0.0003;
  light.shadow.radius = size;
  light.shadow.intensity = clear;
  return light;
}

/* ---------- the bounced light ---------- */

/** Floats per probe: an average and three leanings, each red, green and blue. */
const PER_PROBE = 12;
export const PROBE_COUNT = PROBES.x * PROBES.y * PROBES.z;

/** Probes in x, then y, then z order, twelve floats each, as the 3d texture the shader reads. */
export function bounceTexture(probes: ArrayLike<number>): THREE.Data3DTexture {
  const layers = PROBE_COUNT * 4;
  const data = new Uint16Array(layers * 3);
  for (let i = 0; i < PROBE_COUNT; i++) {
    for (let k = 0; k < PER_PROBE; k++) {
      data[Math.floor(k / 4) * layers + i * 4 + (k % 4)] = THREE.DataUtils.toHalfFloat(probes[i * PER_PROBE + k]!);
    }
  }
  const texture = new THREE.Data3DTexture(data, PROBES.x, PROBES.y, PROBES.z * 3);
  texture.type = THREE.HalfFloatType;
  texture.format = THREE.RGBAFormat;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/** What to use before a building has been measured, or if its measurements do not arrive: the same everywhere. */
export function flatBounce(light: THREE.Color, ground: THREE.Color, much: number): Float32Array {
  const probes = new Float32Array(PROBE_COUNT * PER_PROBE);
  for (let i = 0; i < PROBE_COUNT; i++) {
    const o = i * PER_PROBE;
    for (const [c, channel] of (["r", "g", "b"] as const).entries()) {
      const sky = light[channel] * much;
      const floor = ground[channel] * much * 0.6;
      probes[o + c] = (sky + floor) / 2;
      probes[o + 6 + c] = (sky - floor) / 2;
    }
  }
  return probes;
}

/**
 * The measurements for a building, or null if they did not arrive in time.
 * They used to be the one thing the curtain waited for without a limit: a
 * connection that went quiet left it down for good.
 */
export async function loadBounce(venue: VenueId, signal?: AbortSignal): Promise<Float32Array | null> {
  const stopping = new AbortController();
  const halt = () => stopping.abort();
  const late = setTimeout(halt, PATIENCE);
  if (signal?.aborted) halt();
  signal?.addEventListener("abort", halt, { once: true });
  try {
    const response = await fetch(`/room/light/${venue}.bin`, { signal: stopping.signal });
    if (!response.ok) return null;
    const half = new Uint16Array(await response.arrayBuffer());
    if (half.length !== PROBE_COUNT * PER_PROBE) return null;
    return Float32Array.from(half, (h) => THREE.DataUtils.fromHalfFloat(h));
  } catch {
    return null;
  } finally {
    clearTimeout(late);
    signal?.removeEventListener("abort", halt);
  }
}

/* ---------- all of it, for one room ---------- */

/**
 * Every kind of thing a material can have painted on it, whether it has or
 * not. A card builds a shader for each combination it meets, and this one is
 * long: a den full of furniture met eighteen, and opening the door meant
 * waiting for all of them. A thing with no picture on it is given a blank
 * one, looks as it did, and shares a shader with everything else.
 */
const SLOTS = ["map", "normalMap", "roughnessMap", "metalnessMap", "aoMap", "emissiveMap"] as const;

function onePixel(r: number, g: number, b: number): THREE.DataTexture {
  const texture = new THREE.DataTexture(Uint16Array.from([r, g, b, 1], (v) => THREE.DataUtils.toHalfFloat(v)), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.needsUpdate = true;
  return texture;
}

export type RoomLight = {
  /** put every lit material under `root` in this light: the room once it is built, and after that whatever is brought into it */
  light(root: THREE.Object3D): void;
  /** a material that is going: it has no more reflections to be given */
  forget(material: THREE.Material): void;
  /** photograph the room for its own reflections: once built, and when what lights it changes */
  photograph(scene: THREE.Scene): void;
  /** readings per shadow: more is smoother */
  setTaps(taps: number): void;
  setBounce(probes: ArrayLike<number>): void;
  /** while drawing into a buffer whose samples will be averaged: see EXPAND */
  film(on: boolean): void;
  dispose(): void;
};

export function createRoomLight(
  renderer: THREE.WebGLRenderer,
  probes: ArrayLike<number>,
  /** pixels along a side of the photograph */
  face = 128,
): RoomLight {
  teach();
  const eyeLight = [0, 1, 2, 3].map(() => new THREE.Vector3());
  const uniforms = {
    roomBounce: { value: null as THREE.Data3DTexture | null },
    roomGridMin: { value: GRID.min },
    roomGridSize: { value: GRID.max.clone().sub(GRID.min) },
    roomMin: { value: SHELL.min },
    roomMax: { value: SHELL.max },
    roomEye: { value: EYE },
    roomEyeLight: { value: eyeLight },
    roomTaps: { value: 10 },
    roomFilm: { value: 0 },
  };
  const setBounce = (next: ArrayLike<number>) => {
    uniforms.roomBounce.value?.dispose();
    uniforms.roomBounce.value = bounceTexture(next);
    // the probe nearest where the photograph is taken from
    const cell = EYE.clone().sub(GRID.min).divide(uniforms.roomGridSize.value);
    const i = Math.round(cell.x * (PROBES.x - 1)) + PROBES.x * (Math.round(cell.y * (PROBES.y - 1)) + PROBES.y * Math.round(cell.z * (PROBES.z - 1)));
    eyeLight.forEach((v, k) => v.fromArray(next as number[], i * PER_PROBE + k * 3));
  };
  setBounce(probes);

  const pmrem = new THREE.PMREMGenerator(renderer);
  // an empty photograph to begin with, the size of the real one: the shaders are compiled for its size
  const blank = new THREE.Scene();
  blank.background = new THREE.Color(0, 0, 0);
  let reflections = pmrem.fromScene(blank, 0, 1, 10, { size: face });
  const lit = new Set<THREE.MeshStandardMaterial>();
  const blankPaint = onePixel(1, 1, 1);
  const blankRelief = onePixel(0.5, 0.5, 1);
  const developer = new THREE.ShaderMaterial({
    uniforms: { film: { value: null } },
    depthTest: false,
    depthWrite: false,
    vertexShader: "varying vec2 at; void main() { at = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }",
    fragmentShader: `uniform sampler2D film; varying vec2 at; ${EXPAND} void main() { gl_FragColor = vec4( expand( texture2D( film, at ).rgb ), 1.0 ); }`,
  });
  const print = new FullScreenQuad(developer);

  const inject = (shader: THREE.WebGLProgramParametersWithUniforms) => {
    Object.assign(shader.uniforms, uniforms);
  };

  return {
    light(root) {
      /* what a card must be able to hold in one drawing, less the reflections,
         the bounced light and a shadow map for every lamp in the room, whatever
         corner of it was asked about */
      let slots = renderer.capabilities.maxTextures - 2;
      let room = root;
      while (room.parent) room = room.parent;
      room.traverse((object) => {
        if ((object as THREE.Light).isLight && object.castShadow) slots--;
      });
      const shared = SLOTS.slice(0, Math.max(0, slots));
      root.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (!mesh.isMesh) return;
        const material = mesh.material as THREE.MeshStandardMaterial;
        if (!material.isMeshStandardMaterial || lit.has(material)) return;
        lit.add(material);
        // `defines` is on every material three draws itself; its types only admit to it on shader materials
        const switched = material as THREE.MeshStandardMaterial & { defines?: Record<string, string> };
        switched.defines = { ...switched.defines, ROOM_LIGHT: "" };
        // a material with something of its own to say to the shader says it first, and is not taken for one that has not
        const own = material.onBeforeCompile;
        if (Object.hasOwn(material, "onBeforeCompile")) {
          const said = own.toString();
          material.customProgramCacheKey = () => said;
          material.onBeforeCompile = (shader, r) => {
            own.call(material, shader, r);
            inject(shader);
          };
        } else material.onBeforeCompile = inject;
        for (const slot of shared) material[slot] ??= slot === "normalMap" ? blankRelief : blankPaint;
        material.envMap = reflections.texture;
        material.needsUpdate = true;
      });
    },
    forget(material) {
      lit.delete(material as THREE.MeshStandardMaterial);
    },
    /* Each side is taken on the same kind of film as every frame after it, four
       samples a pixel and squeezed, and printed onto the cube from there. A
       card builds a shader again for every kind of buffer it draws into; taken
       straight onto the cube, the room was built once for its reflections and
       once more to be looked at, with somebody waiting through both. */
    photograph(scene) {
      const film = new THREE.WebGLRenderTarget(face, face, { type: THREE.HalfFloatType, samples: 4 });
      const cube = new THREE.WebGLCubeRenderTarget(face, { type: THREE.HalfFloatType });
      const camera = new THREE.CubeCamera(8, 9000, cube);
      camera.position.copy(EYE);
      camera.coordinateSystem = renderer.coordinateSystem;
      camera.updateCoordinateSystem();
      camera.updateMatrixWorld();
      developer.uniforms["film"]!.value = film.texture;
      camera.children.forEach((side, i) => {
        renderer.setRenderTarget(film);
        renderer.clear();
        uniforms.roomFilm.value = 1;
        renderer.render(scene, side as THREE.PerspectiveCamera);
        uniforms.roomFilm.value = 0;
        renderer.setRenderTarget(cube, i);
        print.render(renderer);
      });
      renderer.setRenderTarget(null);
      const next = pmrem.fromCubemap(cube.texture);
      film.dispose();
      cube.dispose();
      reflections.dispose();
      reflections = next;
      for (const material of lit) material.envMap = next.texture;
    },
    setTaps(taps) {
      uniforms.roomTaps.value = taps;
    },
    setBounce,
    film(on) {
      uniforms.roomFilm.value = on ? 1 : 0;
    },
    dispose() {
      uniforms.roomBounce.value?.dispose();
      reflections.dispose();
      pmrem.dispose();
      developer.dispose();
      blankPaint.dispose();
      blankRelief.dispose();
      print.dispose();
      lit.clear();
    },
  };
}
