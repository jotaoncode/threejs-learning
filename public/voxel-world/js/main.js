import * as THREE from 'three';
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';
import { VRButton } from 'three/addons/webxr/VRButton.js';
import { BLOCK, BLOCK_INFO, PLACEABLE } from './blocks.js';
import { createAtlas } from './textures.js';
import { World, CHUNK_SIZE } from './world.js';
import { Player } from './player.js';
import { Input } from './input.js';
import { BlockMenu } from './block-menu.js';
import { Windows, DEFAULT_URL, normalizeUrl } from './windows.js';

const RENDER_DISTANCE = 6; // in chunks
const RENDER_DISTANCE_VR = 4; // VR draws everything twice (one image per eye) at a high frame rate: see less, stay smooth
const REACH = 6; // how far (in blocks) the player can break / place
const SKY = new THREE.Color(0x9fd4ff);
const UNDERWATER = new THREE.Color(0x1f4f9a);

// ---------------------------------------------------------------- scene, camera, renderer
// Same three pieces as in first-project, the "eye", the "world" and the "painter".
const scene = new THREE.Scene();
scene.background = SKY.clone();
// Fog hides the edge of the loaded world: far chunks fade into the sky instead of popping in
scene.fog = new THREE.Fog(SKY.clone(), 1, 100);

const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);

// alpha: the canvas can have transparent pixels, the "holes" where the web page windows show through
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.domElement.id = 'world-canvas';
document.body.appendChild(renderer.domElement);

function resize() {
    if (renderer.xr.isPresenting) return; // in VR the headset decides the size of the images
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    windows.setSize(window.innerWidth, window.innerHeight);
}
window.addEventListener('resize', resize);

// ---------------------------------------------------------------- lights
// Hemisphere light: soft light from the sky (top color) and bounced from the ground (bottom color).
scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f99, 0.75));
// Directional light: the sun. Faces looking at it are brighter, which makes the cube shapes readable.
const sun = new THREE.DirectionalLight(0xfff3dd, 0.65);
sun.position.set(0.5, 1, 0.3);
scene.add(sun);

// ---------------------------------------------------------------- world and player
const atlas = createAtlas();
const world = new World(scene, atlas);
const player = new Player(camera, world);
scene.add(player.rig); // the rig carries the camera (and the VR controllers)
player.spawn(8.5, 8.5);

// ---------------------------------------------------------------- input
// PointerLockControls hides the cursor and turns mouse movement into camera rotation
const controls = new PointerLockControls(camera, document.body);
// Ask the browser to capture the mouse. It may say no (touch screens, or no click/tap just before):
// then we simply stay with a visible cursor, so the refusal is ignored instead of logged as an error.
function captureMouse() {
    document.body.requestPointerLock()?.catch(() => {});
}

const overlay = document.getElementById('overlay');
const hint = document.getElementById('hint');

// Browsers only capture the mouse after a click or a key press, and Esc does not count. So after closing
// the block menu with Esc the game goes on with the keyboard, and the next click captures the mouse again.
let resumePending = false;

// Playing with mouse + keyboard, with a gamepad, or inside VR (and not busy in the block menu)
const isPlaying = () => !menu.isOpen &&
    (controls.isLocked || resumePending || input.usingGamepad || renderer.xr.isPresenting);

const input = new Input({
    keyboardEnabled: () => isPlaying() && !renderer.xr.isPresenting,
    mouseEnabled: () => controls.isLocked && !menu.isOpen,
});

overlay.addEventListener('click', () => captureMouse());
// With a visible mouse cursor (after Esc), remember where it is: the X of a window can be clicked there
const pointer = { x: 0, y: 0, inside: false };
document.addEventListener('mousemove', (e) => {
    pointer.x = (e.clientX / window.innerWidth) * 2 - 1; // -1..1, the "normalized device coordinates"
    pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
    pointer.inside = true;
});
document.addEventListener('mousedown', (e) => {
    if (controls.isLocked || menu.isOpen) return;
    if (e.target.closest?.('.world-window')) return; // clicking inside a web page: the page gets it
    const win = closeButtonUnderPointer();
    if (win) { windows.close(win); return; } // the X of a window: close it, do not resume
    if (resumePending) captureMouse(); // this click only resumes, it does not break a block
});
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && resumePending && !menu.isOpen) resumePending = false; // Esc again: pause
});
controls.addEventListener('lock', () => { resumePending = false; });
controls.addEventListener('unlock', () => {
    input.releaseAll(); // avoid walking forever if a key was held while leaving
    if (!menu.isOpen) input.usingGamepad = false;
});

// ---------------------------------------------------------------- web page windows
const windows = new Windows(scene);
windows.onChange = () => menu.refreshWindows(); // keep the menu's strip of windows up to date

// ---------------------------------------------------------------- options menu (":")
const menu = new BlockMenu({
    blocks: PLACEABLE,
    actions: [
        { id: 'open-window', name: 'Open window', icon: `<svg viewBox='0 0 24 24' aria-hidden='true'><rect x='2' y='3' width='20' height='18' rx='1.5' fill='none' stroke='currentColor' stroke-width='1.8'/><line x1='2' y1='8' x2='22' y2='8' stroke='currentColor' stroke-width='1.8'/><path d='M12 11v7M8.5 14.5h7' stroke='currentColor' stroke-width='1.8'/></svg>` },
    ],
    atlas,
    onPick(id) {
        select(PLACEABLE.indexOf(id));
        resume(true); // a click, a tap or Enter is a user gesture: the mouse can be captured again right away
    },
    onCloseWindow(id) {
        windows.closeById(id);
    },
    getWindows: () => windows.list.map((win) => ({ id: win.id, title: win.title })),
    onAction(id, argument) {
        // "Open window" tile: the default page. ":open <address>": that address.
        if (id === 'open-window') windows.open(normalizeUrl(argument ?? DEFAULT_URL), camera);
        if (id === 'close-window') windows.closeLookedAt(camera);
        resume(true);
    },
    onClose(byGesture) {
        // Real Esc key: keep playing, the next click captures the mouse. On-screen Esc / close button: a tap
        // is a user gesture, so the mouse can be captured right away.
        resume(byGesture);
    },
});

// Were we playing when the menu opened? If it was opened from the pause screen, closing it goes back there.
let playingBeforeMenu = false;

// ":" opens the menu right away, not on the next frame like other actions: what is typed right after
// it (":open ...") must already land in the menu. e.key is the character typed, whatever the keyboard layout.
document.addEventListener('keydown', (e) => {
    if (e.key === ':' && !menu.isOpen && isPlaying() && !renderer.xr.isPresenting) openMenu();
});

function openMenu({ showKeyboard = false } = {}) {
    playingBeforeMenu = isPlaying();
    input.releaseAll(); // the keys typed in the menu must not make the player walk
    menu.open(PLACEABLE[selected], { showKeyboard });
    if (controls.isLocked) controls.unlock(); // free the mouse cursor to click a tile
}

function resume(withMouse) {
    if (!playingBeforeMenu) return;
    resumePending = true;
    if (withMouse && !input.usingGamepad) captureMouse();
}

// The on-screen button: opens the menu, with the on-screen keyboard, for those without a physical keyboard.
// It can be clicked whenever the mouse cursor is visible (pause screen, after Esc) and tapped on touch screens.
const menuButton = document.getElementById('menu-button');
menuButton.addEventListener('mousedown', (e) => e.stopPropagation()); // not a "click to resume" / break click
menuButton.addEventListener('click', (e) => {
    e.stopPropagation(); // not a click on the pause screen either
    if (!menu.isOpen) openMenu({ showKeyboard: true });
});

// ---------------------------------------------------------------- virtual reality (WebXR)
// renderer.xr does the hard work: it renders one image per eye and moves `camera` like your head.
renderer.xr.enabled = true;
// 'local-floor': y = 0 is your real floor, so the camera is at your real height above the rig (the player's feet)
renderer.xr.setReferenceSpaceType('local-floor');
const vrEntry = document.getElementById('vr-entry');
// hand-tracking is optional: with it you can pinch (break) and grab (place) with bare hands
vrEntry.appendChild(VRButton.createButton(renderer, { optionalFeatures: ['hand-tracking'] }));

renderer.xr.addEventListener('sessionstart', () => {
    // Keep facing the same way: move the desktop camera's heading into the rig
    const view = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ');
    player.rig.rotation.set(0, view.y, 0);
    windows.setXR(true);
});
renderer.xr.addEventListener('sessionend', () => {
    // Back to desktop: move the heading back to the camera and level the view (no head tilt left over)
    const view = new THREE.Euler().setFromQuaternion(camera.getWorldQuaternion(new THREE.Quaternion()), 'YXZ');
    player.rig.rotation.set(0, 0, 0);
    camera.quaternion.setFromEuler(new THREE.Euler(view.x, view.y, 0, 'YXZ'));
    // three.js restores the canvas size itself, the camera only needs its desktop aspect ratio back
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    windows.setXR(false);
});

// Each VR controller is a THREE.Group that three.js moves to follow the real controller (or hand).
// It is added to the rig, so it travels with the player.
const xrControllers = [0, 1].map((i) => {
    const controller = renderer.xr.getController(i);
    controller.userData.connected = false;
    controller.addEventListener('connected', (e) => {
        controller.userData.connected = true;
        controller.userData.handedness = e.data.handedness;
        // Only real pointing devices get a laser, not gaze (head-pointing) or screen taps
        controller.userData.pointer = e.data.targetRayMode === 'tracked-pointer';
        controller.visible = controller.userData.pointer;
    });
    controller.addEventListener('disconnected', () => {
        controller.userData.connected = false;
        controller.visible = false;
    });
    controller.visible = false;
    input.addXRController(controller);

    // The laser: a line along -z, the direction the controller points to. Its length is set every frame.
    const laser = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1)]),
        new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5 })
    );
    controller.userData.laser = laser;
    controller.add(laser);
    // A simple "handle" so you can see your hands
    controller.add(new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.12), new THREE.MeshLambertMaterial({ color: 0x333333 })));

    player.rig.add(controller);
    return controller;
});

// The controller used to aim: the right hand if there is one, otherwise any connected one
function aimController() {
    const connected = xrControllers.filter((c) => c.userData.connected);
    return connected.find((c) => c.userData.handedness === 'right') ?? connected[0] ?? null;
}

// HTML (like the block menu) can not be seen inside a headset, so in VR the selected block is held in the aiming hand
const heldBlock = new THREE.Mesh(
    new THREE.BoxGeometry(0.06, 0.06, 0.06),
    new THREE.MeshLambertMaterial({ map: atlas.texture, alphaTest: 0.5 })
);
heldBlock.position.set(0, -0.04, -0.1);
heldBlock.rotation.set(0.3, 0.6, 0);
heldBlock.visible = false;

function paintHeldBlock(id) {
    // BoxGeometry faces are +x, -x, +y, -y, +z, -z with 4 vertices each: point their uvs at the block's tiles
    const uv = heldBlock.geometry.attributes.uv;
    const faceTiles = ['side', 'side', 'top', 'bottom', 'side', 'side'];
    const base = new THREE.BoxGeometry(1, 1, 1).attributes.uv; // the original 0..1 uvs
    faceTiles.forEach((tile, face) => {
        const [u0, u1] = atlas.uvFor(BLOCK_INFO[id].tiles[tile]);
        for (let v = face * 4; v < face * 4 + 4; v++) uv.setXY(v, u0 + (u1 - u0) * base.getX(v), base.getY(v));
    });
    uv.needsUpdate = true;
}

// ---------------------------------------------------------------- block selection
// A slightly bigger wireframe cube drawn around the block we are looking at
const highlight = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(1.002, 1.002, 1.002)),
    new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.6 })
);
highlight.visible = false;
scene.add(highlight);

let target = null; // result of world.raycast for the block we aim at

// Where a ray starts and points: from a VR controller, or from the camera (the crosshair)
function aimRay(controller) {
    const origin = new THREE.Vector3();
    const direction = new THREE.Vector3();
    if (controller) {
        controller.getWorldPosition(origin);
        direction.set(0, 0, -1).applyQuaternion(controller.getWorldQuaternion(new THREE.Quaternion()));
    } else {
        camera.getWorldPosition(origin);
        camera.getWorldDirection(direction);
    }
    return { origin, direction };
}

function raycastFrom(controller) {
    const { origin, direction } = aimRay(controller);
    return world.raycast(origin, direction, REACH);
}

// The X of a window hit by a ray, unless a block stands in front of it
function closeButtonOnRay(origin, direction) {
    const hit = windows.hitClose(origin, direction);
    if (!hit) return null;
    const block = world.raycast(origin, direction, REACH);
    if (block) {
        const box = new THREE.Box3(new THREE.Vector3(...block.position), new THREE.Vector3(...block.position).addScalar(1));
        const blockHit = new THREE.Ray(origin, direction).intersectBox(box, new THREE.Vector3());
        if (blockHit && blockHit.distanceTo(origin) < hit.distance) return null;
    }
    return hit.win;
}

function closeButtonAimed(controller) {
    const { origin, direction } = aimRay(controller);
    return closeButtonOnRay(origin, direction);
}

function closeButtonUnderPointer() {
    if (!pointer.inside) return null;
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(pointer.x, pointer.y), camera);
    return closeButtonOnRay(ray.ray.origin, ray.ray.direction);
}

function updateTarget() {
    const inXR = renderer.xr.isPresenting;
    const aim = inXR ? aimController() : null;
    target = raycastFrom(aim);

    // Aiming at the X of a window (crosshair, VR controller, or the free mouse cursor): light it up,
    // and do not show the block behind it as the target, a click closes the window instead
    const aimedClose = (controls.isLocked || inXR) ? closeButtonAimed(aim) : closeButtonUnderPointer();
    windows.setHovered(menu.isOpen ? null : aimedClose);
    if (aimedClose && (controls.isLocked || inXR)) target = null;
    highlight.visible = !!target;
    if (target) highlight.position.set(target.position[0] + 0.5, target.position[1] + 0.5, target.position[2] + 0.5);

    for (const controller of xrControllers) {
        // Stretch each laser until the block it points to
        const hit = controller === aim ? target : raycastFrom(controller);
        const { origin } = aimRay(controller);
        const length = hit ? origin.distanceTo(new THREE.Vector3(...hit.position).addScalar(0.5)) : REACH;
        controller.userData.laser.scale.z = Math.max(0.05, length);
    }

    heldBlock.visible = inXR && !!aim;
    if (aim && heldBlock.parent !== aim) aim.add(heldBlock);
}

function breakBlock(source) {
    // "Break" on the X of a window closes that window
    const win = closeButtonAimed(source);
    if (win) {
        windows.close(win);
        return;
    }
    const hit = source ? raycastFrom(source) : target;
    if (!hit) return;
    const [x, y, z] = hit.position;
    if (y > 0) world.setBlock(x, y, z, BLOCK.AIR); // keep the floor of the world
}

function placeBlock(source) {
    const hit = source ? raycastFrom(source) : target;
    if (!hit) return;
    // The new block goes next to the one we aim at, on the face we hit
    const x = hit.position[0] + hit.normal[0], y = hit.position[1] + hit.normal[1], z = hit.position[2] + hit.normal[2];
    if (!player.overlapsBlock(x, y, z)) world.setBlock(x, y, z, PLACEABLE[selected]);
}

// Gamepad right stick looks around (outside VR, where your head does it)
function applyLook(look) {
    if (look.lengthSq() === 0) return;
    const view = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ');
    view.y -= look.x;
    view.x = THREE.MathUtils.clamp(view.x - look.y, -Math.PI / 2 + 0.01, Math.PI / 2 - 0.01);
    camera.quaternion.setFromEuler(view);
}

// ---------------------------------------------------------------- selected block
let selected = 0; // index in PLACEABLE

function select(i) {
    selected = (i + PLACEABLE.length) % PLACEABLE.length;
    paintHeldBlock(PLACEABLE[selected]);
}
select(0);

// ---------------------------------------------------------------- game loop
const debug = document.getElementById('debug');
const timer = new THREE.Timer();
let frames = 0, fps = 0, fpsTime = 0;

function animate() {
    // Clamp the delta: after switching tabs it can be several seconds and the player would fly away
    timer.update();
    const dt = Math.min(timer.getDelta(), 0.1);
    const inXR = renderer.xr.isPresenting;
    const renderDistance = inXR ? RENDER_DISTANCE_VR : RENDER_DISTANCE;

    // Build / unload chunk meshes around the player (collisions use the block data, not the meshes)
    const pending = world.update(player.position, renderDistance);

    input.update(dt, renderer.xr.getSession());
    const playing = isPlaying();
    overlay.classList.toggle('hidden', playing || menu.isOpen);
    hint.classList.toggle('hidden', !(resumePending && !controls.isLocked && !menu.isOpen));
    menuButton.classList.toggle('hidden', menu.isOpen || inXR);
    for (const event of input.drain()) {
        if (!playing) continue;
        switch (event.type) {
            case 'break': breakBlock(event.source); break;
            case 'place': placeBlock(event.source); break;
            case 'next': select(selected + 1); break;
            case 'prev': select(selected - 1); break;
            case 'toggleFly': player.toggleFly(); break;
            case 'turn': player.turn(event.angle); break;
        }
    }
    if (playing && !inXR) applyLook(input.look);

    player.update(playing ? dt : 0, input, inXR);
    updateTarget();

    // Under water everything turns blue and the fog gets very close
    const underwater = player.eyeInWater;
    const fogFar = renderDistance * CHUNK_SIZE;
    scene.fog.color.copy(underwater ? UNDERWATER : SKY);
    scene.background.copy(scene.fog.color);
    scene.fog.near = underwater ? 1 : fogFar * 0.55;
    scene.fog.far = underwater ? 24 : fogFar * 0.95;

    renderer.render(scene, camera);
    if (!inXR) windows.render(camera); // the HTML layer, with the same camera so it lines up with the world

    frames++;
    fpsTime += dt;
    if (fpsTime >= 0.5) {
        fps = Math.round(frames / fpsTime);
        frames = 0;
        fpsTime = 0;
    }
    const p = player.position;
    debug.textContent =
        `${fps} fps\n` +
        `xyz ${p.x.toFixed(1)} ${p.y.toFixed(1)} ${p.z.toFixed(1)}\n` +
        `chunk ${Math.floor(p.x / CHUNK_SIZE)} ${Math.floor(p.z / CHUNK_SIZE)}  loading ${pending}\n` +
        (player.flying ? 'flying\n' : '') +
        (input.usingGamepad ? 'gamepad\n' : '') +
        `block ${BLOCK_INFO[PLACEABLE[selected]].name}  (: to change)\n` +
        (target ? `looking at ${BLOCK_INFO[target.id].name}` : '');
}
// setAnimationLoop (instead of requestAnimationFrame) is required for VR: headsets have their own frame clock
renderer.setAnimationLoop(animate);

// Handy to explore from the browser devtools console, e.g. voxelWorld.player.position
window.voxelWorld = { scene, camera, renderer, world, player, input, windows };
