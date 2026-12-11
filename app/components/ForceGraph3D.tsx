import { useEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  PanResponder,
  PixelRatio,
  StatusBar,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from "react-native";
import { GLView, type ExpoWebGLRenderingContext } from "expo-gl";
import { Renderer, loadAsync } from "expo-three";
import * as THREE from "three";


export type ImageSource = string | number;
export type GraphSelection = { group: number; index: number; source: ImageSource };

type Props = {
  groups?: ImageSource[][];
  onSelect?: (selection: GraphSelection | null) => void;
  showHint?: boolean;
};

type SimNode = {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  group: number; index: number; phase: number;
};
type Link = { a: number; b: number; group: number; phase: number };

// Star-like cluster colours: blue giants, nebula pinks, gas teals, sun golds
const PALETTE = [
  "#8FB8FF", "#FF7AC6", "#5EEAD4", "#FFC86B", "#B794FF",
  "#7DD3FC", "#FF9F7A", "#A5F3A0", "#F0ABFC", "#93C5FD",
];

const DEFAULT_GROUPS: ImageSource[][] = Array.from({ length: 6 }, (_, g) =>
  Array.from({ length: 4 + (g % 3) * 2 }, (_, i) => `https://picsum.photos/seed/g${g}-${i}/512/512`)
);

const NODE_SIZE = 16;
const PHOTO_R = 0.62;
const LINK_REST = 14;
const ROTATE_SPEED = 0.006;
const FOCUS_DISTANCE = 55;
const MIN_PHI = 0.25;
const MAX_PHI = Math.PI - 0.25;

const GALAXY_PARTICLES = 7000;
const GALAXY_ARMS = 4;
const GALAXY_SPIN = 5.2; // how tightly the arms wind

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const easeOutBack = (t: number) => {
  const c = 1.6;
  const u = t - 1;
  return 1 + (c + 1) * u * u * u + c * u * u;
};
const galaxyRadius = (G: number) => Math.max(G === 1 ? 0 : 28 + 14 * Math.sqrt(G), 40) * 3;


/* ---------- shaders ---------- */

const NOISE = `
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
  return v;
}`;

const BG_VERT = `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// Deep space with a drifting Milky-Way band, dust lanes and faint distant clouds.
// uCam shifts the clouds as you orbit, so the sky has parallax.
const BG_FRAG = `
uniform float uTime;
uniform float uAspect;
uniform vec2 uCam;
varying vec2 vUv;
${NOISE}
void main() {
  vec2 uv = vUv;
  vec2 p = vec2(uv.x * uAspect, uv.y) + uCam;
  vec3 col = mix(vec3(0.003, 0.004, 0.015), vec3(0.025, 0.015, 0.06), uv.y);

  float bd = (uv.y - 0.5) - 0.45 * (uv.x - 0.5) + 0.12 * sin(uCam.x * 2.0);
  float band = exp(-bd * bd * 14.0);

  float n = fbm(p * 2.2 + uTime * 0.004);
  float n2 = fbm(p * 4.5 - n * 1.6);
  float dust = smoothstep(0.42, 0.78, n2);
  vec3 neb = mix(vec3(0.32, 0.1, 0.52), vec3(0.06, 0.32, 0.58), n);
  col += neb * band * (0.22 + 0.6 * n) * (1.0 - 0.75 * dust);
  col += vec3(1.0, 0.55, 0.75) * pow(n, 4.0) * 0.45 * band;

  float far = smoothstep(0.55, 0.9, fbm(p * 1.3 + vec2(5.0, 2.0)));
  col += vec3(0.45, 0.12, 0.38) * far * 0.12;

  col *= 1.0 - 0.45 * smoothstep(0.35, 1.0, distance(uv, vec2(0.5)));
  col += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  gl_FragColor = vec4(col, 1.0);
}`;

const STAR_VERT = `
attribute float aSize;
attribute float aPhase;
attribute float aBright;
attribute vec3 aColor;
uniform float uTime;
uniform float uPR;
varying float vTwinkle;
varying float vBright;
varying vec3 vColor;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vTwinkle = 0.5 + 0.5 * sin(uTime * (0.8 + aPhase * 0.3) + aPhase);
  vBright = aBright;
  vColor = aColor;
  gl_PointSize = aSize * uPR * (600.0 / -mv.z) * (1.0 + aBright * 3.0);
  gl_Position = projectionMatrix * mv;
}`;

// Bright stars get little diffraction spikes
const STAR_FRAG = `
varying float vTwinkle;
varying float vBright;
varying vec3 vColor;
void main() {
  vec2 pc = gl_PointCoord - 0.5;
  float d = length(pc);
  if (d > 0.5) discard;
  float fall = 1.0 - smoothstep(0.0, 0.5, d);
  float core = pow(fall, mix(1.0, 7.0, vBright));
  float spikes = vBright * (max(0.0, 1.0 - abs(pc.x) * 26.0) + max(0.0, 1.0 - abs(pc.y) * 26.0)) * fall;
  float a = clamp(core + spikes * 0.7, 0.0, 1.0) * mix(0.55, 1.0, vTwinkle);
  gl_FragColor = vec4(vColor, a);
}`;

// Spiral galaxy disk. position = (radius, angle, height) in polar form,
// rotated on the GPU with inner stars orbiting faster than outer ones.
const GALAXY_VERT = `
attribute float aSize;
attribute vec3 aColor;
uniform float uTime;
uniform float uPR;
uniform float uScale;
varying vec3 vColor;
void main() {
  float r = position.x;
  float ang = position.y + uTime * 0.03 / (0.35 + r);
  vec3 p = vec3(cos(ang) * r, position.z, sin(ang) * r) * uScale;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vColor = aColor;
  gl_PointSize = max(1.0, aSize * uPR * (220.0 / -mv.z));
  gl_Position = projectionMatrix * mv;
}`;

const GALAXY_FRAG = `
varying vec3 vColor;
void main() {
  float d = length(gl_PointCoord - 0.5);
  if (d > 0.5) discard;
  gl_FragColor = vec4(vColor, pow(1.0 - smoothstep(0.0, 0.5, d), 2.0) * 0.6);
}`;

const LINE_VERT = `
attribute vec3 aColor;
varying vec3 vColor;
void main() {
  vColor = aColor;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const LINE_FRAG = `
varying vec3 vColor;
void main() { gl_FragColor = vec4(vColor, 1.0); }`;

const FLOW_VERT = `
attribute vec3 aColor;
uniform float uPR;
varying vec3 vColor;
void main() {
  vColor = aColor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = 4.5 * uPR * (160.0 / -mv.z);
  gl_Position = projectionMatrix * mv;
}`;

const FLOW_FRAG = `
varying vec3 vColor;
void main() {
  float d = length(gl_PointCoord - 0.5);
  if (d > 0.5) discard;
  gl_FragColor = vec4(vColor, pow(1.0 - smoothstep(0.0, 0.5, d), 2.2));
}`;

const NEBULA_VERT = `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

// Wispy gas cloud; uWisp = 0 gives a smooth glow (used for the galactic core)
const NEBULA_FRAG = `
uniform vec3 uColor;
uniform float uIntensity;
uniform float uTime;
uniform float uSeed;
uniform float uWisp;
varying vec2 vUv;
${NOISE}
void main() {
  vec2 p = vUv - 0.5;
  float d = clamp(length(p) * 2.0, 0.0, 1.0);
  float n = fbm(p * 3.0 + uSeed + uTime * 0.015);
  float n2 = fbm(p * 6.0 - n * 2.2 + uSeed * 1.7);
  float wisps = smoothstep(0.2, 0.85, n * 0.6 + n2 * 0.6);
  float shape = pow(1.0 - d, 2.0) * mix(1.0, wisps * 1.6, uWisp);
  vec3 col = mix(uColor, uColor.gbr * 0.7 + 0.2, n2 * 0.6 * uWisp);
  gl_FragColor = vec4(col, shape * uIntensity);
}`;

const PHOTO_VERT = `
varying vec2 vUv;
varying float vDepth;
void main() {
  vUv = uv;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}`;

// Each photo is a little planet: lit from one side, with an atmosphere rim and corona
const PHOTO_FRAG = `
uniform sampler2D uMap;
uniform float uLoaded;
uniform float uDim;
uniform float uSelected;
uniform float uOpacity;
uniform float uTime;
uniform float uFocus;
uniform vec3 uColor;
uniform vec2 uCover;
varying vec2 vUv;
varying float vDepth;
const float R = ${PHOTO_R.toFixed(2)};
void main() {
  vec2 p = vUv - 0.5;
  float d = length(p) * 2.0;
  if (d > 1.0) discard;

  vec3 tex = texture2D(uMap, p / R * uCover + 0.5).rgb;
  float shimmer = 0.5 + 0.5 * sin(uTime * 2.4 - d * 9.0);
  vec3 photo = mix(uColor * (0.16 + 0.14 * shimmer), tex, uLoaded);

  // soft terminator, like a planet lit from the upper left
  vec2 q = p * 2.0 / R;
  float light = clamp(0.55 + 0.6 * dot(normalize(q + 1e-4), normalize(vec2(-0.6, 0.8))) * length(q), 0.35, 1.15);
  photo *= mix(1.0, light, 0.55 - 0.45 * uSelected);
  float atmo = smoothstep(R * 0.6, R, d);
  photo = mix(photo, uColor, atmo * 0.35);

  float photoMask = 1.0 - smoothstep(R - 0.015, R, d);
  float ringW = 0.035 + 0.035 * uSelected;
  float ring = smoothstep(R - 0.02, R - 0.005, d) * (1.0 - smoothstep(R + ringW - 0.015, R + ringW, d));
  vec3 ringColor = mix(uColor, vec3(1.0), 0.35 + 0.5 * uSelected);
  float pulse = 0.85 + 0.15 * sin(uTime * 1.5);
  float glow = pow(1.0 - smoothstep(R, 1.0, d), 1.6) * (0.38 + 0.7 * uSelected) * pulse;

  vec3 col = uColor;
  float a = glow;
  col = mix(col, photo, photoMask); a = max(a, photoMask);
  col = mix(col, ringColor, ring);  a = max(a, ring);

  float fog = 1.0 - smoothstep(uFocus - 30.0, uFocus + 160.0, vDepth);
  col *= mix(0.35, 1.0, fog) * mix(1.0, 0.28, uDim);
  a *= mix(0.6, 1.0, fog) * mix(1.0, 0.45, uDim) * uOpacity;
  gl_FragColor = vec4(col, a);
}`;


/* ---------- graph + physics ---------- */

function buildGraph(groups: ImageSource[][]) {
  const nodes: SimNode[] = [];
  const links: Link[] = [];
  const members: number[][] = [];
  const G = groups.length;
  const galR = galaxyRadius(G);
  const anchors = new Float32Array(G * 3);
  const jitter = () => (Math.random() - 0.5) * 12;

  groups.forEach((group, g) => {
    // place each cluster along a spiral arm of the galaxy
    const rn = G === 1 ? 0 : 0.15 + 0.32 * (g / Math.max(G - 1, 1));
    const arm = g % GALAXY_ARMS;
    const ang = (arm * Math.PI * 2) / GALAXY_ARMS + rn * GALAXY_SPIN;
    const ax = Math.cos(ang) * rn * galR, ay = (Math.random() - 0.5) * 10, az = Math.sin(ang) * rn * galR;
    anchors.set([ax, ay, az], g * 3);

    const ids: number[] = [];
    group.forEach((_, i) => {
      ids.push(nodes.length);
      nodes.push({
        x: ax + jitter(), y: ay + jitter(), z: az + jitter(),
        vx: 0, vy: 0, vz: 0, group: g, index: i, phase: Math.random() * Math.PI * 2,
      });
    });
    members.push(ids);

    const n = ids.length;
    const add = (a: number, b: number) => links.push({ a: ids[a], b: ids[b], group: g, phase: Math.random() });
    if (n <= 5) {
      for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) add(a, b);
    } else {
      for (let a = 0; a < n; a++) { add(a, (a + 1) % n); add(a, (a + 2) % n); }
    }
  });

  return { nodes, links, members, anchors, galR };
}

function stepPhysics(nodes: SimNode[], links: Link[], members: number[][], cen: Float32Array, anchors: Float32Array) {
  const G = members.length;
  for (let g = 0; g < G; g++) {
    let x = 0, y = 0, z = 0;
    for (const id of members[g]) { x += nodes[id].x; y += nodes[id].y; z += nodes[id].z; }
    const n = members[g].length;
    cen[g * 3] = x / n; cen[g * 3 + 1] = y / n; cen[g * 3 + 2] = z / n;
  }

  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i];
    for (let j = i + 1; j < nodes.length; j++) {
      const b = nodes[j];
      const dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z;
      let d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > 4900) continue;
      d2 = Math.max(d2, 4);
      const d = Math.sqrt(d2);
      const f = (a.group === b.group ? 36 : 140) / d2 / d;
      a.vx += dx * f; a.vy += dy * f; a.vz += dz * f;
      b.vx -= dx * f; b.vy -= dy * f; b.vz -= dz * f;
    }
  }

  for (let g = 0; g < G; g++) {
    for (let h = g + 1; h < G; h++) {
      const dx = cen[g * 3] - cen[h * 3], dy = cen[g * 3 + 1] - cen[h * 3 + 1], dz = cen[g * 3 + 2] - cen[h * 3 + 2];
      const d2 = Math.max(dx * dx + dy * dy + dz * dz, 100);
      const f = 380 / d2 / Math.sqrt(d2);
      for (const id of members[g]) { nodes[id].vx += dx * f; nodes[id].vy += dy * f; nodes[id].vz += dz * f; }
      for (const id of members[h]) { nodes[id].vx -= dx * f; nodes[id].vy -= dy * f; nodes[id].vz -= dz * f; }
    }
  }

  for (const l of links) {
    const a = nodes[l.a], b = nodes[l.b];
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 0.01;
    const f = ((d - LINK_REST) * 0.02) / d;
    a.vx += dx * f; a.vy += dy * f; a.vz += dz * f;
    b.vx -= dx * f; b.vy -= dy * f; b.vz -= dz * f;
  }

  for (const n of nodes) {
    const g = n.group * 3;
    // pull toward own cluster, and keep each cluster sitting on its spiral arm
    n.vx = (n.vx + (cen[g] - n.x) * 0.012 + (anchors[g] - cen[g]) * 0.004) * 0.86;
    n.vy = (n.vy + (cen[g + 1] - n.y) * 0.012 + (anchors[g + 1] - cen[g + 1]) * 0.004) * 0.86;
    n.vz = (n.vz + (cen[g + 2] - n.z) * 0.012 + (anchors[g + 2] - cen[g + 2]) * 0.004) * 0.86;
    const s = Math.hypot(n.vx, n.vy, n.vz);
    if (s > 4) { n.vx *= 4 / s; n.vy *= 4 / s; n.vz *= 4 / s; }
    n.x += n.vx; n.y += n.vy; n.z += n.vz;
  }
}

function buildGalaxyGeometry() {
  const pos = new Float32Array(GALAXY_PARTICLES * 3);
  const col = new Float32Array(GALAXY_PARTICLES * 3);
  const size = new Float32Array(GALAXY_PARTICLES);
  const core = new THREE.Color(1.0, 0.78, 0.5);
  const outer = new THREE.Color(0.42, 0.55, 1.0);
  const hii = new THREE.Color(1.0, 0.38, 0.72);
  const tmp = new THREE.Color();

  for (let i = 0; i < GALAXY_PARTICLES; i++) {
    const arm = i % GALAXY_ARMS;
    const rn = Math.pow(Math.random(), 1.5);
    const off = Math.pow(Math.random(), 2.5) * (Math.random() < 0.5 ? -1 : 1) * (0.75 - 0.35 * rn);
    const ang = (arm * Math.PI * 2) / GALAXY_ARMS + rn * GALAXY_SPIN + off;
    let h = (Math.random() + Math.random() + Math.random() - 1.5) * 0.04 * (1.2 - rn);
    if (rn < 0.12) h *= 3; // central bulge
    pos.set([rn + (Math.random() - 0.5) * 0.03, ang, h], i * 3);

    const isHII = rn > 0.25 && Math.random() < 0.06;
    tmp.copy(core).lerp(outer, clamp(rn * 1.5, 0, 1));
    if (isHII) tmp.copy(hii);
    const b = 0.55 + Math.random() * 0.6;
    col.set([tmp.r * b, tmp.g * b, tmp.b * b], i * 3);
    size[i] = (1.1 + Math.random() * 2.2) * (isHII ? 1.8 : 1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("aColor", new THREE.BufferAttribute(col, 3));
  geo.setAttribute("aSize", new THREE.BufferAttribute(size, 1));
  return geo;
}

const STAR_COLORS = [
  [0.7, 0.8, 1.0], [1.0, 1.0, 1.0], [1.0, 0.92, 0.78], [1.0, 0.78, 0.62], [0.78, 0.86, 1.0],
];


/* ---------- component ---------- */

export default function ForceGraph3D({ groups = DEFAULT_GROUPS, onSelect, showHint = true }: Props) {
  const groupsRef = useRef(groups);
  groupsRef.current = groups;
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  const cleanupRef = useRef<(() => void) | null>(null);
  const size = useRef({ w: 1, h: 1 });
  const [glError, setGlError] = useState<string | null>(null);
  const [selection, setSelection] = useState<{ group: number; count: number; color: string } | null>(null);
  const shown = useRef(selection);
  if (selection) shown.current = selection;

  const graphKey = useMemo(() => groups.map((g) => g.map(String).join(",")).join("|"), [groups]);

  const c = useRef({
    theta: 0.6, phi: 1.05, vTheta: 0, vPhi: 0, zoom: 1,
    dragging: false, lastInteraction: 0, touches: 0, pinched: false,
    pinchDist: 0, pinchZoom: 1, prevDx: 0, prevDy: 0, moved: 0,
    startTime: 0, startX: 0, startY: 0,
    onTap: null as null | ((x: number, y: number) => void),
  }).current;

  const responder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        Object.assign(c, {
          dragging: true, vTheta: 0, vPhi: 0, prevDx: 0, prevDy: 0, touches: 1, moved: 0,
          pinched: false, startTime: Date.now(), lastInteraction: Date.now(),
          startX: e.nativeEvent.locationX, startY: e.nativeEvent.locationY,
        });
      },
      onPanResponderMove: (e: GestureResponderEvent, g) => {
        const t = e.nativeEvent.touches;
        c.lastInteraction = Date.now();
        if (t.length >= 2) {
          const d = Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY);
          if (c.touches < 2) { c.pinchDist = d; c.pinchZoom = c.zoom; c.pinched = true; }
          else if (c.pinchDist > 0 && d > 0) c.zoom = clamp((c.pinchZoom * c.pinchDist) / d, 0.35, 2.5);
          c.touches = t.length; c.prevDx = g.dx; c.prevDy = g.dy;
          return;
        }
        if (c.touches >= 2) { c.touches = t.length; c.prevDx = g.dx; c.prevDy = g.dy; return; }
        const ddx = g.dx - c.prevDx, ddy = g.dy - c.prevDy;
        c.prevDx = g.dx; c.prevDy = g.dy;
        c.moved = Math.max(c.moved, Math.hypot(g.dx, g.dy));
        c.theta -= ddx * ROTATE_SPEED;
        c.phi = clamp(c.phi - ddy * ROTATE_SPEED, MIN_PHI, MAX_PHI);
      },
      onPanResponderRelease: (_, g) => {
        c.dragging = false;
        if (c.pinched) return;
        if (c.moved < 8 && Date.now() - c.startTime < 350) c.onTap?.(c.startX, c.startY);
        else { c.vTheta = -g.vx * ROTATE_SPEED * 16; c.vPhi = -g.vy * ROTATE_SPEED * 16; }
      },
      onPanResponderTerminate: () => { c.dragging = false; },
    })
  ).current;

  useEffect(() => () => cleanupRef.current?.(), []);

  const cardAnim = useRef(new Animated.Value(0)).current;
  const hintAnim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.spring(cardAnim, { toValue: selection ? 1 : 0, damping: 18, stiffness: 170, useNativeDriver: true }).start();
  }, [selection, cardAnim]);
  useEffect(() => {
    if (!showHint) return;
    hintAnim.setValue(0);
    Animated.sequence([
      Animated.delay(2200),
      Animated.timing(hintAnim, { toValue: 1, duration: 600, useNativeDriver: true }),
      Animated.delay(3200),
      Animated.timing(hintAnim, { toValue: 0, duration: 900, useNativeDriver: true }),
    ]).start();
  }, [graphKey, showHint, hintAnim]);

  const setupScene = (gl: ExpoWebGLRenderingContext) => {
    cleanupRef.current?.();
    const groups = groupsRef.current.filter((g) => g.length > 0);
    const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
    const pr = PixelRatio.get();
    let disposed = false;
    setSelection(null);

    const renderer = new Renderer({ gl });
    renderer.setSize(W, H);
    renderer.setClearColor(0x010208, 1);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(50, W / H, 0.1, 5000);
    const clock = new THREE.Clock();

    /* deep-space backdrop */
    const bgMat = new THREE.ShaderMaterial({
      vertexShader: BG_VERT, fragmentShader: BG_FRAG,
      uniforms: { uTime: { value: 0 }, uAspect: { value: W / H }, uCam: { value: new THREE.Vector2() } },
      depthTest: false, depthWrite: false,
    });
    const bg = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), bgMat);
    bg.frustumCulled = false;
    bg.renderOrder = -10;
    scene.add(bg);

    /* far starfield */
    const STARS = 1600;
    const sPos = new Float32Array(STARS * 3), sSize = new Float32Array(STARS), sPhase = new Float32Array(STARS);
    const sBright = new Float32Array(STARS), sCol = new Float32Array(STARS * 3);
    for (let i = 0; i < STARS; i++) {
      const u = Math.random() * 2 - 1, a = Math.random() * Math.PI * 2;
      const rr = Math.sqrt(1 - u * u), dist = 900 + Math.random() * 1400;
      sPos.set([Math.cos(a) * rr * dist, u * dist, Math.sin(a) * rr * dist], i * 3);
      sSize[i] = 1.0 + Math.random() * 2.6;
      sPhase[i] = Math.random() * 6.28;
      sBright[i] = Math.random() < 0.03 ? 1 : 0;
      sCol.set(STAR_COLORS[Math.floor(Math.random() * STAR_COLORS.length)], i * 3);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute("position", new THREE.BufferAttribute(sPos, 3));
    starGeo.setAttribute("aSize", new THREE.BufferAttribute(sSize, 1));
    starGeo.setAttribute("aPhase", new THREE.BufferAttribute(sPhase, 1));
    starGeo.setAttribute("aBright", new THREE.BufferAttribute(sBright, 1));
    starGeo.setAttribute("aColor", new THREE.BufferAttribute(sCol, 3));
    const starMat = new THREE.ShaderMaterial({
      vertexShader: STAR_VERT, fragmentShader: STAR_FRAG,
      uniforms: { uTime: { value: 0 }, uPR: { value: pr } },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const stars = new THREE.Points(starGeo, starMat);
    stars.frustumCulled = false;
    stars.renderOrder = -6;
    scene.add(stars);

    /* graph */
    const { nodes, links, members, anchors, galR } = buildGraph(groups);
    const N = nodes.length, G = members.length, L = links.length;
    const colors = groups.map((_, g) => new THREE.Color(PALETTE[g % PALETTE.length]));
    const cen = new Float32Array(G * 3);
    const disp = new Float32Array(N * 3);
    const gDim = new Float32Array(G);

    /* spiral galaxy disk */
    const galaxyMat = new THREE.ShaderMaterial({
      vertexShader: GALAXY_VERT, fragmentShader: GALAXY_FRAG,
      uniforms: { uTime: { value: 0 }, uPR: { value: pr }, uScale: { value: galR } },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const galaxy = new THREE.Points(buildGalaxyGeometry(), galaxyMat);
    galaxy.frustumCulled = false;
    galaxy.renderOrder = -4;
    scene.add(galaxy);

    /* glowing core + faint halo */
    const glowGeo = new THREE.PlaneGeometry(1, 1);
    const makeGlow = (color: THREE.Color, intensity: number, wisp: number, seed: number) => {
      const m = new THREE.Mesh(
        glowGeo,
        new THREE.ShaderMaterial({
          vertexShader: NEBULA_VERT, fragmentShader: NEBULA_FRAG,
          uniforms: {
            uColor: { value: color }, uIntensity: { value: intensity },
            uTime: { value: 0 }, uSeed: { value: seed }, uWisp: { value: wisp },
          },
          transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        })
      );
      m.renderOrder = -3;
      scene.add(m);
      return m;
    };
    const coreGlow = makeGlow(new THREE.Color(1.0, 0.76, 0.45), 0, 0, 0);
    coreGlow.scale.setScalar(galR * 0.75);
    const halo = makeGlow(new THREE.Color(0.45, 0.3, 0.9), 0, 0.6, 3.1);
    halo.scale.setScalar(galR * 2.2);

    /* cluster nebulae */
    const nebulae = colors.map((color, g) => {
      const m = makeGlow(color, 0, 1, g * 7.3 + 1.0);
      m.renderOrder = -2;
      return m;
    });

    const linePos = new Float32Array(L * 6), lineCol = new Float32Array(L * 6);
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute("position", new THREE.BufferAttribute(linePos, 3));
    lineGeo.setAttribute("aColor", new THREE.BufferAttribute(lineCol, 3));
    const lines = new THREE.LineSegments(
      lineGeo,
      new THREE.ShaderMaterial({
        vertexShader: LINE_VERT, fragmentShader: LINE_FRAG,
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      })
    );
    lines.frustumCulled = false;
    lines.renderOrder = -1;
    scene.add(lines);

    const flowPos = new Float32Array(L * 6), flowCol = new Float32Array(L * 6);
    const flowGeo = new THREE.BufferGeometry();
    flowGeo.setAttribute("position", new THREE.BufferAttribute(flowPos, 3));
    flowGeo.setAttribute("aColor", new THREE.BufferAttribute(flowCol, 3));
    const flows = new THREE.Points(
      flowGeo,
      new THREE.ShaderMaterial({
        vertexShader: FLOW_VERT, fragmentShader: FLOW_FRAG, uniforms: { uPR: { value: pr } },
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      })
    );
    flows.frustumCulled = false;
    flows.renderOrder = -1;
    scene.add(flows);

    const photoGeo = new THREE.PlaneGeometry(NODE_SIZE, NODE_SIZE);
    const textures: THREE.Texture[] = [];
    const loaded = new Float32Array(N);
    const photos = nodes.map((n, i) => {
      const uniforms = {
        uMap: { value: null as THREE.Texture | null },
        uLoaded: { value: 0 }, uDim: { value: 0 }, uSelected: { value: 0 },
        uOpacity: { value: 0 }, uTime: { value: 0 }, uFocus: { value: 200 },
        uColor: { value: colors[n.group] }, uCover: { value: new THREE.Vector2(1, 1) },
      };
      const mesh = new THREE.Mesh(
        photoGeo,
        new THREE.ShaderMaterial({ vertexShader: PHOTO_VERT, fragmentShader: PHOTO_FRAG, uniforms, transparent: true, depthWrite: false })
      );
      mesh.userData.node = i;
      mesh.renderOrder = 1;
      mesh.scale.setScalar(0.0001);
      scene.add(mesh);

      loadAsync(groups[n.group][n.index])
        .then((tex: THREE.Texture) => {
          if (disposed) { tex.dispose(); return; }
          tex.generateMipmaps = false;
          tex.minFilter = THREE.LinearFilter;
          tex.magFilter = THREE.LinearFilter;
          tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
          const img = tex.image as { width?: number; height?: number } | undefined;
          const aspect = img?.width && img?.height ? img.width / img.height : 1;
          uniforms.uCover.value.set(aspect > 1 ? 1 / aspect : 1, aspect > 1 ? 1 : aspect); // object-fit: cover
          uniforms.uMap.value = tex;
          textures.push(tex);
          loaded[i] = 1;
        })
        .catch(() => { });
      return mesh;
    });

    let selected = -1;
    const nodeScale = new Float32Array(N).fill(1);
    const nodeSel = new Float32Array(N);
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const uvCenter = new THREE.Vector2(0.5, 0.5);

    c.onTap = (x, y) => {
      ndc.set((x / size.current.w) * 2 - 1, -(y / size.current.h) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
      const hit = raycaster
        .intersectObjects(photos, false)
        .find((h) => h.uv && h.uv.distanceTo(uvCenter) * 2 < PHOTO_R + 0.1 && h.object.scale.x > 0.3);
      const next = hit ? (hit.object.userData.node as number) : -1;
      selected = next === selected ? -1 : next;
      c.zoom = 1;
      if (selected >= 0) {
        const n = nodes[selected];
        setSelection({ group: n.group, count: groups[n.group].length, color: PALETTE[n.group % PALETTE.length] });
        onSelectRef.current?.({ group: n.group, index: n.index, source: groups[n.group][n.index] });
      } else {
        setSelection(null);
        onSelectRef.current?.(null);
      }
    };

    /* camera rig */
    const halfV = THREE.MathUtils.degToRad(camera.fov / 2);
    const halfMin = Math.min(halfV, Math.atan(Math.tan(halfV) * camera.aspect));
    const spherical = new THREE.Spherical();
    const camTarget = new THREE.Vector3();
    const wantTarget = new THREE.Vector3();
    let camRadius = 1400; // starts far outside the galaxy → cinematic fly-in
    let boundR = 40;

    let frameId = 0;
    const render = () => {
      if (disposed) return;
      frameId = requestAnimationFrame(loop);
      const t = clock.getElapsedTime();

      stepPhysics(nodes, links, members, cen, anchors);

      let cx = 0, cy = 0, cz = 0;
      for (let i = 0; i < N; i++) {
        const n = nodes[i];
        disp[i * 3] = n.x;
        disp[i * 3 + 1] = n.y + Math.sin(t * 0.8 + n.phase) * 0.8;
        disp[i * 3 + 2] = n.z;
        cx += n.x; cy += n.y; cz += n.z;
      }
      cx /= N || 1; cy /= N || 1; cz /= N || 1;
      let maxD = 0;
      for (const n of nodes) maxD = Math.max(maxD, Math.hypot(n.x - cx, n.y - cy, n.z - cz));
      boundR += (maxD - boundR) * 0.05;

      if (!c.dragging) {
        c.theta += c.vTheta;
        c.phi = clamp(c.phi + c.vPhi, MIN_PHI, MAX_PHI);
        c.vTheta *= 0.95;
        c.vPhi *= 0.9;
        if (selected < 0 && Date.now() - c.lastInteraction > 2500) c.theta += 0.0012;
      }
      if (selected >= 0) wantTarget.set(disp[selected * 3], disp[selected * 3 + 1], disp[selected * 3 + 2]);
      else wantTarget.set(cx, cy, cz);
      camTarget.lerp(wantTarget, 0.07);
      const fit = ((boundR + NODE_SIZE) / Math.sin(halfMin)) * 0.9;
      camRadius += ((selected >= 0 ? FOCUS_DISTANCE : fit) * c.zoom - camRadius) * 0.05;
      spherical.set(camRadius, c.phi, c.theta);
      camera.position.setFromSpherical(spherical).add(camTarget);
      camera.lookAt(camTarget);

      const selGroup = selected >= 0 ? nodes[selected].group : -1;
      for (let g = 0; g < G; g++) {
        gDim[g] += ((selGroup < 0 || g === selGroup ? 0 : 1) - gDim[g]) * 0.1;
      }

      const intro = clamp((t - 0.6) / 1.6, 0, 1);
      const focused = selected >= 0 ? 1 : 0;

      // galaxy + core
      galaxyMat.uniforms.uTime.value = t;
      coreGlow.quaternion.copy(camera.quaternion);
      halo.quaternion.copy(camera.quaternion);
      const coreU = (coreGlow.material as THREE.ShaderMaterial).uniforms;
      coreU.uIntensity.value = (0.75 + 0.08 * Math.sin(t * 0.7)) * clamp(t / 1.2, 0, 1) * (1 - 0.5 * focused);
      const haloU = (halo.material as THREE.ShaderMaterial).uniforms;
      haloU.uIntensity.value = 0.14 * clamp(t / 1.5, 0, 1);
      haloU.uTime.value = t;

      members.forEach((ids, g) => {
        let r = 0;
        for (const id of ids) r = Math.max(r, Math.hypot(nodes[id].x - cen[g * 3], nodes[id].y - cen[g * 3 + 1], nodes[id].z - cen[g * 3 + 2]));
        const m = nebulae[g];
        m.position.set(cen[g * 3], cen[g * 3 + 1], cen[g * 3 + 2]);
        m.quaternion.copy(camera.quaternion);
        m.scale.setScalar(r * 3 + 50);
        const u = (m.material as THREE.ShaderMaterial).uniforms;
        u.uTime.value = t;
        u.uIntensity.value = (0.38 + (g === selGroup ? 0.15 : 0)) * (1 - 0.85 * gDim[g]) * intro;
      });

      for (let i = 0; i < N; i++) {
        const n = nodes[i];
        const appear = easeOutBack(clamp((t - 0.6 - Math.min(i * 0.03, 1.4)) / 0.9, 0, 1));
        const targetScale = i === selected ? 1.85 : n.group === selGroup ? 1.08 : 1;
        nodeScale[i] += (targetScale - nodeScale[i]) * 0.12;
        nodeSel[i] += ((i === selected ? 1 : 0) - nodeSel[i]) * 0.12;

        const mesh = photos[i];
        mesh.position.set(disp[i * 3], disp[i * 3 + 1], disp[i * 3 + 2]);
        mesh.quaternion.copy(camera.quaternion);
        mesh.scale.setScalar(Math.max(0.0001, nodeScale[i] * appear));
        mesh.renderOrder = i === selected ? 2 : 1;

        const u = (mesh.material as THREE.ShaderMaterial).uniforms;
        u.uLoaded.value += (loaded[i] - u.uLoaded.value) * 0.08;
        u.uDim.value = gDim[n.group];
        u.uSelected.value = nodeSel[i];
        u.uOpacity.value = clamp(appear, 0, 1);
        u.uTime.value = t;
        u.uFocus.value = camRadius;
      }

      for (let k = 0; k < L; k++) {
        const l = links[k];
        const ia = l.a * 3, ib = l.b * 3, o = k * 6;
        const col = colors[l.group];
        const lit = (1 - 0.88 * gDim[l.group]) * intro;
        const li = 0.22 * lit;
        for (let s = 0; s < 3; s++) {
          linePos[o + s] = disp[ia + s];
          linePos[o + 3 + s] = disp[ib + s];
        }
        lineCol[o] = lineCol[o + 3] = col.r * li;
        lineCol[o + 1] = lineCol[o + 4] = col.g * li;
        lineCol[o + 2] = lineCol[o + 5] = col.b * li;

        // stardust travelling along each constellation line
        for (let p = 0; p < 2; p++) {
          const f = (t * 0.18 + l.phase + p * 0.5) % 1;
          const fade = Math.sin(f * Math.PI) * lit;
          const q = o + p * 3;
          for (let s = 0; s < 3; s++) flowPos[q + s] = disp[ia + s] + (disp[ib + s] - disp[ia + s]) * f;
          flowCol[q] = (col.r * 0.5 + 0.5) * fade;
          flowCol[q + 1] = (col.g * 0.5 + 0.5) * fade;
          flowCol[q + 2] = (col.b * 0.5 + 0.5) * fade;
        }
      }
      lineGeo.attributes.position.needsUpdate = true;
      lineGeo.attributes.aColor.needsUpdate = true;
      flowGeo.attributes.position.needsUpdate = true;
      flowGeo.attributes.aColor.needsUpdate = true;

      bgMat.uniforms.uTime.value = t;
      (bgMat.uniforms.uCam.value as THREE.Vector2).set(c.theta * 0.08, c.phi * 0.08);
      starMat.uniforms.uTime.value = t;
      stars.rotation.y = t * 0.003;

      renderer.render(scene, camera);
      gl.endFrameEXP();
    };
    const loop = () => {
      try {
        render();
      } catch (e) {
        disposed = true;
        console.error("[ForceGraph3D] render error", e);
        setGlError(String((e as Error)?.message ?? e));
      }
    };
    loop();

    cleanupRef.current = () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      c.onTap = null;
      textures.forEach((tx) => tx.dispose());
      scene.traverse((o) => {
        const obj = o as THREE.Mesh;
        obj.geometry?.dispose?.();
        (obj.material as THREE.Material | undefined)?.dispose?.();
      });
      renderer.dispose();
    };
  };

  const onContextCreate = (gl: ExpoWebGLRenderingContext) => {
    try {
      setGlError(null);
      setupScene(gl);
    } catch (e) {
      console.error("[ForceGraph3D] setup error", e);
      setGlError(String((e as Error)?.message ?? e));
    }
  };

  const card = shown.current;

  return (
    <View
      style={styles.root}
      onLayout={(e: LayoutChangeEvent) => {
        size.current = { w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height };
      }}
      {...responder.panHandlers}
    >
      <StatusBar hidden />
      <GLView style={{ flex: 1 }} onContextCreate={onContextCreate} />
      {glError && (
        <View pointerEvents="none" style={styles.error}>
          <Text style={styles.errorText}>3D view failed: {glError}</Text>
        </View>
      )}

      <Animated.View pointerEvents="none" style={[styles.hint, { opacity: hintAnim }]}>
        <Text style={styles.hintText}>Drag to orbit the galaxy, pinch to zoom, tap a photo to fly to it</Text>
      </Animated.View>

      <Animated.View
        pointerEvents="none"
        style={[
          styles.card,
          {
            opacity: cardAnim,
            transform: [{ translateY: cardAnim.interpolate({ inputRange: [0, 1], outputRange: [28, 0] }) }],
          },
        ]}
      >
        <View style={[styles.dot, { backgroundColor: card?.color, shadowColor: card?.color }]} />
        <View style={{ flexShrink: 1 }}>
          <Text style={styles.cardTitle}>Star system {(card?.group ?? 0) + 1}</Text>
          <Text style={styles.cardSub}>
            {card?.count} similar {card?.count === 1 ? "image" : "images"}. Tap empty space to return to the galaxy.
          </Text>
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, width: "100%", minHeight: "100%", backgroundColor: "#010208" },
  error: { position: "absolute", top: 100, left: 20, right: 20, padding: 14, borderRadius: 14, backgroundColor: "rgba(127,29,29,0.85)" },
  errorText: { color: "#FEE2E2", fontSize: 13 },
  hint: { position: "absolute", top: 56, left: 0, right: 0, alignItems: "center" },
  hintText: {
    color: "rgba(230,226,255,0.8)",
    fontSize: 13,
    letterSpacing: 0.2,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 999,
    overflow: "hidden",
    backgroundColor: "rgba(140,110,255,0.1)",
  },
  card: {
    position: "absolute",
    left: 20,
    right: 20,
    bottom: 44,
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 16,
    paddingHorizontal: 18,
    borderRadius: 22,
    backgroundColor: "rgba(10,8,30,0.78)",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(190,170,255,0.3)",
  },
  dot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    marginRight: 14,
    shadowOpacity: 1,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 0 },
  },
  cardTitle: { color: "#F5F3FF", fontSize: 17, fontWeight: "600" },
  cardSub: { color: "rgba(226,226,255,0.62)", fontSize: 13, marginTop: 2 },
});