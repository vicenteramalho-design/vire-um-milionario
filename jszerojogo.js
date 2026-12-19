/*
 * jszerojogo Core
 * A tiny 2D game library for TUMO JavaScript labs.
 *
 * The library hides the browser-specific details (DOM, Canvas API, event
 * listeners, requestAnimationFrame, collision maths). It does NOT implement
 * game logic: students write their own variables, functions, conditions,
 * loops and arrays.
 *
 * Load with a normal <script> tag. Exposes newGame, newList, startFunction and runFunction (the simple way to start, used in engine.js),
 * Game, Draw, Keyboard, and a few loose functions (random, randomNum, loop, newList, luck, showMessage, hideMessage). Browser only, no dependencies, no build step.
 *
 * File layout (in order):
 *   1. Utils            5. CollisionManager
 *   2. Renderer         6. Timers
 *   3. ObjectManager    7. GameUI
 *   4. InputManager     8. GameEngine
 *                       9. Public API
 */
(function () {
  "use strict";

  // Not in a browser (e.g. imported by Node): nothing to set up.
  if (typeof window === "undefined") return;

  /* ======================================================================
   * 1. Utils
   * ====================================================================== */

  const PREFIX = "jszerojogo: ";
  const warnedMessages = new Set();

  // Print a friendly warning only once per distinct message.
  function warnOnce(message) {
    if (warnedMessages.has(message)) return;
    warnedMessages.add(message);
    console.warn(PREFIX + message);
  }

  function fail(message) {
    throw new Error(PREFIX + message);
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function isNumber(value) {
    return typeof value === "number" && Number.isFinite(value);
  }

  // Warn (once) when a numeric argument is not a number.
  function checkNumber(value, argName, fnName) {
    if (!isNumber(value)) {
      warnOnce(fnName + "(): \"" + argName + "\" devia ser um número, mas recebi " + JSON.stringify(value) + ".");
      return false;
    }
    return true;
  }

  function checkFunction(value, fnName) {
    if (typeof value !== "function") {
      fail(fnName + "() precisa de uma função como último argumento.");
    }
  }

  /**
   * Runs func a number of times. func receives the turn: 0, 1, 2...
   * @param {number} times @param {Function} func
   */
  function loop(times, func) {
    checkNumber(times, "times", "loop");
    if (typeof func !== "function") {
      fail("loop() precisa de uma função à volta do que queres repetir: loop(5, function () { coins.add(Draw.circle()); });");
    }
    for (let i = 0; i < times; i++) func(i);
  }

  // Every list made with newList(): Game.clear() and Game.restart() take the objects out of them,
  // so a list made at the top of the code (let coins = newList();) starts empty again with start().
  // The pictures of an animation stay: they are added at the top, which doesn't run again.
  const lists = new Set();

  /**
   * A list of drawn objects, to treat many coins as one: let coins = newList();
   *   loop(5, function () { coins.add(Draw.circle()); });
   *   if (player.isTouching(coins)) { player.getTouching(coins).getNewPosition(); }
   * Or a list of pictures, for an animation: let walk = newList();
   *   walk.add("img/walk-1.png"); walk.add("img/walk-2.png");   player.animate(walk, 100);
   * A normal array, with three more functions: add, remove and count.
   * @returns {DrawObject[]}
   */
  function newList() {
    const list = [];
    Object.defineProperties(list, {
      // Puts an object in the list and gives it back: coins.add(Draw.circle())
      // A picture can be there twice: one step, standing, the other step, standing.
      add: { value: function (obj) {
        if (looksLikePicture(obj)) { list.push(obj); return obj; }
        if (!(obj instanceof DrawObject)) {
          fail("add() recebe um objeto criado com Draw, ou o caminho de uma imagem: coins.add(Draw.circle());");
        }
        if (list.indexOf(obj) < 0) list.push(obj);
        return obj;
      } },
      // Takes the object out of the list and off the screen: coins.remove(player.getTouching(coins))
      remove: { value: function (obj) {
        const i = list.indexOf(obj);
        if (i >= 0) list.splice(i, 1);
        if (obj instanceof DrawObject) obj.remove();
        return list;
      } },
      // How many objects are in the list: if (coins.count() === 0) { ... }
      count: { value: function () { return list.length; } },
    });
    lists.add(list);
    return list;
  }

  /** true or false at random (like flipping a coin). @returns {boolean} */
  function luck() {
    return Math.random() < 0.5;
  }

  function random(min, max) {
    if (min > max) { const t = min; min = max; max = t; }
    return min + Math.random() * (max - min);
  }

  function randomNum(min, max) {
    if (min > max) { const t = min; min = max; max = t; }
    const low = Math.ceil(min);
    const high = Math.floor(max);
    if (low > high) return low; // e.g. randomNum(1.2, 1.8)
    return low + Math.floor(Math.random() * (high - low + 1));
  }

  /* ======================================================================
   * Shared engine state (filled by createGame)
   * ====================================================================== */

  const STEP = 1 / 60;          // fixed update step, in seconds
  const MAX_UPDATES_PER_FRAME = 5;
  const MAX_FRAME_TIME = 0.25;  // seconds

  // The course palette: color: "blue" uses this blue, not the browser's.
  const PALETTE = {
    blue: "#3b82f6",
    red: "#ef4444",
    yellow: "#ffd60a",
    white: "#ffffff",
    dark: "#000000",
  };
  function paletteColor(c) {
    return typeof c === "string" && PALETTE[c.toLowerCase()] ? PALETTE[c.toLowerCase()] : c;
  }

  let game = null;              // { canvas, ctx, width, height, background }
  let gameCount = 0;            // how many times a game was made (newGame / createGame)

  function requireGame(fnName) {
    if (!game) fail("chama Game.createGame() antes de " + fnName + "().");
  }

  // Run a student callback safely. On error: log once and stop the game,
  // so the console is not flooded with 60 errors per second.
  function safeCall(label, fn, args) {
    try {
      fn.apply(null, args || []);
      return true;
    } catch (err) {
      console.error(PREFIX + "erro dentro de " + label + ":", err);
      // A page that wants to show it better (the editor marks the line in the code) gets the error too.
      if (typeof window.onTumoError === "function") {
        try { window.onTumoError(err, label); } catch (e) {}
      }
      Engine.stop();
      return false;
    }
  }

  /* ======================================================================
   * 2. Renderer
   * ====================================================================== */

  // The ready-made pictures are in img/sprites/, next to this file. "sprites/characters/..." finds them from any page.
  const IMG_FOLDER = document.currentScript && document.currentScript.src ? new URL("img/", document.currentScript.src).href : "img/";
  function pictureAddress(path) {
    return /^sprites\//.test(path) ? IMG_FOLDER + path : path;
  }

  // The folders of img/sprites/: [how many pictures (1.png, 2.png...), the other ones]. A page can't list a folder,
  // so the library brings the list. Written by tools/sync.py: don't change it by hand.
  const SPRITES = {
    "characters/animals/angrypig": [0, "angrypig"],
    "characters/animals/angrypig/hit": [4],
    "characters/animals/angrypig/idle": [6],
    "characters/animals/angrypig/left": [10, "stand"],
    "characters/animals/angrypig/run": [8],
    "characters/animals/bat": [0, "bat"],
    "characters/animals/bat/hit": [4],
    "characters/animals/bat/idle": [8],
    "characters/animals/bat/left": [7, "stand"],
    "characters/animals/bird/blue": [0, "blue"],
    "characters/animals/bird/blue/down": [8, "stand"],
    "characters/animals/bird/blue/left": [8, "stand"],
    "characters/animals/bird/blue/up": [8, "stand"],
    "characters/animals/bird/white": [0, "white"],
    "characters/animals/bird/white/down": [8, "stand"],
    "characters/animals/bird/white/left": [8, "stand"],
    "characters/animals/bird/white/up": [8, "stand"],
    "characters/animals/bluebird": [0, "bluebird"],
    "characters/animals/bluebird/hit": [4],
    "characters/animals/bluebird/left": [8],
    "characters/animals/bunny": [0, "bunny"],
    "characters/animals/bunny/hit": [4],
    "characters/animals/bunny/idle": [8],
    "characters/animals/bunny/left": [12, "stand"],
    "characters/animals/cat/gray": [0, "gray"],
    "characters/animals/cat/gray/down": [8, "stand"],
    "characters/animals/cat/gray/left": [8, "stand"],
    "characters/animals/cat/gray/up": [8, "stand"],
    "characters/animals/cat/orange": [0, "orange"],
    "characters/animals/cat/orange/down": [8, "stand"],
    "characters/animals/cat/orange/left": [8, "stand"],
    "characters/animals/cat/orange/up": [8, "stand"],
    "characters/animals/chameleon": [0, "chameleon"],
    "characters/animals/chameleon/hit": [4],
    "characters/animals/chameleon/idle": [8],
    "characters/animals/chameleon/left": [7, "stand"],
    "characters/animals/chicken": [0, "chicken"],
    "characters/animals/chicken/hit": [4],
    "characters/animals/chicken/idle": [10],
    "characters/animals/chicken/left": [10, "stand"],
    "characters/animals/duck": [0, "duck"],
    "characters/animals/duck/hit": [4],
    "characters/animals/duck/left": [8],
    "characters/animals/fox": [0, "fox"],
    "characters/animals/fox/down": [8, "stand"],
    "characters/animals/fox/left": [8, "stand"],
    "characters/animals/fox/up": [8, "stand"],
    "characters/animals/raccoon": [0, "raccoon"],
    "characters/animals/raccoon/down": [8, "stand"],
    "characters/animals/raccoon/left": [8, "stand"],
    "characters/animals/raccoon/up": [8, "stand"],
    "characters/ghosts/blinky": [0, "blinky"],
    "characters/ghosts/blinky/down": [2],
    "characters/ghosts/blinky/left": [2],
    "characters/ghosts/blinky/up": [2],
    "characters/ghosts/clyde": [0, "clyde"],
    "characters/ghosts/clyde/down": [2],
    "characters/ghosts/clyde/left": [2],
    "characters/ghosts/clyde/up": [2],
    "characters/ghosts/inky": [0, "inky"],
    "characters/ghosts/inky/down": [2],
    "characters/ghosts/inky/left": [2],
    "characters/ghosts/inky/up": [2],
    "characters/ghosts/pinky": [0, "pinky"],
    "characters/ghosts/pinky/down": [2],
    "characters/ghosts/pinky/left": [2],
    "characters/ghosts/pinky/up": [2],
    "characters/ghosts/scared": [0, "scared"],
    "characters/ghosts/scared/blue": [2],
    "characters/ghosts/scared/white": [2],
    "characters/guy": [0, "guy"],
    "characters/guy/down": [2],
    "characters/guy/left": [8, "stand"],
    "characters/guy/up": [2],
    "characters/pacman": [0, "pacman"],
    "characters/pacman/left": [3],
    "characters/pacman/up": [3],
    "characters/radish": [0, "radish"],
    "characters/radish/hit": [4],
    "characters/radish/idle": [5],
    "characters/radish/left": [8, "stand"],
    "characters/robot/blue": [0, "blue"],
    "characters/robot/blue/down": [4, "stand"],
    "characters/robot/blue/left": [4, "stand"],
    "characters/robot/blue/up": [4, "stand"],
    "characters/robot/red": [0, "red"],
    "characters/robot/red/down": [4, "stand"],
    "characters/robot/red/left": [4, "stand"],
    "characters/robot/red/up": [4, "stand"],
    "characters/skull": [0, "skull"],
    "characters/skull/hit": [4],
    "characters/skull/left": [6],
    "items": [0, "apple", "strawberry"],
    "items/fruits/apple": [7, "apple"],
    "items/fruits/bananas": [7, "bananas"],
    "items/fruits/cherries": [7, "cherries"],
    "items/fruits/collected": [6],
    "items/fruits/kiwi": [7, "kiwi"],
    "items/fruits/melon": [7, "melon"],
    "items/fruits/orange": [7, "orange"],
    "items/fruits/pineapple": [7, "pineapple"],
    "items/fruits/strawberry": [7, "strawberry"]
  };

  // A folder of sprites, "sprites/characters/robot/blue/up" (also with img/ before): null if it isn't one.
  // frames: its numbered pictures, in order; or the picture with the folder's name (sprites/characters/robot/blue).
  // stand: the picture for when it stops, if the folder has one.
  const folders = new Map();
  function spriteFolder(path) {
    if (typeof path !== "string") return null;
    if (!folders.has(path)) {
      const m = /^(?:.*\/)?sprites\/(.+?)\/?$/.exec(path);
      const found = m && Object.prototype.hasOwnProperty.call(SPRITES, m[1]) ? SPRITES[m[1]] : null;
      const base = path.replace(/\/$/, "") + "/";
      const frames = [];
      if (found) {
        for (let i = 1; i <= found[0]; i++) frames.push(base + i + ".png");
        const own = m[1].split("/").pop();
        if (!frames.length && found.indexOf(own) > 0) frames.push(base + own + ".png");
      }
      folders.set(path, frames.length ? { frames: frames, stand: found.indexOf("stand") > 0 ? base + "stand.png" : null } : null);
    }
    return folders.get(path);
  }
  const FOLDER_MS = 100;   // the time of each picture of a folder, when none is given

  const Renderer = {
    images: new Map(),      // url -> HTMLImageElement

    getImage(source) {
      if (typeof source !== "string") return source;
      let img = this.images.get(source);
      if (!img) {
        img = new Image();
        img.addEventListener("error", function () {
          warnOnce("não consegui carregar a imagem \"" + source + "\". Confirma o caminho.");
        });
        img.src = pictureAddress(source);
        this.images.set(source, img);
      }
      return img;
    },

    drawObject(ctx, obj) {
      if (obj.flipX || obj.flipY) {
        // Mirror around the object's own centre: left <-> right and/or top <-> bottom.
        ctx.save();
        ctx.translate(obj.flipX ? obj.x * 2 + obj.width : 0, obj.flipY ? obj.y * 2 + obj.height : 0);
        ctx.scale(obj.flipX ? -1 : 1, obj.flipY ? -1 : 1);
        this.drawShape(ctx, obj);
        ctx.restore();
      } else {
        this.drawShape(ctx, obj);
      }
    },

    drawShape(ctx, obj) {
      if (obj.shape === "text") {
        ctx.save();
        ctx.fillStyle = paletteColor(obj.color);
        ctx.font = (obj.bold ? "bold " : "") + obj.size + "px " + obj.font;
        ctx.textAlign = obj.align;
        ctx.textBaseline = "top";
        ctx.fillText(obj.text, obj.x, obj.y);
        ctx.restore();
        return;
      }
      if (obj.image) {
        if (spriteFolder(obj.image)) obj.setImage(obj.image);   // player.image = "sprites/.../up": a folder
        let img = this.getImage(obj.image);
        if (!img.complete && obj.shownImage) img = obj.shownImage;   // a new picture still loading: keep the last one, no flicker
        if (img.complete && img.naturalWidth > 0) {
          fitPicture(obj, img);
          ctx.drawImage(img, obj.x, obj.y, obj.width, obj.height);
          obj.shownImage = img;
          return;
        }
        // Still loading: draw nothing. Failed to load: fall back to the colour shape.
        if (!img.complete) return;
      }
      ctx.fillStyle = paletteColor(obj.color);
      if (obj.shape === "circle") {
        ctx.beginPath();
        ctx.ellipse(
          obj.x + obj.width / 2, obj.y + obj.height / 2,
          Math.abs(obj.width / 2), Math.abs(obj.height / 2),
          0, 0, Math.PI * 2
        );
        ctx.fill();
      } else if (obj.shape === "triangle") {
        ctx.beginPath();
        ctx.moveTo(obj.x + obj.width / 2, obj.y);
        ctx.lineTo(obj.x + obj.width, obj.y + obj.height);
        ctx.lineTo(obj.x, obj.y + obj.height);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.fillRect(obj.x, obj.y, obj.width, obj.height);
      }
    },

    // The background chosen with Game.createBackground(), stretched to the game size.
    drawBackdrop(ctx) {
      const b = game.backdrop;
      if (!b) return;
      if (b.type === "stars") {
        ctx.fillStyle = "#0b0b1e";
        ctx.fillRect(0, 0, game.width, game.height);
        ctx.fillStyle = "rgba(255, 255, 255, 0.6)";
        for (const star of b.stars) {
          ctx.beginPath();
          ctx.arc(star.x * game.width, star.y * game.height, star.r, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (b.type === "sky") {
        const sky = ctx.createLinearGradient(0, 0, 0, game.height);
        sky.addColorStop(0, "#3b82f6");
        sky.addColorStop(1, "#bfe3ff");
        ctx.fillStyle = sky;
        ctx.fillRect(0, 0, game.width, game.height);
      } else if (b.type === "image") {
        const img = this.getImage(b.image);
        if (img.complete && img.naturalWidth > 0) {
          // A background picture is usually a photo or a drawing, not pixel art: keep it smooth.
          ctx.imageSmoothingEnabled = true;
          ctx.drawImage(img, 0, 0, game.width, game.height);
          ctx.imageSmoothingEnabled = false;
        }
      }
    },

    // Draw one frame, layer by layer (bottom to top).
    render() {
      if (!game) return;
      const ctx = game.ctx;
      // Pictures drawn bigger than they are (16 x 16 sprites at 32 x 32) keep sharp, square pixels.
      ctx.imageSmoothingEnabled = false;
      // Layer 1: background (colour, then the one from createBackground, if any)
      ctx.fillStyle = paletteColor(game.background);
      ctx.fillRect(0, 0, game.width, game.height);
      this.drawBackdrop(ctx);
      // Layer 2: visible objects, in creation order (blinking ones skip every other 0.1 s)
      for (const obj of ObjectManager.objects) {
        if (!obj.visible) continue;
        if (obj.blinkTime > 0 && Math.floor(obj.blinkTime * 10) % 2 === 0) continue;
        this.drawObject(ctx, obj);
      }
      // Layers 3 and 4: HUD and message
      GameUI.drawHud(ctx);
      GameUI.drawMessage(ctx);
    },
  };

  /* ======================================================================
   * 3. ObjectManager (everything created with Draw.xxx)
   * ====================================================================== */

  const SHAPES = ["rect", "circle", "triangle", "text"];

  // The size of a picture in the game when no width or height is given: its own size, so that 46 x 28 pixels
  // are 46 x 28 in the game, also for touching. The tiny ones (up to 24 pixels) show at twice their size,
  // and the big ones (a photo: more than 64) are made smaller, to 64.
  const TINY_PICTURE = 24, BIG_PICTURE = 64;
  function pictureSize(img) {
    const side = Math.max(img.naturalWidth, img.naturalHeight);
    const scale = side <= TINY_PICTURE ? 2 : side > BIG_PICTURE ? BIG_PICTURE / side : 1;
    return { width: Math.round(img.naturalWidth * scale), height: Math.round(img.naturalHeight * scale) };
  }

  // Gives the object the size of its picture, once the picture is loaded:
  // only width or only height given, the other side follows the proportion; none given, the picture's size.
  function fitPicture(obj, img) {
    let width = obj.width, height = obj.height;
    if (obj.keepRatio === "height") height = width * img.naturalHeight / img.naturalWidth;
    else if (obj.keepRatio === "width") width = height * img.naturalWidth / img.naturalHeight;
    else if (obj.autoSize) {
      // Changed by the game (player.width = 60): from now on that size stays.
      if (obj.autoSize.width !== width || obj.autoSize.height !== height) { obj.autoSize = null; return; }
      const size = pictureSize(img);
      width = size.width;
      height = size.height;
      obj.autoSize = size;
    }
    obj.keepRatio = null;
    if (width === obj.width && height === obj.height) return;
    // Grows or shrinks around its middle (position: "center" stays in the centre), without leaving the screen:
    // an enemy half outside would get stuck on the wall.
    const wasInX = obj.staysOnScreenX(obj.x), wasInY = obj.staysOnScreenY(obj.y);
    if (!obj.cornerX) obj.x += (obj.width - width) / 2;
    if (!obj.cornerY) obj.y += (obj.height - height) / 2;
    obj.width = width;
    obj.height = height;
    if (wasInX) obj.x = Math.max(0, Math.min(obj.x, game.width - width));
    if (wasInY) obj.y = Math.max(0, Math.min(obj.y, game.height - height));
  }

  class DrawObject {
    constructor(options) {
      const o = options || {};
      // Hidden fields behind size, score, lives and the picture (not listed by console.log(player)).
      for (const field of ["fontSize", "points", "lifeCount", "inHud", "shownImage", "standImage", "folderFrames", "autoSize", "cornerX", "cornerY"]) {
        Object.defineProperty(this, field, { value: field === "inHud" ? false : 0, writable: true, enumerable: false });
      }
      // size, score and lives are getters / setters of the class: copied onto the object, so that
      // console.log(player) and Object.keys(player) show them like the other properties.
      for (const name of ["size", "score", "lives"]) {
        const d = Object.getOwnPropertyDescriptor(DrawObject.prototype, name);
        Object.defineProperty(this, name, { get: d.get, set: d.set, enumerable: true, configurable: true });
      }
      // Each method is also tied to this object, so it can be given on its own:
      // Keyboard.onHold({ up: player.moveUp }) still moves the player (hidden from console.log).
      for (const name of METHOD_NAMES) {
        Object.defineProperty(this, name, { value: DrawObject.prototype[name].bind(this), writable: true, configurable: true, enumerable: false });
      }
      this.shape = SHAPES.indexOf(o.shape) !== -1 ? o.shape : "rect";
      this.width = isNumber(o.width) ? o.width : 32;
      this.height = isNumber(o.height) ? o.height : 32;
      if (this.shape === "text") {
        this.text = o.text === undefined ? "" : String(o.text);
        this.size = isNumber(o.size) ? o.size : 20;
        this.font = o.font || "Courier New, monospace";
        this.bold = Boolean(o.bold);
        this.align = o.align === "center" || o.align === "right" ? o.align : "left";
        this.width = 0;
        this.height = this.size;
      }
      // Without x / y the object starts in the middle of the game area.
      this.x = isNumber(o.x) ? o.x : (game.width - this.width) / 2;
      this.y = isNumber(o.y) ? o.y : (game.height - this.height) / 2;
      this.cornerX = isNumber(o.x);               // x was given: a picture that changes size keeps its left side there
      this.cornerY = isNumber(o.y);
      this.color = o.color || "white";
      this.visible = o.visible === undefined ? true : Boolean(o.visible);
      this.speedX = isNumber(o.speedX) ? o.speedX : 0;
      this.speedY = isNumber(o.speedY) ? o.speedY : 0;
      this.speed = isNumber(o.speed) ? o.speed : 4;   // pixels per step of moveUp(), moveLeft()...
      this.flipX = Boolean(o.flipX);
      this.flipY = Boolean(o.flipY);
      this.bounce = Boolean(o.bounce);           // bounces on the edges of the game area
      this.blinkTime = 0;                        // seconds of blinking left (see blink())
      this.showTime = 0;                         // seconds left before hiding (see show(ms))
      this.name = o.name ? String(o.name) : "";
      this.removed = false;
      this.image = null;
      this.shownImage = null;                    // the last picture really drawn
      this.keepRatio = null;
      this.autoSize = null;                      // Draw.image without a size: { width, height } taken from the picture (see fitPicture)
      this.frames = [];                          // the pictures of an animation (Draw.image with a list)
      this.frameIndex = 0;
      this.frameDelay = 0;                       // seconds between pictures; 0 = not animating
      this.frameTime = 0;                        // seconds since the last picture change
      this.folderFrames = null;                  // its frames, when they came from a folder
      this.standImage = null;                    // the picture for when the animation stops (stand.png of a folder)
      if (Array.isArray(o.image)) {
        this.frames = o.image.filter(isPictureSource);
        if (this.frames.length === 0) {
          warnOnce("Draw.image() com uma lista precisa de URLs (texto) de imagens.");
        } else {
          // Load every picture now, so the first round of the animation doesn't flicker.
          for (const f of this.frames) Renderer.getImage(f);
          this.setImage(this.frames[0]);
        }
      } else if (o.image !== undefined) {
        this.setImage(o.image);
      }
      if (this.image !== null) {
        // Only one side given: the other one follows the picture's proportion.
        if (isNumber(o.width) && !isNumber(o.height)) this.keepRatio = "height";
        if (isNumber(o.height) && !isNumber(o.width)) this.keepRatio = "width";
        // No size given: the picture's own size. Until it loads, 32 x 32.
        if (!isNumber(o.width) && !isNumber(o.height)) this.autoSize = { width: this.width, height: this.height };
        const first = Renderer.getImage(this.image);
        if (first.complete && first.naturalWidth > 0) {   // already loaded (after a restart): the right size from the start
          fitPicture(this, first);
        }
      }
    }

    /**
     * Size: the side of a square, the width of a circle (its diameter), the font size of a text.
     * Changing it keeps the object's centre where it was: player.size = 64
     */
    get size() { return this.shape === "text" ? this.fontSize : this.width; }
    set size(value) {
      if (!checkNumber(value, "size", "size")) return;
      if (this.shape === "text") {
        this.fontSize = value;
        this.height = value;
        return;
      }
      this.x += (this.width - value) / 2;
      this.y += (this.height - value) / 2;
      this.width = value;
      this.height = value;
    }

    /** Points of this object (starts at 0). Shown at the top of the screen once used. */
    get score() { return this.points; }
    set score(value) {
      if (!checkNumber(value, "score", "score")) return;
      this.points = value;
      this.inHud = true;
    }

    /** Lives of this object (starts at 0, never below 0). Shown as hearts at the top of the screen. */
    get lives() { return this.lifeCount; }
    set lives(value) {
      if (!checkNumber(value, "lives", "lives")) return;
      this.lifeCount = Math.max(0, Math.floor(value));
      this.inHud = true;
    }

    /** Adds points (no value adds 1): player.addScore(10) @param {number} [value=1] @returns {DrawObject} */
    addScore(value) {
      if (value === undefined) value = 1;
      if (checkNumber(value, "value", "addScore")) this.score = this.points + value;
      return this;
    }

    /** Takes one life away (never below 0): player.loseLife() @returns {DrawObject} */
    loseLife() {
      this.lives = this.lifeCount - 1;
      return this;
    }

    /** Moves speed pixels up (player.speed, 4 by default). Held key = moves all the time. @returns {DrawObject} */
    moveUp() { return this.step(0, -1, "moveUp"); }
    /** Moves speed pixels down. @returns {DrawObject} */
    moveDown() { return this.step(0, 1, "moveDown"); }
    /** Moves speed pixels left. @returns {DrawObject} */
    moveLeft() { return this.step(-1, 0, "moveLeft"); }
    /** Moves speed pixels right. @returns {DrawObject} */
    moveRight() { return this.step(1, 0, "moveRight"); }

    step(dx, dy, fnName) {
      if (!checkNumber(this.speed, "speed", fnName)) return this;
      this.x += dx * this.speed;
      this.y += dy * this.speed;
      return this;
    }

    /** @param {number} xSpeed @param {number} ySpeed @returns {DrawObject} */
    move(xSpeed, ySpeed) {
      checkNumber(xSpeed, "xSpeed", "move"); checkNumber(ySpeed, "ySpeed", "move");
      this.x += xSpeed;
      this.y += ySpeed;
      return this;
    }

    /** @param {number} x @param {number} y @returns {DrawObject} */
    setPosition(x, y) {
      checkNumber(x, "x", "setPosition"); checkNumber(y, "y", "setPosition");
      this.x = x;
      this.y = y;
      return this;
    }

    /** @param {string} color @returns {DrawObject} */
    setColor(color) {
      this.color = color;
      return this;
    }

    /**
     * Changes the picture every ms milliseconds, cycling through a list of pictures:
     *   enemy.animate(250);             // the list given to Draw.image()
     *   player.animate(walkLeft, 100);  // another list, for example one for each arrow key
     *   player.animate("sprites/characters/robot/blue/up");   // all the pictures of a folder, here every 100 ms
     * Calling it again while it runs keeps the timing (so it is fine to call it every update).
     * A new list goes on from the same step, so holding two arrow keys doesn't freeze it.
     * @param {string|string[]|number} list @param {number} [ms] @returns {DrawObject}
     */
    animate(list, ms) {
      let stand = null;
      const fromFolder = typeof list === "string";
      if (fromFolder) {
        const folder = spriteFolder(list);
        if (!folder) {
          if (looksLikePicture(list)) warnOnce("animate() recebe uma pasta de imagens, e não uma só: player.animate(\"sprites/characters/robot/blue/up\").");
          else warnOnce("não consegui carregar a imagem \"" + list + "\". Confirma o caminho.");
          return this;
        }
        list = folder.frames;
        stand = folder.stand;
        if (ms === undefined) ms = this.frameDelay > 0 ? this.frameDelay * 1000 : FOLDER_MS;
      }
      const ownList = Array.isArray(list);
      if (!ownList) ms = list;
      if (ownList && ms === undefined) {
        warnOnce("animate() com uma lista precisa também do tempo: player.animate(lista, 100).");
        return this;
      }
      if (!checkNumber(ms, "ms", "animate")) return this;
      if (ms <= 0) {
        warnOnce("animate(): \"ms\" tem de ser maior que 0.");
        return this;
      }
      if (ownList && !this.useFrames(list)) return this;
      if (ownList) {
        this.standImage = stand;
        this.folderFrames = fromFolder ? this.frames : null;
        if (stand) Renderer.getImage(stand);
      }
      if (this.frames.length < 2 && !ownList) {
        warnOnce("animate() precisa de uma pasta de imagens: player.animate(\"sprites/characters/robot/blue/up\"). Também aceita uma lista com 2 imagens ou mais: player.animate(lista, 100).");
        return this;
      }
      if (this.frameDelay === 0) {
        this.frameTime = 0;  // a new start begins with a full interval
        if (ownList) this.showPicture(this.frames[this.frameIndex]);
      }
      this.frameDelay = ms / 1000;
      return this;
    }

    // The list given to animate(): true if it can be used. The same pictures again change nothing.
    useFrames(list) {
      const old = this.frames;
      if (list.length === old.length && list.length > 0 && list.every(function (f, i) { return f === old[i]; })) return true;
      const frames = list.filter(isPictureSource);
      if (frames.length === 0) {
        warnOnce("animate() com uma lista precisa de URLs (texto) de imagens.");
        return false;
      }
      for (const f of frames) Renderer.getImage(f);   // load them all now
      this.frames = frames;
      this.frameIndex = this.frameIndex % frames.length;
      this.showPicture(frames[this.frameIndex]);
      return true;
    }

    /** Stops the animation: shows the folder's stand.png or, without one, keeps the picture that is showing. @returns {DrawObject} */
    stopAnimation() {
      if (this.standImage && this.frames.indexOf(this.image) >= 0) this.showPicture(this.standImage);
      this.frameDelay = 0;
      this.frameTime = 0;
      return this;
    }

    // Is it showing the animation of a folder?
    fromFolder() { return this.folderFrames === this.frames && this.frames.length > 1; }

    // Called once per update while the animation runs.
    advanceFrame() {
      this.frameTime += STEP;
      if (this.frameTime < this.frameDelay - 1e-9) return;
      this.frameTime = 0;
      this.frameIndex = (this.frameIndex + 1) % this.frames.length;
      this.showPicture(this.frames[this.frameIndex]);
    }

    showPicture(image) {
      this.image = image;
      Renderer.getImage(image); // start loading as early as possible
    }

    /**
     * A picture, or a folder of pictures: a folder starts its animation, as in animate(). null goes back to the colour.
     * @param {string|HTMLImageElement|null} image @returns {DrawObject}
     */
    setImage(image) {
      const folder = spriteFolder(image);
      if (folder && folder.frames.length > 1) return this.animate(image);
      if (this.fromFolder()) this.frameDelay = 0;   // the folder's animation would put its own picture back
      if (image === null) {
        this.image = null;
      } else if (folder) {
        this.showPicture(folder.frames[0]);
      } else if (isPictureSource(image)) {
        this.showPicture(image);
      } else {
        warnOnce("setImage() precisa de um URL (texto) ou de uma imagem.");
      }
      return this;
    }

    /**
     * Shows the object. With ms, it hides itself again after ms milliseconds of game time.
     * Calling it again starts the count from zero; show() or hide() without a time cancel it.
     * @param {number} [ms] @returns {DrawObject}
     */
    show(ms) {
      this.visible = true;
      this.showTime = 0;
      if (ms !== undefined && checkNumber(ms, "ms", "show")) this.showTime = Math.max(0, ms) / 1000;
      return this;
    }

    /** @returns {DrawObject} */
    hide() { this.visible = false; this.showTime = 0; return this; }

    /**
     * What this object is touching. With a name: the first object with that name it touches, or null.
     * With another object: true or false (same as Game.checkCollision).
     * @param {string|DrawObject} what @returns {DrawObject|boolean|null}
     */
    touching(what) {
      if (typeof what === "string") return checkCollision(this, getObjects(what));
      return checkCollision(this, what);
    }

    /**
     * true or false: is it touching that object, or anything with that name?
     * player.isTouching(enemy) / player.isTouching("coin")
     * @param {string|DrawObject} what @returns {boolean}
     */
    isTouching(what) {
      return Boolean(this.touching(what));
    }

    /**
     * The object of a list (or with that name) it is touching, or null. Inside the if that asks isTouching:
     *   if (player.isTouching(coins)) { player.getTouching(coins).getNewPosition(); }
     * @param {DrawObject[]|string} what a list from newList(), or a name @returns {DrawObject|null}
     */
    getTouching(what) {
      if (typeof what !== "string" && !Array.isArray(what)) {
        warnOnce('getTouching() recebe uma lista ou um nome: player.getTouching(coins) ou player.getTouching("coin").');
        return null;
      }
      return this.touching(what);
    }

    /**
     * Does it stay on the screen? Ask BEFORE moving, with the new place (the top-left corner):
     *   if (player.staysOnScreenX(player.x + xSpeed)) { player.x = player.x + xSpeed; }
     *   (to bounce, the opposite: enemy.isOnWallX(enemy.x + enemy.speedX))
     * The object gives its own width and height.
     * @param {number} x @returns {boolean}
     */
    staysOnScreenX(x) {
      if (!checkNumber(x, "x", "staysOnScreenX")) return false;
      return x >= 0 && x <= (game ? game.width : 0) - this.width;
    }

    /** The same, up and down: player.staysOnScreenY(player.y + ySpeed). @param {number} y @returns {boolean} */
    staysOnScreenY(y) {
      if (!checkNumber(y, "y", "staysOnScreenY")) return false;
      return y >= 0 && y <= (game ? game.height : 0) - this.height;
    }

    /** Both at once: player.staysOnScreen(player.x + xSpeed, player.y + ySpeed). @returns {boolean} */
    staysOnScreen(x, y) {
      return this.staysOnScreenX(x) && this.staysOnScreenY(y);
    }

    /**
     * The opposite: true if the new x hits a wall (leaves the screen sideways). For bouncing:
     *   if (enemy.isOnWallX(enemy.x + enemy.speedX)) { enemy.speedX = -enemy.speedX; }
     * @param {number} x @returns {boolean}
     */
    isOnWallX(x) {
      if (!checkNumber(x, "x", "isOnWallX")) return false;
      return !this.staysOnScreenX(x);
    }

    /** The same, up and down: enemy.isOnWallY(enemy.y + enemy.speedY). @param {number} y @returns {boolean} */
    isOnWallY(y) {
      if (!checkNumber(y, "y", "isOnWallY")) return false;
      return !this.staysOnScreenY(y);
    }

    /**
     * true if the other object is closer than distance pixels (centre to centre, default 80): coin.isNear(player)
     * @param {DrawObject} other @param {number} [distance] @returns {boolean}
     */
    isNear(other, distance) { return isObjectNear(this, other, distance); }

    /** Blinks for ms milliseconds (it still touches things). @param {number} ms @returns {DrawObject} */
    blink(ms) {
      checkNumber(ms, "ms", "blink");
      this.blinkTime = Math.max(0, ms) / 1000;
      return this;
    }

    /** @returns {boolean} true while the object is blinking */
    isBlinking() { return this.blinkTime > 0; }

    /** Jumps to a random place in the game area (same as Game.randomPosition(obj)). @returns {DrawObject} */
    getNewPosition() { randomPosition(this); return this; }

    /** @returns {DrawObject} */
    remove() { removeObject(this); return this; }

    toString() {
      return "Draw(" + (this.name || "sem nome") + " em " + this.x + ", " + this.y + ")";
    }
  }

  // The methods of DrawObject (moveUp, hide, ...), tied to each object in the constructor.
  const METHOD_NAMES = Object.getOwnPropertyNames(DrawObject.prototype).filter(function (name) {
    const d = Object.getOwnPropertyDescriptor(DrawObject.prototype, name);
    return name !== "constructor" && typeof d.value === "function";
  });

  const ObjectManager = {
    objects: [],

    add(obj) { this.objects.push(obj); },

    remove(obj) {
      const index = this.objects.indexOf(obj);
      if (index !== -1) this.objects.splice(index, 1);
      obj.removed = true;
    },

    removeAll() {
      for (const o of this.objects) o.removed = true;
      this.objects = [];
    },

    applySpeeds() {
      for (const o of this.objects.slice()) {
        o.x += o.speedX;
        o.y += o.speedY;
        if (o.bounce) {
          if (o.x < 0) { o.x = 0; o.speedX = Math.abs(o.speedX); }
          else if (o.x > game.width - o.width) { o.x = game.width - o.width; o.speedX = -Math.abs(o.speedX); }
          if (o.y < 0) { o.y = 0; o.speedY = Math.abs(o.speedY); }
          else if (o.y > game.height - o.height) { o.y = game.height - o.height; o.speedY = -Math.abs(o.speedY); }
        }
        if (o.blinkTime > 0) o.blinkTime = Math.max(0, o.blinkTime - STEP);
        if (o.showTime > 0) {
          o.showTime -= STEP;
          if (o.showTime <= 1e-9) o.hide();
        }
        if (o.frameDelay > 0) o.advanceFrame();
      }
    },

  };

  // Shared by every Draw.xxx() function: builds the object and registers it.
  function makeObject(fnName, options, shape, extra) {
    requireGame(fnName);
    syncSize();
    if (options !== undefined && (options === null || typeof options !== "object")) {
      warnOnce(fnName + "() recebe um objeto, por exemplo " + fnName + "({ x: 10, y: 20 }).");
      options = {};
    }
    const obj = new DrawObject(Object.assign({}, options, extra, { shape: shape }));
    ObjectManager.add(obj);
    // position: "random" or "center", instead of x and y.
    const position = options && options.position;
    if (position !== undefined) {
      if (isNumber(options.x) || isNumber(options.y)) {
        warnOnce(fnName + '(): usa x e y, ou position, mas não os dois. Ficou o position.');
      }
      if (position === "random") {
        randomPosition(obj);
      } else if (position === "center") {
        obj.x = (game.width - obj.width) / 2;
        obj.y = (game.height - obj.height) / 2;
      } else {
        warnOnce(fnName + '(): position tem de ser "random" ou "center" (com aspas).');
      }
    }
    return obj;
  }

  /** @param {object} [options] x, y, size, color, ... @returns {DrawObject} */
  function drawSquare(options) {
    const o = options || {};
    const size = isNumber(o.size) ? o.size : (isNumber(o.width) ? o.width : undefined);
    return makeObject("Draw.square", options, "rect", { width: size, height: size });
  }

  /** @param {object} [options] x, y, width, height, color, ... @returns {DrawObject} */
  function drawRectangle(options) {
    return makeObject("Draw.rectangle", options, "rect", {});
  }

  /** x, y is the top-left corner of the box around the circle. @param {object} [options] x, y, radius, color, ... @returns {DrawObject} */
  function drawCircle(options) {
    const o = options || {};
    const d = isNumber(o.radius) ? o.radius * 2 : undefined;
    return makeObject("Draw.circle", options, "circle", { width: d, height: d });
  }

  /** Points up. @param {object} [options] x, y, width, height, color, ... @returns {DrawObject} */
  function drawTriangle(options) {
    return makeObject("Draw.triangle", options, "triangle", {});
  }

  // A picture: a file name / web address, or an image element.
  function isPictureSource(value) {
    return typeof value === "string" || value instanceof HTMLImageElement;
  }

  // The same for newList().add(), where any other text is a mistake: a text has to look like a picture's address.
  function looksLikePicture(value) {
    if (typeof value !== "string") return value instanceof HTMLImageElement;
    return /^(data|blob|https?):/i.test(value) || /\.(png|jpe?g|gif|svg|webp)$/i.test(value);
  }

  /** A picture, or a folder of sprites, which moves by itself. Without width and height, the picture's own size (see fitPicture). A list of pictures makes an animation (see animate()). @param {string|HTMLImageElement|string[]} image @param {object} [options] x, y, width, height, ... @returns {DrawObject} */
  function drawImage(image, options) {
    if (!isPictureSource(image) && !Array.isArray(image)) {
      warnOnce("Draw.image() precisa de um URL (texto) ou de uma imagem como primeiro argumento.");
    }
    return makeObject("Draw.image", options, "rect", { image: image });
  }

  /** @param {string|number} text @param {object} [options] x, y, size, color, font, bold, align, ... @returns {DrawObject} */
  function drawText(text, options) {
    return makeObject("Draw.text", options, "text", { text: text });
  }

  /** @param {DrawObject} obj */
  function removeObject(obj) {
    if (!(obj instanceof DrawObject)) {
      warnOnce("removeObject() precisa de um objeto criado com Draw.xxx().");
      return;
    }
    ObjectManager.remove(obj);
  }

  /**
   * Move an object to a random place, always fully inside the game area.
   * @param {DrawObject} obj
   */
  function randomPosition(obj) {
    requireGame("randomPosition");
    if (!(obj instanceof DrawObject)) {
      warnOnce("randomPosition() precisa de um objeto criado com Draw.xxx().");
      return;
    }
    syncSize();
    obj.x = randomNum(0, Math.max(0, game.width - obj.width));
    obj.y = randomNum(0, Math.max(0, game.height - obj.height));
  }

  /**
   * The objects in the game. With a name, only the objects with that name.
   * @param {string} [name] @returns {DrawObject[]} a copy, so it is safe to remove() while looping
   */
  function getObjects(name) {
    if (name === undefined) return ObjectManager.objects.slice();
    return ObjectManager.objects.filter(function (o) { return o.name === String(name); });
  }

  /**
   * true if the centres of a and b are closer than distance, across and up/down (default 80 pixels).
   * @param {DrawObject} a @param {DrawObject} b @param {number} [distance] @returns {boolean}
   */
  function isObjectNear(a, b, distance) {
    if (!(a instanceof DrawObject) || !(b instanceof DrawObject)) {
      warnOnce("isObjectNear() precisa de dois objetos criados com Draw.xxx().");
      return false;
    }
    const d = isNumber(distance) ? distance : 80;
    const dx = Math.abs((a.x + a.width / 2) - (b.x + b.width / 2));
    const dy = Math.abs((a.y + a.height / 2) - (b.y + b.height / 2));
    return dx < d && dy < d;
  }

  /**
   * Background for any game size: "stars", "sky", a colour ("#223344") or a picture ("fundo.png").
   * It stays after Game.clear(). Game.createBackground(null) takes it away.
   * @param {string|null} value
   */
  function createBackground(value) {
    requireGame("createBackground");
    if (value === null || value === undefined) { game.backdrop = null; return; }
    if (typeof value !== "string") {
      warnOnce('createBackground() recebe "stars", "sky", uma cor ou o nome de uma imagem.');
      return;
    }
    if (value === "stars") {
      const stars = [];
      for (let i = 0; i < 60; i++) stars.push({ x: Math.random(), y: Math.random(), r: random(0.5, 1.8) });
      game.backdrop = { type: "stars", stars: stars };
    } else if (value === "sky") {
      game.backdrop = { type: "sky" };
    } else if (/\.(png|jpe?g|gif|svg|webp)(\?.*)?$/i.test(value)) {
      game.backdrop = { type: "image", image: value };
      Renderer.getImage(value);
    } else {
      game.background = value;   // a colour
      game.backdrop = null;
    }
  }

  /* ======================================================================
   * 4. InputManager
   * ====================================================================== */

  const KEY_ALIASES = {
    up: "ArrowUp", arrowup: "ArrowUp",
    down: "ArrowDown", arrowdown: "ArrowDown",
    left: "ArrowLeft", arrowleft: "ArrowLeft",
    right: "ArrowRight", arrowright: "ArrowRight",
    space: "Space", " ": "Space", spacebar: "Space",
    enter: "Enter", return: "Enter",
    escape: "Escape", esc: "Escape",
    shift: "Shift", shiftleft: "Shift", shiftright: "Shift",
  };

  const PREVENT_DEFAULT_KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"]);

  // Turn whatever the student wrote ("up", "A", "KeyA", " ") into a canonical name.
  function normalizeKeyName(name) {
    if (typeof name !== "string" || name.length === 0) return null;
    if (name === " ") return "Space";
    const lower = name.toLowerCase();
    if (KEY_ALIASES[lower]) return KEY_ALIASES[lower];
    if (/^[a-z]$/.test(lower)) return "Key" + lower.toUpperCase();
    if (/^[0-9]$/.test(lower)) return "Digit" + lower;
    if (/^key[a-z]$/.test(lower)) return "Key" + lower.charAt(3).toUpperCase();
    if (/^digit[0-9]$/.test(lower)) return "Digit" + lower.charAt(5);
    return null;
  }

  // Canonical name of a browser keyboard event (event.code first).
  function keyFromEvent(event) {
    const code = event.code;
    if (code) {
      if (code === "ShiftLeft" || code === "ShiftRight") return "Shift";
      if (code === "NumpadEnter") return "Enter";
      if (/^Numpad[0-9]$/.test(code)) return "Digit" + code.charAt(6);
      return code;
    }
    return normalizeKeyName(event.key); // very old browsers / synthetic events
  }

  function isTypingTarget(element) {
    if (!element) return false;
    const tag = element.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean(element.isContentEditable);
  }

  const InputManager = {
    pressed: new Set(),
    justPressed: new Set(),
    justReleased: new Set(),
    holdCallbacks: [],   // { key, callback }
    downCallbacks: [],
    upCallbacks: [],
    listening: false,
    inStart: false,      // true while game.start runs: the keys it registers belong to that round

    register(list, key, callback, fnName) {
      // Also accepts an object: Keyboard.onHold({ up: function () {...}, down: function () {...} })
      if (key !== null && typeof key === "object") {
        for (const name of Object.keys(key)) {
          this.register(list, name, key[name], fnName);
        }
        return;
      }
      if (typeof callback !== "function") {
        fail(fnName + '(): a tecla "' + key + '" precisa de uma função, por exemplo player.moveUp ou function () { ... }.');
      }
      const canonical = normalizeKeyName(key);
      if (!canonical) {
        warnOnce("não conheço a tecla \"" + key + "\". Experimenta \"up\", \"space\", \"enter\" ou uma letra como \"a\".");
        return;
      }
      list.push({ key: canonical, callback: callback, fromStart: this.inStart });
    },

    fire(list, key, label) {
      for (const entry of list.slice()) {
        if (entry.key === key) {
          if (!safeCall(label, entry.callback)) return;
        }
      }
    },

    onKeyDown(event) {
      const key = keyFromEvent(event);
      if (!key) return;
      if (PREVENT_DEFAULT_KEYS.has(key) && !isTypingTarget(document.activeElement)) {
        event.preventDefault();
      }
      if (event.repeat || this.pressed.has(key)) return;
      this.pressed.add(key);
      this.justPressed.add(key);
      this.fire(this.downCallbacks, key, "onKeyDown");
      // With the game stopped (after gameOver), onHold runs once per press: Keyboard.onHold({ enter: ... Game.restart() })
      // works on the GAME OVER screen. While the game runs, onHold runs in each update instead.
      if (!Engine.running) this.fire(this.holdCallbacks, key, "onHold");
    },

    onKeyUp(event) {
      const key = keyFromEvent(event);
      if (!key) return;
      if (!this.pressed.has(key)) return;
      this.pressed.delete(key);
      this.justReleased.add(key);
      this.fire(this.upCallbacks, key, "onKeyUp");
    },

    releaseAll() {
      this.pressed.clear();
      this.justPressed.clear();
      this.justReleased.clear();
    },

    // Step 3 of an update: continuous callbacks for held keys.
    runHoldCallbacks() {
      for (const entry of this.holdCallbacks.slice()) {
        if (this.pressed.has(entry.key)) {
          if (!safeCall("onHold", entry.callback)) return false;
        }
      }
      return true;
    },

    endUpdate() {
      this.justPressed.clear();
      this.justReleased.clear();
    },

    listen() {
      if (this.listening) return;
      this.listening = true;
      const self = this;
      window.addEventListener("keydown", function (e) { self.onKeyDown(e); });
      window.addEventListener("keyup", function (e) { self.onKeyUp(e); });
      window.addEventListener("blur", function () { self.releaseAll(); });
    },

    // game.start() again: the keys of the last round (made for objects that no longer exist) go away.
    clearStartCallbacks() {
      const keep = function (entry) { return !entry.fromStart; };
      this.holdCallbacks = this.holdCallbacks.filter(keep);
      this.downCallbacks = this.downCallbacks.filter(keep);
      this.upCallbacks = this.upCallbacks.filter(keep);
    },

    clearCallbacks() {
      this.holdCallbacks = [];
      this.downCallbacks = [];
      this.upCallbacks = [];
    },
  };

  /** Call callback on every update while key is held. @param {string|object} key a key name, or an object { key: callback } @param {Function} [callback] */
  function onKey(key, callback) {
    InputManager.register(InputManager.holdCallbacks, key, callback, "onHold");
  }

  /** Call callback once when key is pressed. @param {string} key @param {Function} callback */
  function onKeyDown(key, callback) {
    InputManager.register(InputManager.downCallbacks, key, callback, "onKeyDown");
  }

  /** Call callback once when key is released. @param {string} key @param {Function} callback */
  function onKeyUp(key, callback) {
    InputManager.register(InputManager.upCallbacks, key, callback, "onKeyUp");
  }

  function knownKey(key, fnName) {
    const canonical = normalizeKeyName(key);
    if (!canonical) {
      warnOnce(fnName + '(): não conheço a tecla "' + key + '". Experimenta "up", "space", "enter" ou uma letra como "a" (com aspas).');
    }
    return canonical;
  }

  /**
   * true WHILE the key is held: asked in game.run (60 times per second), the player keeps moving.
   * if (Keyboard.isPressed("up")) { player.moveUp(); }
   * @param {string} key @returns {boolean}
   */
  function isKeyPressed(key) {
    const canonical = knownKey(key, "isPressed");
    return canonical ? InputManager.pressed.has(canonical) : false;
  }

  /**
   * true only ONCE, in the update right after the key went down: if (Keyboard.wasPressed("space")) { ... }
   * @param {string} key @returns {boolean}
   */
  function wasKeyPressed(key) {
    const canonical = knownKey(key, "wasPressed");
    return canonical ? InputManager.justPressed.has(canonical) : false;
  }

  /* ======================================================================
   * 5. CollisionManager
   * ====================================================================== */

  // Text does not collide.
  function isCollidable(obj) {
    return obj instanceof DrawObject && obj.shape !== "text" && obj.visible && !obj.removed;
  }

  function overlaps(a, b) {
    if (a === b || !isCollidable(a) || !isCollidable(b)) return false;
    return a.x < b.x + b.width && a.x + a.width > b.x &&
           a.y < b.y + b.height && a.y + a.height > b.y;
  }

  /**
   * Strict AABB overlap (touching edges does not count).
   * With one object: true / false. With a list: the first object of the list
   * that touches, or null.
   * @param {DrawObject} a @param {DrawObject|DrawObject[]} b
   * @returns {boolean|DrawObject|null}
   */
  function checkCollision(a, b) {
    if (Array.isArray(b)) {
      for (const other of b) {
        if (overlaps(a, other)) return other;
      }
      return null;
    }
    return overlaps(a, b);
  }

  /* ======================================================================
   * 6. Timers (game time)
   * ====================================================================== */

  const Timers = {
    list: [],    // { id, remaining (s), callback }
    nextId: 1,

    add(ms, callback) {
      const id = this.nextId++;
      this.list.push({ id: id, remaining: Math.max(0, ms) / 1000, callback: callback });
      return id;
    },

    cancel(id) {
      this.list = this.list.filter(function (t) { return t.id !== id; });
    },

    process(dt) {
      for (const t of this.list) t.remaining -= dt;
      const due = this.list.filter(function (t) { return t.remaining <= 1e-9; });
      if (due.length === 0) return true;
      this.list = this.list.filter(function (t) { return t.remaining > 1e-9; });
      for (const t of due) {
        if (!safeCall("delay", t.callback)) return false;
      }
      return true;
    },

    clearAll() { this.list = []; },
  };

  /**
   * Run callback after ms milliseconds of game time (pauses with stopGame).
   * @param {number} ms @param {Function} callback @returns {number} timer id
   */
  function delay(ms, callback) {
    requireGame("delay");
    checkNumber(ms, "ms", "delay");
    checkFunction(callback, "delay");
    return Timers.add(isNumber(ms) ? ms : 0, callback);
  }

  /** @param {number} id timer id returned by delay() */
  function cancelDelay(id) {
    Timers.cancel(id);
  }

  /* ======================================================================
   * 7. GameUI
   * ====================================================================== */

  const HUD_FONT = "\"Courier New\", monospace";

  const GameUI = {
    score: 0,
    lives: 0,
    hudVisible: false,
    message: null,

    reset() {
      this.score = 0;
      this.lives = 0;
      this.hudVisible = false;
      this.message = null;
    },

    // The top of the screen: Game.score / Game.lives (the old way), or the score and lives of the objects
    // that use them (player.addScore). One object: points on the left, hearts on the right.
    // Two objects: one in each corner, with a square of its colour, so each player knows which is theirs.
    drawHud(ctx) {
      if (!this.hudVisible) {
        const players = ObjectManager.objects.filter(function (o) { return o.inHud; }).slice(0, 2);
        if (players.length === 0) return;
        this.startText(ctx);
        if (players.length === 1) {
          this.drawCorner(ctx, players[0].points, players[0].lifeCount, "left", null);
        } else {
          this.drawCorner(ctx, players[0].points, players[0].lifeCount, "left", players[0]);
          this.drawCorner(ctx, players[1].points, players[1].lifeCount, "right", players[1]);
        }
        ctx.restore();
        return;
      }
      this.startText(ctx);
      ctx.textAlign = "left";
      ctx.fillText("Pontos: " + this.score, 12, 10);
      ctx.textAlign = "right";
      ctx.fillText(this.livesText(this.lives), game.width - 12, 10);
      ctx.restore();
    },

    startText(ctx) {
      ctx.save();
      ctx.font = "bold 20px " + HUD_FONT;
      ctx.textBaseline = "top";
      ctx.fillStyle = "white";
      ctx.shadowColor = "rgba(0, 0, 0, 0.8)";
      ctx.shadowBlur = 4;
      ctx.shadowOffsetX = 2;
      ctx.shadowOffsetY = 2;
    },

    livesText(lives) {
      return lives > 10 ? "Vidas: " + lives : "♥".repeat(lives);
    },

    // side: "left" or "right". owner: the object, for the square of its colour (null = no square).
    // Alone (owner null), the hearts go to the other corner; with a square, they go under the points.
    drawCorner(ctx, points, lives, side, owner) {
      const right = side === "right";
      const edge = right ? game.width - 12 : 12;
      let textX = edge;
      if (owner) {
        ctx.save();
        ctx.fillStyle = paletteColor(owner.color);
        ctx.fillRect(right ? edge - 16 : edge, 13, 16, 16);
        ctx.restore();
        textX = right ? edge - 24 : edge + 24;
      }
      ctx.textAlign = right ? "right" : "left";
      ctx.fillText("Pontos: " + points, textX, 10);
      if (!owner) {
        ctx.textAlign = "right";
        ctx.fillText(this.livesText(lives), game.width - 12, 10);
      } else if (lives > 0) {
        ctx.fillText(this.livesText(lives), edge, 36);
      }
    },

    drawMessage(ctx) {
      if (this.message === null) return;
      const lines = this.message.split("\n");
      const size = 30;
      const lineHeight = size * 1.3;
      ctx.save();
      ctx.font = "bold " + size + "px " + HUD_FONT;
      let maxWidth = 0;
      for (const line of lines) maxWidth = Math.max(maxWidth, ctx.measureText(line).width);
      const panelW = Math.min(game.width - 20, maxWidth + 60);
      const panelH = lines.length * lineHeight + 40;
      const px = (game.width - panelW) / 2;
      const py = (game.height - panelH) / 2;
      ctx.fillStyle = "rgba(0, 0, 0, 0.75)";
      ctx.fillRect(px, py, panelW, panelH);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.6)";
      ctx.lineWidth = 2;
      ctx.strokeRect(px, py, panelW, panelH);
      ctx.fillStyle = "white";
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      for (let i = 0; i < lines.length; i++) {
        // Lines after the first one are smaller (instructions).
        if (i === 1) ctx.font = "bold " + Math.round(size * 0.6) + "px " + HUD_FONT;
        ctx.fillText(lines[i], game.width / 2, py + 20 + i * lineHeight + (i > 0 ? 6 : 0), panelW - 20);
      }
      ctx.restore();
    },
  };

  /** @param {number} value */
  function setScore(value) {
    checkNumber(value, "value", "setScore");
    GameUI.score = isNumber(value) ? value : 0;
    GameUI.hudVisible = true;
  }

  /** @param {number} [value=1] */
  function addScore(value) {
    if (value === undefined) value = 1;
    checkNumber(value, "value", "addScore");
    if (isNumber(value)) GameUI.score += value;
    GameUI.hudVisible = true;
  }

  /** @returns {number} */
  function getScore() { return GameUI.score; }

  /** @param {number} value negative values become 0 */
  function setLives(value) {
    checkNumber(value, "value", "setLives");
    GameUI.lives = isNumber(value) ? Math.max(0, Math.floor(value)) : 0;
    GameUI.hudVisible = true;
  }

  /** @returns {number} */
  function getLives() { return GameUI.lives; }

  /** @param {string} text supports "\n" for several lines */
  function showMessage(text) { GameUI.message = String(text); }

  function hideMessage() { GameUI.message = null; }

  /* ======================================================================
   * 8. GameEngine
   * ====================================================================== */

  const Engine = {
    running: false,
    accumulator: 0,
    lastTime: null,
    frameId: null,
    updateCallbacks: [],

    // Steps 1-5 of one fixed update (see the spec, section 2.2).
    update() {
      ObjectManager.applySpeeds();
      if (!Timers.process(STEP)) return;
      if (!InputManager.runHoldCallbacks()) return;
      for (const callback of this.updateCallbacks.slice()) {
        if (!safeCall(callback.tumoLabel || "onUpdate", callback, [STEP])) return;
      }
      InputManager.endUpdate();
    },

    frame(now) {
      this.frameId = window.requestAnimationFrame(this.boundFrame);
      if (this.lastTime === null) this.lastTime = now;
      const elapsed = clamp((now - this.lastTime) / 1000, 0, MAX_FRAME_TIME);
      this.lastTime = now;
      syncSize();

      if (this.running) {
        this.accumulator += elapsed;
        let updates = 0;
        // The small epsilon avoids losing an update to floating-point error.
        while (this.running && this.accumulator >= STEP - 1e-9 && updates < MAX_UPDATES_PER_FRAME) {
          this.update();
          this.accumulator -= STEP;
          updates++;
        }
        if (updates === MAX_UPDATES_PER_FRAME) this.accumulator = 0; // drop the backlog
      }
      Renderer.render();
    },

    startLoop() {
      this.boundFrame = this.frame.bind(this);
      this.lastTime = null;
      this.frameId = window.requestAnimationFrame(this.boundFrame);
    },

    stopLoop() {
      if (this.frameId !== null) window.cancelAnimationFrame(this.frameId);
      this.frameId = null;
    },

    start() {
      if (this.running) return;
      this.running = true;
      this.accumulator = 0;
      this.lastTime = null; // no "jump" after a pause
    },

    stop() {
      this.running = false;
    },

    // Reset the world (keeps callbacks and running state).
    clearWorld() {
      ObjectManager.removeAll();
      for (const list of lists) {
        const pictures = list.filter(looksLikePicture);
        list.length = 0;
        list.push(...pictures);
      }
      Timers.clearAll();
      GameUI.reset();
      InputManager.releaseAll();
    },
  };

  /**
   * Create the canvas and start the render loop (updates need startGame()).
   * @param {object} [options] width and height (default: the window size), background ("#000000"), title
   */
  function createGame(options) {
    const o = options || {};
    if (game) {
      warnOnce("createGame() foi chamado mais do que uma vez. O jogo anterior foi substituído.");
      Engine.stopLoop();
      Engine.stop();
      Engine.clearWorld();
      Engine.updateCallbacks = [];
      InputManager.clearCallbacks();
      if (game.canvas.parentNode) game.canvas.parentNode.removeChild(game.canvas);
      game = null;
    }

    gameCount++;
    const width = isNumber(o.width) && o.width > 0 ? Math.round(o.width) : window.innerWidth || 800;   // 0 in a hidden frame (the game's tab is closed)
    const height = isNumber(o.height) && o.height > 0 ? Math.round(o.height) : window.innerHeight || 600;

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.style.maxWidth = "100%";
    canvas.style.height = "auto";
    canvas.style.display = "block";
    canvas.setAttribute("tabindex", "0");
    canvas.addEventListener("click", function () { canvas.focus(); });

    const container = document.getElementById("jszerojogo");
    (container || document.body).appendChild(canvas);

    if (typeof o.title === "string") document.title = o.title;

    game = {
      canvas: canvas,
      ctx: canvas.getContext("2d"),
      width: width,
      height: height,
      background: o.background || "#000000",
      backdrop: null,   // set by createBackground()
    };

    api.width = width;
    api.height = height;

    InputManager.listen();
    Engine.startLoop();
  }

  /** Keep Game.width / Game.height and the real game area in sync (students may change them). */
  function syncSize() {
    if (!game) return;
    const w = api.width, h = api.height;
    if (w !== game.width || h !== game.height) {
      if (isNumber(w) && isNumber(h) && w > 0 && h > 0) {
        game.width = game.canvas.width = Math.round(w);
        game.height = game.canvas.height = Math.round(h);
      } else {
        warnOnce("width e height têm de ser números maiores que 0.");
      }
    }
    api.width = game.width;
    api.height = game.height;
  }

  /**
   * Turn updates on (idempotent).
   * With a function, calls it first, to put everything at the beginning: Game.startGame(start).
   * To start again from the beginning: Game.restart().
   * @param {Function} [setup]
   */
  let lastSetup = null;       // the function given to startGame, for Game.restart()
  let over = false;           // true after Game.gameOver(), until the game starts again (Game.isGameOver)

  function startGame(setup) {
    requireGame("startGame");
    over = false;
    if (setup !== undefined) {
      checkFunction(setup, "startGame");
      lastSetup = setup;
      // Keys registered inside start() belong to this round: Game.clear() removes them, so they don't pile up.
      InputManager.inStart = true;
      try {
        setup();
      } finally {
        InputManager.inStart = false;
      }
    }
    Engine.start();
  }

  /**
   * The end of the game (lost or won): stops it and shows the message. It does not start again by itself:
   * for that, call Game.restart() on a key. onHold also runs once per press while the game is stopped:
   *   Keyboard.onHold({ enter: function () { if (Game.isGameOver) { Game.restart(); } } });
   * Game.gameOver("GAME OVER"), Game.gameOver("GANHASTE!")
   * @param {string} [message] default "GAME OVER"
   */
  function gameOver(message) {
    requireGame("gameOver");
    Engine.stop();
    over = true;
    showMessage(message === undefined ? "GAME OVER" : String(message));
  }

  /**
   * Starts the game again from the beginning: clears everything (objects, message, lists, the keys registered
   * inside start()) and runs the start given to Game.startGame(start) again. Game.restart()
   */
  function restart() {
    requireGame("restart");
    over = false;
    Engine.clearWorld();
    InputManager.clearStartCallbacks();
    if (lastSetup) startGame(lastSetup); else Engine.start();
  }

  /** Turn updates off; drawing continues (idempotent). */
  function stopGame() {
    requireGame("stopGame");
    Engine.stop();
  }

  /** Reset the world: objects, delays, message, score, HUD, and the keys registered inside start(). */
  function clear() {
    requireGame("clear");
    over = false;
    Engine.clearWorld();
    InputManager.clearStartCallbacks();
  }

  /** @returns {boolean} true if updates are running */
  function isRunning() {
    return Engine.running;
  }

  /** Register a function called 60 times per second. @param {Function} callback receives deltaTime (s) */
  function onUpdate(callback) {
    checkFunction(callback, "onUpdate");
    Engine.updateCallbacks.push(callback);
  }

  /**
   * The simple way to make a game: let game = newGame();
   * The student writes two functions, game.start and game.run, and at the end calls them:
   *   game.start();   puts everything at the beginning (again, if called again) and turns the game on
   *   game.run();     runs game.run 60 times per second
   * start and run are getters / setters: "game.start = function () {...}" keeps the student's function,
   * and "game.start" gives back a function of the library that does the extra work and calls it.
   * @param {object} [options] the same as createGame (width, height, background, title)
   */
  function newGame(options) {
    createGame(options);
    const thisGame = gameCount;   // another newGame() / createGame() later replaces this one
    let userStart = null;
    let userRun = null;
    let started = false;
    let runAdded = false;

    function start() {
      if (typeof userStart !== "function") {
        fail("escreve game.start = function () { ... } antes de chamar game.start().");
      }
      // Starting again (after a GAME OVER, for example): clear everything first.
      // The keys registered inside game.start belong to that round's objects: they go too.
      if (started) {
        Engine.clearWorld();
        InputManager.clearStartCallbacks();
      }
      started = true;
      InputManager.inStart = true;
      try {
        userStart();
      } finally {
        InputManager.inStart = false;
      }
      Engine.start();
    }

    function run() {
      if (typeof userRun !== "function") {
        fail("escreve game.run = function () { ... } antes de chamar game.run().");
      }
      if (runAdded) return;
      runAdded = true;
      // Calls whatever game.run is now, so changing it later also works.
      const step = function () { userRun(); };
      step.tumoLabel = "game.run";
      Engine.updateCallbacks.push(step);
    }

    /**
     * The end of the game (lost or won): stops it and shows the message. game.over("GAME OVER")
     * game.start() starts again, for example on a key: Keyboard.onDown({ enter: function () { game.start(); } });
     */
    function over(message) {
      Engine.stop();
      showMessage(message === undefined ? "GAME OVER" : String(message));
    }

    start.isGameStart = true;
    run.isGameRun = true;
    // Used by startFunction / runFunction (engine.js): is the student's function written yet?
    start.isWritten = function () { return typeof userStart === "function"; };
    run.isWritten = function () { return typeof userRun === "function"; };

    function keep(name) {
      return function (value) {
        if (typeof value !== "function") {
          warnOnce("game." + name + " tem de ser uma função: game." + name + " = function () { ... };");
          return;
        }
        if (name === "start") userStart = value; else userRun = value;
      };
    }

    const g = {
      /** Pauses the game (the screen stays visible). game.start() turns it on again, from the beginning. */
      stop: stopGame,
      over: over,
      isRunning: isRunning,
      /** Background: "stars", "sky", a colour or a picture. */
      background: createBackground,
      /** Runs the function after ms milliseconds of game time. */
      delay: delay,
      getObjects: getObjects,
    };
    Object.defineProperty(g, "start", { get: function () { return start; }, set: keep("start"), enumerable: true });
    Object.defineProperty(g, "run", { get: function () { return run; }, set: keep("run"), enumerable: true });
    // The size of the game area, the same as Game.width / Game.height (it can be changed).
    Object.defineProperty(g, "width", { get: function () { syncSize(); return api.width; }, set: function (v) { api.width = v; syncSize(); }, enumerable: true });
    Object.defineProperty(g, "height", { get: function () { syncSize(); return api.height; }, set: function (v) { api.height = v; syncSize(); }, enumerable: true });
    return g;
  }

  // Runs fn when the page has read all its files (game.js comes after engine.js).
  function whenLoaded(fn) {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", fn);
    } else {
      setTimeout(fn, 0);
    }
  }

  /**
   * engine.js: startFunction(game.start). When game.js has been read, runs the function once
   * and turns the game on. (Restarting is game.start() again, or Enter after game.over().)
   * @param {Function} func
   */
  function startFunction(func) {
    checkFunction(func, "startFunction");
    whenLoaded(function () {
      if (func.isGameStart && !func.isWritten()) {
        warnOnce("ainda não escreveste nada na função start: game.start = function () { ... };\nÉ nesta função que deves criar os elementos do jogo, como o player, o enemy ou as coins.");
        Engine.start();
        return;
      }
      func();
      Engine.start();
    });
  }

  /**
   * engine.js: runFunction(game.run). When game.js has been read, runs the function 60 times per second.
   * @param {Function} func
   */
  function runFunction(func) {
    checkFunction(func, "runFunction");
    whenLoaded(function () {
      if (func.isGameRun) {
        if (!func.isWritten()) {
          warnOnce("ainda não escreveste nada na função run: game.run = function () { ... };\nÉ nesta função que o jogo anda, 60 vezes por segundo: as teclas, os movimentos e as regras (apanhar coins, perder vidas).");
          return;
        }
        func();
        return;
      }
      Engine.updateCallbacks.push(func);
    });
  }

  /* ======================================================================
   * 9. Public API
   * ====================================================================== */

  // What students see first when they print Game: the essentials.
  // The rest lives in groups (Game.score, Game.lives, Game.delay).
  // Draw and Keyboard are separate globals, outside Game, and so are the loose functions below.
  const api = {
    startGame: startGame,
    // Plain properties. Changing Game.width / Game.height resizes the game area (see syncSize).
    width: 0,
    height: 0,
    randomPosition: randomPosition,
    onUpdate: onUpdate,
    checkCollision: checkCollision,
    isObjectNear: isObjectNear,
    isRunning: isRunning,
    getObjects: getObjects,
    createBackground: createBackground,
    delay: Object.freeze({
      add: delay,
      cancel: cancelDelay,
    }),
    createGame: createGame,
    stopGame: stopGame,
    gameOver: gameOver,
    restart: restart,
    clear: clear,
    // Groups with the more specific functions
    score: Object.freeze({
      set: setScore,
      add: addScore,
      get: getScore,
    }),
    lives: Object.freeze({
      set: setLives,
      get: getLives,
    }),
  };

  // Helpers available everywhere, without "Game."
  window.Keyboard = Object.freeze({
    onHold: onKey,          // runs on every update while the key is held
    onDown: onKeyDown,      // runs once when the key is pressed
    onUp: onKeyUp,          // runs once when the key is released
    isPressed: isKeyPressed,    // true while the key is held
    wasPressed: wasKeyPressed,  // true once, when the key goes down
  });
  window.Draw = Object.freeze({
    square: drawSquare,
    rectangle: drawRectangle,
    circle: drawCircle,
    triangle: drawTriangle,
    image: drawImage,
    text: drawText,
  });
  // Loose functions, used on their own: if (luck()) { ... }, loop(5, function () { ... }), let coins = newList()
  window.random = random;
  window.randomNum = randomNum;
  window.loop = loop;
  window.newList = newList;
  window.luck = luck;
  window.showMessage = showMessage;
  window.newGame = newGame;
  window.startFunction = startFunction;
  window.runFunction = runFunction;
  window.hideMessage = hideMessage;

  // true after Game.gameOver(), until the game starts again: if (Game.isGameOver) { Game.restart(); }
  Object.defineProperty(api, "isGameOver", { get: function () { return over; }, enumerable: true });

  window.Game = api;

})();
