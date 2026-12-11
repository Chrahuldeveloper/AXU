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

/* ───────────────────────── Types & config ───────────────────────── */

export type ImageSource = string | number;
export type GraphSelection = { group: number; index: number; source: ImageSource };

type Props = {
  /** [[grp1 uris], [grp2 uris], ...] – each inner array is one cluster of similar images */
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

const PALETTE = [
  "#818CF8", "#F472B6", "#22D3EE", "#FBBF24", "#34D399",
  "#C084FC", "#FB7185", "#38BDF8", "#FB923C", "#2DD4BF",
];

const DEFAULT_GROUPS: ImageSource[][] = Array.from({ length: 6 }, (_, g) =>
  Array.from({ length: 4 + (g % 3) * 2 }, (_, i) => `https://picsum.photos/seed/g${g}-${i}/512/512`)
);

const NODE_SIZE = 16; // billboard size (photo itself ≈ 10 units, rest is glow)
const PHOTO_R = 0.62; // photo radius inside the billboard (0–1)
const LINK_REST = 14;
const ROTATE_SPEED = 0.006;
const FOCUS_DISTANCE = 55;
const MIN_PHI = 0.25;
const MAX_PHI = Math.PI - 0.25;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const easeOutBack = (t: number) => {
  const c = 1.6;
  const u = t - 1;
  return 1 + (c + 1) * u * u * u + c * u * u;
};

/* ───────────────────────── Shaders ───────────────────────── */

const BG_VERT = `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const BG_FRAG = `
uniform float uTime;
varying vec2 vUv;
void main() {
  vec3 top = vec3(0.09, 0.06, 0.24);
  vec3 bottom = vec3(0.004, 0.008, 0.025);
  vec3 col = mix(bottom, top, smoothstep(0.0, 1.1, vUv.y));
  float g1 = 1.0 - smoothstep(0.0, 0.75, distance(vUv, vec2(0.3 + 0.12 * sin(uTime * 0.06), 0.72)));
  float g2 = 1.0 - smoothstep(0.0, 0.65, distance(vUv, vec2(0.75, 0.28 + 0.1 * cos(uTime * 0.05))));
  col += vec3(0.38, 0.28, 0.95) * 0.16 * g1 + vec3(0.1, 0.55, 0.75) * 0.09 * g2;
  col *= 1.0 - 0.4 * smoothstep(0.35, 1.0, distance(vUv, vec2(0.5)));
  col += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  gl_FragColor = vec4(col, 1.0);
}`;

const STAR_VERT = `
attribute float aSize;
attribute float aPhase;
uniform float uTime;
uniform float uPR;
varying float vTwinkle;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vTwinkle = 0.45 + 0.55 * sin(uTime * 1.2 + aPhase);
  gl_PointSize = aSize * uPR * (600.0 / -mv.z);
  gl_Position = projectionMatrix * mv;
}`;

const STAR_FRAG = `
varying float vTwinkle;
void main() {
  float d = length(gl_PointCoord - 0.5);
  if (d > 0.5) discard;
  gl_FragColor = vec4(vec3(0.78, 0.82, 1.0) * vTwinkle, (1.0 - smoothstep(0.0, 0.5, d)) * 0.85);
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
  gl_PointSize = 4.0 * uPR * (160.0 / -mv.z);
  gl_Position = projectionMatrix * mv;
}`;

const FLOW_FRAG = `
varying vec3 vColor;
void main() {
  float d = length(gl_PointCoord - 0.5);
  if (d > 0.5) discard;
  gl_FragColor = vec4(vColor, pow(1.0 - smoothstep(0.0, 0.5, d), 1.6));
}`;

const NEBULA_VERT = `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

const NEBULA_FRAG = `
uniform vec3 uColor;
uniform float uIntensity;
varying vec2 vUv;
void main() {
  float d = clamp(length(vUv - 0.5) * 2.0, 0.0, 1.0);
  gl_FragColor = vec4(uColor, pow(1.0 - d, 2.4) * uIntensity);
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
  photo *= 1.0 - 0.25 * smoothstep(R * 0.55, R, d);

  float photoMask = 1.0 - smoothstep(R - 0.015, R, d);
  float ringW = 0.045 + 0.035 * uSelected;
  float ring = smoothstep(R - 0.02, R - 0.005, d) * (1.0 - smoothstep(R + ringW - 0.015, R + ringW, d));
  vec3 ringColor = mix(uColor, vec3(1.0), 0.25 + 0.5 * uSelected);
  float glow = pow(1.0 - smoothstep(R, 1.0, d), 2.0) * (0.26 + 0.6 * uSelected);

  vec3 col = uColor;
  float a = glow;
  col = mix(col, photo, photoMask); a = max(a, photoMask);
  col = mix(col, ringColor, ring);  a = max(a, ring);

  float fog = 1.0 - smoothstep(uFocus - 30.0, uFocus + 160.0, vDepth);
  col *= mix(0.35, 1.0, fog) * mix(1.0, 0.28, uDim);
  a *= mix(0.6, 1.0, fog) * mix(1.0, 0.45, uDim) * uOpacity;
  gl_FragColor = vec4(col, a);
}`;

/* ───────────────────────── Graph + physics ───────────────────────── */

function buildGraph(groups: ImageSource[][]) {
  const nodes: SimNode[] = [];
  const links: Link[] = [];
  const members: number[][] = [];
  const G = groups.length;
  const spread = G === 1 ? 0 : 28 + 14 * Math.sqrt(G);
  const jitter = () => (Math.random() - 0.5) * 12;

  groups.forEach((group, g) => {
    // Fibonacci sphere → evenly spaced cluster anchors
    const y = 1 - (2 * (g + 0.5)) / G;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const th = g * Math.PI * (3 - Math.sqrt(5));
    const ax = Math.cos(th) * r * spread, ay = y * spread, az = Math.sin(th) * r * spread;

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

  return { nodes, links, members };
}

function stepPhysics(nodes: SimNode[], links: Link[], members: number[][], cen: Float32Array) {
  const G = members.length;
  for (let g = 0; g < G; g++) {
    let x = 0, y = 0, z = 0;
    for (const id of members[g]) { x += nodes[id].x; y += nodes[id].y; z += nodes[id].z; }
    const n = members[g].length;
    cen[g * 3] = x / n; cen[g * 3 + 1] = y / n; cen[g * 3 + 2] = z / n;
  }

  // node ↔ node repulsion (stronger across clusters)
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

  // cluster ↔ cluster repulsion (moves whole clusters)
  for (let g = 0; g < G; g++) {
    for (let h = g + 1; h < G; h++) {
      const dx = cen[g * 3] - cen[h * 3], dy = cen[g * 3 + 1] - cen[h * 3 + 1], dz = cen[g * 3 + 2] - cen[h * 3 + 2];
      const d2 = Math.max(dx * dx + dy * dy + dz * dz, 100);
      const f = 380 / d2 / Math.sqrt(d2);
      for (const id of members[g]) { nodes[id].vx += dx * f; nodes[id].vy += dy * f; nodes[id].vz += dz * f; }
      for (const id of members[h]) { nodes[id].vx -= dx * f; nodes[id].vy -= dy * f; nodes[id].vz -= dz * f; }
    }
  }

  // springs
  for (const l of links) {
    const a = nodes[l.a], b = nodes[l.b];
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 0.01;
    const f = ((d - LINK_REST) * 0.02) / d;
    a.vx += dx * f; a.vy += dy * f; a.vz += dz * f;
    b.vx -= dx * f; b.vy -= dy * f; b.vz -= dz * f;
  }

  // cohesion to cluster centre + gentle gravity + integrate
  for (const n of nodes) {
    const g = n.group * 3;
    n.vx = (n.vx + (cen[g] - n.x) * 0.012 - n.x * 0.0015) * 0.86;
    n.vy = (n.vy + (cen[g + 1] - n.y) * 0.012 - n.y * 0.0015) * 0.86;
    n.vz = (n.vz + (cen[g + 2] - n.z) * 0.012 - n.z * 0.0015) * 0.86;
    const s = Math.hypot(n.vx, n.vy, n.vz);
    if (s > 4) { n.vx *= 4 / s; n.vy *= 4 / s; n.vz *= 4 / s; }
    n.x += n.vx; n.y += n.vy; n.z += n.vz;
  }
}

/* ───────────────────────── Component ───────────────────────── */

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
    theta: 0.6, phi: Math.PI / 2.3, vTheta: 0, vPhi: 0, zoom: 1,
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

  // overlay animations
  const cardAnim = useRef(new Animated.Value(0)).current;
  const hintAnim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.spring(cardAnim, { toValue: selection ? 1 : 0, damping: 18, stiffness: 170, useNativeDriver: true }).start();
  }, [selection, cardAnim]);
  useEffect(() => {
    if (!showHint) return;
    hintAnim.setValue(0);
    Animated.sequence([
      Animated.delay(1200),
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
    renderer.setClearColor(0x03040b, 1);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(50, W / H, 0.1, 4000);
    const clock = new THREE.Clock();

    /* background */
    const bgMat = new THREE.ShaderMaterial({
      vertexShader: BG_VERT, fragmentShader: BG_FRAG,
      uniforms: { uTime: { value: 0 } }, depthTest: false, depthWrite: false,
    });
    const bg = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), bgMat);
    bg.frustumCulled = false;
    bg.renderOrder = -10;
    scene.add(bg);

    /* starfield */
    const STARS = 900;
    const sPos = new Float32Array(STARS * 3), sSize = new Float32Array(STARS), sPhase = new Float32Array(STARS);
    for (let i = 0; i < STARS; i++) {
      const u = Math.random() * 2 - 1, a = Math.random() * Math.PI * 2;
      const rr = Math.sqrt(1 - u * u), dist = 700 + Math.random() * 1100;
      sPos.set([Math.cos(a) * rr * dist, u * dist, Math.sin(a) * rr * dist], i * 3);
      sSize[i] = 1.2 + Math.random() * 2.8;
      sPhase[i] = Math.random() * 6.28;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute("position", new THREE.BufferAttribute(sPos, 3));
    starGeo.setAttribute("aSize", new THREE.BufferAttribute(sSize, 1));
    starGeo.setAttribute("aPhase", new THREE.BufferAttribute(sPhase, 1));
    const starMat = new THREE.ShaderMaterial({
      vertexShader: STAR_VERT, fragmentShader: STAR_FRAG,
      uniforms: { uTime: { value: 0 }, uPR: { value: pr } },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const stars = new THREE.Points(starGeo, starMat);
    stars.frustumCulled = false;
    stars.renderOrder = -5;
    scene.add(stars);

    /* graph */
    const { nodes, links, members } = buildGraph(groups);
    const N = nodes.length, G = members.length, L = links.length;
    const colors = groups.map((_, g) => new THREE.Color(PALETTE[g % PALETTE.length]));
    const cen = new Float32Array(G * 3);
    const disp = new Float32Array(N * 3);
    const gDim = new Float32Array(G);

    /* cluster nebulae */
    const nebulaGeo = new THREE.PlaneGeometry(1, 1);
    const nebulae = colors.map((color) => {
      const m = new THREE.Mesh(
        nebulaGeo,
        new THREE.ShaderMaterial({
          vertexShader: NEBULA_VERT, fragmentShader: NEBULA_FRAG,
          uniforms: { uColor: { value: color }, uIntensity: { value: 0 } },
          transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        })
      );
      m.renderOrder = -2;
      scene.add(m);
      return m;
    });

    /* links */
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

    /* light pulses travelling along links */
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

    /* photo billboards */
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
        .catch(() => {});
      return mesh;
    });

    /* selection / tap */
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
    let camRadius = 600; // starts far → cinematic dolly-in
    let boundR = 40;

    let frameId = 0;
    const render = () => {
      if (disposed) return;
      frameId = requestAnimationFrame(loop);
      const t = clock.getElapsedTime();

      stepPhysics(nodes, links, members, cen);

      // floating display positions + overall bounds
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

      // camera
      if (!c.dragging) {
        c.theta += c.vTheta;
        c.phi = clamp(c.phi + c.vPhi, MIN_PHI, MAX_PHI);
        c.vTheta *= 0.95;
        c.vPhi *= 0.9;
        if (selected < 0 && Date.now() - c.lastInteraction > 2500) c.theta += 0.0014;
      }
      if (selected >= 0) wantTarget.set(disp[selected * 3], disp[selected * 3 + 1], disp[selected * 3 + 2]);
      else wantTarget.set(cx, cy, cz);
      camTarget.lerp(wantTarget, 0.07);
      const fit = (boundR + NODE_SIZE) / Math.sin(halfMin);
      camRadius += ((selected >= 0 ? FOCUS_DISTANCE : fit) * c.zoom - camRadius) * 0.06;
      spherical.set(camRadius, c.phi, c.theta);
      camera.position.setFromSpherical(spherical).add(camTarget);
      camera.lookAt(camTarget);

      // cluster emphasis
      const selGroup = selected >= 0 ? nodes[selected].group : -1;
      for (let g = 0; g < G; g++) {
        gDim[g] += ((selGroup < 0 || g === selGroup ? 0 : 1) - gDim[g]) * 0.1;
      }

      // nebulae
      const intro = clamp((t - 0.6) / 1.6, 0, 1);
      members.forEach((ids, g) => {
        let r = 0;
        for (const id of ids) r = Math.max(r, Math.hypot(nodes[id].x - cen[g * 3], nodes[id].y - cen[g * 3 + 1], nodes[id].z - cen[g * 3 + 2]));
        const m = nebulae[g];
        m.position.set(cen[g * 3], cen[g * 3 + 1], cen[g * 3 + 2]);
        m.quaternion.copy(camera.quaternion);
        m.scale.setScalar(r * 2.6 + 40);
        (m.material as THREE.ShaderMaterial).uniforms.uIntensity.value =
          (0.2 + (g === selGroup ? 0.1 : 0)) * (1 - 0.85 * gDim[g]) * intro;
      });

      // nodes
      for (let i = 0; i < N; i++) {
        const n = nodes[i];
        const appear = easeOutBack(clamp((t - 0.2 - Math.min(i * 0.03, 1.4)) / 0.9, 0, 1));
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

      // links + travelling pulses
      for (let k = 0; k < L; k++) {
        const l = links[k];
        const ia = l.a * 3, ib = l.b * 3, o = k * 6;
        const col = colors[l.group];
        const lit = (1 - 0.88 * gDim[l.group]) * intro;
        const li = 0.3 * lit;
        for (let s = 0; s < 3; s++) {
          linePos[o + s] = disp[ia + s];
          linePos[o + 3 + s] = disp[ib + s];
        }
        lineCol[o] = lineCol[o + 3] = col.r * li;
        lineCol[o + 1] = lineCol[o + 4] = col.g * li;
        lineCol[o + 2] = lineCol[o + 5] = col.b * li;

        for (let p = 0; p < 2; p++) {
          const f = (t * 0.18 + l.phase + p * 0.5) % 1;
          const fade = Math.sin(f * Math.PI) * lit;
          const q = o + p * 3;
          for (let s = 0; s < 3; s++) flowPos[q + s] = disp[ia + s] + (disp[ib + s] - disp[ia + s]) * f;
          flowCol[q] = (col.r * 0.6 + 0.4) * fade;
          flowCol[q + 1] = (col.g * 0.6 + 0.4) * fade;
          flowCol[q + 2] = (col.b * 0.6 + 0.4) * fade;
        }
      }
      lineGeo.attributes.position.needsUpdate = true;
      lineGeo.attributes.aColor.needsUpdate = true;
      flowGeo.attributes.position.needsUpdate = true;
      flowGeo.attributes.aColor.needsUpdate = true;

      bgMat.uniforms.uTime.value = t;
      starMat.uniforms.uTime.value = t;
      stars.rotation.y = t * 0.004;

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
      <GLView key={graphKey} style={StyleSheet.absoluteFill} onContextCreate={onContextCreate} />

      {glError && (
        <View pointerEvents="none" style={styles.error}>
          <Text style={styles.errorText}>3D view failed: {glError}</Text>
        </View>
      )}

      <Animated.View pointerEvents="none" style={[styles.hint, { opacity: hintAnim }]}>
        <Text style={styles.hintText}>Drag to orbit, pinch to zoom, tap a photo to focus</Text>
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
        <View>
          <Text style={styles.cardTitle}>Group {(card?.group ?? 0) + 1}</Text>
          <Text style={styles.cardSub}>
            {card?.count} similar {card?.count === 1 ? "image" : "images"}. Tap empty space to zoom out.
          </Text>
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, width: "100%", minHeight: "100%", backgroundColor: "#03040B" },
  error: { position: "absolute", top: 100, left: 20, right: 20, padding: 14, borderRadius: 14, backgroundColor: "rgba(127,29,29,0.85)" },
  errorText: { color: "#FEE2E2", fontSize: 13 },
  hint: { position: "absolute", top: 56, left: 0, right: 0, alignItems: "center" },
  hintText: {
    color: "rgba(226,232,255,0.75)",
    fontSize: 13,
    letterSpacing: 0.2,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 999,
    overflow: "hidden",
    backgroundColor: "rgba(255,255,255,0.06)",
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
    backgroundColor: "rgba(16,14,40,0.72)",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(165,180,252,0.25)",
  },
  dot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    marginRight: 14,
    shadowOpacity: 0.9,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 0 },
  },
  cardTitle: { color: "#F5F3FF", fontSize: 17, fontWeight: "600" },
  cardSub: { color: "rgba(226,232,255,0.6)", fontSize: 13, marginTop: 2 },
});