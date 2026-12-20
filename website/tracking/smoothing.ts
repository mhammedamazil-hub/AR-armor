// One-Euro filter (Casiez et al. 2012) — low jitter at rest, low lag in motion.
// Used per scalar channel of every 3D joint.

export class OneEuro {
  private xPrev: number | null = null;
  private dxPrev = 0;
  private tPrev = 0;

  constructor(
    public minCutoff = 1.2,
    public beta = 0.04,
    public dCutoff = 1.0,
  ) {}

  private alpha(cutoff: number, dt: number): number {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }

  filter(x: number, t: number): number {
    if (this.xPrev === null || t <= this.tPrev) {
      this.xPrev = x;
      this.tPrev = t;
      this.dxPrev = 0;
      return x;
    }
    const dt = Math.max(t - this.tPrev, 1e-4);
    const dx = (x - this.xPrev) / dt;
    const ad = this.alpha(this.dCutoff, dt);
    const dxHat = ad * dx + (1 - ad) * this.dxPrev;
    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
    const a = this.alpha(cutoff, dt);
    const xHat = a * x + (1 - a) * this.xPrev;
    this.xPrev = xHat;
    this.dxPrev = dxHat;
    this.tPrev = t;
    return xHat;
  }

  reset() {
    this.xPrev = null;
    this.dxPrev = 0;
    this.tPrev = 0;
  }
}

/** Filter a 3-component vector with three independent One-Euro channels. */
export class OneEuro3 {
  private fx = new OneEuro();
  private fy = new OneEuro();
  private fz = new OneEuro();

  filter(v: [number, number, number], t: number): [number, number, number] {
    return [this.fx.filter(v[0], t), this.fy.filter(v[1], t), this.fz.filter(v[2], t)];
  }

  reset() {
    this.fx.reset();
    this.fy.reset();
    this.fz.reset();
  }
}

/** EMA helper for scalars (gesture scores, charge levels...). */
export class Ema {
  private v: number | null = null;
  constructor(private alpha = 0.35) {}
  step(x: number): number {
    this.v = this.v === null ? x : this.alpha * x + (1 - this.alpha) * this.v;
    return this.v;
  }
  get value(): number {
    return this.v ?? 0;
  }
  reset() {
    this.v = null;
  }
}
