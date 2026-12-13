// Every block type of the world. The world itself only stores these small numbers (one byte per block),
// everything else about a block (how it looks, if you can walk through it...) is looked up here.
export const BLOCK = {
    AIR: 0,
    GRASS: 1,
    DIRT: 2,
    STONE: 3,
    SAND: 4,
    WATER: 5,
    WOOD: 6,
    LEAVES: 7,
    PLANKS: 8,
    BRICK: 9,
    SNOW: 10,
    COBBLE: 11,
};

// tiles: which texture (see textures.js) is used on the top, the four sides and the bottom.
// solid: the player collides with it.
// transparent: blocks behind it can be seen, so faces touching it must be drawn.
export const BLOCK_INFO = {
    [BLOCK.GRASS]: { name: 'Grass', tiles: { top: 'grassTop', side: 'grassSide', bottom: 'dirt' }, solid: true },
    [BLOCK.DIRT]: { name: 'Dirt', tiles: { top: 'dirt', side: 'dirt', bottom: 'dirt' }, solid: true },
    [BLOCK.STONE]: { name: 'Stone', tiles: { top: 'stone', side: 'stone', bottom: 'stone' }, solid: true },
    [BLOCK.SAND]: { name: 'Sand', tiles: { top: 'sand', side: 'sand', bottom: 'sand' }, solid: true },
    [BLOCK.WATER]: { name: 'Water', tiles: { top: 'water', side: 'water', bottom: 'water' }, solid: false, transparent: true },
    [BLOCK.WOOD]: { name: 'Wood', tiles: { top: 'woodTop', side: 'woodSide', bottom: 'woodTop' }, solid: true },
    [BLOCK.LEAVES]: { name: 'Leaves', tiles: { top: 'leaves', side: 'leaves', bottom: 'leaves' }, solid: true, transparent: true },
    [BLOCK.PLANKS]: { name: 'Planks', tiles: { top: 'planks', side: 'planks', bottom: 'planks' }, solid: true },
    [BLOCK.BRICK]: { name: 'Brick', tiles: { top: 'brick', side: 'brick', bottom: 'brick' }, solid: true },
    [BLOCK.SNOW]: { name: 'Snow', tiles: { top: 'snow', side: 'snow', bottom: 'snow' }, solid: true },
    [BLOCK.COBBLE]: { name: 'Cobblestone', tiles: { top: 'cobble', side: 'cobble', bottom: 'cobble' }, solid: true },
};

export function isSolid(id) {
    return id !== BLOCK.AIR && BLOCK_INFO[id].solid;
}

// Does this block hide whatever is behind it? Used to skip faces nobody can see.
export function isOpaque(id) {
    return id !== BLOCK.AIR && !BLOCK_INFO[id].transparent;
}

// The blocks the player can place, in the order of the ":" block menu
export const PLACEABLE = [
    BLOCK.GRASS, BLOCK.DIRT, BLOCK.STONE, BLOCK.COBBLE, BLOCK.PLANKS,
    BLOCK.WOOD, BLOCK.BRICK, BLOCK.SAND, BLOCK.LEAVES, BLOCK.SNOW,
];
