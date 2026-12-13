import * as THREE from 'three';

// All the ways to play end up in the same place: this class turns keyboard + mouse, a gamepad
// (Xbox / PlayStation style) and VR controllers into the same small set of actions.
// The rest of the game never asks "was W pressed?", it asks "how much does the player want to move forward?".
//
// Two kinds of output:
//  - continuous state, refreshed every frame by update(): move, look, jump, sprint, flyVertical
//  - one-shot events (a click, a button press), read once with drain():
//      { type: 'break' | 'place', source }   source = the VR controller that fired it (null: use the camera)
//      { type: 'next' | 'prev' }             change the selected block (gamepad and VR, no menu there)
//      { type: 'toggleFly' }
//      { type: 'turn', angle }               VR snap turn

const DEADZONE = 0.15;
const GAMEPAD_LOOK_SPEED = 2.6; // radians per second at full stick
const SNAP_TURN = Math.PI / 6; // 30 degrees, snap turning is more comfortable than smooth turning in VR

// Standard gamepad layout (https://w3c.github.io/gamepad/#remapping)
const PAD = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, L3: 10 };
// WebXR "xr-standard" controller layout (https://www.w3.org/TR/webxr-gamepads-module-1/)
// trigger (0) and squeeze (1) are not polled: they arrive as select / squeeze events, see addXRController
const XR = { STICK_PRESS: 3, A_X: 4, B_Y: 5 };

export class Input {
    // keyboardEnabled / mouseEnabled: () => boolean, may keyboard shortcuts / mouse buttons act right now?
    constructor({ keyboardEnabled, mouseEnabled }) {
        this.keyboardEnabled = keyboardEnabled;
        this.mouseEnabled = mouseEnabled;
        this.keys = new Set();
        this.events = [];

        this.move = new THREE.Vector2(); // x: right, y: forward, length <= 1
        this.look = new THREE.Vector2(); // radians to rotate the view this frame (gamepad right stick)
        this.jump = false;
        this.sprint = false;
        this.flyVertical = 0; // -1 down .. 1 up

        this.usingGamepad = false; // becomes true when a gamepad button is pressed outside VR
        this.previousButtons = new Map(); // to detect the moment a button goes down (an "edge")
        this.turnReady = true;

        document.addEventListener('keydown', (e) => {
            this.keys.add(e.code);
            if (!this.keyboardEnabled() || e.repeat) return; // e.repeat: key held down, act only once
            if (e.code === 'KeyF') this.emit('toggleFly');
        });
        document.addEventListener('keyup', (e) => this.keys.delete(e.code));
        document.addEventListener('mousedown', (e) => {
            if (!this.mouseEnabled()) return;
            if (e.button === 0) this.emit('break');
            if (e.button === 2) this.emit('place');
        });
        document.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    emit(type, data = {}) {
        this.events.push({ type, source: null, ...data });
    }

    // Returns the events since the last call and forgets them
    drain() {
        const events = this.events;
        this.events = [];
        return events;
    }

    // Forget held keys, e.g. when the mouse is released, so the player does not keep walking
    releaseAll() {
        this.keys.clear();
    }

    // VR controllers are THREE.Group objects given by renderer.xr.getController(i).
    // Pulling the trigger is a "select" and pressing the grip a "squeeze". These events also come from
    // hand tracking (pinch / grab) and from single button headsets, so they work with any VR input.
    addXRController(controller) {
        controller.addEventListener('selectstart', () => this.events.push({ type: 'break', source: controller }));
        controller.addEventListener('squeezestart', () => this.events.push({ type: 'place', source: controller }));
    }

    update(dt, xrSession) {
        this.move.set(0, 0);
        this.look.set(0, 0);
        this.jump = false;
        this.sprint = false;
        this.flyVertical = 0;

        this.readKeyboard();
        if (xrSession) this.readXRControllers(xrSession);
        else this.readGamepads(dt);

        if (this.move.lengthSq() > 1) this.move.normalize();
        this.flyVertical = THREE.MathUtils.clamp(this.flyVertical, -1, 1);
    }

    readKeyboard() {
        const k = this.keys;
        if (k.has('KeyW')) this.move.y += 1;
        if (k.has('KeyS')) this.move.y -= 1;
        if (k.has('KeyD')) this.move.x += 1;
        if (k.has('KeyA')) this.move.x -= 1;
        const shift = k.has('ShiftLeft') || k.has('ShiftRight');
        if (k.has('Space')) { this.jump = true; this.flyVertical += 1; }
        if (shift) this.sprint = true;
        if (shift || k.has('ControlLeft')) this.flyVertical -= 1;
    }

    readGamepads(dt) {
        for (const pad of navigator.getGamepads?.() ?? []) {
            if (!pad || pad.mapping !== 'standard') continue;
            const pressed = (i) => !!pad.buttons[i]?.pressed;
            const down = (i) => this.edge(pad.index + ':' + i, pressed(i));

            if (pad.buttons.some(b => b.pressed)) this.usingGamepad = true;

            this.move.x += deadzone(pad.axes[0]);
            this.move.y -= deadzone(pad.axes[1]); // stick up is negative
            this.look.x += deadzone(pad.axes[2]) * GAMEPAD_LOOK_SPEED * dt;
            this.look.y += deadzone(pad.axes[3]) * GAMEPAD_LOOK_SPEED * dt;

            if (pressed(PAD.A)) { this.jump = true; this.flyVertical += 1; }
            if (pressed(PAD.B)) this.flyVertical -= 1;
            if (pressed(PAD.L3)) this.sprint = true;
            if (down(PAD.RT)) this.emit('break');
            if (down(PAD.LT)) this.emit('place');
            if (down(PAD.RB)) this.emit('next');
            if (down(PAD.LB)) this.emit('prev');
            if (down(PAD.Y)) this.emit('toggleFly');
        }
    }

    // Thumbsticks and face buttons of the VR controllers. Left hand moves, right hand turns.
    readXRControllers(session) {
        for (const source of session.inputSources) {
            const pad = source.gamepad;
            if (!pad) continue; // e.g. tracked hands: they only give select / squeeze events
            const hand = source.handedness;
            const pressed = (i) => !!pad.buttons[i]?.pressed;
            const down = (i) => this.edge(hand + ':' + i, pressed(i));
            const [sx, sy] = stick(pad);

            if (hand === 'left') {
                this.move.x += sx;
                this.move.y -= sy;
                if (pressed(XR.STICK_PRESS)) this.sprint = true;
                if (down(XR.A_X)) this.emit('prev');
                if (down(XR.B_Y)) this.emit('next');
            } else {
                // Snap turn: one turn per flick, the stick has to come back to the center before the next one
                if (Math.abs(sx) > 0.7 && this.turnReady) {
                    this.emit('turn', { angle: -Math.sign(sx) * SNAP_TURN });
                    this.turnReady = false;
                } else if (Math.abs(sx) < 0.4) {
                    this.turnReady = true;
                }
                this.flyVertical -= sy; // only used while flying
                if (pressed(XR.A_X)) { this.jump = true; this.flyVertical += 1; }
                if (down(XR.B_Y)) this.emit('toggleFly');
            }
        }
    }

    // true only on the frame the button goes from released to pressed
    edge(id, isPressed) {
        const was = this.previousButtons.get(id) || false;
        this.previousButtons.set(id, isPressed);
        return isPressed && !was;
    }
}

function deadzone(v = 0) {
    return Math.abs(v) < DEADZONE ? 0 : v;
}

// Most VR controllers have a thumbstick on axes 2/3, some older ones (e.g. touchpads) only on axes 0/1
function stick(pad) {
    const a = [deadzone(pad.axes[2]), deadzone(pad.axes[3])];
    const b = [deadzone(pad.axes[0]), deadzone(pad.axes[1])];
    return Math.hypot(...a) >= Math.hypot(...b) ? a : b;
}
