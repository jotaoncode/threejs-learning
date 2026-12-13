import * as THREE from 'three';
import { BLOCK, isSolid } from './blocks.js';

// The player is an invisible box (an AABB: axis aligned bounding box) 0.6 wide and 1.8 tall.
// `position` is the center of its feet.
//
// The camera is not moved directly: it lives inside `rig`, a group standing on the floor at the
// player's feet. On desktop the camera sits at a fixed eye height inside the rig. In VR the headset
// moves the camera inside the rig (your real head height, leaning, walking around your room), and
// turning with the thumbstick rotates the whole rig.
const WIDTH = 0.6;
const HEIGHT = 1.8;
const EYE_HEIGHT = 1.62;
const EPSILON = 0.001;

const GRAVITY = 28;
const JUMP_SPEED = 8.6;
const WALK_SPEED = 4.5;
const SPRINT_SPEED = 7.5;
const FLY_SPEED = 14;

export class Player {
    constructor(camera, world) {
        this.camera = camera;
        this.world = world;
        this.position = new THREE.Vector3();
        this.velocity = new THREE.Vector3();
        this.onGround = false;
        this.inWater = false;
        this.touchingWall = false; // pushing against a block sideways (used to climb out of the water)
        this.flying = false;

        this.rig = new THREE.Group();
        this.rig.add(camera);
        this.previousHead = null; // last headset position inside the rig, to follow real-world steps
    }

    toggleFly() {
        this.flying = !this.flying;
        this.velocity.y = 0;
    }

    // VR snap turn
    turn(angle) {
        this.rig.rotation.y += angle;
    }

    spawn(x, z) {
        // Drop the player on top of the highest block of that column
        let y = 63;
        while (y > 0 && this.world.getBlock(Math.floor(x), y, Math.floor(z)) === BLOCK.AIR) y--;
        this.position.set(x, y + 1, z);
        this.velocity.set(0, 0, 0);
    }

    // input: the Input object (see input.js). inXR: is a VR session running?
    update(dt, input, inXR) {
        this.applyInput(dt, input);

        // Big frames are split in small steps so we can never jump through a block in one step
        const steps = Math.ceil(dt / 0.01);
        const stepDt = dt / steps;
        for (let i = 0; i < steps; i++) this.step(stepDt);

        if (this.position.y < -30) this.spawn(this.position.x, this.position.z); // fell out of the world

        this.updateRig(inXR);
    }

    updateRig(inXR) {
        if (!inXR) {
            this.rig.position.copy(this.position);
            this.camera.position.set(0, EYE_HEIGHT, 0);
            this.previousHead = null;
            return;
        }
        // In VR `position` follows the head (seen from above) and the rig is shifted so that the head
        // ends exactly there. camera.position is the headset pose inside the rig, written by three.js.
        const head = new THREE.Vector3(this.camera.position.x, 0, this.camera.position.z);
        if (this.previousHead) {
            // Real steps in your room move the player too, through the same collisions as the thumbstick:
            // you can not walk through a wall in real life either. Big jumps are a recentered headset, not a step.
            const step = head.clone().sub(this.previousHead).applyAxisAngle(this.rig.up, this.rig.rotation.y);
            if (step.length() < 0.5) {
                this.moveAxis('x', step.x);
                this.moveAxis('z', step.z);
            }
        }
        this.previousHead = head;
        const offset = head.clone().applyAxisAngle(this.rig.up, this.rig.rotation.y);
        this.rig.position.set(this.position.x - offset.x, this.position.y, this.position.z - offset.z);
    }

    applyInput(dt, input) {
        // The direction the camera looks at, flattened on the ground: W should not make you fly into the sky
        const forward = new THREE.Vector3();
        this.camera.getWorldDirection(forward);
        forward.y = 0;
        forward.normalize();
        const right = new THREE.Vector3().crossVectors(forward, this.camera.up).normalize();

        // input.move is already between 0 and 1: half tilting an analog stick walks slowly
        const wish = new THREE.Vector3()
            .addScaledVector(forward, input.move.y)
            .addScaledVector(right, input.move.x);

        let speed = this.flying ? FLY_SPEED : input.sprint ? SPRINT_SPEED : WALK_SPEED;
        if (this.inWater && !this.flying) speed *= 0.6;

        // Horizontal velocity follows the keys directly (a tiny bit of smoothing feels nicer)
        const blend = 1 - Math.exp(-dt * (this.onGround || this.flying ? 20 : 6));
        this.velocity.x += (wish.x * speed - this.velocity.x) * blend;
        this.velocity.z += (wish.z * speed - this.velocity.z) * blend;

        // Vertical impulses only. Gravity itself is applied in step(), see the comment there.
        const space = input.jump;
        if (this.flying) {
            this.velocity.y = input.flyVertical * FLY_SPEED;
        } else if (this.inWater) {
            if (space && this.touchingWall) this.velocity.y = JUMP_SPEED; // push yourself out on the shore
            else if (space) this.velocity.y = 3.5; // swim up
        } else if (space && this.onGround) {
            this.velocity.y = JUMP_SPEED;
        }
    }

    // Move one axis at a time. If we end up inside a block, push the player back to that block's border.
    // Resolving axes separately is what allows sliding along walls instead of sticking to them.
    // Gravity is added on EVERY small step, not once per frame: that way each step pushes the player a
    // little into the ground, collides, and knows it is standing on something (onGround). Otherwise
    // only the first step of a frame touched the ground and jumping depended on the frame rate.
    step(dt) {
        if (!this.flying) {
            if (this.inWater) {
                this.velocity.y = Math.max(this.velocity.y - GRAVITY * 0.25 * dt, -3); // slow sinking
            } else {
                this.velocity.y = Math.max(this.velocity.y - GRAVITY * dt, -50); // terminal velocity
            }
        }

        this.onGround = false;
        this.touchingWall = false;
        if (this.moveAxis('x', this.velocity.x * dt)) { this.velocity.x = 0; this.touchingWall = true; }
        if (this.moveAxis('z', this.velocity.z * dt)) { this.velocity.z = 0; this.touchingWall = true; }
        if (this.moveAxis('y', this.velocity.y * dt)) {
            if (this.velocity.y < 0) this.onGround = true;
            this.velocity.y = 0;
        }

        // In water if the feet or the waist are in a water block
        const x = Math.floor(this.position.x), z = Math.floor(this.position.z);
        this.inWater = this.world.getBlock(x, Math.floor(this.position.y), z) === BLOCK.WATER ||
            this.world.getBlock(x, Math.floor(this.position.y + 0.9), z) === BLOCK.WATER;
    }

    moveAxis(axis, delta) {
        if (delta === 0) return false;
        const p = this.position;
        const before = p[axis];
        p[axis] += delta;
        if (!this.collides()) return false;

        const half = WIDTH / 2;
        if (axis === 'y') {
            if (delta < 0) p.y = Math.floor(p.y) + 1; // land on top of the block under the feet
            else p.y = Math.floor(p.y + HEIGHT) - HEIGHT - EPSILON; // bump the head
        } else {
            if (delta < 0) p[axis] = Math.floor(p[axis] - half) + 1 + half + EPSILON;
            else p[axis] = Math.floor(p[axis] + half) - half - EPSILON;
        }
        // In rare corner cases snapping is not enough: just undo the movement
        if (this.collides()) p[axis] = before;
        return true;
    }

    // Is any solid block overlapping the player's box?
    collides() {
        return this.intersectsBox(this.position, (x, y, z) => isSolid(this.world.getBlock(x, y, z)));
    }

    // Would a block at (x, y, z) overlap the player? Used to forbid placing a block inside yourself.
    overlapsBlock(bx, by, bz) {
        return this.intersectsBox(this.position, (x, y, z) => x === bx && y === by && z === bz);
    }

    intersectsBox(p, test) {
        const half = WIDTH / 2;
        const minX = Math.floor(p.x - half), maxX = Math.floor(p.x + half);
        const minY = Math.floor(p.y), maxY = Math.floor(p.y + HEIGHT);
        const minZ = Math.floor(p.z - half), maxZ = Math.floor(p.z + half);
        for (let x = minX; x <= maxX; x++) {
            for (let y = minY; y <= maxY; y++) {
                for (let z = minZ; z <= maxZ; z++) {
                    if (test(x, y, z)) return true;
                }
            }
        }
        return false;
    }

    get eyeInWater() {
        const eye = this.camera.getWorldPosition(new THREE.Vector3());
        return this.world.getBlock(Math.floor(eye.x), Math.floor(eye.y), Math.floor(eye.z)) === BLOCK.WATER;
    }
}
