import * as THREE from "three";

export const BULB_URL = "/models/lightbulb_01.glb";

/** The scan's dark glass texture tints everything behind it black. Use plain clear glass. */
export function clearGlass(material: THREE.MeshPhysicalMaterial) {
  material.map = null;
  material.metalnessMap = null;
  material.roughnessMap = null;
  material.color.set("#ffffff");
  material.metalness = 0;
  material.roughness = 0.04;
  material.thickness = 0.002;
  material.transparent = false;
  material.opacity = 1;
  material.envMapIntensity = 2;
  material.emissive.set("#ffb067");
  material.emissiveIntensity = 0;
  material.needsUpdate = true;
}

const SMOKE = new THREE.Color("#a3b0c0");
const CLEAR = new THREE.Color("#ffffff");
const EMBER = new THREE.Color("#ff5a14");
const HOT = new THREE.Color("#ffd9a8");

/** A dead small bulb is smoked glass that swallows the room; a lit one is clear, with a sharp amber thread. */
export function smokeGlass(material: THREE.MeshPhysicalMaterial, glow: number) {
  material.color.lerpColors(SMOKE, CLEAR, glow);
  material.roughness = THREE.MathUtils.lerp(0.22, 0.04, glow);
  material.envMapIntensity = THREE.MathUtils.lerp(0.9, 1.6, glow);
}

/** Dull red when it starts to warm, straw yellow when it's hot. */
export function heatFilament(material: THREE.MeshStandardMaterial, heat: number) {
  material.emissive.lerpColors(EMBER, HOT, THREE.MathUtils.clamp(heat, 0, 1));
}

/** The glass and the filament of a bulb model, the two parts that glow. */
export function bulbParts(scene: THREE.Object3D) {
  let filament: THREE.MeshStandardMaterial | undefined;
  let glass: THREE.MeshPhysicalMaterial | undefined;
  scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const material = object.material;
    if (material instanceof THREE.MeshPhysicalMaterial && material.name === "lightbulb_01_glass") glass = material;
    else if (material instanceof THREE.MeshStandardMaterial && material.name === "lightbulb_01_base") filament = material;
  });
  return { filament, glass };
}
