// Body segmentation -> "dark undersuit" fill drawn under the transparent GL
// canvas while the suit is assembled (real pixel masking, not a CSS filter).

import type { ImageSegmenter } from "@mediapipe/tasks-vision";

export class BodyMask {
  private ctx: CanvasRenderingContext2D;
  private off: HTMLCanvasElement;
  private offCtx: CanvasRenderingContext2D;
  private imageData: ImageData | null = null;
  private lastKey = "";

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext("2d", { alpha: true })!;
    this.off = document.createElement("canvas");
    this.offCtx = this.off.getContext("2d", { alpha: true })!;
  }

  resize(w: number, h: number) {
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.lastKey = "";
    }
  }

  clear() {
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  /**
   * Draw the dark undersuit where the segmenter reports person-skin.
   * @param conf  Float32Array (maskW*maskH), person confidence 0..1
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

    // build RGBA buffer at mask resolution
    if (!this.imageData || this.off.width !== maskW || this.off.height !== maskH) {
      this.off.width = maskW;
      this.off.height = maskH;
      this.imageData = this.offCtx.createImageData(maskW, maskH);
    }
    const px = this.imageData.data;
    const n = maskW * maskH;
    const cnt = Math.min(n, conf.length);
    for (let i = 0; i < cnt; i++) {
      const on = conf[i] > 0.5;
      const j = i * 4;
      px[j] = 8;
      px[j + 1] = 9;
      px[j + 2] = 14;
      px[j + 3] = on ? 216 : 0; // 0.85 alpha undersuit
    }
    this.offCtx.putImageData(this.imageData, 0, 0);

    // cover placement of the video frame inside the canvas
    const scale = Math.max(cw / videoW, ch / videoH);
    const dw = videoW * scale;
    const dh = videoH * scale;
    const dx = (cw - dw) / 2;
    const dy = (ch - dh) / 2;

    this.ctx.clearRect(0, 0, cw, ch);
    this.ctx.drawImage(this.off, dx, dy, dw, dh);
    this.lastKey = `${maskW}x${maskH}`;
  }
}
