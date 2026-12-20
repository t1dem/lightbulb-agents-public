import * as THREE from "three";

// Standing below the fixture, looking up at the ceiling
export const LOOK_AT = new THREE.Vector3(-0.012, -0.08, 0);
export const VIEW = new THREE.Vector3(0.052, -0.25, 0.38);
export const FOV = 38;

/** Where the camera stands before the cursor leans it. Tall screens stand further back. */
export function cameraHome(width: number, height: number, out = new THREE.Vector3()) {
  const back = width < height ? 1.75 : 1.15;
  return out.copy(VIEW).multiplyScalar(back).add(LOOK_AT);
}
