/** Amounts by key, added to. */
export class Tally {
  private readonly sums = new Map<string, number>();
  add(key: string, n: number) {
    this.sums.set(key, (this.sums.get(key) ?? 0) + n);
  }
  of(key: string) {
    return this.sums.get(key) ?? 0;
  }
}
