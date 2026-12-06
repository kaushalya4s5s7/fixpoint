import { wadToApr } from "@fixpoint/shared";
import type { KeeperChain } from "../../src/keeper";

/** In-memory FundingSwap rate/settle semantics (W1 FundingSwap.sol): posts strictly increase, settle walks posted periods in order. */
export class FakeChain implements KeeperChain {
  rates = new Map<number, bigint>();
  settledLog: number[] = [];
  private settledV = 0;
  private anySettled = false;

  post(period: number, aprWad: bigint): void {
    if (this.rates.size && period <= this.lastPeriodSync()) throw new Error(`execution reverted with custom error 'WrongPeriod(${this.lastPeriodSync() + 1}, ${period})'`);
    this.rates.set(period, aprWad);
  }
  private lastPeriodSync(): number { return this.rates.size ? Math.max(...this.rates.keys()) : 0; }
  private posted(): number[] { return [...this.rates.keys()].sort((a, b) => a - b); }
  private expected(): number | null {
    const ps = this.posted();
    return this.anySettled ? ps.find((p) => p > this.settledV) ?? null : ps[0] ?? null;
  }
  async lastPeriod() { return this.lastPeriodSync(); }
  async lastSettled() { return this.settledV; }
  async isSet(p: number) { return this.rates.has(p); }
  async firstPosted() { return this.anySettled ? null : this.posted()[0] ?? null; }
  async settle(p: number) {
    if (!this.rates.has(p)) throw new Error("execution reverted with custom error 'NoRate()'");
    if (p !== this.expected()) throw new Error(`execution reverted with custom error 'WrongPeriod(${this.expected()}, ${p})'`);
    this.settledV = p; this.anySettled = true; this.settledLog.push(p);
    return `0xsettle${p}`;
  }
  async readPosted() {
    const lp = this.lastPeriodSync();
    const w = this.rates.get(lp);
    return w === undefined ? { lastPosted: null, lastPostedPeriod: null } : { lastPosted: wadToApr(w), lastPostedPeriod: lp };
  }
}
