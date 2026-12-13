import * as THREE from 'three';
import { CSS3DRenderer, CSS3DObject } from 'three/addons/renderers/CSS3DRenderer.js';

// Windows with a web page (an iframe) floating in the world.
//
// WebGL can not draw a web page, so this uses CSS3DRenderer: a second renderer that moves real HTML
// elements with CSS 3D transforms, using the same camera as the WebGL renderer so both line up.
// The trick to mix the two (as in the three.js "css3d_youtube" example, plus a depth "hole"):
//  1. the CSS layer sits BEHIND the WebGL canvas
//  2. each window also has a plane in the WebGL scene, drawn with NoBlending and alpha 0: it does not
//     paint a color, it "punches a hole" in the canvas, so the iframe behind shows through
//  3. the hole is depth tested like any mesh, so blocks in front of a window still hide it
// In VR there is no HTML (headsets only show WebGL), so there the windows are dark panels.
//
// The close button (an X above the top right corner) is NOT HTML but a small WebGL plane: that way it
// can be clicked with the crosshair while playing, with the mouse cursor, and with a VR controller.

const PAGE_WIDTH = 1280; // CSS pixels of the web page
const PAGE_HEIGHT = 800;
const WIDTH = 3.2; // size in the world, in blocks
const SCALE = WIDTH / PAGE_WIDTH; // world units per CSS pixel
const HEIGHT = PAGE_HEIGHT * SCALE;
const DISTANCE = 3; // how far in front of the player a new window appears
const GAP = 0.6; // space between windows opened side by side
const CLOSE_SIZE = 0.3; // the X button, in blocks

export const DEFAULT_URL = '/first-project/';

export class Windows {
    constructor(scene) {
        this.scene = scene;
        this.cssScene = new THREE.Scene(); // CSS3DObjects live in their own scene, drawn by the CSS renderer
        this.list = [];
        this.nextId = 1;
        this.onChange = () => {}; // called when a window is opened, closed or changes its title
        this.hovered = null; // the window whose X is under the crosshair / pointer

        this.cssRenderer = new CSS3DRenderer();
        this.cssRenderer.setSize(window.innerWidth, window.innerHeight);
        this.cssRenderer.domElement.id = 'windows-layer';
        document.body.appendChild(this.cssRenderer.domElement);

        this.holeMaterial = new THREE.MeshBasicMaterial({
            color: 0x000000,
            opacity: 0,
            transparent: false,
            blending: THREE.NoBlending, // write (0, 0, 0, 0) as is: a transparent pixel in the canvas
            fog: false,
        });
        this.frameMaterial = new THREE.MeshLambertMaterial({ color: 0x222222, side: THREE.DoubleSide });
        this.closeGeometry = new THREE.PlaneGeometry(CLOSE_SIZE, CLOSE_SIZE);
        this.closeMaterial = new THREE.MeshBasicMaterial({ map: closeTexture('#333'), transparent: true });
        this.closeHoverMaterial = new THREE.MeshBasicMaterial({ map: closeTexture('#c0392b'), transparent: true });
        this.raycaster = new THREE.Raycaster();
    }

    // Opens a window in front of the camera, facing it, at eye height.
    // If that spot is taken, it goes to the side, so several windows stand next to each other.
    open(url, camera) {
        const eye = camera.getWorldPosition(new THREE.Vector3());
        const forward = camera.getWorldDirection(new THREE.Vector3()).setY(0).normalize();
        const right = new THREE.Vector3().crossVectors(forward, camera.up).normalize();
        const center = eye.clone().addScaledVector(forward, DISTANCE);

        const group = new THREE.Group(); // the pose shared by the WebGL parts and the CSS part
        for (const k of [0, 1, -1, 2, -2, 3, -3]) {
            group.position.copy(center).addScaledVector(right, k * (WIDTH + GAP));
            const taken = this.list.some((win) => win.group.position.distanceTo(group.position) < WIDTH * 0.8);
            if (!taken) break;
        }
        group.lookAt(eye.x, group.position.y, eye.z); // the front (+z) looks at the player

        const iframe = document.createElement('iframe');
        iframe.className = 'world-window';
        iframe.src = url;
        iframe.style.width = PAGE_WIDTH + 'px';
        iframe.style.height = PAGE_HEIGHT + 'px';
        iframe.referrerPolicy = 'no-referrer';

        const css = new CSS3DObject(iframe);
        css.position.copy(group.position);
        css.quaternion.copy(group.quaternion);
        css.scale.setScalar(SCALE);
        this.cssScene.add(css);

        const hole = new THREE.Mesh(new THREE.PlaneGeometry(WIDTH, HEIGHT), this.holeMaterial);
        const frame = new THREE.Mesh(new THREE.PlaneGeometry(WIDTH + 0.08, HEIGHT + 0.08), this.frameMaterial);
        frame.position.z = -0.01; // just behind the page: a border around it, and its back side
        const close = new THREE.Mesh(this.closeGeometry, this.closeMaterial);
        close.position.set(WIDTH / 2 - CLOSE_SIZE / 2, HEIGHT / 2 + 0.04 + CLOSE_SIZE / 2 + 0.04, 0);
        group.add(hole, frame, close);
        this.scene.add(group);

        const win = { id: this.nextId++, url, title: titleFromUrl(url), group, css, hole, close, element: iframe };
        // The page title is only known once the page is loaded (and again each time it navigates)
        iframe.addEventListener('load', () => {
            win.title = pageTitle(iframe) ?? titleFromUrl(url);
            this.onChange();
        });
        this.list.push(win);
        this.onChange();
        return win;
    }

    close(win) {
        const index = this.list.indexOf(win);
        if (index === -1) return;
        this.list.splice(index, 1);
        if (this.hovered === win) this.hovered = null;
        this.cssScene.remove(win.css);
        win.element.remove();
        this.scene.remove(win.group);
        win.hole.geometry.dispose();
        win.group.children[1].geometry.dispose(); // the frame (the close button shares one geometry)
        this.onChange();
    }

    closeById(id) {
        const win = this.list.find((w) => w.id === id);
        if (win) this.close(win);
    }

    // Closes the window the camera looks at (the closest to the center of the view),
    // or the last opened one when none is in sight
    closeLookedAt(camera) {
        if (!this.list.length) return;
        const eye = camera.getWorldPosition(new THREE.Vector3());
        const forward = camera.getWorldDirection(new THREE.Vector3());
        let best = null, bestDot = 0.8; // within ~37 degrees of the view center
        // From the newest to the oldest: when windows overlap, the newest one (drawn on top) wins
        for (const win of [...this.list].reverse()) {
            const dot = win.group.position.clone().sub(eye).normalize().dot(forward);
            if (dot > bestDot + 1e-6) { best = win; bestDot = dot; }
        }
        this.close(best ?? this.list[this.list.length - 1]);
    }

    // Which window's X does this ray hit? Returns { win, distance } or null
    hitClose(origin, direction) {
        if (!this.list.length) return null;
        this.raycaster.set(origin, direction);
        const hit = this.raycaster.intersectObjects(this.list.map((w) => w.close), false)[0];
        if (!hit) return null;
        return { win: this.list.find((w) => w.close === hit.object), distance: hit.distance };
    }

    // Light up the X under the crosshair / pointer (null: none)
    setHovered(win) {
        if (this.hovered === win) return;
        if (this.hovered) this.hovered.close.material = this.closeMaterial;
        this.hovered = win;
        if (win) win.close.material = this.closeHoverMaterial;
    }

    setXR(inXR) {
        this.cssRenderer.domElement.style.display = inXR ? 'none' : '';
        for (const win of this.list) win.hole.visible = !inXR; // the dark frame stays as a panel
    }

    setSize(width, height) {
        this.cssRenderer.setSize(width, height);
    }

    render(camera) {
        if (this.list.length) this.cssRenderer.render(this.cssScene, camera);
    }
}

// The X button picture: a rounded square with a white cross, painted on a canvas
function closeTexture(background) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = background;
    ctx.beginPath();
    ctx.roundRect(2, 2, 60, 60, 10);
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(20, 20); ctx.lineTo(44, 44);
    ctx.moveTo(44, 20); ctx.lineTo(20, 44);
    ctx.stroke();
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
}

// The <title> of the page, when the browser lets us read it: only pages of this same site.
// Other sites are "cross-origin": their content is private to them, so we fall back to their address.
function pageTitle(iframe) {
    try {
        const doc = iframe.contentDocument;
        return doc?.title?.trim() || doc?.querySelector('h1')?.textContent.trim() || null;
    } catch {
        return null;
    }
}

function titleFromUrl(url) {
    try {
        const u = new URL(url, location.href);
        return u.origin === location.origin ? u.pathname : u.hostname;
    } catch {
        return url;
    }
}

// What the user typed becomes an address: "/first-project/" and "https://..." stay as they are,
// "threejs.org" becomes "https://threejs.org"
export function normalizeUrl(text) {
    if (/^(https?:)?\/\//i.test(text) || text.startsWith('/')) return text;
    return 'https://' + text;
}
