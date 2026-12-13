// Small, dependency free random and noise helpers. Everything is seeded: same seed, same result.
// createRandom paints the textures. createNoise2D, fbm and hash2 are not used while the map is a flat
// plane; they are kept to bring back hills, lakes and trees (heights from fbm noise, trees from hash2).

// mulberry32: a tiny pseudo random number generator. Math.random() can not be seeded,
// this one can, and it returns floats in [0, 1).
export function createRandom(seed) {
    let a = seed >>> 0;
    return function () {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// Hash two integers (plus a seed) into a float in [0, 1).
// Useful for "is there a tree at this column?" kind of questions: same input, same answer.
export function hash2(x, z, seed) {
    let h = Math.imul(x, 374761393) + Math.imul(z, 668265263) + Math.imul(seed, 982451653);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
}

// Classic 2D Perlin (gradient) noise.
// Returns a function noise(x, y) giving smooth values roughly in [-1, 1].
// Neighbouring inputs give neighbouring outputs, that is what makes hills look like hills
// instead of random spikes.
export function createNoise2D(seed) {
    const random = createRandom(seed);

    // A shuffled permutation table of 0..255, doubled so we never have to wrap indices.
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 255; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        const tmp = p[i]; p[i] = p[j]; p[j] = tmp;
    }
    const perm = new Uint8Array(512);
    for (let i = 0; i < 512; i++) perm[i] = p[i & 255];

    // 8 gradient directions on the unit grid
    const GRAD = [[1, 1], [-1, 1], [1, -1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]];

    const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10); // smootherstep
    const lerp = (a, b, t) => a + (b - a) * t;
    const grad = (h, dx, dy) => {
        const g = GRAD[h & 7];
        return g[0] * dx + g[1] * dy;
    };

    return function noise(x, y) {
        const X = Math.floor(x);
        const Y = Math.floor(y);
        const xf = x - X;
        const yf = y - Y;
        const xi = X & 255;
        const yi = Y & 255;

        // Pick a pseudo random gradient for each of the 4 corners of the grid cell
        const aa = perm[perm[xi] + yi];
        const ab = perm[perm[xi] + yi + 1];
        const ba = perm[perm[xi + 1] + yi];
        const bb = perm[perm[xi + 1] + yi + 1];

        const u = fade(xf);
        const v = fade(yf);

        const x1 = lerp(grad(aa, xf, yf), grad(ba, xf - 1, yf), u);
        const x2 = lerp(grad(ab, xf, yf - 1), grad(bb, xf - 1, yf - 1), u);
        return lerp(x1, x2, v);
    };
}

// Fractal Brownian Motion: add several layers ("octaves") of noise, each one with double frequency
// and half the strength. Big shapes come from the first octave, small details from the last ones.
export function fbm(noise, x, y, octaves) {
    let amplitude = 1;
    let frequency = 1;
    let sum = 0;
    let max = 0;
    for (let i = 0; i < octaves; i++) {
        sum += noise(x * frequency, y * frequency) * amplitude;
        max += amplitude;
        amplitude *= 0.5;
        frequency *= 2;
    }
    return sum / max;
}
