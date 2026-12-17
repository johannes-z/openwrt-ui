export const INTERVAL = 3000;
export const POINTS = 100;

export function push(arr: number[], v: number) {
  arr.push(v);
  if (arr.length > POINTS) arr.shift();
}

// Average and peak of a sampled series, as LuCI shows below its realtime graphs.
export function seriesStats(values: number[]) {
  if (values.length === 0) return undefined;
  return {
    average: values.reduce((a, b) => a + b, 0) / values.length,
    peak: Math.max(...values),
  };
}
