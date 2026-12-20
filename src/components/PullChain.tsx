"use client";

import { useGLTF } from "@react-three/drei";
import { type ThreeEvent, useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { play } from "./sound";

export const SOCKET_URL = "/models/pull_chain_light_socket.glb";

// The bead chain as modeled, in the socket's own space (meters). It leaves the socket on a
// diagonal, bends at CORNER and hangs straight down: 30 beads, then the bell.
const PITCH = 0.00412;
const BEAD = 0.0017;
const CORNER = new THREE.Vector3(-0.0265, -0.035, 0);
const HANGING = 30;
// Up the diagonal, back into the socket
const STUB = new THREE.Vector3(0.0108, 0.0155, 0).normalize();
// Beads kept on the diagonal behind the corner, enough to feed a full pull out of the hole
const STUB_BEADS = 6;
const BELL_DROP = PITCH / 2;
const BELL_MASS = 4;

// The switch inside lets about 8 mm of chain out and clicks near the end of that travel
const TRAVEL = { max: 0.008, click: 0.0055, rearm: 0.002 };

// Porcelain and brass, radius by height, measured from the model
const SOCKET: [y: number, r: number][] = [
  [0, 0.0551],
  [-0.01, 0.0551],
  [-0.012, 0.0544],
  [-0.014, 0.0527],
  [-0.016, 0.0457],
  [-0.018, 0.038],
  [-0.02, 0.031],
  [-0.022, 0.0257],
  [-0.024, 0.0223],
  [-0.03, 0.0212],
  [-0.0506, 0.0212],
];
// The bulb, radius by height in its own space. It hangs upside down, so this runs downward.
const GLASS: [y: number, r: number][] = [
  [-0.017, 0.0133],
  [0.005, 0.0136],
  [0.015, 0.018],
  [0.025, 0.0225],
  [0.035, 0.0275],
  [0.045, 0.0298],
  [0.055, 0.0295],
  [0.065, 0.0268],
  [0.075, 0.0215],
  [0.083, 0.0129],
  [0.0845, 0],
];
const BULB_GONE = -0.5;

const GRAVITY = 9.81;
const STEP = 1 / 240;
const ITERATIONS = 6;
// Slow enough to swing for a few seconds, like brass in still air
const AIR = 0.7;
// The switch spring pulling the chain back in
const RETURN = { stiffness: 1800, damping: 55 };

const DOWN = new THREE.Vector3(0, -1, 0);

// While the chain is in your hand the camera holds still, or it would slide under the cursor
export const grip = { held: false };

function lookup(table: [number, number][], y: number, descending: boolean) {
  for (let i = 0; i < table.length - 1; i++) {
    const [y0, r0] = table[i];
    const [y1, r1] = table[i + 1];
    if (descending ? y <= y0 && y >= y1 : y >= y0 && y <= y1) return r0 + ((y - y0) / (y1 - y0)) * (r1 - r0);
  }
  return 0;
}

/** How far out the fixture reaches at a height: the socket, and the bulb if one is up there. */
function fixtureRadius(y: number, bulbY: number) {
  const socket = lookup(SOCKET, y, true);
  // The bulb is flipped: its own height grows downward from where it hangs
  const glass = bulbY > BULB_GONE ? lookup(GLASS, bulbY - y, false) : 0;
  return Math.max(socket, glass);
}

// The fixture's outline as (radius, height) points every millimeter, rebuilt each frame
const OUTLINE_STEP = 0.001;
const outline = new Float32Array(2 * 220);

function buildOutline(bulbY: number) {
  const bottom = Math.min(SOCKET.at(-1)![0], bulbY > BULB_GONE ? bulbY - GLASS.at(-1)![0] : 0);
  let n = 0;
  for (let y = 0; y > bottom && n < outline.length / 2 - 1; y -= OUTLINE_STEP) {
    outline[2 * n] = fixtureRadius(y, bulbY);
    outline[2 * n + 1] = y;
    n++;
  }
  // Close it on the axis, so the bottom is solid too
  outline[2 * n] = 0;
  outline[2 * n + 1] = bottom;
  return n + 1;
}

/** Pushes a bead out of the fixture, onto its surface, the way it would rest on glass. */
function collide(p: Float32Array, i: number, points: number) {
  const x = p[3 * i];
  const y = p[3 * i + 1];
  const z = p[3 * i + 2];
  // The ceiling
  if (y > -BEAD) p[3 * i + 1] = -BEAD;
  const r = Math.hypot(x, z);
  if (r > SOCKET[0][1] + BEAD) return;

  const bottom = outline[2 * (points - 1) + 1];
  const window = 0.012;
  const first = Math.max(0, Math.floor(-(y + window) / OUTLINE_STEP) - 1);
  const last = Math.min(points - 2, Math.ceil((window - y) / OUTLINE_STEP));
  let best = Infinity;
  let cr = 0;
  let cy = 0;
  const check = (k: number) => {
    const r0 = outline[2 * k];
    const y0 = outline[2 * k + 1];
    const dr = outline[2 * k + 2] - r0;
    const dy = outline[2 * k + 3] - y0;
    const t = THREE.MathUtils.clamp(((r - r0) * dr + (y - y0) * dy) / (dr * dr + dy * dy || 1), 0, 1);
    const qr = r0 + t * dr;
    const qy = y0 + t * dy;
    const d = (r - qr) ** 2 + (y - qy) ** 2;
    if (d < best) {
      best = d;
      cr = qr;
      cy = qy;
    }
  };
  for (let k = first; k <= last; k++) check(k);
  check(points - 2);

  const k = Math.floor(-y / OUTLINE_STEP);
  const inside = y <= 0 && y >= bottom && k < points - 1 && r < outline[2 * k];
  const d = Math.sqrt(best);
  if (!inside && d >= BEAD) return;

  // From the surface, outward
  let nr = inside ? cr - r : r - cr;
  let ny = inside ? cy - y : y - cy;
  const length = Math.hypot(nr, ny);
  if (length < 1e-7) {
    nr = 1;
    ny = 0;
  } else {
    nr /= length;
    ny /= length;
  }
  const newR = cr + nr * BEAD;
  p[3 * i + 1] = cy + ny * BEAD;
  if (r > 1e-6) {
    p[3 * i] = (x / r) * newR;
    p[3 * i + 2] = (z / r) * newR;
  } else {
    p[3 * i] = -newR;
  }
}

/**
 * A bead chain as a string of particles (Verlet with distance constraints). The beads still
 * inside the socket ride along the diagonal; the rest hang, swing and drape over the bulb.
 */
class ChainSim {
  readonly count = STUB_BEADS + HANGING + 1;
  readonly bell = this.count - 1;
  pos = new Float32Array(3 * this.count);
  prev = new Float32Array(3 * this.count);
  weight = new Float32Array(this.count);
  // Where each bead sits along the chain with no pull, from the corner down (negative inside)
  arc = new Float32Array(this.count);
  rest = new Float32Array(this.count - 1);
  // Where the chain leaves the porcelain, as a distance along the chain from the corner
  hole: number;
  travel = 0;
  travelSpeed = 0;
  held = -1;
  target = new THREE.Vector3();
  // How far below the hole you took hold, and how much chain your hand is asking for
  grabDrop = 0;
  wanted = 0;
  armed = true;

  // The socket's frame, in the world
  corner = new THREE.Vector3();
  stub = new THREE.Vector3();
  holePoint = new THREE.Vector3();

  constructor() {
    for (let i = 0; i < this.count; i++) {
      this.arc[i] = i === this.bell ? (HANGING - 1) * PITCH + BELL_DROP : (i - STUB_BEADS) * PITCH;
      this.weight[i] = i === this.bell ? 1 / BELL_MASS : 1;
    }
    for (let i = 0; i < this.count - 1; i++) this.rest[i] = this.arc[i + 1] - this.arc[i];

    // March up the diagonal until it enters the porcelain
    let hole = 0;
    const point = new THREE.Vector3();
    for (let s = 0; s > -0.03; s -= 0.0001) {
      point.copy(CORNER).addScaledVector(STUB, -s);
      if (Math.hypot(point.x, point.z) < lookup(SOCKET, point.y, true)) break;
      hole = s;
    }
    this.hole = hole;
  }

  /** Where a bead at this distance along the chain would sit inside the socket. */
  private onStub(arc: number, out: Float32Array, i: number) {
    out[3 * i] = this.corner.x - this.stub.x * arc;
    out[3 * i + 1] = this.corner.y - this.stub.y * arc;
    out[3 * i + 2] = this.corner.z - this.stub.z * arc;
  }

  inside(i: number) {
    return this.arc[i] + this.travel < this.hole;
  }

  /** Puts the chain where the model has it. */
  reset(frame: THREE.Matrix4) {
    this.place(frame);
    const point = new THREE.Vector3();
    for (let i = 0; i < this.count; i++) {
      const arc = this.arc[i];
      if (arc < 0) point.copy(CORNER).addScaledVector(STUB, -arc);
      else point.set(CORNER.x, CORNER.y - arc, CORNER.z);
      point.applyMatrix4(frame);
      point.toArray(this.pos, 3 * i);
      point.toArray(this.prev, 3 * i);
    }
  }

  /** The socket moves when the house turns; the chain is dragged along by its top. */
  place(frame: THREE.Matrix4) {
    this.corner.copy(CORNER).applyMatrix4(frame);
    this.stub.copy(STUB).transformDirection(frame);
    this.holePoint.copy(this.corner).addScaledVector(this.stub, -this.hole);
  }

  /** Takes hold of a bead. Pulling lower than this is a tug; anywhere else it swings. */
  grab(i: number) {
    this.held = i;
    this.target.fromArray(this.pos, 3 * i);
    this.grabDrop = this.holePoint.y - this.target.y;
    this.wanted = 0;
  }

  /**
   * Where the hand wants the bead. Only a pull downward draws chain out of the socket, so a
   * sideways drag swings the chain on its arc instead of clicking the switch.
   */
  aim(world: THREE.Vector3) {
    const drop = this.holePoint.y - world.y;
    this.wanted = THREE.MathUtils.clamp(drop - this.grabDrop, 0, TRAVEL.max);
    const reach = this.arc[this.held] - this.hole + this.wanted;
    const offset = world.clone().sub(this.holePoint);
    const distance = offset.length();
    if (distance > reach) offset.multiplyScalar(reach / distance);
    this.target.copy(this.holePoint).add(offset);
  }

  step(h: number, bulbY: number, onClick: () => void) {
    const { pos, prev, weight, count } = this;

    // The switch: your hand sets the travel, its spring takes it back
    if (this.held >= 0) {
      const before = this.travel;
      this.travel += (this.wanted - this.travel) * (1 - Math.exp(-50 * h));
      this.travelSpeed = (this.travel - before) / h;
    } else {
      this.travelSpeed += (-RETURN.stiffness * this.travel - RETURN.damping * this.travelSpeed) * h;
      this.travel += this.travelSpeed * h;
      if (this.travel < 0) {
        this.travel = 0;
        this.travelSpeed = 0;
      }
    }

    if (this.armed && this.travel > TRAVEL.click) {
      this.armed = false;
      onClick();
    } else if (!this.armed && this.travel < TRAVEL.rearm) {
      this.armed = true;
      // The softer tick of the switch springing back
      play("pull-chain", { volume: 0.25, rate: 1.2 });
    }

    // Move: gravity and a little air
    const keep = Math.exp(-AIR * h);
    for (let i = 0; i < count; i++) {
      if (this.inside(i)) {
        this.onStub(this.arc[i] + this.travel, pos, i);
        this.onStub(this.arc[i] + this.travel, prev, i);
        continue;
      }
      if (i === this.held) {
        const follow = 1 - Math.exp(-60 * h);
        for (let a = 0; a < 3; a++) {
          prev[3 * i + a] = pos[3 * i + a];
          pos[3 * i + a] += (this.target.getComponent(a) - pos[3 * i + a]) * follow;
        }
        continue;
      }
      for (let a = 0; a < 3; a++) {
        const now = pos[3 * i + a];
        const velocity = (now - prev[3 * i + a]) * keep;
        prev[3 * i + a] = now;
        pos[3 * i + a] = now + velocity - (a === 1 ? GRAVITY * h * h : 0);
      }
    }

    const points = buildOutline(bulbY);
    const touching = 2 * BEAD * 0.95;
    for (let iteration = 0; iteration < ITERATIONS; iteration++) {
      for (let i = 0; i < count - 1; i++) {
        const j = i + 1;
        const wi = this.inside(i) || i === this.held ? 0 : weight[i];
        const wj = this.inside(j) || j === this.held ? 0 : weight[j];
        if (wi + wj === 0) continue;
        // Bead chain: the links pull taut but never stretch; the beads stop each other
        const rest = this.rest[i];
        this.keepApart(i, j, wi, wj, Math.min(rest, touching), rest);
        // And it only bends so far at each link
        if (j + 1 < count) {
          const wk = this.inside(j + 1) || j + 1 === this.held ? 0 : weight[j + 1];
          if (wi + wk > 0) this.keepApart(i, j + 1, wi, wk, rest * 1.1, Infinity);
        }
      }
      for (let i = 0; i < count; i++) {
        // The first few millimeters past the hole are still threading through it
        if (this.inside(i) || this.arc[i] + this.travel < this.hole + 2 * BEAD) continue;
        collide(pos, i, points);
      }
    }
  }

  private keepApart(i: number, j: number, wi: number, wj: number, min: number, max: number) {
    const { pos } = this;
    const dx = pos[3 * j] - pos[3 * i];
    const dy = pos[3 * j + 1] - pos[3 * i + 1];
    const dz = pos[3 * j + 2] - pos[3 * i + 2];
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-9;
    const goal = d > max ? max : d < min ? min : d;
    if (goal === d) return;
    const push = (d - goal) / d / (wi + wj);
    pos[3 * i] += dx * push * wi;
    pos[3 * i + 1] += dy * push * wi;
    pos[3 * i + 2] += dz * push * wi;
    pos[3 * j] -= dx * push * wj;
    pos[3 * j + 1] -= dy * push * wj;
    pos[3 * j + 2] -= dz * push * wj;
  }
}

/** One bead with half a link on each side, and the bell, cut out of the modeled chain. */
function cutChain(source: THREE.BufferGeometry) {
  const position = source.getAttribute("position");
  const index = source.index;
  const vertexAt = (i: number) => (index ? index.getX(i) : i);
  const triangles = index ? index.count : position.count;

  const cut = (keep: (x: number, y: number) => boolean, origin: THREE.Vector3) => {
    const picked: number[] = [];
    for (let i = 0; i < triangles; i += 3) {
      const [a, b, c] = [vertexAt(i), vertexAt(i + 1), vertexAt(i + 2)];
      const x = (position.getX(a) + position.getX(b) + position.getX(c)) / 3;
      const y = (position.getY(a) + position.getY(b) + position.getY(c)) / 3;
      if (keep(x, y)) picked.push(a, b, c);
    }
    const part = source.clone();
    part.setIndex(picked);
    const flat = part.toNonIndexed();
    flat.translate(-origin.x, -origin.y, -origin.z);
    return flat;
  };

  const middle = CORNER.y - 15 * PITCH;
  const bead = cut(
    (x, y) => Math.abs(x - CORNER.x) < 0.004 && y <= middle + PITCH / 2 && y > middle - PITCH / 2,
    new THREE.Vector3(CORNER.x, middle, CORNER.z),
  );
  const bellTop = CORNER.y - (HANGING - 1) * PITCH - BELL_DROP;
  const bell = cut((_, y) => y < bellTop, new THREE.Vector3(CORNER.x, bellTop, CORNER.z));
  return { bead, bell };
}

export function PullChain({ onPull, bulbY }: { onPull: () => void; bulbY: { current: number } }) {
  const { scene } = useGLTF(SOCKET_URL);
  const rig = useMemo(() => {
    const chain = scene.getObjectByName("pull_chain_light_socket_chain");
    if (!(chain instanceof THREE.Mesh)) return undefined;
    // Drawn bead by bead below, so it can swing
    chain.visible = false;
    return { chain, material: chain.material as THREE.Material, ...cutChain(chain.geometry) };
  }, [scene]);

  const sim = useMemo(() => new ChainSim(), []);
  const beads = useRef<THREE.InstancedMesh>(null);
  const hits = useRef<THREE.InstancedMesh>(null);
  const bell = useRef<THREE.Mesh>(null);
  const started = useRef(false);
  const leftover = useRef(0);
  const plane = useMemo(() => new THREE.Plane(), []);
  const hit = useMemo(() => new THREE.Vector3(), []);
  const pullRef = useRef(onPull);
  useEffect(() => {
    pullRef.current = onPull;
  }, [onPull]);
  const scratch = useMemo(
    () => ({
      matrix: new THREE.Matrix4(),
      at: new THREE.Vector3(),
      along: new THREE.Vector3(),
      other: new THREE.Vector3(),
      turn: new THREE.Quaternion(),
      size: new THREE.Vector3(1, 1, 1),
      away: new THREE.Vector3(0, 10, 0),
    }),
    [],
  );

  useFrame((_, delta) => {
    if (!rig) return;
    rig.chain.updateWorldMatrix(true, false);
    const frame = rig.chain.matrixWorld;
    if (!started.current) {
      sim.reset(frame);
      started.current = true;
    }
    sim.place(frame);

    leftover.current = Math.min(leftover.current + delta, 1 / 20);
    while (leftover.current >= STEP) {
      sim.step(STEP, bulbY.current, () => {
        play("pull-chain");
        pullRef.current();
      });
      leftover.current -= STEP;
    }

    const { matrix, at, along, other, turn, size, away } = scratch;
    const { pos, count } = sim;
    const point = (i: number, out: THREE.Vector3) => out.fromArray(pos, 3 * Math.min(Math.max(i, 0), count - 1));
    for (let i = 0; i < count - 1; i++) {
      point(i, at);
      // Each bead lines up with its neighbors, so the half links meet
      point(i + 1, along).sub(point(i - 1, other));
      if (along.lengthSq() < 1e-12) along.copy(DOWN);
      turn.setFromUnitVectors(DOWN, along.normalize());
      matrix.compose(at, turn, size);
      beads.current?.setMatrixAt(i, matrix);
      // Only beads out in the room can be grabbed
      if (sim.inside(i)) matrix.compose(away, turn, size);
      hits.current?.setMatrixAt(i, matrix);
    }
    point(sim.bell, at);
    along.copy(at).sub(point(sim.bell - 1, other));
    if (along.lengthSq() < 1e-12) along.copy(DOWN);
    turn.setFromUnitVectors(DOWN, along.normalize());
    hits.current?.setMatrixAt(sim.bell, matrix.compose(at, turn, other.setScalar(1.4)));
    bell.current?.position.copy(at);
    bell.current?.quaternion.copy(turn);
    if (beads.current) beads.current.instanceMatrix.needsUpdate = true;
    if (hits.current) {
      hits.current.instanceMatrix.needsUpdate = true;
      // Raycasts test the bounds first; let them be measured again around the moved beads
      hits.current.boundingSphere = null;
    }
  });

  useEffect(
    () => () => {
      document.body.style.cursor = "";
      grip.held = false;
    },
    [],
  );

  if (!rig) return null;

  const release = (event: ThreeEvent<PointerEvent>) => {
    if (sim.held < 0) return;
    sim.held = -1;
    grip.held = false;
    (event.target as Element).releasePointerCapture(event.pointerId);
    document.body.style.cursor = "grab";
  };

  return (
    <>
      <instancedMesh ref={beads} args={[rig.bead, rig.material, sim.count - 1]} frustumCulled={false} />
      <mesh ref={bell} geometry={rig.bell} material={rig.material} frustumCulled={false} />
      {/* The beads are a few pixels wide; give the pointer something fatter to hold */}
      <instancedMesh
        ref={hits}
        args={[undefined, undefined, sim.count]}
        frustumCulled={false}
        onPointerOver={(event) => {
          event.stopPropagation();
          if (sim.held < 0) document.body.style.cursor = "grab";
        }}
        onPointerOut={() => {
          if (sim.held < 0) document.body.style.cursor = "";
        }}
        onPointerDown={(event) => {
          const i = event.instanceId;
          if (i === undefined || sim.inside(i)) return;
          event.stopPropagation();
          (event.target as Element).setPointerCapture(event.pointerId);
          // Hold that bead where you touched it, on a plane facing the camera
          sim.grab(i);
          plane.setFromNormalAndCoplanarPoint(event.camera.getWorldDirection(hit), sim.target);
          grip.held = true;
          document.body.style.cursor = "grabbing";
        }}
        onPointerMove={(event) => {
          if (sim.held >= 0 && event.ray.intersectPlane(plane, hit)) sim.aim(hit);
        }}
        onPointerUp={release}
        onPointerCancel={release}
      >
        <sphereGeometry args={[0.0065, 8, 6]} />
        <meshBasicMaterial colorWrite={false} depthWrite={false} />
      </instancedMesh>
    </>
  );
}
