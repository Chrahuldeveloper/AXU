
import { useEffect, useRef } from "react";
import { View } from "react-native";
import { GLView } from "expo-gl";
import { Renderer } from "expo-three";
import * as THREE from "three";


type Node = {
  id: number,
  x: number,
  y: number,
  z: number,
  vx: number,
  vy: number,
  vz: number
}

type Link = {
  source: number,
  target: number
}


export default function ForceGraph3D() {
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
    };
  }, []);

  const createGraph = (gl: any) => {

    const scene = new THREE.Scene();

    scene.background = new THREE.Color("#080B14");

    const camera = new THREE.PerspectiveCamera(
      70,
      gl.drawingBufferWidth / gl.drawingBufferHeight,
      0.1,
      1000
    )

    camera.position.z = 100;

    const renderer = new Renderer({ gl });

    renderer.setSize(
      gl.drawingBufferWidth,
      gl.drawingBufferHeight
    );

    const nodes: Node[] = [
      { id: 0, x: 20, y: -35, z: 0, vx: 0, vy: 0, vz: 0 },
      { id: 1, x: -20, y: -35, z: 0, vx: 0, vy: 0, vz: 0 },
      { id: 2, x: 14, y: -25, z: 14, vx: 0, vy: 0, vz: 0 },
      { id: 3, x: -14, y: -25, z: -14, vx: 0, vy: 0, vz: 0 },
      { id: 4, x: 0, y: -15, z: 20, vx: 0, vy: 0, vz: 0 },
      { id: 5, x: 0, y: -15, z: -20, vx: 0, vy: 0, vz: 0 },
      { id: 6, x: -14, y: -5, z: 14, vx: 0, vy: 0, vz: 0 },
      { id: 7, x: 14, y: -5, z: -14, vx: 0, vy: 0, vz: 0 },
      { id: 8, x: -20, y: 5, z: 0, vx: 0, vy: 0, vz: 0 },
      { id: 9, x: 20, y: 5, z: 0, vx: 0, vy: 0, vz: 0 },
      { id: 10, x: -14, y: 15, z: -14, vx: 0, vy: 0, vz: 0 },
      { id: 11, x: 14, y: 15, z: 14, vx: 0, vy: 0, vz: 0 },
      { id: 12, x: 0, y: 25, z: -20, vx: 0, vy: 0, vz: 0 },
      { id: 13, x: 0, y: 25, z: 20, vx: 0, vy: 0, vz: 0 },
      { id: 14, x: 14, y: 35, z: -14, vx: 0, vy: 0, vz: 0 },
      { id: 15, x: -14, y: 35, z: 14, vx: 0, vy: 0, vz: 0 },
    ];

    const links: Link[] = [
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

    const updatePhysics = () => {
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i];
          const b = nodes[j];

          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const dz = a.z - b.z;

          const distance = Math.sqrt(dx * dx + dy * dy + dz * dz) || 0.1;

          const force = 80 / (distance * distance);

          const fx = (dx / distance) * force;
          const fy = (dy / distance) * force;
          const fz = (dz / distance) * force;

          a.vx += fx;
          a.vy += fy;
          a.vz += fz;

          b.vx -= fx;
          b.vy -= fy;
          b.vz -= fz;
        }
      }

      links.forEach((link) => {
        const a = nodes[link.source];
        const b = nodes[link.target];

        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dz = b.z - a.z;

        const distance =
          Math.sqrt(dx * dx + dy * dy + dz * dz) || 0.1;

        const force = (distance - 35) * 0.002;

        const fx = (dx / distance) * force;
        const fy = (dy / distance) * force;
        const fz = (dz / distance) * force;

        a.vx += fx;
        a.vy += fy;
        a.vz += fz;

        b.vx -= fx;
        b.vy -= fy;
        b.vz -= fz;
      });

      nodes.forEach((node) => {
        node.vx += -node.x * 0.001;
        node.vy += -node.y * 0.001;
        node.vz += -node.z * 0.001;

        node.vx *= 0.92;
        node.vy *= 0.92;
        node.vz *= 0.92;

        node.x += node.vx;
        node.y += node.vy;
        node.z += node.vz;
      });
    };

    const spheres: THREE.Mesh[] = [];

    nodes.forEach((node, index) => {
      const geometry = new THREE.SphereGeometry(
        5,
        24,
        24
      );

      const material = new THREE.MeshBasicMaterial({
        color:
          index % 2 === 0
            ? "#818CF8"
            : "#C084FC",
      });

      const sphere = new THREE.Mesh(geometry, material);

      scene.add(sphere);
      spheres.push(sphere);
    });

    const lineObjects: THREE.Line[] = [];

    links.forEach(() => {
      const geometry = new THREE.BufferGeometry();

      geometry.setAttribute(
        "position",
        new THREE.BufferAttribute(
          new Float32Array(6),
          3
        )
      );

      const material = new THREE.LineBasicMaterial({
        color: "#6366F1",
        transparent: true,
        opacity: 0.7,
      });

      const line = new THREE.Line(geometry, material);

      scene.add(line);
      lineObjects.push(line);
    });

    let animationId = 0;
    let stopped = false;

    const animate = () => {
      if (stopped) return;

      animationId = requestAnimationFrame(animate);

      updatePhysics();

      nodes.forEach((node, index) => {
        spheres[index].position.set(
          node.x,
          node.y,
          node.z
        );
      });

      links.forEach((link, index) => {
        const source = nodes[link.source];
        const target = nodes[link.target];

        const position = lineObjects[index]
          .geometry.attributes.position as THREE.BufferAttribute;

        position.setXYZ(
          0,
          source.x,
          source.y,
          source.z
        );

        position.setXYZ(
          1,
          target.x,
          target.y,
          target.z
        );

        position.needsUpdate = true;
      });

      scene.rotation.y += 0.004;

      renderer.render(scene, camera);

      gl.endFrameEXP();
    };

    animate();

    cleanupRef.current = () => {
      stopped = true;

      cancelAnimationFrame(animationId);

      spheres.forEach((sphere) => {
        sphere.geometry.dispose();
        (sphere.material as THREE.Material).dispose();
      });

      lineObjects.forEach((line) => {
        line.geometry.dispose();
        (line.material as THREE.Material).dispose();
      });

      renderer.dispose();
    };
  };

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: "#080B14",
      }}
    >
      <GLView
        style={{ flex: 1 }}
        onContextCreate={createGraph}
      />
    </View>
  );
}
