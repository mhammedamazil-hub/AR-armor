// MediaPipe Tasks-Vision loaders: pose, hands, body segmentation.
// WASM runtime comes from jsdelivr (version-pinned); models come from
// Google's MediaPipe model bucket. Both are fetched by the *browser*.

import {
  FilesetResolver,
  PoseLandmarker,
  HandLandmarker,
  ImageSegmenter,
  type PoseLandmarkerResult,
  type HandLandmarkerResult,
  type WasmFileset,
} from "@mediapipe/tasks-vision";

const WASM_CDN = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm";

const MODEL_URLS = {
  pose: [
    "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task",
    "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",
  ],
  hand: [
    "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
  ],
  seg: [
    "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/1/selfie_segmenter.tflite",
    "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite",
  ],
};

let visionFileset: WasmFileset | null = null;

export async function getVisionFileset(): Promise<WasmFileset> {
  if (!visionFileset) {
    visionFileset = await FilesetResolver.forVisionTasks(WASM_CDN);
  }
  return visionFileset;
}

async function firstWorking<T>(
  urls: string[],
  factory: (url: string) => Promise<T>,
): Promise<T> {
  let lastErr: unknown = null;
  for (const url of urls) {
    try {
      return await factory(url);
    } catch (e) {
      lastErr = e;
      console.warn("[mediapipe] model failed, trying fallback:", url, e);
    }
  }
  throw lastErr ?? new Error("all model urls failed");
}

export interface Trackers {
  pose: PoseLandmarker;
  hands: HandLandmarker;
}

export async function createTrackers(
  onProgress?: (line: string) => void,
): Promise<Trackers> {
  onProgress?.("loading vision runtime…");
  const vision = await getVisionFileset();

  onProgress?.("loading pose model…");
  const pose = await firstWorking(MODEL_URLS.pose, (url) =>
    PoseLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: url, delegate: "GPU" },
      runningMode: "VIDEO",
      numPoses: 1,
      minPoseDetectionConfidence: 0.5,
      minPosePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    }).catch(async (e) => {
      // GPU delegate can fail on some devices — retry on CPU
      console.warn("[mediapipe] pose GPU delegate failed, retrying CPU", e);
      return PoseLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: url, delegate: "CPU" },
        runningMode: "VIDEO",
        numPoses: 1,
        minPoseDetectionConfidence: 0.5,
        minPosePresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      });
    }),
  );

  onProgress?.("loading hand model…");
  const hands = await firstWorking(MODEL_URLS.hand, (url) =>
    HandLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: url, delegate: "GPU" },
      runningMode: "VIDEO",
      numHands: 2,
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.4,
      minTrackingConfidence: 0.4,
    }).catch(async (e) => {
      console.warn("[mediapipe] hand GPU delegate failed, retrying CPU", e);
      return HandLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: url, delegate: "CPU" },
        runningMode: "VIDEO",
        numHands: 2,
        minHandDetectionConfidence: 0.5,
        minHandPresenceConfidence: 0.4,
        minTrackingConfidence: 0.4,
      });
    }),
  );

  onProgress?.("trackers ready");
  return { pose, hands };
}

export async function createSegmenter(
  onProgress?: (line: string) => void,
): Promise<ImageSegmenter> {
  const vision = await getVisionFileset();
  onProgress?.("loading body segmenter…");
  return firstWorking(MODEL_URLS.seg, (url) =>
    ImageSegmenter.createFromOptions(vision, {
      baseOptions: { modelAssetPath: url, delegate: "GPU" },
      runningMode: "VIDEO",
      outputCategoryMask: false,
      outputConfidenceMasks: true,
    }).catch(async (e) => {
      console.warn("[mediapipe] segmenter GPU failed, retrying CPU", e);
      return ImageSegmenter.createFromOptions(vision, {
        baseOptions: { modelAssetPath: url, delegate: "CPU" },
        runningMode: "VIDEO",
        outputCategoryMask: false,
        outputConfidenceMasks: true,
      });
    }),
  );
}

export type { PoseLandmarkerResult, HandLandmarkerResult };
