export function log(event: string, data: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ t: new Date().toISOString(), agent: "benchmark", event, ...data }, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
}
