/** Validates the stress-move CLI input (pure; the CLI does the file I/O). Throws with a message fit for the user. */
export function parseStressMoveInput(raw: unknown, args: readonly string[]): { series: number[]; n: number; horizon: number } {
  const arr = Array.isArray(raw) ? raw : raw && typeof raw === "object" ? (raw as { apr?: unknown }).apr : undefined;
  if (!Array.isArray(arr) || arr.length === 0) throw new Error("series must be a non-empty JSON array of numbers, or { \"apr\": [...] }");
  arr.forEach((v, i) => {
    if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`series value at index ${i} is not a finite number: ${JSON.stringify(v)}`);
  });
  const int = (name: string, s: string | undefined): number => {
    const v = s === undefined ? 12 : s.trim() === "" ? Number.NaN : Number(s);
    if (!Number.isInteger(v) || v < 1) throw new Error(`${name} must be an integer >= 1, got ${JSON.stringify(s)}`);
    return v;
  };
  return { series: arr as number[], n: int("n", args[0]), horizon: int("horizon", args[1]) };
}
