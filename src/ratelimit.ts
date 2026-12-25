/** Had kadar dalam memori; mencukupi untuk satu instance gateway. */
export class RateLimit {
  private hits = new Map<string, { n: number; reset: number }>();
  constructor(private max: number, private windowMs: number) {
    setInterval(() => { const now = Date.now(); for (const [k, v] of this.hits) if (v.reset < now) this.hits.delete(k); }, windowMs).unref();
  }
  /** Pulangkan false bila had dicapai. */
  take(key: string): boolean {
    const now = Date.now();
    let h = this.hits.get(key);
    if (!h || h.reset < now) this.hits.set(key, (h = { n: 0, reset: now + this.windowMs }));
    return ++h.n <= this.max;
  }
  clear(key: string) { this.hits.delete(key); }
}
