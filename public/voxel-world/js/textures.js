import * as THREE from 'three';
import { createRandom } from './noise.js';

// No image files needed: every 16x16 texture is painted pixel by pixel on a canvas.
// All tiles are packed side by side in a single canvas, the "texture atlas", so the whole world
// can be drawn with one material (one texture bound on the GPU) instead of one per block type.

export const TILE_SIZE = 16;

// Each painter receives a helper `px(x, y, [r, g, b, a?])` and a seeded random function.
const painters = {
    grassTop(px, rnd) {
        fill(px, (x, y) => shade([95, 159, 53], rnd, 22));
    },
    grassSide(px, rnd) {
        fill(px, (x, y) => shade([134, 96, 67], rnd, 18));
        // Grass hanging over the top of the dirt, with an irregular border
        for (let x = 0; x < TILE_SIZE; x++) {
            const depth = 3 + Math.floor(rnd() * 3);
            for (let y = 0; y < depth; y++) px(x, y, shade([95, 159, 53], rnd, 22));
        }
    },
    dirt(px, rnd) {
        fill(px, () => shade([134, 96, 67], rnd, 20));
        speckle(px, rnd, 14, [100, 70, 48]);
    },
    stone(px, rnd) {
        fill(px, () => shade([125, 125, 125], rnd, 18));
        speckle(px, rnd, 18, [95, 95, 95]);
    },
    cobble(px, rnd) {
        fill(px, () => shade([110, 110, 110], rnd, 14));
        // Darker "mortar" lines between rounded stones
        for (let i = 0; i < TILE_SIZE; i++) {
            px(i, 4, [70, 70, 70]);
            px(i, 11, [70, 70, 70]);
            px((i < 4 || i > 11) ? 3 : 9, i, [70, 70, 70]);
        }
        speckle(px, rnd, 10, [150, 150, 150]);
    },
    sand(px, rnd) {
        fill(px, () => shade([219, 207, 163], rnd, 12));
    },
    water(px, rnd) {
        fill(px, (x, y) => shade([52, 98, 214], rnd, 14));
    },
    woodSide(px, rnd) {
        // Vertical bark stripes
        const stripes = [];
        for (let x = 0; x < TILE_SIZE; x++) stripes.push(rnd() * 30 - 15);
        fill(px, (x) => shade([104, 80, 48].map(c => c + stripes[x]), rnd, 8));
    },
    woodTop(px, rnd) {
        // Rings around the center
        fill(px, (x, y) => {
            const d = Math.hypot(x - 7.5, y - 7.5);
            if (d > 7) return shade([104, 80, 48], rnd, 8);
            return Math.floor(d) % 2 ? shade([176, 141, 87], rnd, 8) : shade([150, 118, 70], rnd, 8);
        });
    },
    leaves(px, rnd) {
        // Some fully transparent pixels: the material uses alphaTest to cut them out
        fill(px, () => rnd() < 0.18 ? [0, 0, 0, 0] : shade([58, 125, 40], rnd, 30));
    },
    planks(px, rnd) {
        fill(px, () => shade([170, 135, 82], rnd, 10));
        for (let x = 0; x < TILE_SIZE; x++) {
            px(x, 3, [120, 92, 55]);
            px(x, 7, [120, 92, 55]);
            px(x, 11, [120, 92, 55]);
            px(x, 15, [120, 92, 55]);
        }
    },
    brick(px, rnd) {
        fill(px, (x, y) => {
            const row = Math.floor(y / 4);
            const offset = row % 2 ? 4 : 0;
            if (y % 4 === 3 || (x + offset) % 8 === 7) return shade([190, 185, 175], rnd, 10); // mortar
            return shade([155, 70, 55], rnd, 16);
        });
    },
    snow(px, rnd) {
        fill(px, () => shade([240, 245, 250], rnd, 8));
    },
};

export const TILE_NAMES = Object.keys(painters);

function fill(px, colorAt) {
    for (let y = 0; y < TILE_SIZE; y++) {
        for (let x = 0; x < TILE_SIZE; x++) px(x, y, colorAt(x, y));
    }
}

function speckle(px, rnd, count, color) {
    for (let i = 0; i < count; i++) {
        px(Math.floor(rnd() * TILE_SIZE), Math.floor(rnd() * TILE_SIZE), color);
    }
}

// Slightly brighter or darker version of a color, so textures do not look flat
function shade(rgb, rnd, amount) {
    const k = (rnd() - 0.5) * amount;
    return rgb.map(c => Math.max(0, Math.min(255, c + k)));
}

// Builds the atlas canvas and returns
//  - texture: a THREE texture ready to be used in a material
//  - canvas: the raw atlas, handy to draw icons in the HTML block menu
//  - uvFor(name): the horizontal [u0, u1] range of a tile in the atlas
export function createAtlas() {
    const canvas = document.createElement('canvas');
    canvas.width = TILE_SIZE * TILE_NAMES.length;
    canvas.height = TILE_SIZE;
    const ctx = canvas.getContext('2d');
    const image = ctx.createImageData(canvas.width, canvas.height);

    TILE_NAMES.forEach((name, tileIndex) => {
        const rnd = createRandom(1000 + tileIndex);
        const px = (x, y, [r, g, b, a = 255]) => {
            const i = (y * canvas.width + tileIndex * TILE_SIZE + x) * 4;
            image.data[i] = r;
            image.data[i + 1] = g;
            image.data[i + 2] = b;
            image.data[i + 3] = a;
        };
        painters[name](px, rnd);
    });
    ctx.putImageData(image, 0, 0);

    const texture = new THREE.CanvasTexture(canvas);
    // NearestFilter keeps the pixel art crisp (no blur when you are close to a block)
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    // Without mipmaps, far tiles can't bleed into their neighbours in the atlas
    texture.generateMipmaps = false;
    texture.colorSpace = THREE.SRGBColorSpace;

    const count = TILE_NAMES.length;
    const inset = 0.001; // tiny margin so we never sample the next tile
    const uvFor = (name) => {
        const index = TILE_NAMES.indexOf(name);
        return [(index + inset) / count, (index + 1 - inset) / count];
    };

    return { texture, canvas, uvFor };
}
