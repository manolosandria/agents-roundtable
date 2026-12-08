// Ruido de valor 2D: suficiente para movimiento orgánico y sin dependencias.
const smooth = t => t * t * (3 - 2 * t);
const mix = (a, b, t) => a + (b - a) * t;

export function createNoise(seed) {
  const lattice = (x, y) => {
    const mixed = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1274126177);
    const hashed = Math.imul(mixed ^ (mixed >>> 13), 1103515245);
    return ((hashed ^ (hashed >>> 16)) >>> 0) / 0xffffffff * 2 - 1;
  };
  return (x, y) => {
    const x0 = Math.floor(x), y0 = Math.floor(y), tx = smooth(x - x0), ty = smooth(y - y0);
    return mix(mix(lattice(x0, y0), lattice(x0 + 1, y0), tx), mix(lattice(x0, y0 + 1), lattice(x0 + 1, y0 + 1), tx), ty);
  };
}
