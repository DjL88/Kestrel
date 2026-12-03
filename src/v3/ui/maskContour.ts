/**
 * The display-only 50% contour of the mask guide samples. Work between sample centres so a sloping edge
 * follows fractional crossings rather than whole cells. Do not smooth, expand or write back any mask.
 */
export function maskContourPath(alpha: Float32Array, width: number, height: number, viewWidth: number, viewHeight: number): string {
  if (!(width > 0 && height > 0 && viewWidth > 0 && viewHeight > 0) || alpha.length !== width * height) return '';
  type Point = [number, number];
  const parts: string[] = [];
  const at = (x: number, y: number) => alpha[Math.max(0, Math.min(y, height - 1)) * width + Math.max(0, Math.min(x, width - 1))];
  // In the outer half cell use the nearest sample, so a real crossing reaches the frame but no border is invented.
  const coord = (value: number, size: number, view: number) => (Math.max(0, Math.min(size, value + 0.5)) * view / size).toFixed(3);
  const text = (p: Point) => coord(p[0], width, viewWidth) + ' ' + coord(p[1], height, viewHeight);
  const line = (a: Point, b: Point) => { const from = text(a), to = text(b); if (from !== to) parts.push('M' + from + 'L' + to); };
  const cross = (a: number, b: number) => (0.5 - a) / (b - a);
  for (let y = -1; y < height; y += 1) {
    for (let x = -1; x < width; x += 1) {
      const a = at(x, y), b = at(x + 1, y), c = at(x + 1, y + 1), d = at(x, y + 1);
      const ia = a >= 0.5, ib = b >= 0.5, ic = c >= 0.5, id = d >= 0.5;
      if (ia === ib && ia === ic && ia === id) continue;
      const edges: Point[] = [];
      if (ia !== ib) edges.push([x + cross(a, b), y]);
      if (ib !== ic) edges.push([x + 1, y + cross(b, c)]);
      if (id !== ic) edges.push([x + cross(d, c), y + 1]);
      if (ia !== id) edges.push([x, y + cross(a, d)]);
      if (edges.length === 2) line(edges[0], edges[1]);
      else if (edges.length === 4) {
        // Resolve a saddle from its bilinear samples, not an arbitrary connection between islands. At an exact
        // tie separate the two inside corners to avoid inventing a bridge where the evidence is ambiguous.
        const saddle = (a - 0.5) * (c - 0.5) - (b - 0.5) * (d - 0.5);
        if (saddle > 0 || (saddle === 0 && !ia)) {
          line(edges[0], edges[1]); line(edges[2], edges[3]);
        } else {
          line(edges[0], edges[3]); line(edges[1], edges[2]);
        }
      }
    }
  }
  return parts.join('');
}
