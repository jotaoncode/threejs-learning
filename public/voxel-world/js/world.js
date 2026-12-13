import * as THREE from 'three';
import { BLOCK, BLOCK_INFO, isOpaque } from './blocks.js';

// The world is split in columns of 16 x 64 x 16 blocks called chunks.
// - Only chunks near the player get a mesh, so the world can be (virtually) infinite.
// - Every chunk becomes ONE mesh. Making a THREE.Mesh per block would mean thousands of draw calls
//   and the browser would crawl; merging them is the main trick of every voxel engine.
export const CHUNK_SIZE = 16;
export const WORLD_HEIGHT = 64;
export const GROUND_LEVEL = 20; // y of the grass layer, the player walks at y = GROUND_LEVEL + 1

// The 6 faces of a cube. For each face:
//  - dir: the direction it looks at (its normal), also where the neighbour block that could hide it is
//  - corners: the 4 corners of the quad, ordered bottom-left, bottom-right, top-left, top-right
//    as seen from outside the cube. That order keeps triangles counter-clockwise, so three.js
//    knows it is the front side of the face.
const FACES = [
    { dir: [1, 0, 0], tile: 'side', corners: [[1, 0, 1], [1, 0, 0], [1, 1, 1], [1, 1, 0]] },
    { dir: [-1, 0, 0], tile: 'side', corners: [[0, 0, 0], [0, 0, 1], [0, 1, 0], [0, 1, 1]] },
    { dir: [0, 1, 0], tile: 'top', corners: [[0, 1, 1], [1, 1, 1], [0, 1, 0], [1, 1, 0]] },
    { dir: [0, -1, 0], tile: 'bottom', corners: [[0, 0, 0], [1, 0, 0], [0, 0, 1], [1, 0, 1]] },
    { dir: [0, 0, 1], tile: 'side', corners: [[0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]] },
    { dir: [0, 0, -1], tile: 'side', corners: [[1, 0, 0], [0, 0, 0], [1, 1, 0], [0, 1, 0]] },
];
const CORNER_UV = [[0, 0], [1, 0], [0, 1], [1, 1]];

// Ambient occlusion: a corner surrounded by blocks receives less light from the sky.
// For every corner we precompute which 3 blocks (two sides and the diagonal) can darken it.
for (const face of FACES) {
    const tangents = [0, 1, 2].filter(axis => face.dir[axis] === 0);
    face.aoOffsets = face.corners.map(corner => {
        const side1 = [...face.dir];
        const side2 = [...face.dir];
        side1[tangents[0]] += corner[tangents[0]] ? 1 : -1;
        side2[tangents[1]] += corner[tangents[1]] ? 1 : -1;
        const diagonal = [...side1];
        diagonal[tangents[1]] = side2[tangents[1]];
        return [side1, side2, diagonal];
    });
}
// Brightness for 0..3 (0 = corner fully enclosed, 3 = nothing around)
const AO_LIGHT = [0.45, 0.65, 0.82, 1];

const chunkKey = (cx, cz) => cx + ',' + cz;

export class World {
    constructor(scene, atlas) {
        this.scene = scene;
        this.atlas = atlas;
        this.chunks = new Map(); // "cx,cz" -> { cx, cz, data, mesh, waterMesh }
        this.dirty = new Set(); // keys of chunks whose mesh has to be (re)built

        // Lambert = cheap diffuse lighting. vertexColors carries our ambient occlusion.
        // alphaTest discards the transparent pixels of the leaves texture.
        this.material = new THREE.MeshLambertMaterial({
            map: atlas.texture,
            vertexColors: true,
            alphaTest: 0.5,
        });
        // Water is see-through, so it lives in its own mesh drawn after the opaque ones
        this.waterMaterial = new THREE.MeshLambertMaterial({
            map: atlas.texture,
            transparent: true,
            opacity: 0.7,
            side: THREE.DoubleSide, // visible from below the surface too
            depthWrite: false,
        });
    }

    // ---------------------------------------------------------------- terrain generation

    // The map is a flat plane for now: the same column of blocks everywhere,
    // grass on top, a few layers of dirt and stone down to the bottom of the world.
    generateChunk(cx, cz) {
        const data = new Uint8Array(CHUNK_SIZE * WORLD_HEIGHT * CHUNK_SIZE);
        for (let x = 0; x < CHUNK_SIZE; x++) {
            for (let z = 0; z < CHUNK_SIZE; z++) {
                for (let y = 0; y <= GROUND_LEVEL; y++) {
                    let id = BLOCK.STONE;
                    if (y === GROUND_LEVEL) id = BLOCK.GRASS;
                    else if (y > GROUND_LEVEL - 4) id = BLOCK.DIRT;
                    data[index(x, y, z)] = id;
                }
            }
        }

        // meshed: true while the chunk is close enough to have its meshes in the scene
        return { cx, cz, data, mesh: null, waterMesh: null, meshed: false };
    }

    // ---------------------------------------------------------------- block access

    getChunk(cx, cz) {
        const key = chunkKey(cx, cz);
        let chunk = this.chunks.get(key);
        if (!chunk) {
            // Chunks are generated lazily, the first time anyone asks for one of their blocks
            chunk = this.generateChunk(cx, cz);
            this.chunks.set(key, chunk);
        }
        return chunk;
    }

    getBlock(x, y, z) {
        if (y < 0) return BLOCK.STONE; // pretend there is rock below the world: no bottom faces
        if (y >= WORLD_HEIGHT) return BLOCK.AIR;
        // >> 4 is a floor division by 16 that also works for negative numbers, & 15 the matching modulo
        const chunk = this.getChunk(x >> 4, z >> 4);
        return chunk.data[index(x & 15, y, z & 15)];
    }

    setBlock(x, y, z, id) {
        if (y < 0 || y >= WORLD_HEIGHT) return;
        const cx = x >> 4, cz = z >> 4;
        const chunk = this.getChunk(cx, cz);
        chunk.data[index(x & 15, y, z & 15)] = id;
        // Rebuild this chunk, and the neighbours if the block touches them (their faces and shadows change)
        for (let dx = -1; dx <= 1; dx++) {
            for (let dz = -1; dz <= 1; dz++) {
                const key = chunkKey((x + dx) >> 4, (z + dz) >> 4);
                if (this.chunks.get(key)?.meshed) this.dirty.add(key);
            }
        }
    }

    // ---------------------------------------------------------------- meshing

    // Turns the blocks of a chunk into geometry. Only faces next to air (or something see-through)
    // are emitted: a block buried in the ground produces zero triangles.
    buildChunkMesh(chunk) {
        const opaque = new GeometryBuilder();
        const water = new GeometryBuilder();
        const x0 = chunk.cx * CHUNK_SIZE;
        const z0 = chunk.cz * CHUNK_SIZE;

        for (let y = 0; y < WORLD_HEIGHT; y++) {
            for (let z = 0; z < CHUNK_SIZE; z++) {
                for (let x = 0; x < CHUNK_SIZE; x++) {
                    const id = chunk.data[index(x, y, z)];
                    if (id === BLOCK.AIR) continue;
                    const info = BLOCK_INFO[id];
                    const wx = x0 + x, wz = z0 + z;

                    for (const face of FACES) {
                        const neighbour = this.getBlock(wx + face.dir[0], y + face.dir[1], wz + face.dir[2]);
                        if (id === BLOCK.WATER) {
                            // Water only shows where it touches air (its surface)
                            if (neighbour !== BLOCK.AIR) continue;
                            water.addFace(x, y, z, face, this.atlas.uvFor(info.tiles[face.tile]), null);
                        } else {
                            if (isOpaque(neighbour)) continue;
                            if (id === neighbour && id !== BLOCK.LEAVES) continue;
                            const ao = face.aoOffsets.map(([s1, s2, d]) => {
                                const a = isOpaque(this.getBlock(wx + s1[0], y + s1[1], wz + s1[2])) ? 1 : 0;
                                const b = isOpaque(this.getBlock(wx + s2[0], y + s2[1], wz + s2[2])) ? 1 : 0;
                                const c = isOpaque(this.getBlock(wx + d[0], y + d[1], wz + d[2])) ? 1 : 0;
                                return a && b ? 0 : 3 - (a + b + c);
                            });
                            opaque.addFace(x, y, z, face, this.atlas.uvFor(info.tiles[face.tile]), ao);
                        }
                    }
                }
            }
        }

        this.disposeChunkMesh(chunk);
        chunk.mesh = opaque.toMesh(this.material);
        chunk.waterMesh = water.toMesh(this.waterMaterial);
        for (const mesh of [chunk.mesh, chunk.waterMesh]) {
            if (!mesh) continue;
            mesh.position.set(x0, 0, z0);
            this.scene.add(mesh);
        }
        chunk.meshed = true;
    }

    disposeChunkMesh(chunk) {
        for (const mesh of [chunk.mesh, chunk.waterMesh]) {
            if (!mesh) continue;
            this.scene.remove(mesh);
            mesh.geometry.dispose(); // free the GPU memory, removing from the scene is not enough
        }
        chunk.mesh = null;
        chunk.waterMesh = null;
        chunk.meshed = false;
    }

    // Called every frame: builds meshes for the chunks around the player, a few per frame so
    // the game never freezes, and throws away the meshes that are too far.
    update(playerPosition, renderDistance) {
        const pcx = Math.floor(playerPosition.x / CHUNK_SIZE);
        const pcz = Math.floor(playerPosition.z / CHUNK_SIZE);

        // Edited chunks first, so the player sees their changes immediately
        for (const key of this.dirty) this.buildChunkMesh(this.chunks.get(key));
        this.dirty.clear();

        const missing = [];
        for (let dx = -renderDistance; dx <= renderDistance; dx++) {
            for (let dz = -renderDistance; dz <= renderDistance; dz++) {
                if (dx * dx + dz * dz > renderDistance * renderDistance) continue; // a circle looks nicer than a square
                const chunk = this.chunks.get(chunkKey(pcx + dx, pcz + dz));
                if (!chunk || !chunk.meshed) missing.push({ cx: pcx + dx, cz: pcz + dz, d: dx * dx + dz * dz });
            }
        }
        missing.sort((a, b) => a.d - b.d); // closest first
        for (const { cx, cz } of missing.slice(0, 2)) {
            this.buildChunkMesh(this.getChunk(cx, cz));
        }

        const unload = (renderDistance + 1) * (renderDistance + 1);
        for (const chunk of this.chunks.values()) {
            const dx = chunk.cx - pcx, dz = chunk.cz - pcz;
            if (chunk.meshed && dx * dx + dz * dz > unload) {
                this.disposeChunkMesh(chunk);
            }
        }

        return missing.length;
    }

    // Walk along a ray block by block (the "DDA" / Amanatides & Woo algorithm) and return the first
    // block that is not air or water, plus the face we hit, which tells where a new block goes.
    raycast(origin, direction, maxDistance) {
        let x = Math.floor(origin.x), y = Math.floor(origin.y), z = Math.floor(origin.z);
        const stepX = Math.sign(direction.x), stepY = Math.sign(direction.y), stepZ = Math.sign(direction.z);
        // How far along the ray we must travel to cross one whole block on each axis
        const tDeltaX = Math.abs(1 / direction.x), tDeltaY = Math.abs(1 / direction.y), tDeltaZ = Math.abs(1 / direction.z);
        // How far along the ray until the first block border on each axis
        const dist = (p, cell, step) => (step > 0 ? cell + 1 - p : p - cell);
        let tMaxX = stepX ? dist(origin.x, x, stepX) * tDeltaX : Infinity;
        let tMaxY = stepY ? dist(origin.y, y, stepY) * tDeltaY : Infinity;
        let tMaxZ = stepZ ? dist(origin.z, z, stepZ) * tDeltaZ : Infinity;
        const normal = [0, 0, 0];

        let t = 0;
        while (t <= maxDistance) {
            const id = this.getBlock(x, y, z);
            if (id !== BLOCK.AIR && id !== BLOCK.WATER) {
                return { position: [x, y, z], normal: [...normal], id };
            }
            // Step into the next block on whichever axis border is the closest
            if (tMaxX < tMaxY && tMaxX < tMaxZ) {
                x += stepX; t = tMaxX; tMaxX += tDeltaX; normal.splice(0, 3, -stepX, 0, 0);
            } else if (tMaxY < tMaxZ) {
                y += stepY; t = tMaxY; tMaxY += tDeltaY; normal.splice(0, 3, 0, -stepY, 0);
            } else {
                z += stepZ; t = tMaxZ; tMaxZ += tDeltaZ; normal.splice(0, 3, 0, 0, -stepZ);
            }
        }
        return null;
    }
}

function index(x, y, z) {
    return (y * CHUNK_SIZE + z) * CHUNK_SIZE + x;
}

// Collects vertices of many faces and turns them into one BufferGeometry.
class GeometryBuilder {
    constructor() {
        this.positions = [];
        this.normals = [];
        this.uvs = [];
        this.colors = [];
        this.indices = [];
    }

    addFace(x, y, z, face, [u0, u1], ao) {
        const first = this.positions.length / 3;
        face.corners.forEach((corner, i) => {
            this.positions.push(x + corner[0], y + corner[1], z + corner[2]);
            this.normals.push(...face.dir);
            this.uvs.push(u0 + (u1 - u0) * CORNER_UV[i][0], CORNER_UV[i][1]);
            const light = ao ? AO_LIGHT[ao[i]] : 1;
            this.colors.push(light, light, light);
        });
        // Two triangles per face. When the corners are shaded unevenly we choose the diagonal
        // that splits the quad so the shadow gradient looks symmetric.
        if (ao && ao[0] + ao[3] > ao[1] + ao[2]) {
            this.indices.push(first, first + 1, first + 3, first, first + 3, first + 2);
        } else {
            this.indices.push(first, first + 1, first + 2, first + 2, first + 1, first + 3);
        }
    }

    toMesh(material) {
        if (this.indices.length === 0) return null;
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
        geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
        geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
        geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
        geometry.setIndex(this.indices);
        return new THREE.Mesh(geometry, material);
    }
}
