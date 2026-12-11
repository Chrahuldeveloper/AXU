import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { View, Text, Image, Pressable, PanResponder, PixelRatio, type ImageSourcePropType } from "react-native";
import { GLView, type ExpoWebGLRenderingContext } from "expo-gl";
import { Renderer, loadAsync } from "expo-three";
import { cssInterop } from "nativewind";
import * as THREE from "three";

cssInterop(GLView, { className: "style" });


export type GalleryImage = {
  title: string;
  source: string | number;
};

type Node = { id: number; x: number; y: number; z: number; vx: number; vy: number; vz: number };
type Link = { source: number; target: number };


const START_POSITIONS = [
  [20, -35, 0], [-20, -35, 0], [14, -25, 14], [-14, -25, -14],
  [0, -15, 20], [0, -15, -20], [-14, -5, 14], [14, -5, -14],
  [-20, 5, 0], [20, 5, 0], [-14, 15, -14], [14, 15, 14],
  [0, 25, -20], [0, 25, 20], [14, 35, -14], [-14, 35, 14],
];

const createNodes = (): Node[] =>
  START_POSITIONS.map(([x, y, z], id) => ({ id, x, y, z, vx: 0, vy: 0, vz: 0 }));

const LINKS: Link[] = [
  { source: 0, target: 2 }, { source: 2, target: 4 }, { source: 4, target: 6 },
  { source: 6, target: 8 }, { source: 8, target: 10 }, { source: 10, target: 12 },
  { source: 12, target: 14 },
  { source: 1, target: 3 }, { source: 3, target: 5 }, { source: 5, target: 7 },
  { source: 7, target: 9 }, { source: 9, target: 11 }, { source: 11, target: 13 },
  { source: 13, target: 15 },
  { source: 0, target: 1 }, { source: 2, target: 3 }, { source: 4, target: 5 },
  { source: 6, target: 7 }, { source: 8, target: 9 }, { source: 10, target: 11 },
  { source: 12, target: 13 }, { source: 14, target: 15 },
];

const NODE_COUNT = START_POSITIONS.length;

const NEIGHBORS: number[][] = START_POSITIONS.map(() => []);
LINKS.forEach(({ source, target }) => {
  NEIGHBORS[source].push(target);
  NEIGHBORS[target].push(source);
});

const DEFAULT_IMAGES: GalleryImage[] = START_POSITIONS.map((_, i) => ({
  title: `Photo ${i + 1}`,
  source: `https://picsum.photos/id/${[10, 11, 15, 16, 17, 18, 22, 25, 28, 29, 37, 41, 42, 48, 53, 54][i]}/512/512`,
}));

const toImageSource = (source: string | number): ImageSourcePropType =>
  typeof source === "string" ? { uri: source } : source;


const BOTTOM_COLOR = new THREE.Color("#4F7BFF");
const TOP_COLOR = new THREE.Color("#F062C0");

const nodeColor = (index: number) =>
  BOTTOM_COLOR.clone().lerp(TOP_COLOR, Math.floor(index / 2) / 7);

const BG_TOP = "#1E1650";
const BG_BOTTOM = "#03040B";
const BG_GLOW = "#4338CA";


const passThroughVertex = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

const backgroundShader = {
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }`,
  fragmentShader: `
    uniform vec3 uTop;
    uniform vec3 uBottom;
    uniform vec3 uGlow;
    varying vec2 vUv;
    void main() {
      vec3 color = mix(uBottom, uTop, smoothstep(0.0, 1.0, vUv.y));
      float glow = smoothstep(0.65, 0.0, distance(vUv, vec2(0.5, 0.55)));
      gl_FragColor = vec4(color + uGlow * glow * 0.35, 1.0);
    }`,
};

const photoShader = {
  vertexShader: passThroughVertex,
  fragmentShader: `
    uniform sampler2D uMap;
    uniform float uHasMap;
    uniform vec2 uCover;
    uniform vec3 uRingA;
    uniform vec3 uRingB;
    uniform float uOpacity;
    uniform float uGlow;
    varying vec2 vUv;

    const float PHOTO_EDGE = 0.56;
    const float RING_EDGE = 0.62;
    const float SOFT = 0.015;

    void main() {
      vec2 p = vUv - 0.5;
      float d = length(p) * 2.0;

      vec3 ring = mix(uRingB, uRingA, vUv.y);

      // Photo, center-cropped to a square. Shows a dim gradient until it loads.
      vec2 photoUv = p / PHOTO_EDGE * uCover + 0.5;
      vec3 photo = mix(ring * 0.3, texture2D(uMap, photoUv).rgb, uHasMap);
      photo += vec3(0.1) * smoothstep(0.0, 0.5, p.y); // glassy top sheen

      float photoMask = 1.0 - smoothstep(PHOTO_EDGE - SOFT, PHOTO_EDGE, d);
      float ringMask = 1.0 - smoothstep(RING_EDGE - SOFT, RING_EDGE, d);
      float glow = pow(clamp(1.0 - (d - RING_EDGE) / (1.0 - RING_EDGE), 0.0, 1.0), 2.5);

      vec3 color = mix(ring, photo, photoMask);
      float alpha = max(ringMask, glow * uGlow * 0.6);
      gl_FragColor = vec4(color, alpha * uOpacity);
    }`,
};

const pulseShader = {
  vertexShader: `
    attribute float aAlpha;
    uniform float uSize;
    varying float vAlpha;
    void main() {
      vec4 viewPos = modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = uSize * (120.0 / -viewPos.z);
      gl_Position = projectionMatrix * viewPos;
      vAlpha = aAlpha;
    }`,
  fragmentShader: `
    varying float vAlpha;
    void main() {
      float d = length(gl_PointCoord - 0.5) * 2.0;
      if (d > 1.0) discard;
      gl_FragColor = vec4(1.0, 0.95, 1.0, pow(1.0 - d, 2.0) * vAlpha);
    }`,
};


function createBackground() {
  const material = new THREE.ShaderMaterial({
    ...backgroundShader,
    uniforms: {
      uTop: { value: new THREE.Color(BG_TOP) },
      uBottom: { value: new THREE.Color(BG_BOTTOM) },
      uGlow: { value: new THREE.Color(BG_GLOW) },
    },
    depthTest: false,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  return mesh;
}

function createPhotoNode(index: number) {
  const color = nodeColor(index);
  const size = 15 + NEIGHBORS[index].length * 1.2;

  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(size, size),
    new THREE.ShaderMaterial({
      ...photoShader,
      uniforms: {
        uMap: { value: null },
        uHasMap: { value: 0 },
        uCover: { value: new THREE.Vector2(1, 1) },
        uRingA: { value: color.clone().offsetHSL(0, 0, 0.15) },
        uRingB: { value: color.clone().offsetHSL(0.08, 0, -0.08) },
        uOpacity: { value: 1 },
        uGlow: { value: 1 },
      },
      transparent: true,
      depthWrite: false,
    })
  );
  mesh.userData.index = index;
  return mesh;
}

async function loadPhoto(mesh: THREE.Mesh, source: string | number, isDisposed: () => boolean) {
  try {
    const texture: THREE.Texture = await loadAsync(source);
    if (isDisposed()) return texture.dispose();

    texture.generateMipmaps = false;
    texture.minFilter = THREE.LinearFilter;

    const { width = 1, height = 1 } = (texture.image ?? {}) as { width?: number; height?: number };
    const uniforms = (mesh.material as THREE.ShaderMaterial).uniforms;
    uniforms.uCover.value.set(Math.min(1, height / width), Math.min(1, width / height));
    uniforms.uMap.value = texture;
    uniforms.uHasMap.value = 1;
  } catch (error) {
    console.warn("Could not load image", source, error);
  }
}

function createLine(link: Link) {
  const a = nodeColor(link.source);
  const b = nodeColor(link.target);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(6), 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute([a.r, a.g, a.b, b.r, b.g, b.b], 3));

  const line = new THREE.Line(
    geometry,
    new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  line.frustumCulled = false;
  return line;
}

function createPulses(count: number) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute("aAlpha", new THREE.BufferAttribute(new Float32Array(count), 1));

  const points = new THREE.Points(
    geometry,
    new THREE.ShaderMaterial({
      ...pulseShader,
      uniforms: { uSize: { value: 4 * PixelRatio.get() } },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  points.frustumCulled = false;
  return points;
}


function stepPhysics(nodes: Node[]) {
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i];
      const b = nodes[j];
      const dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 0.1;
      const force = 80 / (dist * dist);
      applyForce(a, b, (dx / dist) * force, (dy / dist) * force, (dz / dist) * force);
    }
  }

  LINKS.forEach(({ source, target }) => {
    const a = nodes[source];
    const b = nodes[target];
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 0.1;
    const force = (dist - 35) * 0.002;
    applyForce(a, b, (dx / dist) * force, (dy / dist) * force, (dz / dist) * force);
  });

  nodes.forEach((n) => {
    n.vx = (n.vx - n.x * 0.001) * 0.92;
    n.vy = (n.vy - n.y * 0.001) * 0.92;
    n.vz = (n.vz - n.z * 0.001) * 0.92;
    n.x += n.vx;
    n.y += n.vy;
    n.z += n.vz;
  });
}

function applyForce(a: Node, b: Node, fx: number, fy: number, fz: number) {
  a.vx += fx; a.vy += fy; a.vz += fz;
  b.vx -= fx; b.vy -= fy; b.vz -= fz;
}


type GraphControls = {
  rotate: (dx: number, dy: number) => void;
  zoom: (factor: number) => void;
  tap: (x: number, y: number) => void;
  setDragging: (dragging: boolean) => void;
  select: (index: number | null) => void;
  reset: () => void;
};

function useGraphGestures(controls: MutableRefObject<GraphControls | null>) {
  return useMemo(() => {
    let last = { dx: 0, dy: 0 };
    let pinchDistance = 0;
    let startedAt = 0;
    let isTap = true;

    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,

      onPanResponderGrant: () => {
        last = { dx: 0, dy: 0 };
        pinchDistance = 0;
        startedAt = Date.now();
        isTap = true;
        controls.current?.setDragging(true);
      },

      onPanResponderMove: (event, gesture) => {
        const touches = event.nativeEvent.touches;

        if (touches.length === 2) {
          const distance = Math.hypot(
            touches[0].pageX - touches[1].pageX,
            touches[0].pageY - touches[1].pageY
          );
          if (pinchDistance) controls.current?.zoom(pinchDistance / distance);
          pinchDistance = distance;
          isTap = false;
        } else {
          pinchDistance = 0;
          controls.current?.rotate(gesture.dx - last.dx, gesture.dy - last.dy);
          if (Math.abs(gesture.dx) > 5 || Math.abs(gesture.dy) > 5) isTap = false;
        }

        last = { dx: gesture.dx, dy: gesture.dy };
      },

      onPanResponderRelease: (event) => {
        controls.current?.setDragging(false);
        if (isTap && Date.now() - startedAt < 300) {
          controls.current?.tap(event.nativeEvent.locationX, event.nativeEvent.locationY);
        }
      },

      onPanResponderTerminate: () => controls.current?.setDragging(false),
    });
  }, [controls]);
}


const DEFAULT_ZOOM = 130;
const PULSES_PER_LINK = 2;

export default function ForceGraph3D({ images = DEFAULT_IMAGES }: { images?: GalleryImage[] }) {
  const controls = useRef<GraphControls | null>(null);
  const cleanup = useRef<(() => void) | null>(null);
  const size = useRef({ width: 1, height: 1 });
  const [selected, setSelected] = useState<number | null>(null);
  const gestures = useGraphGestures(controls);

  useEffect(() => () => cleanup.current?.(), []);

  const onContextCreate = (gl: ExpoWebGLRenderingContext) => {
    const renderer = new Renderer({ gl });
    renderer.setSize(gl.drawingBufferWidth, gl.drawingBufferHeight);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      60,
      gl.drawingBufferWidth / gl.drawingBufferHeight,
      0.1,
      1000
    );

    const graph = new THREE.Group();
    scene.add(createBackground(), graph);

    let disposed = false;
    const nodes = createNodes();
    const photos = nodes.map((_, i) => createPhotoNode(i));
    const lines = LINKS.map(createLine);
    const pulses = createPulses(LINKS.length * PULSES_PER_LINK);
    graph.add(...lines, pulses, ...photos);

    photos.forEach((photo, i) => {
      if (images[i]) loadPhoto(photo, images[i].source, () => disposed);
    });

    const view = { rotX: 0.2, rotY: 0, spinX: 0, spinY: 0, zoom: DEFAULT_ZOOM, targetZoom: DEFAULT_ZOOM };
    let dragging = false;
    let lastTouch = 0;
    let selectedNode: number | null = null;

    const nodeVisibility = nodes.map(() => 1);
    const linkVisibility = LINKS.map(() => 0.6);

    const focus = new THREE.Vector3();
    const facingCamera = new THREE.Quaternion();
    const raycaster = new THREE.Raycaster();

    const select = (index: number | null) => {
      selectedNode = index;
      setSelected(index);
    };

    controls.current = {
      rotate: (dx, dy) => {
        view.spinY = dx * 0.006;
        view.spinX = dy * 0.006;
        view.rotY += view.spinY;
        view.rotX = THREE.MathUtils.clamp(view.rotX + view.spinX, -1.2, 1.2);
        lastTouch = Date.now();
      },
      zoom: (factor) => {
        view.targetZoom = THREE.MathUtils.clamp(view.targetZoom * factor, 55, 220);
      },
      tap: (x, y) => {
        const pointer = new THREE.Vector2(
          (x / size.current.width) * 2 - 1,
          -(y / size.current.height) * 2 + 1
        );
        raycaster.setFromCamera(pointer, camera);
        const hit = raycaster.intersectObjects(photos)[0];
        const index = hit ? (hit.object.userData.index as number) : null;
        select(index === selectedNode ? null : index);
      },
      setDragging: (value) => {
        dragging = value;
        lastTouch = Date.now();
      },
      select,
      reset: () => {
        select(null);
        Object.assign(view, { rotX: 0.2, spinX: 0, spinY: 0, targetZoom: DEFAULT_ZOOM });
      },
    };

    const isHighlighted = (index: number) =>
      selectedNode === null || index === selectedNode || NEIGHBORS[selectedNode].includes(index);

    const startTime = Date.now();
    let frameId = 0;

    const render = () => {
      frameId = requestAnimationFrame(render);
      const time = (Date.now() - startTime) / 1000;
      const fadeIn = Math.min(time / 1.2, 1);

      stepPhysics(nodes);

      if (!dragging) {
        view.rotY += view.spinY;
        view.rotX = THREE.MathUtils.clamp(view.rotX + view.spinX, -1.2, 1.2);
        view.spinX *= 0.94;
        view.spinY *= 0.94;
        if (Date.now() - lastTouch > 2500) view.rotY += 0.003;
      }
      graph.rotation.set(view.rotX, view.rotY, 0);
      graph.updateMatrixWorld();

      facingCamera.copy(graph.quaternion).invert().multiply(camera.quaternion);

      photos.forEach((photo, i) => {
        const { x, y, z } = nodes[i];
        photo.position.set(x, y, z);
        photo.quaternion.copy(facingCamera);

        nodeVisibility[i] += ((isHighlighted(i) ? 1 : 0.15) - nodeVisibility[i]) * 0.1;
        const isSelected = i === selectedNode;
        photo.scale.setScalar((isSelected ? 1.35 : 1) * fadeIn);

        const uniforms = (photo.material as THREE.ShaderMaterial).uniforms;
        uniforms.uOpacity.value = nodeVisibility[i];
        uniforms.uGlow.value = isSelected ? 1.4 + Math.sin(time * 4) * 0.3 : 0.8;
      });

      lines.forEach((line, i) => {
        const a = nodes[LINKS[i].source];
        const b = nodes[LINKS[i].target];
        const positions = line.geometry.attributes.position as THREE.BufferAttribute;
        positions.setXYZ(0, a.x, a.y, a.z);
        positions.setXYZ(1, b.x, b.y, b.z);
        positions.needsUpdate = true;

        const touchesSelected = LINKS[i].source === selectedNode || LINKS[i].target === selectedNode;
        const target = selectedNode === null ? 0.6 : touchesSelected ? 1 : 0.05;
        linkVisibility[i] += (target - linkVisibility[i]) * 0.1;
        (line.material as THREE.LineBasicMaterial).opacity = linkVisibility[i] * fadeIn;
      });

      const pulsePositions = pulses.geometry.attributes.position as THREE.BufferAttribute;
      const pulseAlpha = pulses.geometry.attributes.aAlpha as THREE.BufferAttribute;
      for (let p = 0; p < pulsePositions.count; p++) {
        const linkIndex = Math.floor(p / PULSES_PER_LINK);
        const a = nodes[LINKS[linkIndex].source];
        const b = nodes[LINKS[linkIndex].target];
        const t = (time * 0.25 + p / PULSES_PER_LINK + linkIndex * 0.37) % 1;

        pulsePositions.setXYZ(p, a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t);
        pulseAlpha.setX(p, Math.sin(Math.PI * t) * linkVisibility[linkIndex] * fadeIn);
      }
      pulsePositions.needsUpdate = true;
      pulseAlpha.needsUpdate = true;

      const focusTarget = new THREE.Vector3();
      if (selectedNode !== null) photos[selectedNode].getWorldPosition(focusTarget).multiplyScalar(0.7);
      focus.lerp(focusTarget, 0.06);
      view.zoom += (view.targetZoom - view.zoom) * 0.08;
      camera.position.set(focus.x, focus.y, focus.z + view.zoom);
      camera.lookAt(focus);

      renderer.render(scene, camera);
      gl.endFrameEXP();
    };

    render();

    cleanup.current = () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      controls.current = null;
      scene.traverse((object) => {
        if (object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Points) {
          object.geometry.dispose();
          const material = object.material as THREE.ShaderMaterial;
          material.uniforms?.uMap?.value?.dispose();
          material.dispose();
        }
      });
      renderer.dispose();
    };
  };

  return (
    <View className="flex-1 bg-[#03040B] ">
      <View
        className="flex-1"
        onLayout={(e) => (size.current = e.nativeEvent.layout)}
        {...gestures.panHandlers}
      >
        <GLView className="flex-1" onContextCreate={onContextCreate} />
      </View>

      <View pointerEvents="box-none" className="absolute left-5 right-5 top-14 flex-row items-start justify-between">
        <View>
          <Text className="text-[26px] font-bold tracking-tight text-[#F2F0FF]">Gallery</Text>
          <Text className="mt-1 text-[13px] text-[#9C97C9]">{images.length} photos</Text>
        </View>
        <Pressable
          onPress={() => controls.current?.reset()}
          className="rounded-full border border-white/15 bg-white/10 px-4 py-2 active:opacity-60"
        >
          <Text className="text-[13px] font-semibold text-[#E4E1FF]">Reset</Text>
        </Pressable>
      </View>

      <View pointerEvents="box-none" className="absolute bottom-10 left-4 right-4 items-center">
        {selected === null ? (
          <Text className="text-[13px] text-[#8F8AB8]">Drag to rotate, pinch to zoom, tap a photo</Text>
        ) : (
          <PhotoCard
            images={images}
            index={selected}
            onSelect={(i) => controls.current?.select(i)}
          />
        )}
      </View>
    </View>
  );
}

type PhotoCardProps = {
  images: GalleryImage[];
  index: number;
  onSelect: (index: number | null) => void;
};

function PhotoCard({ images, index, onSelect }: PhotoCardProps) {
  const image = images[index];
  if (!image) return null;

  return (
    <View className="w-full  overflow-hidden rounded-3xl border border-white/10 bg-[#100D28]/90">
      <Image source={toImageSource(image.source)} className="h-52 w-full" resizeMode="cover" />

      <Pressable
        hitSlop={12}
        onPress={() => onSelect(null)}
        className="absolute right-3 top-3 h-8 w-8 items-center justify-center rounded-full bg-black/50 active:opacity-60"
      >
        <Text className="text-sm text-white">✕</Text>
      </Pressable>

      <View className="p-4">
        <Text className="text-lg font-bold text-[#F5F3FF]">{image.title}</Text>
        <Text className="mt-0.5 text-[13px] text-[#9C97C9]">Related photos</Text>

        <View className="mt-3 flex-row gap-3">
          {NEIGHBORS[index].map((n) =>
            images[n] ? (
              <Pressable key={n} onPress={() => onSelect(n)} className="active:opacity-60">
                <Image
                  source={toImageSource(images[n].source)}
                  className="h-14 w-14 rounded-xl border border-white/15"
                />
              </Pressable>
            ) : null
          )}
        </View>
      </View>
    </View>
  );
}