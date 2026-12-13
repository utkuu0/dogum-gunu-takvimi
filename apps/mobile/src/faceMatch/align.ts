/**
 * Yüz hizalama: gözleri, burnu ve ağız köşelerini modelin eğitildiği sabit konumlara
 * oturtur (döndürme + ölçek + öteleme). Böylece embedding saçtan, sakaldan ve başın
 * eğikliğinden çok daha az etkilenir.
 */

export interface Point {
  x: number;
  y: number;
}

export const ALIGNED_SIZE = 112;

// ArcFace/MobileFaceNet'in standart 112x112 şablonu. Sıra: fotoğrafta soldaki göz,
// sağdaki göz, burun ucu, soldaki ağız köşesi, sağdaki ağız köşesi.
export const FACE_TEMPLATE: Point[] = [
  { x: 38.2946, y: 51.6963 },
  { x: 73.5318, y: 51.5014 },
  { x: 56.0252, y: 71.7366 },
  { x: 41.5493, y: 92.3655 },
  { x: 70.7299, y: 92.2041 },
];

/** u = a*x - b*y + tx, v = b*x + a*y + ty */
export interface Similarity {
  a: number;
  b: number;
  tx: number;
  ty: number;
}

/** src noktalarını dst noktalarına en küçük kareler hatasıyla taşıyan benzerlik dönüşümü. */
export function fitSimilarity(src: Point[], dst: Point[] = FACE_TEMPLATE): Similarity {
  const mean = (points: Point[]) => ({
    x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
    y: points.reduce((sum, p) => sum + p.y, 0) / points.length,
  });
  const ms = mean(src);
  const md = mean(dst);

  let den = 0;
  let a = 0;
  let b = 0;
  for (let i = 0; i < src.length; i++) {
    const sx = src[i].x - ms.x;
    const sy = src[i].y - ms.y;
    const dx = dst[i].x - md.x;
    const dy = dst[i].y - md.y;
    den += sx * sx + sy * sy;
    a += sx * dx + sy * dy;
    b += sx * dy - sy * dx;
  }
  a /= den;
  b /= den;

  return { a, b, tx: md.x - a * ms.x + b * ms.y, ty: md.y - b * ms.x - a * ms.y };
}

/** Hizalanmış 112x112 karenin, kaynak fotoğrafta kapladığı alanın sınır kutusu. */
export function sourceBounds({ a, b, tx, ty }: Similarity) {
  const det = a * a + b * b;
  const corners = [
    [0, 0],
    [ALIGNED_SIZE, 0],
    [0, ALIGNED_SIZE],
    [ALIGNED_SIZE, ALIGNED_SIZE],
  ].map(([u, v]) => ({
    x: (a * (u - tx) + b * (v - ty)) / det,
    y: (a * (v - ty) - b * (u - tx)) / det,
  }));
  const xs = corners.map((p) => p.x);
  const ys = corners.map((p) => p.y);
  return {
    left: Math.min(...xs),
    top: Math.min(...ys),
    right: Math.max(...xs),
    bottom: Math.max(...ys),
  };
}

/** RGBA görüntüyü dönüşüme göre 112x112 RGBA'ya örnekler (bilineer, kenarlar uzatılır). */
export function warpToAligned(
  rgba: Uint8Array,
  width: number,
  height: number,
  { a, b, tx, ty }: Similarity
): Uint8Array {
  const out = new Uint8Array(ALIGNED_SIZE * ALIGNED_SIZE * 4);
  const det = a * a + b * b;

  for (let v = 0; v < ALIGNED_SIZE; v++) {
    for (let u = 0; u < ALIGNED_SIZE; u++) {
      const x = Math.min(width - 1, Math.max(0, (a * (u - tx) + b * (v - ty)) / det));
      const y = Math.min(height - 1, Math.max(0, (a * (v - ty) - b * (u - tx)) / det));
      const x0 = Math.floor(x);
      const y0 = Math.floor(y);
      const x1 = Math.min(width - 1, x0 + 1);
      const y1 = Math.min(height - 1, y0 + 1);
      const fx = x - x0;
      const fy = y - y0;
      const o = (v * ALIGNED_SIZE + u) * 4;

      for (let c = 0; c < 3; c++) {
        const top = rgba[(y0 * width + x0) * 4 + c] * (1 - fx) + rgba[(y0 * width + x1) * 4 + c] * fx;
        const bottom =
          rgba[(y1 * width + x0) * 4 + c] * (1 - fx) + rgba[(y1 * width + x1) * 4 + c] * fx;
        out[o + c] = Math.round(top * (1 - fy) + bottom * fy);
      }
      out[o + 3] = 255;
    }
  }

  return out;
}

/** Yatay aynalanmış kopya: iki embedding'in ortalaması pozdan daha az etkilenir. */
export function mirrorAligned(rgba: Uint8Array): Uint8Array {
  const out = new Uint8Array(rgba.length);
  for (let v = 0; v < ALIGNED_SIZE; v++) {
    for (let u = 0; u < ALIGNED_SIZE; u++) {
      const from = (v * ALIGNED_SIZE + u) * 4;
      const to = (v * ALIGNED_SIZE + (ALIGNED_SIZE - 1 - u)) * 4;
      out.set(rgba.subarray(from, from + 4), to);
    }
  }
  return out;
}
