"use client";

import { Html, useGLTF } from "@react-three/drei";
import { type ThreeEvent, useFrame, useThree } from "@react-three/fiber";
import { type CSSProperties, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import type { Action } from "@/lib/actions";
import { type Firing, PERSONA_NAMES, PERSONAS, type Primitive, type Tally } from "@/lib/house";
import { BULB_URL, bulbParts, clearGlass, heatFilament, smokeGlass } from "./bulb";
import { cameraHome, FOV, LOOK_AT, VIEW } from "./view";

// In the order a run reaches them. The last three need a wrong bulb or rush hour.
const ORDER: Primitive[] = [
  "Durable steps",
  "Invoke",
  "Wait for event",
  "Sleep and cancel",
  "Fan-out",
  "Agent Evals",
  "Throttling",
  "Batching",
  "Debounce",
  "Fail fast",
  "Concurrency keys",
  "Priority",
];

// What each one does in the story, until the run shows it for real
const WHAT: Record<Primitive, string> = {
  "Durable steps": "The inspector fails once. Only he runs again.",
  Invoke: "The inspector is a function of his own.",
  "Wait for event": "The run pauses until someone holds the ladder.",
  "Sleep and cancel": "The run sleeps for ten seconds of warm-up. A pull on the chain cancels it.",
  "Fan-out": "One step sends nine events, and each starts its own run.",
  "Agent Evals": "Each finished run gets one evaluation: did the bulb go in on the first try?",
  Throttling: "The intercom reaches three flats at a time.",
  Batching: "Meter readings, billed up to five at once.",
  Debounce: "Pull the chain a few times. Only the last pull counts.",
  "Fail fast": "A bulb that can't fit stops the run. No retries.",
  "Concurrency keys": "One electrician per building.",
  Priority: "A dark bathroom jumps the queue.",
};

// Said instead of the run's own line. A firing doesn't name its run, so neither does this;
// the counts are under "Prompt results".
const PROOF: Partial<Record<Primitive, string>> = { "Agent Evals": "Inngest recorded an evaluation." };

// A plain bulb change never reaches these
const TRY: Partial<Record<Primitive, { label: string; action: Action }>> = {
  "Fail fast": { label: "Try a wrong bulb", action: { type: "change", room: "hallway", base: "E14" } },
  "Concurrency keys": { label: "Start rush hour", action: { type: "rush" } },
  Priority: { label: "Start rush hour", action: { type: "rush" } },
};

// The string hangs across the ceiling between you and the fixture, square to your line of sight
const DEPTH = 0.14;
const CENTER = new THREE.Vector3(LOOK_AT.x + (VIEW.x / VIEW.z) * DEPTH, 0, DEPTH);
const ACROSS = Math.atan2(VIEW.x, VIEW.z);
const SAG = 0.03;
// The bulbs are the fixture's bulb, shrunk; a full one is 6 cm wide
const BULB = { width: 0.06, scale: 0.26, cord: 0.003 };
// Rubber socket and screw, in the bulb model's own units
const SOCKET = { radius: 0.019, height: 0.03 };
const SCREW_TOP = -0.0169;
const GLASS_TIP = 0.0834;
// A small bulb on a short cord swings fast and settles in about a second
const SWING = { stiffness: 9.81 / 0.05, damping: 2.2 };
// How long a feature's line stays up after it fires
const SHOW_MS = 4000;
// All twelve lit: a run of light along the string, this long
const FINALE_S = 3.2;

export type GarlandProps = {
  fired: Partial<Record<Primitive, Firing>> | undefined;
  everyone: Tally | null | undefined;
  /** Missing while a recording plays: there is nothing to run. */
  onRun: ((action: Action) => void) | undefined;
};

/** Where each bulb hangs for this screen: the string spans what the camera sees, and runs off both edges. */
function layout(width: number, height: number) {
  const forward = VIEW.clone().negate().normalize();
  const depth = new THREE.Vector3(CENTER.x, -SAG / 2, CENTER.z).sub(cameraHome(width, height)).dot(forward);
  const half = Math.tan(THREE.MathUtils.degToRad(FOV / 2)) * depth * (width / height);
  const reach = half * 1.25;
  const sagAt = (x: number) => -SAG * (1 - (x / reach) ** 2);
  const spacing = (1.6 * half) / (ORDER.length - 1);
  const scale = Math.min(BULB.scale, (spacing * 0.55) / BULB.width);
  const length = BULB.cord + scale * (GLASS_TIP - SCREW_TOP + 0.004);
  const hangs = ORDER.map((_, i) => {
    const x = -0.8 * half + i * spacing;
    return new THREE.Vector3(x, sagAt(x), 0);
  });
  const points = Array.from({ length: 41 }, (_, i) => {
    const x = -reach + (2 * reach * i) / 40;
    return new THREE.Vector3(x, sagAt(x), 0);
  });
  const wire = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 160, 0.0009, 6, false);
  return { hangs, wire, scale, length, spacing };
}

/** A soft round falloff for the light around a small bulb. Cheaper and tighter than bloom, and it can't reach the next one. */
function haloTexture() {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const r = Math.hypot((i % size) - 31.5, Math.floor(i / size) - 31.5) / 31.5;
    const light = Math.max(0, 1 - r) ** 2;
    data.set([255, 255, 255, Math.round(255 * light)], i * 4);
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/** The latest feature used, if it fired a moment ago. */
function justFired(fired: GarlandProps["fired"]) {
  let latest = -1;
  let at = 0;
  ORDER.forEach((primitive, i) => {
    const firing = fired?.[primitive];
    if (firing && firing.at >= at) {
      latest = i;
      at = firing.at;
    }
  });
  return latest >= 0 && Date.now() - at < SHOW_MS ? latest : null;
}

/** Every visitor's runs so far, per prompt, folded away. Unmounts with its tag, so it always starts closed. */
function PromptResults({ id, everyone }: { id: string; everyone: Tally }) {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // Where the tag has to scroll, opening this shows the results rather than hiding them below
    const body = toggle.current?.closest(".bulb-tag-body");
    if (open && body) body.scrollTop = body.scrollHeight;
  }, [open]);
  const tried = PERSONAS.filter((p) => everyone[p].runs > 0);
  if (tried.length === 0) return null;
  return (
    <div className="bulb-tag-results">
      <button ref={toggle} type="button" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
        Prompt results
      </button>
      {open && (
        <div id={id}>
          <dl>
            {tried.map((p) => {
              const { litFirstTry, runs } = everyone[p];
              return (
                <div key={p}>
                  <dt>{PERSONA_NAMES[p]}</dt>
                  <dd>
                    {litFirstTry} of {runs} first-try
                  </dd>
                </div>
              );
            })}
          </dl>
          <p>Counted across all visitors.</p>
        </div>
      )}
    </div>
  );
}

function Tag({
  index,
  primitive,
  firing,
  open,
  everyone,
  scene,
  width,
  height,
  onRun,
  onEnter,
  onLeave,
  onFocus,
  onDismiss,
  ref,
}: {
  index: number;
  primitive: Primitive;
  firing: Firing | undefined;
  open: boolean;
  everyone: Tally | null | undefined;
  scene: HTMLCanvasElement;
  width: number;
  height: number;
  onRun: ((action: Action) => void) | undefined;
  onEnter: () => void;
  onLeave: () => void;
  onFocus: (focused: boolean) => void;
  onDismiss: () => void;
  ref: (element: HTMLDivElement | null) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const measure = () => {
      const tag = wrap.current;
      if (!tag) return;
      const { top, left, right } = tag.getBoundingClientRect();
      // The string sags, so a tag at its end would cover the bulbs next to it. Hang it below them.
      let lowest = top;
      for (const bulb of document.querySelectorAll("[data-bulb-tag]")) {
        const tip = bulb.getBoundingClientRect();
        if (tip.left > left && tip.left < right) lowest = Math.max(lowest, tip.top);
      }
      tag.style.setProperty("--drop", `${Math.ceil(lowest - top) + 12}px`);
      // The scene clips what hangs out of it, and on a phone it is short. What doesn't fit scrolls.
      tag.style.setProperty("--room", `${Math.floor(scene.getBoundingClientRect().bottom - top)}px`);
    };
    measure();
    // After a resize the bulbs take a frame to get to their new places
    const settled = window.setTimeout(measure, 100);
    return () => window.clearTimeout(settled);
  }, [open, scene, width, height]);
  const tryIt = firing ? undefined : TRY[primitive];
  // Edge bulbs open their tag inward, so it stays on screen; the light still falls from the bulb.
  // The 16px keep that light clear of the rounded corners.
  const ratio = index / (ORDER.length - 1);
  const under = `calc(${ratio * 100}% + ${16 - 32 * ratio}px)`;
  const detail = `bulb-detail-${index}`;
  return (
    <div
      ref={ref}
      data-bulb-tag=""
      className="bulb-tag-anchor"
      style={{ "--under": under } as CSSProperties}
      // Only the keyboard holds a tag open by focus; a mouse or a finger has hover and pin
      onFocus={(event) => {
        if (event.target.matches(":focus-visible")) onFocus(true);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onFocus(false);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        trigger.current?.focus({ preventScroll: true });
        onDismiss();
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="bulb-tag-key"
        aria-label={`${primitive}, bulb ${index + 1} of ${ORDER.length}, ${firing ? "lit" : "unlit"}`}
        aria-expanded={open}
        aria-controls={open ? detail : undefined}
        aria-describedby={open ? `${detail}-text` : undefined}
        onClick={() => onFocus(true)}
      />
      {open && (
        <div
          ref={wrap}
          className="bulb-tag-wrap"
          data-lit={!!firing}
          onPointerEnter={(event) => {
            if (event.pointerType !== "touch") onEnter();
          }}
          onPointerLeave={(event) => {
            if (event.pointerType !== "touch") onLeave();
          }}
          // A click on the tag is not a click on the bulb behind it
          onClick={(event) => event.stopPropagation()}
        >
          <div className="bulb-tag" id={detail}>
            <div className="bulb-tag-body">
              <div className="bulb-tag-head">
                <p className="bulb-tag-name">{primitive}</p>
                <p className="bulb-tag-state">{firing ? "Lit" : "Unlit"}</p>
              </div>
              <p className="bulb-tag-text" id={`${detail}-text`}>
                {firing ? (PROOF[primitive] ?? firing.proof) : WHAT[primitive]}
              </p>
              {primitive === "Agent Evals" && everyone && <PromptResults id={`${detail}-results`} everyone={everyone} />}
              {tryIt && onRun && (
                <button
                  type="button"
                  className="bulb-tag-action"
                  onClick={(event) => {
                    // This button goes away once the bulb lights; keep the keyboard on the bulb
                    if (event.detail === 0) trigger.current?.focus({ preventScroll: true });
                    onRun(tryIt.action);
                  }}
                >
                  {tryIt.label}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Twelve Inngest features as a string of bulbs. Each one lights the first time a run uses it, and stays lit. */
export function Garland({ fired, everyone, onRun }: GarlandProps) {
  const { scene } = useGLTF(BULB_URL);
  const { width, height } = useThree((state) => state.size);
  const canvas = useThree((state) => state.gl.domElement);
  const { hangs, wire, scale, length, spacing } = useMemo(() => layout(width, height), [width, height]);
  useEffect(() => () => wire.dispose(), [wire]);

  // Each bulb gets its own glass and filament, so they light one by one
  const bulbs = useMemo(
    () =>
      ORDER.map(() => {
        const model = scene.clone(true);
        model.traverse((object) => {
          if (!(object instanceof THREE.Mesh)) return;
          object.material = (object.material as THREE.Material).clone();
          object.castShadow = true;
        });
        const parts = bulbParts(model);
        if (parts.glass) clearGlass(parts.glass);
        return { model, ...parts };
      }),
    [scene],
  );

  const halo = useMemo(haloTexture, []);
  useEffect(() => () => halo.dispose(), [halo]);
  const halos = useRef<(THREE.SpriteMaterial | null)[]>([]);

  const root = useRef<THREE.Group>(null);
  const swings = useRef<(THREE.Group | null)[]>([]);
  const tags = useRef<(HTMLDivElement | null)[]>([]);
  const light = useRef<THREE.PointLight>(null);
  const motion = useMemo(() => ORDER.map(() => ({ ax: 0, vx: 0, az: 0, vz: 0, glow: 0, seen: 0, kick: -10 })), []);
  // Read each frame without waiting for React
  const live = useRef(fired);
  // Set when the twelfth bulb comes on while you watch; a reload into a full string stays calm
  const finale = useRef<{ due: boolean; at: number }>({ due: false, at: -100 });
  const litBefore = useRef<number | null>(null);
  useEffect(() => {
    live.current = fired;
    if (!fired) return;
    const lit = ORDER.filter((primitive) => fired[primitive]).length;
    if (litBefore.current !== null && litBefore.current < ORDER.length && lit === ORDER.length) finale.current.due = true;
    litBefore.current = lit;
  }, [fired]);

  const [hovered, setHovered] = useState<number | null>(null);
  const [pinned, setPinned] = useState<number | null>(null);
  const leaving = useRef<number | undefined>(undefined);
  const recent = justFired(fired);
  const [focused, setFocused] = useState<number | null>(null);
  const [dismissedAt, setDismissedAt] = useState<number | undefined>(undefined);
  const recentAt = recent !== null ? fired?.[ORDER[recent]]?.at : undefined;
  const shown = hovered ?? focused ?? pinned ?? (recentAt !== dismissedAt ? recent : null);
  const pickedAt = useRef(-1);
  const dismiss = useCallback(() => {
    setHovered(null);
    setFocused(null);
    setPinned(null);
    setDismissedAt(recentAt);
  }, [recentAt]);
  useEffect(() => {
    const outside = (e: MouseEvent) => {
      if (e.timeStamp !== pickedAt.current && !(e.target instanceof Element && e.target.closest("[data-bulb-tag]"))) setPinned(null);
    };
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") dismiss(); };
    window.addEventListener("click", outside);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("click", outside);
      window.removeEventListener("keydown", escape);
    };
  }, [dismiss]);

  // The bulb and its tag each say where the pointer is. The scene reports leaving the bulb
  // after the page reports entering the tag, so keep both rather than trust the last word.
  const over = useRef({ bulb: -1, tag: -1 });
  const point = (where: "bulb" | "tag", index: number, inside: boolean) => {
    if (inside) over.current[where] = index;
    else if (over.current[where] === index) over.current[where] = -1;
    window.clearTimeout(leaving.current);
    const at = over.current.tag >= 0 ? over.current.tag : over.current.bulb;
    if (at >= 0) setHovered(at);
    // A short grace period, so the pointer can travel from the bulb down to its tag
    else leaving.current = window.setTimeout(() => setHovered(null), 300);
  };
  const pick = (index: number) => setPinned((pin) => (pin === index ? null : index));
  useEffect(() => () => window.clearTimeout(leaving.current), []);
  // The tag's button goes away under the pointer when its bulb lights, and then the tag
  // never hears the pointer leave. The next thing the pointer is over tells.
  useEffect(() => {
    const elsewhere = (event: PointerEvent) => {
      const { tag } = over.current;
      if (tag >= 0 && !tags.current[tag]?.contains(event.target as Node)) point("tag", tag, false);
    };
    window.addEventListener("pointerover", elsewhere);
    return () => window.removeEventListener("pointerover", elsewhere);
  }, []);

  useFrame((state, delta) => {
    const h = Math.min(delta, 1 / 30);
    const t = state.clock.elapsedTime;
    if (finale.current.due) finale.current = { due: false, at: t };
    const chase = t - finale.current.at;
    let lit = 0;
    ORDER.forEach((primitive, i) => {
      const m = motion[i];
      const firing = live.current?.[primitive];
      const on = !!firing;
      // The finale: a wave of light runs down the string a few times, each bulb hops as it passes
      let wave = 1;
      if (chase < FINALE_S) {
        const phase = chase * 9 - i * 0.75;
        wave = 0.2 + 0.8 * Math.max(0, Math.sin(phase)) ** 2;
        if (Math.floor(phase / (2 * Math.PI)) !== Math.floor((phase - delta * 9) / (2 * Math.PI)) && phase > 0) m.vx += 0.8;
      }
      if (on && firing.at !== m.seen) {
        // Switching on gives it a little jolt
        m.seen = firing.at;
        m.kick = t;
        m.vx += 1.4;
        m.vz += (i % 2 ? 1 : -1) * 0.9;
      }
      m.vx += (-SWING.stiffness * Math.sin(m.ax) - SWING.damping * m.vx) * h;
      m.ax += m.vx * h;
      m.vz += (-SWING.stiffness * Math.sin(m.az) - SWING.damping * m.vz) * h;
      m.az += m.vz * h;
      const swing = swings.current[i];
      if (swing) swing.rotation.set(m.ax, 0, m.az);

      // A cold filament stutters before it holds
      const age = t - m.kick;
      const flicker = age < 0.8 ? 0.35 + 0.65 * Math.abs(Math.sin(age * 37) * Math.sin(age * 11)) : 1;
      m.glow = THREE.MathUtils.damp(m.glow, on ? flicker * wave : 0, on ? 8 : 2.5, delta);
      const { filament, glass } = bulbs[i];
      if (filament) {
        heatFilament(filament, m.glow);
        filament.emissiveIntensity = m.glow * 22;
      }
      if (glass) {
        smokeGlass(glass, m.glow);
        glass.emissiveIntensity = m.glow * 0.08;
      }
      const around = halos.current[i];
      if (around) around.opacity = m.glow * 0.4;
      if (on) lit++;
    });
    if (light.current) {
      light.current.intensity = THREE.MathUtils.damp(light.current.intensity, (lit / ORDER.length) * 0.25, 3, delta);
    }
    // When the whole house turns, the string turns with it; an open tag would fly across the screen
    const spin = root.current?.parent?.rotation.y ?? 0;
    const still = Math.abs(Math.sin(spin / 2)) < 0.01;
    for (const tag of tags.current) {
      if (tag && tag.inert === still) {
        tag.inert = !still;
        tag.style.opacity = still ? "1" : "0";
      }
    }
  });

  const nudge = (i: number) => {
    motion[i].vz += i % 2 ? 1.2 : -1.2;
    motion[i].vx += 0.5;
  };
  const middle = -(BULB.cord + scale * 0.06);

  return (
    <group ref={root} position={CENTER} rotation-y={ACROSS}>
      <mesh geometry={wire} castShadow>
        <meshStandardMaterial color="#15120f" roughness={0.55} />
      </mesh>
      <pointLight ref={light} position={[0, -SAG - 0.03, 0]} color="#ffad5e" intensity={0} decay={2} />
      {ORDER.map((primitive, i) => {
        const firing = fired?.[primitive];
        return (
          <group key={primitive} position={hangs[i]}>
            <group
              ref={(group) => {
                swings.current[i] = group;
              }}
            >
              <mesh position-y={-BULB.cord / 2} castShadow>
                <cylinderGeometry args={[0.0007, 0.0007, BULB.cord, 6]} />
                <meshStandardMaterial color="#15120f" roughness={0.55} />
              </mesh>
              <group position-y={-BULB.cord} scale={scale}>
                <mesh position-y={-SOCKET.height / 2} castShadow>
                  <cylinderGeometry args={[SOCKET.radius, SOCKET.radius * 0.92, SOCKET.height, 20]} />
                  <meshStandardMaterial color="#15120f" roughness={0.45} />
                </mesh>
                {/* Screw-up, seated a few millimeters into the socket */}
                <primitive object={bulbs[i].model} rotation-x={Math.PI} position-y={-0.004 + SCREW_TOP} />
              </group>
              <sprite position-y={middle} scale={spacing * 1.25} raycast={() => null}>
                <spriteMaterial
                  ref={(material) => {
                    halos.current[i] = material;
                  }}
                  map={halo}
                  color="#ff8a2a"
                  opacity={0}
                  blending={THREE.AdditiveBlending}
                  depthWrite={false}
                />
              </sprite>
            </group>
            {/* A fatter target than the bulb, still clear of its neighbors */}
            <mesh
              position-y={middle}
              onPointerOver={(event: ThreeEvent<PointerEvent>) => {
                event.stopPropagation();
                document.body.style.cursor = "pointer";
                nudge(i);
                if (event.pointerType !== "touch") point("bulb", i, true);
              }}
              onPointerOut={() => {
                document.body.style.cursor = "";
                point("bulb", i, false);
              }}
              onClick={(event: ThreeEvent<MouseEvent>) => {
                event.stopPropagation();
                pickedAt.current = event.nativeEvent.timeStamp;
                pick(i);
              }}
            >
              <sphereGeometry args={[spacing * 0.45, 10, 8]} />
              <meshBasicMaterial colorWrite={false} depthWrite={false} />
            </mesh>
            <Html position-y={-length - 0.004} zIndexRange={[30, 0]}>
              <Tag
                ref={(element) => {
                  tags.current[i] = element;
                }}
                index={i}
                primitive={primitive}
                firing={firing}
                open={shown === i}
                everyone={everyone}
                scene={canvas}
                width={width}
                height={height}
                onRun={onRun}
                onFocus={(active) => setFocused((previous) => active ? i : previous === i ? null : previous)}
                onDismiss={dismiss}
                onEnter={() => point("tag", i, true)}
                onLeave={() => point("tag", i, false)}
              />
            </Html>
          </group>
        );
      })}
    </group>
  );
}
