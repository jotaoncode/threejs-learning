import { BLOCK_INFO } from './blocks.js';
import { TILE_NAMES, TILE_SIZE } from './textures.js';

// The options menu, opened with ":" like the command line of vim. It lists the blocks you can place,
// a few actions (like opening a window with a web page) and the open windows, each with an X to close it.
//  - type to filter the list by name ("bri" -> Brick, "open" -> Open window, a window's title)
//  - or type a command: "open <address>" opens a window with that page (":open threejs.org"),
//    "close" closes the window you look at
//  - arrows or Tab / Shift+Tab move the selection, Enter picks it (a mouse click on a tile works too)
//  - Esc closes it without changing anything, so does Backspace on an empty command line (as in vim)
//  - without a physical keyboard (touch screen, mouse only) an on-screen keyboard types the same keys
//
// It only deals with the HTML; what happens next is decided by main.js through callbacks:
//   onPick(blockId, byGesture), onAction(actionId, argument, byGesture), onClose(byGesture),
//   onCloseWindow(windowId) (the menu stays open), and getWindows() -> [{ id, title }]
// byGesture is true when it came from a click or a tap: browsers only allow capturing the mouse again
// after such a "user gesture".
const COLUMNS = 5;

// Layout of the on-screen keyboard. Special keys use the same names as KeyboardEvent.key,
// so a tap and a real key press go through the very same code (handleKey).
// The digits and symbols are there to type web addresses.
const KEY_ROWS = [
    '1234567890'.split(''),
    'qwertyuiop'.split(''),
    'asdfghjkl'.split('').concat([':']),
    'zxcvbnm'.split('').concat(['.', '/', 'Backspace']),
    ['-', '_', '?', '=', '&', '#'],
    ['Escape', ' ', 'Enter'],
];
const KEY_LABELS = { 'Backspace': '⌫', 'Escape': 'Esc', ' ': 'space', 'Enter': 'Enter ↵' };

const KEYBOARD_ICON = `<svg class='kbd-icon' viewBox='0 0 24 16' aria-hidden='true'><rect x='0.75' y='0.75' width='22.5' height='14.5' rx='2' fill='none' stroke='currentColor' stroke-width='1.5'/><g fill='currentColor'><rect x='4' y='4' width='2' height='2'/><rect x='8' y='4' width='2' height='2'/><rect x='12' y='4' width='2' height='2'/><rect x='16' y='4' width='2' height='2'/><rect x='5' y='8' width='2' height='2'/><rect x='9' y='8' width='2' height='2'/><rect x='13' y='8' width='2' height='2'/><rect x='17' y='8' width='2' height='2'/><rect x='7' y='11.5' width='10' height='1.5'/></g></svg>`;

// Commands typed on the command line
const OPEN_COMMAND = /^open\s+(\S+)$/i; // "open <address>"
const CLOSE_COMMAND = /^close$/i;

export class BlockMenu {
    // blocks: the block ids that can be placed
    // actions: [{ id, name, icon }] where icon is an SVG / HTML string
    constructor({ blocks, actions = [], atlas, onPick, onAction, onClose, onCloseWindow, getWindows }) {
        this.onPick = onPick;
        this.onAction = onAction;
        this.onClose = onClose;
        this.onCloseWindow = onCloseWindow;
        this.getWindows = getWindows;
        this.isOpen = false;
        this.filter = '';
        this.active = 0; // index inside the filtered list
        this.current = null; // the block in hand, marked in the grid

        this.root = document.createElement('div');
        this.root.id = 'block-menu';
        this.root.classList.add('hidden');
        this.root.innerHTML = `
            <div class='panel'>
                <div class='header'>
                    <span class='title'>Options</span>
                    <button class='close' title='Close (Esc)'>&times;</button>
                </div>
                <div class='grid'></div>
                <div class='strip-title'></div>
                <div class='strip-wrap'>
                    <button class='scroll' data-direction='-1' title='Scroll left'>&lsaquo;</button>
                    <div class='strip'></div>
                    <button class='scroll' data-direction='1' title='Scroll right'>&rsaquo;</button>
                </div>
                <div class='cmdline'>
                    <span>:<span class='filter'></span><span class='cursor'></span></span>
                    <button class='keyboard-toggle' title='On-screen keyboard'>${KEYBOARD_ICON}</button>
                </div>
                <div class='preview'></div>
                <div class='osk hidden'></div>
                <div class='help'>type to filter &middot; :open &lt;address&gt; &middot; :close &middot; arrows / Tab move &middot; Enter pick &middot; Esc close</div>
            </div>`;
        document.body.appendChild(this.root);
        this.grid = this.root.querySelector('.grid');
        this.filterText = this.root.querySelector('.filter');
        this.preview = this.root.querySelector('.preview');
        this.keyboard = this.root.querySelector('.osk');
        this.strip = this.root.querySelector('.strip');
        this.stripTitle = this.root.querySelector('.strip-title');

        // The strip of open windows scrolls sideways: with the arrow buttons, or the mouse wheel over it
        for (const button of this.root.querySelectorAll('.scroll')) {
            this.makeButton(button, () => this.strip.scrollBy({ left: Number(button.dataset.direction) * 240, behavior: 'smooth' }));
        }
        this.strip.addEventListener('wheel', (e) => {
            e.preventDefault();
            this.strip.scrollLeft += e.deltaY + e.deltaX;
        }, { passive: false });

        this.makeButton(this.root.querySelector('.close'), () => this.close(true));
        this.makeButton(this.root.querySelector('.keyboard-toggle'), () => this.keyboard.classList.toggle('hidden'));

        // The on-screen keyboard: one button per key
        for (const row of KEY_ROWS) {
            const line = document.createElement('div');
            line.className = 'row';
            for (const key of row) {
                const button = document.createElement('button');
                button.textContent = KEY_LABELS[key] ?? key;
                button.className = key.length > 1 || key === ' ' ? 'key wide' : 'key';
                this.makeButton(button, () => this.handleKey(key, false, true));
                line.appendChild(button);
            }
            this.keyboard.appendChild(line);
        }

        // The items of the grid, in navigation order: first the blocks, then the actions.
        // Each section has a title spanning the whole row; 10 blocks fill exactly two rows of 5,
        // so arrow up / down still land on the item right above / below.
        // After them come the window cards of the strip (rebuilt by refreshWindows).
        this.gridItems = [];
        this.windowItems = [];
        this.sections = [];
        this.addSection('Blocks', blocks.map((id) => {
            // Icon: the block's side texture copied out of the atlas
            const icon = document.createElement('canvas');
            icon.width = icon.height = TILE_SIZE;
            const index = TILE_NAMES.indexOf(BLOCK_INFO[id].tiles.side);
            icon.getContext('2d').drawImage(atlas.canvas, index * TILE_SIZE, 0, TILE_SIZE, TILE_SIZE, 0, 0, TILE_SIZE, TILE_SIZE);
            return { kind: 'block', id, name: BLOCK_INFO[id].name, icon };
        }));
        this.addSection('Windows', actions.map((action) => {
            const icon = document.createElement('div');
            icon.className = 'action-icon';
            icon.innerHTML = action.icon;
            return { kind: 'action', id: action.id, name: action.name, icon };
        }));

        // Capture phase on window: the menu sees the keys before the game does, and keeps them for itself
        window.addEventListener('keydown', (e) => this.onKey(e), true);
    }

    addSection(title, items) {
        if (!items.length) return;
        const heading = document.createElement('div');
        heading.className = 'section';
        heading.textContent = title;
        this.grid.appendChild(heading);
        this.sections.push({ heading, items });

        for (const item of items) {
            const tile = document.createElement('div');
            tile.className = 'tile';
            const name = document.createElement('span');
            name.textContent = item.name;
            tile.append(item.icon, name);
            // mousemove, not mouseenter: a tile that just appears under a resting cursor is not "hovered"
            tile.addEventListener('mousemove', () => {
                const position = this.visibleItems().indexOf(item);
                if (position === this.active) return;
                this.active = position;
                this.render();
            });
            tile.addEventListener('click', () => this.choose(item, true));
            this.grid.appendChild(tile);
            item.element = tile;
            this.gridItems.push(item);
        }
    }

    get items() {
        return this.gridItems.concat(this.windowItems);
    }

    // Rebuild the strip of open windows: one card per window, with its title and an X to close it.
    // main.js calls it when a window opens, closes or changes its title.
    refreshWindows() {
        const windows = this.getWindows();
        this.strip.textContent = '';
        this.windowItems = windows.map((win) => {
            const item = { kind: 'window', id: win.id, name: win.title };
            const card = document.createElement('div');
            card.className = 'card';
            card.title = win.title;
            const title = document.createElement('span');
            title.textContent = win.title;
            const close = document.createElement('button');
            close.className = 'card-close';
            close.title = 'Close this window';
            close.textContent = '\u00D7';
            this.makeButton(close, () => this.choose(item, true));
            card.append(title, close);
            card.addEventListener('mousemove', () => {
                const position = this.visibleItems().indexOf(item);
                if (position === this.active) return;
                this.active = position;
                this.render();
            });
            this.strip.appendChild(card);
            item.element = card;
            return item;
        });
        this.stripTitle.textContent = windows.length ? `Open windows (${windows.length})` : 'No open windows';
        if (this.isOpen) this.render();
    }

    // showKeyboard: open with the on-screen keyboard visible (when the menu was opened without a keyboard)
    open(currentBlock, { showKeyboard = false } = {}) {
        this.isOpen = true;
        this.current = currentBlock;
        this.filter = '';
        this.active = Math.max(0, this.items.findIndex((item) => item.kind === 'block' && item.id === currentBlock));
        this.keyboard.classList.toggle('hidden', !showKeyboard);
        this.root.classList.remove('hidden');
        this.refreshWindows();
        this.render();
    }

    hide() {
        this.isOpen = false;
        this.root.classList.add('hidden');
    }

    close(byGesture = false) {
        if (!this.isOpen) return;
        this.hide();
        this.onClose(byGesture);
    }

    choose(item, byGesture) {
        if (item.kind === 'window') {
            this.onCloseWindow(item.id); // the menu stays open, to close more windows
            return;
        }
        this.hide();
        if (item.kind === 'block') this.onPick(item.id, byGesture);
        else this.onAction(item.id, null, byGesture);
    }

    // Buttons of the menu never take the keyboard focus: otherwise a real Enter or Space typed later
    // would "press" the focused button again on top of what the command line does with that key.
    makeButton(button, action) {
        button.addEventListener('mousedown', (e) => e.preventDefault());
        button.addEventListener('click', (e) => {
            e.stopPropagation();
            action();
        });
    }

    visibleItems() {
        const text = this.filter.trim().toLowerCase(); // spaces around the text do not filter anything out
        return this.items.filter((item) => item.name.toLowerCase().includes(text));
    }

    onKey(e) {
        if (!this.isOpen) return;
        e.preventDefault(); // e.g. Tab would move the browser focus
        e.stopPropagation(); // the game must not walk or jump while we type here
        this.handleKey(e.key, e.shiftKey, false);
    }

    // A key, typed on the real keyboard or tapped on the on-screen one (byGesture = true)
    handleKey(key, shiftKey, byGesture) {
        const visible = this.visibleItems();

        switch (key) {
            case 'Escape':
                this.close(byGesture);
                return;
            case 'Enter': {
                const command = this.filter.trim().match(OPEN_COMMAND);
                if (command) {
                    this.hide();
                    this.onAction('open-window', command[1], byGesture);
                } else if (CLOSE_COMMAND.test(this.filter.trim())) {
                    this.hide();
                    this.onAction('close-window', null, byGesture);
                } else if (visible.length) {
                    this.choose(visible[this.active], byGesture);
                }
                return;
            }
            case 'Backspace':
                if (this.filter === '') this.close(byGesture);
                else this.setFilter(this.filter.slice(0, -1));
                return;
            case 'ArrowRight': this.move(1, visible, true); return;
            case 'ArrowLeft': this.move(-1, visible, true); return;
            case 'ArrowDown': this.move(COLUMNS, visible, false); return;
            case 'ArrowUp': this.move(-COLUMNS, visible, false); return;
            case 'Tab': this.move(shiftKey ? -1 : 1, visible, true); return;
        }
        // Any other single character is typed as is (letters keep their case: web addresses can need it)
        if (key.length === 1) this.setFilter(this.filter + key);
    }

    setFilter(text) {
        this.filter = text;
        this.active = 0;
        this.render();
    }

    // Left / right / Tab wrap around the whole list (grid, then window cards).
    // Up / down move by rows in the grid; down from the last row goes to the strip, up from the strip
    // comes back to the grid.
    move(step, visible, wrap) {
        if (!visible.length) return;
        const next = this.active + step;
        const inGrid = visible.filter((item) => item.kind !== 'window').length;
        if (wrap) {
            this.active = (next + visible.length) % visible.length;
        } else if (this.active >= inGrid) {
            if (step < 0 && inGrid) this.active = inGrid - 1; // from the strip, up: back to the grid
        } else if (step > 0 && next >= inGrid) {
            if (visible.length > inGrid) this.active = inGrid; // down from the grid: the first window card
        } else if (next >= 0) {
            this.active = next;
        }
        this.render();
    }

    render() {
        const visible = this.visibleItems();
        this.active = Math.min(this.active, Math.max(0, visible.length - 1));
        for (const item of this.items) {
            const position = visible.indexOf(item);
            item.element.classList.toggle('hidden', position === -1);
            item.element.classList.toggle('active', position === this.active);
            item.element.classList.toggle('current', item.kind === 'block' && item.id === this.current);
        }
        // Keep the selected window card visible in the scrolling strip
        visible[this.active]?.element.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
        for (const { heading, items } of this.sections) {
            heading.classList.toggle('hidden', !items.some((item) => visible.includes(item)));
        }
        this.filterText.textContent = this.filter;

        // Tell what Enter is going to do
        const command = this.filter.trim().match(OPEN_COMMAND);
        const item = visible[this.active];
        if (command) this.preview.textContent = `Enter: open a window with ${command[1]}`;
        else if (CLOSE_COMMAND.test(this.filter.trim())) this.preview.textContent = 'Enter: close the window you look at';
        else if (item?.kind === 'window') this.preview.textContent = `Enter: close "${item.name}"`;
        else if (item) this.preview.textContent = `Enter: ${item.kind === 'block' ? 'build with ' + item.name : item.name}`;
        else this.preview.textContent = 'nothing matches';
    }
}
