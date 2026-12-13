# Objectives

Learn on this beautiful library and all of the things it has to offer.

## From the very basics to deeper concepts

This git hub will provide the first steps from very basic configurations to start working all the way with threejs. It is splitted in different small projects.

### Configurations

I will work on Chrome latest version. I did not needed to go on many configurations, but there are some ocassions where you need to enable the webgl for the browser, in order to do so you need to find the flag that fit your needs and just enable it.

### Some little server to expose things


A little server of nodejs to expose anything I need in no more than 6 lines of code could be an option. Why node in this case? well many of the persons that will read about this will need to know a bit of node, so it is a good option to do it this way.

server.js is the one that has the magic.

express static content is inside of public.

### Start playing with the projects

run the installation with

$ npm i

run nodemon to start the server that refresh each time we make changes on the public folder

$ nodemon server.js

### How three.js is loaded

The project uses a current three.js (0.187) and Express 5. Modern three.js is only distributed as ES modules (the old `three.js` global script was removed), so each example's `index.html` declares an import map:

```html
<script type='importmap'>
    { "imports": { "three": "/vendor/three/three.module.js", "three/addons/": "/vendor/three/addons/" } }
</script>
<script type='module' src='./index.js'></script>
```

and its scripts start with `import * as THREE from 'three';`. `server.js` serves `node_modules/three/build` under `/vendor/three` and the addons (controls, loaders...) under `/vendor/three/addons`.

### First project

So the first project is very basic one that comes from the mrdoob repo of threejs, to see that all is good and running as expected.

Still there is a lot to learn from the first concepts of this example. Perspective Camera, Geometry and Mesh. Scene and render with request animation frame.

### Voxel world

`public/voxel-world` is a blocky sandbox world you can walk around in and build on (http://localhost:3000/voxel-world/).

Like every example, it loads three.js as ES modules through an import map (see below). Concepts covered:

- **The map** (`js/world.js`): for now it is a flat, endless plane of grass with dirt and stone below, with no hills, water or trees. `js/noise.js` still has seeded Perlin noise and fBm helpers to bring terrain back later.
- **Texture atlas** (`js/textures.js`): every 16x16 texture is painted pixel by pixel on a canvas, with no image files. All of them go in one texture, with `NearestFilter` for the pixel-art look.
- **Chunks and meshing** (`js/world.js`): the world is split into 16x64x16 chunks. Each chunk is turned into a single `BufferGeometry` that contains only the faces you can see, which keeps draw calls low. Chunks load and unload around the player, and fog hides the edge of the world.
- **Ambient occlusion**: corners next to other blocks get darker vertex colors.
- **Web page windows** (`js/windows.js`): **Open window** in the options menu places a window with a web page (an iframe) in front of you. By default it shows the first project, a three.js scene inside the three.js world. Type `:open <address>` to choose the page, for example `:open /` or `:open threejs.org`. You can open several: each new one stands next to the previous ones. To close a window:
  - click the **X** above its top-right corner, with the crosshair while playing, with the mouse cursor, or with a VR controller (the X lights up red when you aim at it). It is a small WebGL plane, not HTML, so all those ways can reach it;
  - or use the **Open windows** strip in the options menu: one card per window with the page's title and its own ×. The strip scrolls left and right (arrow buttons or mouse wheel), and with the keyboard press arrow down to reach it and Enter to close the selected window;
  - or type `:close` to close the window you're looking at.

  It uses three.js' `CSS3DRenderer`, which moves real HTML elements with CSS 3D transforms using the same camera as the WebGL renderer. The HTML layer sits behind the WebGL canvas, and each window has a plane that "punches a hole" (alpha 0, `NoBlending`) in the canvas, so blocks in front of a window still hide it. To use a page, press Esc so the mouse is free, then click inside the window; click outside to go back to playing. Titles can only be read from pages of this same site; other sites show their address instead. Many websites refuse to be shown inside an iframe (they send `X-Frame-Options`), so those windows stay blank. In VR, windows are dark panels, because headsets can't show HTML.
- **Player physics** (`js/player.js`): an AABB collides with the blocks one axis at a time, which lets you slide along walls. It also has gravity, jumping, swimming and a fly mode.
- **Voxel raycasting**: the DDA algorithm walks the ray block by block to find the block under the crosshair, so you can break and place blocks.

- **Input** (`js/input.js`): keyboard + mouse, a gamepad and VR controllers are all turned into the same actions (move, jump, break, place...), so the game code does not care which device you use.
- **Options menu** (`js/block-menu.js`): there is no block bar on screen. Type `:` (like the command line of vim) to open a menu of blocks and actions, type to filter it, and pick with Enter or a click. Esc closes it and you keep walking. Browsers don't allow re-capturing the mouse on Esc, so after Esc your next click brings mouse-look back. Without a physical keyboard (touch screen, mouse only), the `:⌨` button in the bottom-left corner opens the menu with an on-screen keyboard. It types into the same command line, and the ⌨ button on the command line shows or hides it at any time.
- **Virtual reality** (WebXR): `renderer.xr` draws one image per eye and moves the camera with your head. The camera lives inside a "rig" (a group at the player's feet). The thumbsticks move and turn the rig. Your real steps also go through the block collisions, so you can't walk through a wall in real life either. Each controller gets a laser pointer, and the selected block is shown in your hand, because HTML (like the block menu) can't be seen inside a headset.

Controls (the same table is shown in the game):

| Action | Keyboard + mouse | Gamepad | VR controllers |
|---|---|---|---|
| Move | W A S D | Left stick | Left stick (or walk in your room) |
| Look / turn | Mouse | Right stick | Your head, right stick snaps 30° |
| Jump | Space | A | A |
| Sprint | Shift | Left stick click | Left stick click |
| Break block | Left click | RT | Trigger (or pinch with hand tracking) |
| Place block | Right click | LT | Grip (or grab with hand tracking) |
| Choose block | `:` or the `:⌨` button opens the block menu (type to filter, arrows, Enter to pick, Esc to close) | LB / RB | X / Y |
| Fly mode | F | Y | B |
| Fly down | Shift / Ctrl | B | Right stick down |

#### Playing in VR

WebXR only runs on `localhost` or over `https`. To use a headset such as a Meta Quest:

- **USB:** connect the headset and run `adb reverse tcp:3000 tcp:3000`. Then open http://localhost:3000/voxel-world/ in the headset browser and press **ENTER VR**. This works because, for the headset, the page is still on localhost.
- **Wi-Fi:** serve the page over https, for example with a tunnel or a self-signed certificate.

Without a headset you can test with the [Immersive Web Emulator](https://chromewebstore.google.com/detail/immersive-web-emulator/cgffilbpcibhmcfbgggfhfolhkfbhmik) browser extension. It emulates a Quest headset and its controllers in the browser.
