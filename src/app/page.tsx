import { Lightbulb } from "@/components/Lightbulb";

// Otherwise the scene's code has to arrive before the browser hears about its files.
// Low priority: the page and its button come first.
const SCENE_FILES = [
  ["fetch", "/hdri/brown_photostudio_02_1k.hdr"],
  ["fetch", "/models/lightbulb_01.glb"],
  ["fetch", "/models/pull_chain_light_socket.glb"],
  ["image", "/textures/wall_Diffuse.jpg"],
  ["image", "/textures/wall_nor_gl.jpg"],
  ["image", "/textures/wall_Rough.jpg"],
] as const;

export default function Page() {
  return (
    <>
      {SCENE_FILES.map(([as, href]) => (
        <link key={href} rel="preload" as={as} href={href} crossOrigin="anonymous" fetchPriority="low" />
      ))}
      <Lightbulb />
    </>
  );
}
