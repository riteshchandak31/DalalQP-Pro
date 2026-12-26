// The Money River: one GPU points system moving along cubic curves held in a float texture.
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Bloom, EffectComposer } from "@react-three/postprocessing";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import type { Layout, Stream } from "./riverLayout";

const SLOT_CAPACITY = 380;
const THREAD_BUDGET = 3200;
const COLORS = { up: [0.39, 0.89, 0.55], down: [0.89, 0.33, 0.25], thread: [0.78, 0.57, 0.23] } as const;

// shared by the water and the streaks so that both meander together
const path = /* glsl */ `
  vec2 flowPoint(vec2 p0, vec2 p1, vec2 p2, vec2 p3, float t, float row, float time, out vec2 dir) {
    float u = 1.0 - t;
    vec2 p = u*u*u*p0 + 3.0*u*u*t*p1 + 3.0*u*t*t*p2 + t*t*t*p3;
    vec2 tangent = 3.0*u*u*(p1-p0) + 6.0*u*t*(p2-p1) + 3.0*t*t*(p3-p2);
    dir = normalize(tangent + vec2(0.0001, 0.0));
    float wave = sin(t * 11.0 - time * 1.7 + row * 2.3) * 4.0 * sin(3.14159 * t);
    return p + vec2(-dir.y, dir.x) * wave;
  }
`;

const water = /* glsl */ `
  uniform sampler2D uFrom, uTo;
  uniform float uMix, uTime, uFocus, uPulseRow, uPulseT;
  uniform vec2 uSize;
  attribute float aRow, aT, aSide;
  out vec3 vColor;
  out float vT, vSide, vAlpha, vSpeed, vRow;
  ${path}
  vec4 data(int i) {
    ivec2 at = ivec2(i, int(aRow));
    return mix(texelFetch(uFrom, at, 0), texelFetch(uTo, at, 0), uMix);
  }
  void main() {
    vec4 a = data(0), b = data(1), c = data(2), d = data(3);
    vec2 dir;
    vec2 p = flowPoint(a.xy, a.zw, b.xy, b.zw, aT, aRow, uTime, dir);
    float width = max(c.w, 1.2) * (0.2 + 0.8 * smoothstep(0.0, 0.5, aT)) * 1.25;
    p += vec2(-dir.y, dir.x) * aSide * width;
    float pulse = abs(aRow - uPulseRow) < 0.5 ? smoothstep(0.14, 0.0, abs(aT - uPulseT)) : 0.0;
    float dim = uFocus < 0.0 ? 1.0 : (abs(aRow - uFocus) < 0.5 ? 1.7 : 0.18);
    vColor = mix(c.rgb, vec3(1.0, 0.76, 0.16), pulse);
    vT = aT; vSide = aSide; vRow = aRow; vSpeed = d.y;
    // the ten picked streams are full water; the rest of the market is a faint trickle
    vAlpha = step(0.001, d.x) * dim * (aRow < 9.5 ? 0.62 : 0.2) + pulse * 0.7;
    gl_Position = projectionMatrix * viewMatrix * vec4(p.x - uSize.x * 0.5, uSize.y * 0.5 - p.y, 0.0, 1.0);
  }
`;

const waterFragment = /* glsl */ `
  precision highp float;
  uniform float uTime;
  in vec3 vColor;
  in float vT, vSide, vAlpha, vSpeed, vRow;
  out vec4 outColor;
  void main() {
    float body = pow(max(0.0, 1.0 - vSide * vSide), 1.5);
    // bands of light running downstream, two sizes so they never look mechanical
    float run = vT - uTime * vSpeed * 1.5;
    float bands = 0.55 + 0.3 * sin(run * 38.0 + vSide * 2.5 + vRow) + 0.25 * sin(run * 91.0 - vSide * 4.0 + vRow * 3.0);
    float ends = smoothstep(0.0, 0.14, vT) * (1.0 - smoothstep(0.96, 1.0, vT));
    float a = clamp(body * bands * vAlpha * ends, 0.0, 1.0);
    if (a < 0.004) discard;
    outColor = vec4(vColor * a, a);
  }
`;

const vertex = /* glsl */ `
  uniform sampler2D uFrom, uTo;
  uniform float uMix, uTime, uFocus, uPulseRow, uPulseT, uQuality, uRatio, uScale;
  uniform vec2 uSize;
  attribute float aRow, aPhase, aSide, aPointSize, aKind, aRank;
  out vec3 vColor;
  out float vAlpha, vAngle, vKind;
  ${path}
  vec4 data(int i) {
    ivec2 at = ivec2(i, int(aRow));
    return mix(texelFetch(uFrom, at, 0), texelFetch(uTo, at, 0), uMix);
  }

  void main() {
    vec4 a = data(0), b = data(1), c = data(2), d = data(3);
    vec2 p0 = a.xy, p1 = a.zw, p2 = b.xy, p3 = b.zw;
    float width = c.w, density = d.x;
    // each streak keeps its own pace
    float t = fract(aPhase + uTime * d.y * (0.7 + 0.7 * fract(aPhase * 37.0)));
    vec2 dir;
    vec2 p = flowPoint(p0, p1, p2, p3, t, aRow, uTime, dir);
    float spread = width * (0.25 + 0.75 * smoothstep(0.0, 0.45, t));
    p += vec2(-dir.y, dir.x) * aSide * spread;

    float pulse = abs(aRow - uPulseRow) < 0.5 ? smoothstep(0.09, 0.0, abs(t - uPulseT)) : 0.0;
    float dim = uFocus < 0.0 ? 1.0 : (abs(aRow - uFocus) < 0.5 ? 1.5 : 0.16);
    vColor = mix(c.rgb, vec3(1.0, 0.76, 0.16), pulse);
    // particles crowd together at the source, so they are faint there and brighten as the water spreads
    vAlpha = dim * d.z * mix(0.34, 1.0, smoothstep(0.02, 0.5, t)) * (1.0 + 0.8 * smoothstep(0.84, 0.97, t)) * (1.0 - smoothstep(0.985, 1.0, t)) + pulse;
    vAngle = atan(-dir.y, dir.x);
    vKind = aKind;
    // screen pixels (top-left origin) to clip space around the camera
    vec4 world = vec4(p.x - uSize.x * 0.5, uSize.y * 0.5 - p.y, 0.0, 1.0);
    gl_Position = projectionMatrix * viewMatrix * world;
    gl_PointSize = aPointSize * uRatio * uScale * (1.0 + pulse * 1.6);
    if (aRank > density * uQuality) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }
`;

const fragment = /* glsl */ `
  precision highp float;
  in vec3 vColor;
  in float vAlpha, vAngle, vKind;
  out vec4 outColor;
  void main() {
    vec2 q = gl_PointCoord - 0.5;
    float s = sin(vAngle), c = cos(vAngle);
    q = mat2(c, -s, s, c) * q;
    float shape, glow;
    float x = q.x + 0.5;          // 0 at the tail, 1 at the head, pointing downstream
    if (vKind < 0.5) {            // a comet streak: thin fading tail, bright head
      float half_ = 0.015 + 0.075 * x;
      shape = smoothstep(half_, half_ * 0.3, abs(q.y)) * x * x * smoothstep(1.0, 0.9, x);
      glow = smoothstep(0.2, 0.0, length(q - vec2(0.34, 0.0))) * 0.55;
    } else {                      // a droplet of light
      float r = length(q);
      shape = smoothstep(0.2, 0.08, r);
      glow = smoothstep(0.5, 0.0, r) * 0.3;
    }
    float a = clamp((shape + glow) * vAlpha, 0.0, 1.0);
    if (a < 0.01) discard;
    outColor = vec4(vColor * a, a);
  }
`;

function writeRows(data: Float32Array, streams: Stream[]) {
  streams.forEach((s, row) => {
    const o = row * 16;
    const [p0, p1, p2, p3] = s.p;
    const color = COLORS[s.kind];
    const bright = s.kind === "thread" ? 0.55 : 0.95;
    const speed = s.kind === "thread" ? 0.055 : 0.085 + 0.05 * s.density;
    data.set([p0[0], p0[1], p1[0], p1[1], p2[0], p2[1], p3[0], p3[1], color[0], color[1], color[2], s.width, s.density, speed, bright, 0], o);
  });
}

function texture(rows: number) {
  const t = new THREE.DataTexture(new Float32Array(rows * 16), 4, rows, THREE.RGBAFormat, THREE.FloatType);
  t.needsUpdate = true;
  return t;
}

function buildGeometry(threadRows: number) {
  const perThread = Math.max(9, Math.floor(THREAD_BUDGET / Math.max(1, threadRows)));
  const count = 10 * SLOT_CAPACITY + threadRows * perThread;
  const attr = () => new Float32Array(count);
  const row = attr(), phase = attr(), side = attr(), size = attr(), kind = attr(), rank = attr();
  let i = 0;
  let seed = 92;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let r = 0; r < 10 + threadRows; r++) {
    const n = r < 10 ? SLOT_CAPACITY : perThread;
    for (let k = 0; k < n; k++, i++) {
      row[i] = r;
      phase[i] = rand();
      side[i] = rand() + rand() - 1; // denser in the middle of the stream
      const coin = rand() < 0.2;
      kind[i] = coin ? 1 : 0;
      size[i] = r < 10 ? (coin ? 7 + rand() * 6 : 18 + rand() * 18) : 9 + rand() * 6;
      rank[i] = k / n;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  const add = (name: string, values: Float32Array) => g.setAttribute(name, new THREE.BufferAttribute(values, 1));
  add("aRow", row);
  add("aPhase", phase);
  add("aSide", side);
  add("aPointSize", size);
  add("aKind", kind);
  add("aRank", rank);
  return g;
}

function buildWater(rows: number) {
  const SEG = 72;
  const row: number[] = [], t: number[] = [], side: number[] = [], index: number[] = [];
  for (let r = 0; r < rows; r++) {
    const base = row.length;
    for (let i = 0; i <= SEG; i++) {
      for (const sd of [-1, 1]) {
        row.push(r);
        t.push(i / SEG);
        side.push(sd);
      }
    }
    for (let i = 0; i < SEG; i++) {
      const v = base + i * 2;
      index.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(row.length * 3), 3));
  g.setAttribute("aRow", new THREE.Float32BufferAttribute(row, 1));
  g.setAttribute("aT", new THREE.Float32BufferAttribute(t, 1));
  g.setAttribute("aSide", new THREE.Float32BufferAttribute(side, 1));
  g.setIndex(index);
  return g;
}

interface Props {
  layout: Layout;
  width: number;
  height: number;
  focus: number;
  pulse: { row: number; n: number } | null;
  zoomTo: [number, number] | null;
  quality: "auto" | "high" | "low";
}

function Particles({ layout, width, height, focus, pulse, zoomTo, quality, onSlow }: Props & { onSlow: () => void }) {
  const rows = 10 + layout.threads.length;
  const gl = useThree((s) => s.gl);
  const stats = useRef({ frames: 0, since: performance.now(), quality: quality === "low" ? 0.45 : 1 });
  const pulseStart = useRef(-10);
  const clock = useRef(0);

  const res = useMemo(() => {
    const geometry = buildGeometry(rows - 10);
    const from = texture(rows), to = texture(rows);
    const material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: vertex,
      fragmentShader: fragment,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uFrom: { value: from }, uTo: { value: to }, uMix: { value: 1 }, uTime: { value: 0 }, uFocus: { value: -1 },
        uPulseRow: { value: -1 }, uPulseT: { value: 2 }, uQuality: { value: 1 }, uRatio: { value: 1 }, uScale: { value: 1 },
        uSize: { value: new THREE.Vector2(1, 1) },
      },
    });
    // the water shares every uniform with the streaks, so both move together
    const waterMaterial = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: water,
      fragmentShader: waterFragment,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: material.uniforms,
    });
    return { geometry, from, to, material, waterGeometry: buildWater(rows), waterMaterial, fresh: true };
  }, [rows]);

  useEffect(() => () => {
    res.geometry.dispose();
    res.from.dispose();
    res.to.dispose();
    res.material.dispose();
    res.waterGeometry.dispose();
    res.waterMaterial.dispose();
  }, [res]);

  // a new ranking: freeze what is on screen as the start, then ease towards the new paths
  useEffect(() => {
    const from = res.from.image.data as Float32Array, to = res.to.image.data as Float32Array;
    const u = res.material.uniforms;
    const m = u.uMix.value as number;
    for (let i = 0; i < from.length; i++) from[i] += (to[i] - from[i]) * m;
    writeRows(to, [...layout.slots, ...layout.threads]);
    if (res.fresh) from.set(to);
    u.uMix.value = res.fresh ? 1 : 0;
    res.fresh = false;
    res.from.needsUpdate = res.to.needsUpdate = true;
  }, [layout, res]);

  useEffect(() => {
    if (pulse) {
      res.material.uniforms.uPulseRow.value = pulse.row;
      pulseStart.current = clock.current;
    }
  }, [pulse, res]);

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    clock.current += dt;
    const u = res.material.uniforms;
    u.uTime.value = clock.current;
    const m = u.uMix.value as number;
    if (m < 1) u.uMix.value = Math.min(1, m + dt / 1.2 * (1.6 - Math.abs(m - 0.5) * 1.6));
    u.uFocus.value = focus;
    u.uRatio.value = gl.getPixelRatio();
    u.uScale.value = Math.max(0.8, Math.min(1.25, height / 700));
    (u.uSize.value as THREE.Vector2).set(width, height);
    const age = clock.current - pulseStart.current;
    u.uPulseT.value = age < 1.4 ? age / 1.3 : 2;

    // travelling down a stream into its chart
    const camera = state.camera as THREE.OrthographicCamera;
    const goal = zoomTo ? { x: zoomTo[0] - width / 2, y: height / 2 - zoomTo[1], z: 3.2 } : { x: 0, y: 0, z: 1 };
    const k = 1 - Math.exp(-dt * 7);
    camera.position.x += (goal.x - camera.position.x) * k;
    camera.position.y += (goal.y - camera.position.y) * k;
    camera.zoom += (goal.z - camera.zoom) * k;
    camera.updateProjectionMatrix();

    const s = stats.current;
    s.frames++;
    const now = performance.now();
    if (now - s.since > 2000) {
      const fps = (s.frames * 1000) / (now - s.since);
      (window as unknown as { __riverFps: number }).__riverFps = Math.round(fps);
      if (quality === "auto" && fps < 45 && document.visibilityState === "visible") {
        s.quality = Math.max(0.3, s.quality * 0.75);
        onSlow();
      }
      s.frames = 0;
      s.since = now;
    }
    u.uQuality.value = quality === "high" ? 1 : quality === "low" ? 0.45 : s.quality;
  });

  return (
    <>
      <mesh geometry={res.waterGeometry} material={res.waterMaterial} frustumCulled={false} />
      <points geometry={res.geometry} material={res.material} frustumCulled={false} />
    </>
  );
}

export default function River(props: Props) {
  const [hidden, setHidden] = useState(document.visibilityState === "hidden");
  const [bloom, setBloom] = useState(props.quality !== "low");
  useEffect(() => {
    const onChange = () => setHidden(document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, []);
  useEffect(() => setBloom(props.quality !== "low"), [props.quality]);
  return (
    <Canvas orthographic camera={{ position: [0, 0, 100], zoom: 1 }} dpr={[1, 1.5]} frameloop={hidden ? "never" : "always"}
      gl={{ antialias: false, alpha: true, powerPreference: "high-performance" }} aria-hidden>
      <Particles {...props} onSlow={() => setBloom(false)} />
      {bloom ? (
        <EffectComposer multisampling={0}>
          <Bloom intensity={0.45} luminanceThreshold={0.35} mipmapBlur radius={0.55} />
        </EffectComposer>
      ) : null}
    </Canvas>
  );
}
