import { useEffect, useRef } from "react";
import { View } from "react-native";
import { GLView, type ExpoWebGLRenderingContext } from "expo-gl";
import { Renderer, loadAsync } from "expo-three";
import { cssInterop } from "nativewind";
import * as THREE from "three";

cssInterop(GLView, { className: "style" });

type Node = { x: number; y: number; z: number; vx: number; vy: number; vz: number };
type Link = { source: number; target: number };

const START_POSITIONS = [
  [20, -35, 0], [-20, -35, 0], [14, -25, 14], [-14, -25, -14],
  [0, -15, 20], [0, -15, -20], [-14, -5, 14], [14, -5, -14],
  [-20, 5, 0], [20, 5, 0], [-14, 15, -14], [14, 15, 14],
  [0, 25, -20], [0, 25, 20], [14, 35, -14], [-14, 35, 14],
];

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

const DEFAULT_IMAGES: (string | number)[] = START_POSITIONS.map(
  (_, i) => `https://picsum.photos/seed/node${i}/512/512`
);

const backgroundShader = {
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }`,
  fragmentShader: `
    varying vec2 vUv;
    void main() {
      vec3 top = vec3(0.12, 0.09, 0.31);
      vec3 bottom = vec3(0.01, 0.02, 0.05);
      vec3 color = mix(bottom, top, vUv.y);
      color += vec3(0.26, 0.22, 0.79) * 0.3 * smoothstep(0.65, 0.0, distance(vUv, vec2(0.5)));
      gl_FragColor = vec4(color, 1.0);
    }`,
};

const photoShader = {
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: `
    uniform sampler2D uMap;
    uniform float uLoaded;
    varying vec2 vUv;
    void main() {
      float d = length(vUv - 0.5) * 2.0;
      if (d > 1.0) discard;

      vec3 photo = mix(vec3(0.2, 0.18, 0.35), texture2D(uMap, vUv).rgb, uLoaded);
      float ring = smoothstep(0.86, 0.9, d);
      vec3 color = mix(photo, vec3(1.0), ring * 0.9);
      float alpha = 1.0 - smoothstep(0.97, 1.0, d);
      gl_FragColor = vec4(color, alpha);
    }`,
};


function stepPhysics(nodes: Node[]) {
  const push = (a: Node, b: Node, fx: number, fy: number, fz: number) => {
    a.vx += fx; a.vy += fy; a.vz += fz;
    b.vx -= fx; b.vy -= fy; b.vz -= fz;
  };

  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i], b = nodes[j];
      const dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z;
      const dist = Math.hypot(dx, dy, dz) || 0.1;
      const f = 80 / (dist * dist);
      push(a, b, (dx / dist) * f, (dy / dist) * f, (dz / dist) * f);
    }
  }

  for (const { source, target } of LINKS) {
    const a = nodes[source], b = nodes[target];
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
    const dist = Math.hypot(dx, dy, dz) || 0.1;
    const f = (dist - 35) * 0.002;
    push(a, b, (dx / dist) * f, (dy / dist) * f, (dz / dist) * f);
  }

  for (const n of nodes) {
    n.vx = (n.vx - n.x * 0.001) * 0.92;
    n.vy = (n.vy - n.y * 0.001) * 0.92;
    n.vz = (n.vz - n.z * 0.001) * 0.92;
    n.x += n.vx;
    n.y += n.vy;
    n.z += n.vz;
  }
}


export default function ForceGraph3D({ images = DEFAULT_IMAGES }: { images?: (string | number)[] }) {
  const cleanup = useRef<(() => void) | null>(null);

  useEffect(() => () => cleanup.current?.(), []);

  const onContextCreate = (gl: ExpoWebGLRenderingContext) => {
    const { drawingBufferWidth: width, drawingBufferHeight: height } = gl;

    const renderer = new Renderer({ gl });
    renderer.setSize(width, height);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, width / height, 0.1, 1000);
    camera.position.z = 130;

    const background = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({ ...backgroundShader, depthTest: false, depthWrite: false })
    );
    background.frustumCulled = false;
    background.renderOrder = -1;
    scene.add(background);

    const graph = new THREE.Group();
    scene.add(graph);

    const nodes: Node[] = START_POSITIONS.map(([x, y, z]) => ({ x, y, z, vx: 0, vy: 0, vz: 0 }));

    const linePositions = new Float32Array(LINKS.length * 6);
    const lineGeometry = new THREE.BufferGeometry();
    lineGeometry.setAttribute("position", new THREE.BufferAttribute(linePositions, 3));
    const lines = new THREE.LineSegments(
      lineGeometry,
      new THREE.LineBasicMaterial({ color: "#A5B4FC", transparent: true, opacity: 0.45 })
    );
    lines.frustumCulled = false;
    graph.add(lines);

    const photos = nodes.map((_, i) => {
      const material = new THREE.ShaderMaterial({
        ...photoShader,
        uniforms: { uMap: { value: null }, uLoaded: { value: 0 } },
        transparent: true,
      });

      if (images[i] !== undefined) {
        loadAsync(images[i]).then((texture: THREE.Texture) => {
          texture.generateMipmaps = false;
          texture.minFilter = THREE.LinearFilter;
          material.uniforms.uMap.value = texture;
          material.uniforms.uLoaded.value = 1;
        });
      }

      const photo = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), material);
      graph.add(photo);
      return photo;
    });

    let frameId = 0;

    const render = () => {
      frameId = requestAnimationFrame(render);

      stepPhysics(nodes);
      graph.rotation.y += 0.003;

      const faceCamera = graph.quaternion.clone().invert();
      photos.forEach((photo, i) => {
        photo.position.set(nodes[i].x, nodes[i].y, nodes[i].z);
        photo.quaternion.copy(faceCamera);
      });

      LINKS.forEach(({ source, target }, i) => {
        const a = nodes[source], b = nodes[target];
        linePositions.set([a.x, a.y, a.z, b.x, b.y, b.z], i * 6);
      });
      lineGeometry.attributes.position.needsUpdate = true;

      renderer.render(scene, camera);
      gl.endFrameEXP();
    };

    render();

    cleanup.current = () => {
      cancelAnimationFrame(frameId);
      scene.traverse((object) => {
        if (object instanceof THREE.Mesh || object instanceof THREE.LineSegments) {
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
    <View className="flex-1 bg-[#03040B]">
      <GLView className="flex-1" onContextCreate={onContextCreate} />
    </View>
  );
}