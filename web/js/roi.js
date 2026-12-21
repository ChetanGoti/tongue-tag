// Face-crop geometry, ported from GNM's rectangle.py / region_of_interest.py (no dependencies).

export const EXPANSION = 0.2;

export function squareBox(box) {  // Rectangle.set_aspect_ratio(1): keep the larger side, same centre
  const side = Math.max(box.w, box.h);
  return {x: box.x + box.w / 2 - side / 2, y: box.y + box.h / 2 - side / 2, w: side, h: side};
}

export function expandBox(box, f) {
  const w = box.w * (1 + f), h = box.h * (1 + f);
  return {x: box.x + box.w / 2 - w / 2, y: box.y + box.h / 2 - h / 2, w, h};
}

export function roiFromBox(box) {
  return expandBox(squareBox(box), EXPANSION);
}

export function tightBox(points) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < points.length; i += 2) {
    const x = points[i], y = points[i + 1];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return {x: x0, y: y0, w: x1 - x0, h: y1 - y0};
}

export function overlap(a, b) {
  const x0 = Math.max(a.x, b.x), y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.w, b.x + b.w), y1 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
  return inter / (a.w * a.h + b.w * b.h - inter);
}
