import * as THREE from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";

/** How wide a point of light is at its most out of focus, as a part of the height of the picture. */
const BLUR = 0.021;
/** How much of the room's light is left behind something held up to be read. */
const LEFT = 0.42;

const whole = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/**
 * Your eyes on something half a metre away: the room behind it goes soft.
 *
 * Done the way a lens does it, not the way a stylesheet does. A point that is
 * out of focus is a disc, all of one brightness, and one that is brighter than
 * paper is a disc brighter than what it lies over: lamps open out into rounds
 * instead of fading into fog. The picture is still while there is something in
 * your hands, so this is worked out as it goes soft and then not again.
 */
export class Focus {
  private sharp: THREE.FramebufferTexture | null = null;
  /** the same as light, half as fine and with smaller ones under it: each tap of the lens is an area and not a dot */
  private readonly lit = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    depthBuffer: false,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
  });
  private readonly soft = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  private readonly size = new THREE.Vector2();
  private readonly light = new FullScreenQuad(
    new THREE.ShaderMaterial({
      uniforms: { sharp: { value: null }, far: { value: 0 } },
      depthTest: false,
      depthWrite: false,
      vertexShader: whole,
      fragmentShader: /* glsl */ `
        uniform sampler2D sharp;
        uniform float far;
        varying vec2 vUv;
        void main() {
          // back to light from what a screen is told, and what was too bright for the screen is brighter than white
          vec3 c = texture2D(sharp, vUv).rgb;
          c *= c;
          gl_FragColor = vec4(c * (1.0 + 6.0 * far * smoothstep(0.6, 1.0, max(c.r, max(c.g, c.b)))), 1.0);
        }
      `,
    }),
  );
  private readonly spread = new FullScreenQuad(
    new THREE.ShaderMaterial({
      uniforms: { lit: { value: null }, reach: { value: new THREE.Vector2() } },
      depthTest: false,
      depthWrite: false,
      vertexShader: whole,
      fragmentShader: /* glsl */ `
        uniform sampler2D lit;
        uniform vec2 reach;
        varying vec2 vUv;
        const int TAPS = 72;
        void main() {
          vec3 sum = vec3(0.0);
          float weight = 0.0;
          for (int i = 0; i < TAPS; i++) {
            float r = sqrt((float(i) + 0.5) / float(TAPS));
            float a = float(i) * 2.39996323;
            // a lens is not quite even either: a little more light round the rim
            float w = 0.82 + 0.36 * r * r;
            sum += textureLod(lit, clamp(vUv + vec2(cos(a), sin(a)) * r * reach, 0.001, 0.999), 1.0).rgb * w;
            weight += w;
          }
          gl_FragColor = vec4(sum / weight, 1.0);
        }
      `,
    }),
  );
  private readonly show = new FullScreenQuad(
    new THREE.ShaderMaterial({
      uniforms: { sharp: { value: null }, soft: { value: null }, much: { value: 0 }, left: { value: 1 } },
      depthTest: false,
      depthWrite: false,
      vertexShader: whole,
      fragmentShader: /* glsl */ `
        uniform sampler2D sharp;
        uniform sampler2D soft;
        uniform float much;
        uniform float left;
        varying vec2 vUv;
        float speck(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
        void main() {
          vec3 near = texture2D(sharp, vUv).rgb;
          vec3 c = mix(near * near, texture2D(soft, vUv).rgb, much);
          // darker, and no other colour than it was
          c *= left;
          // smooth dark areas show their steps on a screen: a grain finer than a step hides them
          gl_FragColor = vec4(sqrt(max(c, 0.0)) + (speck(gl_FragCoord.xy) - 0.5) / 160.0, 1.0);
        }
      `,
    }),
  );

  /** What is on the canvas, seen past something in your hands. `far` is how far your eyes have come off it, 0 to 1. */
  draw(renderer: THREE.WebGLRenderer, far: number) {
    const { x: width, y: height } = renderer.getDrawingBufferSize(this.size);
    if (!this.sharp || this.sharp.image.width !== width || this.sharp.image.height !== height) {
      this.sharp?.dispose();
      this.sharp = new THREE.FramebufferTexture(width, height);
      this.sharp.minFilter = this.sharp.magFilter = THREE.LinearFilter;
      this.sharp.generateMipmaps = false;
      // half as fine is as fine as something out of focus can be
      for (const half of [this.lit, this.soft]) half.setSize(Math.ceil(width / 2), Math.ceil(height / 2));
    }
    renderer.setRenderTarget(null);
    renderer.copyFramebufferToTexture(this.sharp);
    const { uniforms: light } = this.light.material as THREE.ShaderMaterial;
    light["sharp"]!.value = this.sharp;
    light["far"]!.value = far;
    renderer.setRenderTarget(this.lit);
    this.light.render(renderer);
    const { uniforms: spread } = this.spread.material as THREE.ShaderMaterial;
    spread["lit"]!.value = this.lit.texture;
    const reach = BLUR * far * height;
    (spread["reach"]!.value as THREE.Vector2).set(reach / width, reach / height);
    renderer.setRenderTarget(this.soft);
    this.spread.render(renderer);
    renderer.setRenderTarget(null);
    const { uniforms: show } = this.show.material as THREE.ShaderMaterial;
    show["sharp"]!.value = this.sharp;
    show["soft"]!.value = this.soft.texture;
    show["much"]!.value = Math.min(1, far * 5);
    show["left"]!.value = 1 + (LEFT - 1) * far;
    this.show.render(renderer);
  }

  dispose() {
    this.sharp?.dispose();
    this.lit.dispose();
    this.soft.dispose();
    for (const quad of [this.light, this.spread, this.show]) {
      (quad.material as THREE.ShaderMaterial).dispose();
      quad.dispose();
    }
  }
}
