"use client";

import { Environment, useGLTF, useTexture } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Bloom, EffectComposer, ToneMapping, Vignette } from "@react-three/postprocessing";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { type Job, WARM_UP_S } from "@/lib/house";
import { BULB_URL, bulbParts, clearGlass, heatFilament } from "./bulb";
import { Garland, type GarlandProps } from "./Garland";
import { grip, PullChain, SOCKET_URL } from "./PullChain";
import { houseTurn } from "./turn";
import { cameraHome, FOV, LOOK_AT } from "./view";

// Socket hangs from the ceiling at the origin, in meters.
const SEATED_Y = -0.033;
const THREAD_PER_TURN = 0.004;
const QUARTER = Math.PI / 2;
// Out of the room's sight: below and behind the camera
const HIDDEN_Y = -1;
// Big enough that, looking up at the socket, the far wall stays out of frame
const ROOM = 4;

// How far the camera leans with the cursor, in meters
const LEAN = { x: 0.06, y: 0.035 };

export type SceneState = {
  job?: Pick<Job, "status" | "turns" | "technique">;
  lightOn: boolean;
};

type Pose = { y: number; spin: number; roomSpin: number; glow: number; flicker: boolean };

// ToneMappingMode.ACES_FILMIC. The enum lives in a package this one doesn't depend on directly.
const ACES_FILMIC = 6;

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function poseFor({ job, lightOn }: SceneState): Pose {
  const seatedAndLit = { y: SEATED_Y, spin: 4 * QUARTER, roomSpin: 0, glow: lightOn ? 1 : 0, flicker: false };
  if (!job) return { ...seatedAndLit, glow: 0 };

  const houseTurn = job.technique === "rotate-the-house";
  const start = SEATED_Y - 4 * THREAD_PER_TURN;

  switch (job.status) {
    case "queued":
    case "checking":
    case "inspecting":
    case "failed":
      return { y: HIDDEN_Y, spin: 0, roomSpin: 0, glow: 0, flicker: false };
    case "waiting-for-holder":
      return { y: start - 0.03, spin: 0, roomSpin: 0, glow: 0, flicker: false };
    case "turning": {
      if (job.turns < 0) {
        // Wrong way: it walks back out of the socket
        return { y: start + job.turns * THREAD_PER_TURN, spin: job.turns * QUARTER, roomSpin: 0, glow: 0, flicker: false };
      }
      const y = start + job.turns * THREAD_PER_TURN;
      return houseTurn
        ? { y, spin: 0, roomSpin: -job.turns * QUARTER, glow: 0, flicker: false }
        : { y, spin: job.turns * QUARTER, roomSpin: 0, glow: 0, flicker: false };
    }
    case "warming":
      return {
        ...seatedAndLit,
        spin: houseTurn ? 0 : 4 * QUARTER,
        roomSpin: houseTurn ? -4 * QUARTER : 0,
        glow: lightOn ? 0.12 : 0,
        flicker: true,
      };
    case "cancelled":
      return { ...seatedAndLit, glow: 0 };
    case "lit":
      return { ...seatedAndLit, spin: houseTurn ? 0 : 4 * QUARTER, roomSpin: houseTurn ? -4 * QUARTER : 0 };
  }
}

function Room() {
  const [map, normalMap, roughnessMap] = useTexture(
    ["/textures/wall_Diffuse.jpg", "/textures/wall_nor_gl.jpg", "/textures/wall_Rough.jpg"],
    (textures) => {
      // One texture tile per meter of wall
      for (const texture of textures) {
        texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
        texture.repeat.set(ROOM, ROOM);
      }
      textures[0].colorSpace = THREE.SRGBColorSpace;
    },
  );

  return (
    <mesh position={[0, -ROOM / 2, 0]} receiveShadow>
      <boxGeometry args={[ROOM, ROOM, ROOM]} />
      <meshStandardMaterial
        map={map}
        normalMap={normalMap}
        roughnessMap={roughnessMap}
        side={THREE.BackSide}
        color="#d9cbb8"
      />
    </mesh>
  );
}

function Socket() {
  const { scene } = useGLTF(SOCKET_URL);
  useMemo(() => {
    // The chain's shadow streaks across the whole ceiling, so only the socket casts one
    scene.traverse((object) => {
      if (object instanceof THREE.Mesh) object.castShadow = !object.name.includes("chain");
    });
  }, [scene]);
  return <primitive object={scene} />;
}

function Bulb({ pose, bulbY }: { pose: Pose; bulbY: { current: number } }) {
  const { scene } = useGLTF(BULB_URL);
  const group = useRef<THREE.Group>(null);
  const light = useRef<THREE.PointLight>(null);
  const glow = useRef(0);
  const warm = useRef(0);

  const { filament, glass } = useMemo(() => {
    const parts = bulbParts(scene);
    if (parts.glass) clearGlass(parts.glass);
    return parts;
  }, [scene]);

  useFrame((state, delta) => {
    const g = group.current;
    if (!g) return;
    // Springy enough to feel like a hand, never instant
    g.position.y = THREE.MathUtils.damp(g.position.y, pose.y, 7, delta);
    g.rotation.y = THREE.MathUtils.damp(g.rotation.y, pose.spin, 6, delta);
    bulbY.current = g.position.y;

    // The filament takes the whole warm-up to come up from a dull red
    warm.current = pose.flicker && pose.glow > 0 ? Math.min(1, warm.current + delta / WARM_UP_S) : 0;
    const flicker = pose.flicker && !reducedMotion() ? 0.6 + 0.4 * Math.sin(state.clock.elapsedTime * 23) * Math.sin(state.clock.elapsedTime * 7) : 1;
    glow.current = THREE.MathUtils.damp(glow.current, pose.glow * flicker * (pose.flicker ? 0.35 + 1.4 * warm.current : 1), pose.glow > glow.current ? 3 : 9, delta);

    if (filament) {
      heatFilament(filament, pose.flicker ? warm.current * 0.6 : glow.current);
      filament.emissiveIntensity = glow.current * 12;
    }
    // A faint warm haze in the glass, like a real bulb
    if (glass) glass.emissiveIntensity = glow.current * 0.16;
    // Candela at a few centimeters from the ceiling: small numbers, or it all burns white
    if (light.current) light.current.intensity = glow.current * 0.1;
  });

  return (
    <group ref={group} position={[0, HIDDEN_Y, 0]}>
      {/* The model stands screw-down; hang it screw-up */}
      <primitive object={scene} rotation={[Math.PI, 0, 0]} />
      <pointLight
        ref={light}
        position={[0, -0.04, 0]}
        color="#ffad5e"
        intensity={0}
        decay={2}
        castShadow
        shadow-mapSize={[1024, 1024]}
        shadow-camera-near={0.005}
        shadow-bias={-0.0004}
      />
    </group>
  );
}

/** Frames the fixture and leans with the cursor. */
function Framing() {
  const camera = useThree((state) => state.camera);
  const { width, height } = useThree((state) => state.size);
  const home = useRef(new THREE.Vector3());
  const cursor = useRef({ x: 0, y: 0 });

  useLayoutEffect(() => {
    cameraHome(width, height, home.current);
    camera.position.copy(home.current);
    camera.lookAt(LOOK_AT);
  }, [camera, width, height]);

  useEffect(() => {
    if (reducedMotion()) return;
    // Listen on the window: the text overlay would swallow canvas pointer events
    const onMove = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      cursor.current.x = (event.clientX / window.innerWidth) * 2 - 1;
      cursor.current.y = -((event.clientY / window.innerHeight) * 2 - 1);
    };
    window.addEventListener("pointermove", onMove);
    return () => window.removeEventListener("pointermove", onMove);
  }, []);

  useFrame((_, delta) => {
    if (grip.held) return;
    const { x, y } = cursor.current;
    camera.position.x = THREE.MathUtils.damp(camera.position.x, home.current.x + x * LEAN.x, 2.5, delta);
    camera.position.y = THREE.MathUtils.damp(camera.position.y, home.current.y + y * LEAN.y, 2.5, delta);
    camera.lookAt(LOOK_AT);
  });
  return null;
}

function House({ pose, children }: { pose: Pose; children: ReactNode }) {
  const room = useRef<THREE.Group>(null);
  useFrame((_, delta) => {
    const r = room.current;
    if (!r) return;
    // A full turn looks like none, so never spin the house back through one
    const turn = 2 * Math.PI;
    const target = pose.roomSpin + turn * Math.round((r.rotation.y - pose.roomSpin) / turn);
    // A room swinging across the whole screen is a lot; without motion it cuts from quarter to quarter
    r.rotation.y = reducedMotion() ? target : THREE.MathUtils.damp(r.rotation.y, target, 2.5, delta);
    houseTurn.left = THREE.MathUtils.radToDeg(Math.abs(target - r.rotation.y));
  });
  return (
    <group ref={room}>
      <Room />
      <Socket />
      {children}
    </group>
  );
}

/** True when the browser draws WebGL on the processor. The full scene runs at a frame or two a second there. */
function drawsInSoftware(): boolean {
  const gl = document.createElement("canvas").getContext("webgl2");
  const info = gl?.getExtension("WEBGL_debug_renderer_info");
  const renderer = gl && info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : "";
  gl?.getExtension("WEBGL_lose_context")?.loseContext();
  return /swiftshader|llvmpipe|softpipe|basic render/i.test(renderer);
}

/** Lifts the curtain once the models are in and a frame has been drawn. */
function Curtain({ onReady }: { onReady: () => void }) {
  const frames = useRef(0);
  useFrame(() => {
    if (++frames.current === 2) onReady();
  });
  return null;
}

export function Scene({
  onPull,
  fired,
  everyone,
  onRun,
  ...state
}: SceneState & GarlandProps & { onPull: () => void }) {
  const pose = poseFor(state);
  // Where the bulb is right now, so the chain knows when glass is in its way
  const bulbY = useRef(HIDDEN_Y);
  const [ready, setReady] = useState(false);
  const [lite] = useState(drawsInSoftware);
  return (
    <Canvas
      className="scene-canvas"
      data-ready={ready}
      shadows={lite ? false : "percentage"}
      dpr={lite ? 0.6 : [1, 2]}
      camera={{ fov: FOV, near: 0.01, far: 20 }}
      gl={{ antialias: !lite, toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.1 }}
      onCreated={({ gl }) => {
        if (lite) gl.transmissionResolutionScale = 0.5;
      }}
    >
      <Framing />
      <color attach="background" args={["#0b0a09"]} />
      <hemisphereLight args={["#5d6a85", "#0b0a09", 0.08]} />
      <Environment files="/hdri/brown_photostudio_02_1k.hdr" environmentIntensity={0.42} />
      <House pose={pose}>
        <Garland fired={fired} everyone={everyone} onRun={onRun} />
      </House>
      <PullChain onPull={onPull} bulbY={bulbY} />
      <Bulb pose={pose} bulbY={bulbY} />
      {/* Without the composer the renderer does the tone mapping itself, so the light stays the same */}
      {!lite && (
        <EffectComposer>
          {/* Enough to glow, not so much that the lit bulb washes out the ceiling and the string */}
          <Bloom mipmapBlur luminanceThreshold={1.6} intensity={0.45} radius={0.55} />
          {/* The composer turns the renderer's own tone mapping off. Without one the porcelain burns to flat yellow. */}
          <ToneMapping mode={ACES_FILMIC} />
          <Vignette offset={0.25} darkness={0.75} />
        </EffectComposer>
      )}
      <Curtain onReady={() => setReady(true)} />
    </Canvas>
  );
}

useGLTF.preload(BULB_URL);
useGLTF.preload(SOCKET_URL);
