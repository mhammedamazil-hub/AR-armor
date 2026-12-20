// Babylon.js scene: transparent canvas over the live camera feed.
// Camera sits at the origin looking down +Z with a vertical FOV that matches
// the unprojection used by tracking/skeleton.ts (exact screen overlay).

import {
  Engine,
  Scene,
  FreeCamera,
  Vector3,
  HemisphericLight,
  DirectionalLight,
  PointLight,
  Color3,
  Color4,
  GlowLayer,
  CubeTexture,
} from "@babylonjs/core";
import "@babylonjs/loaders/glTF/2.0";

export interface ARScene {
  engine: Engine;
  scene: Scene;
  camera: FreeCamera;
  glow: GlowLayer;
  keyLight: DirectionalLight;
  rimLight: PointLight;
  hemi: HemisphericLight;
  /** recreate on resize */
  resize: () => void;
  dispose: () => void;
}

export const FOV_V = 0.92; // radians vertical — approx phone/tablet camera

export function createARScene(canvas: HTMLCanvasElement): ARScene {
  const engine = new Engine(canvas, true, {
    alpha: true,
    antialias: true,
    premultipliedAlpha: false,
    stencil: true,
    powerPreference: "high-performance",
  });

  const scene = new Scene(engine);
  scene.clearColor = new Color4(0, 0, 0, 0);
  scene.imageProcessingConfiguration.toneMappingEnabled = false;
  scene.imageProcessingConfiguration.contrast = 1.15;
  scene.imageProcessingConfiguration.exposure = 1.0;

  const camera = new FreeCamera("cam", new Vector3(0, 0, 0), scene);
  camera.setTarget(new Vector3(0, 0, 1));
  camera.fov = FOV_V;
  camera.minZ = 0.05;
  camera.maxZ = 60;
  camera.inputs.clear(); // no user input — pose drives everything

  // lighting: cool key from above-front, warm-ish rim, soft ambient
  const hemi = new HemisphericLight("hemi", new Vector3(0, 1, 0), scene);
  hemi.intensity = 0.55;
  hemi.diffuse = new Color3(0.75, 0.85, 1.0);
  hemi.groundColor = new Color3(0.25, 0.2, 0.18);

  const key = new DirectionalLight("key", new Vector3(-0.35, -0.8, -0.45), scene);
  key.position = new Vector3(2, 5, -3);
  key.intensity = 1.9;
  key.diffuse = new Color3(1.0, 0.97, 0.92);

  const rim = new PointLight("rim", new Vector3(-2.5, 3.5, 4.5), scene);
  rim.intensity = 0.9;
  rim.diffuse = new Color3(0.55, 0.8, 1.0);
  rim.range = 30;

  const glow = new GlowLayer("glow", scene, {
    mainTextureSamples: 2,
    blurKernelSize: 32,
  });
  intensity(glow, 0.9);

  // Optional IBL from the official Babylon CDN — failure is non-fatal.
  try {
    const env = CubeTexture.CreateFromPrefilteredData(
      "https://assets.babylonjs.com/environments/environmentSpecular.env",
      scene,
    );
    env.gammaSpace = false;
    scene.environmentTexture = env;
    scene.environmentIntensity = 0.9;
  } catch {
    /* lights alone still give a decent metallic read */
  }

  const resize = () => {
    engine.resize();
  };

  const dispose = () => {
    scene.dispose();
    engine.dispose();
  };

  return { engine, scene, camera, glow, keyLight: key, rimLight: rim, hemi, resize, dispose };
}

function intensity(g: GlowLayer, v: number) {
  g.intensity = v;
}
