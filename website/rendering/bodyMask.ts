// Body segmentation -> "dark undersuit" fill drawn under the transparent GL
// canvas while the suit is assembled (real pixel masking, not a CSS filter).
// The mask is thresholded low (more coverage), dilated 3x3 (limb edges), and
// drawn near-opaque so the real body does not show through the armour.

import type { ImageSegmenter } from "@mediapipe/tasks-vision";

const THRESHOLD = 0.38; // person confidence -> "body pixel"
const ALPHA = 242; // ~0.95 — body essentially blacked out

export class BodyMask {
  private ctx: CanvasRenderingContext2D;
  private off: HTMLCanvasElement;
  private offCtx: CanvasRenderingContext2D;
  private imageData: ImageData | null = null;
  private bin: Uint8Array = new Uint8Array(0);
  private bin2: Uint8Array = new Uint8Array(0);

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext("2d", { alpha: true })!;
    this.off = document.createElement("canvas");
    this.offCtx = this.off.getContext("2d", { alpha: true })!;
  }

  resize(w: number, h: number) {
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  clear() {
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  /**
   * Draw the dark undersuit where the segmenter reports person pixels.
   * @param conf    Float32Array (maskW*maskH), person confidence 0..1
   * @param maskW/maskH mask resolution
   * @param videoW/videoH source video resolution (for the cover mapping)
   */
  update(
    conf: Float32Array,
    maskW: number,
    maskH: number,
    videoW: number,
    videoH: number,
  ) {
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    if (!cw || !ch || maskW < 1 || maskH < 1) return;
    const n = maskW * maskH;
    const cnt = Math.min(n, conf.length);

    // 1) threshold
    if (this.bin.length !== n) {
      this.bin = new Uint8Array(n);
      this.bin2 = new Uint8Array(n);
    }
    const bin = this.bin;
    const bin2 = this.bin2;
    for (let i = 0; i < cnt; i++) bin[i] = conf[i] > THRESHOLD ? 1 : 0;
    for (let i = cnt; i < n; i++) bin[i] = 0;

    // 2) 3x3 dilation (grow over limb edges / hair / clothing seams)
    for (let y = 0; y < maskH; y++) {
      const row = y * maskW;
      for (let x = 0; x < maskW; x++) {
        let on = 0;
        for (let dy = -1; dy <= 1 && !on; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= maskH) continue;
          const r2 = yy * maskW;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= maskW) continue;
            if (bin[r2 + xx]) {
              on = 1;
              break;
            }
          }
        }
        bin2[row + x] = on;
      }
    }

    // 3) RGBA at mask resolution
    if (!this.imageData || this.off.width !== maskW || this.off.height !== maskH) {
      this.off.width = maskW;
      this.off.height = maskH;
      this.imageData = this.offCtx.createImageData(maskW, maskH);
    }
    const px = this.imageData.data;
    for (let i = 0; i < n; i++) {
      const j = i * 4;
      px[j] = 7;
      px[j + 1] = 8;
      px[j + 2] = 13;
      px[j + 3] = bin2[i] ? ALPHA : 0;
    }
    this.offCtx.putImageData(this.imageData, 0, 0);

    // 4) cover placement of the video frame inside the canvas
    const scale = Math.max(cw / videoW, ch / videoH);
    const dw = videoW * scale;
    const dh = videoH * scale;
    const dx = (cw - dw) / 2;
    const dy = (ch - dh) / 2;

    this.ctx.clearRect(0, 0, cw, ch);
    this.ctx.drawImage(this.off, dx, dy, dw, dh);
  }
}
