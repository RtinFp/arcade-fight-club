// Fixed 60 Hz clock — physics, hit windows, and sprite timing all step here.
// (Variable dt is fine for some games; fighters stay saner on a fixed tick.)
export const TICK_HZ = 60;
export const TICK_MS = 1000 / TICK_HZ;
export const MAX_FRAME_MS = 100; // clamp huge pauses (tab switch, debugger)
export const MAX_STEPS_PER_FRAME = 5; // avoid spiral-of-death catch-up
// Distance between fighter centers, measured against the attack frames.
export const MELEE_REACH = 280;
export const COMBO_REACH = 305;
export const ATTACK_ACTIVE_TICKS = 6; // ~100 ms at 60 Hz
export const HITSTUN_LIGHT_TICKS = 12; // ~200 ms — can't act after a jab
export const HITSTUN_HEAVY_TICKS = 24; // ~400 ms — combo / heavy connect
export const MELEE_COOLDOWN_TICKS = 22; // ~367 ms between jabs (stops hold-to-delete)
export const SPECIAL_COOLDOWN_TICKS = 36; // ~600 ms after a special
export const JUMP_COOLDOWN_TICKS = 18; // ~300 ms between jumps
export const DODGE_FLASH_TICKS = 10;

export const gravity = 1;
export const players_velocity = 15;
export const players_jump = -25;
export const melee_damage = 1;
export const combo_damage = 20;
export const flat_point = 106;
export const city_speed = 2;

// Leave room for the widest punch frame, mirrored on the left.
const EDGE_SPACE = 171;
export function arenaX(x, width, canvasWidth) {
    const limit = canvasWidth - width;
    const inset = Math.min(EDGE_SPACE, limit / 2);
    return Math.max(inset, Math.min(limit - inset, x));
}

// Mutable match outcome (avoid reassigning ES module bindings).
export const matchResult = {
    winner: null,
    loser: null,
};

export function setMatchResult(winner, loser) {
    matchResult.winner = winner;
    matchResult.loser = loser;
}

export function clearMatchResult() {
    matchResult.winner = null;
    matchResult.loser = null;
}

export const keys = {
    a: { pressed: false },
    f: { pressed: false },
    j: { pressed: false },
    semicolon: { pressed: false },
};

export const gameState = {
    fight: false,
    paused: false,
    gameOver: false,
};

function spriteHold(sprite) {
    if (sprite === "getHit") return 5;
    if (sprite === "hit" || sprite === "kick") return ATTACK_ACTIVE_TICKS + 2;
    if (sprite === "run" || sprite === "return") return 10;
    return 25;
}

export class Background {
    constructor({ position, img, scale = 1, frames_max = 1 }) {
        this.position = position;
        this.width = 50;
        this.height = 150;
        this.image = new Image();
        this.image.src = img;
        this.scale = scale;
        this.frames_max = frames_max;
        this.frames_current = 0;
        this.frames_elapsed = 0;
        this.frames_hold = 5;
    }
    draw() {
        const c = document.querySelector("canvas").getContext("2d");
        c.drawImage(
            this.image,
            this.frames_current * (this.image.width / this.frames_max),
            0,
            this.image.width / this.frames_max,
            this.image.height,
            this.position.x,
            this.position.y,
            (this.image.width / this.frames_max) * this.scale,
            this.image.height * this.scale
        );
    }
    animate_frames() {
        this.frames_elapsed++;
        if (this.frames_elapsed % this.frames_hold === 0) {
            this.frames_current =
                this.frames_current < this.frames_max - 1
                    ? this.frames_current + 1
                    : 0;
        }
    }
    // Draw only — animation advances on the fixed tick, not the paint rate.
    update() {
        this.draw();
    }
    buildings() {
        this.position.x += city_speed;
        if (this.position.x >= 0) this.position.x = -1920;
    }
}

// These steps also run on the joiner when replaying unconfirmed input.
export function applyMovement(fighter, input, canvas) {
    const direction = input.left ? -1 : input.right ? 1 : 0;
    fighter.velocity.x = direction * players_velocity;
    if (direction) fighter.facing = direction;

    if (input.jump && fighter.jumpCooldown <= 0 &&
        fighter.position.y + fighter.height >= canvas.height - flat_point) {
        fighter.velocity.y = players_jump;
        fighter.jumpCooldown = JUMP_COOLDOWN_TICKS;
        return true;
    }
    return false;
}

export function stepMovement(fighter, canvas) {
    const { position, velocity, width, height } = fighter;
    const nextX = position.x + velocity.x;
    position.x = arenaX(nextX, width, canvas.width);
    if (position.x !== nextX) velocity.x = 0;

    const floor = canvas.height - flat_point - height;
    position.y = Math.min(floor, position.y + velocity.y);
    velocity.y = position.y === floor ? 0 : velocity.y + gravity;
    if (fighter.jumpCooldown > 0) fighter.jumpCooldown--;
}

export class Sprite extends Background {
    constructor({
        position,
        velocity,
        color = "red",
        img,
        scale = 1,
        frames_max = 1,
        sprites,
    }) {
        super({ img, scale, frames_max, position });
        this.velocity = velocity;
        this.width = 150;
        this.height = 350;
        this.facing = 1;
        this.color = color;
        this.health = 100;
        this.power_c = 0;
        this.melee = false;
        this.meleeTicks = 0;
        this.combo = false;
        this.comboTicks = 0;
        this.hitstunTicks = 0;
        this.meleeCooldown = 0;
        this.specialCooldown = 0;
        this.jumpCooldown = 0;
        this.dodgeFlashTicks = 0;
        this.frames_current = 0;
        this.frames_elapsed = 0;
        this.frames_hold = 10;
        this.sprites = sprites;
        for (const sprite in this.sprites) {
            sprites[sprite].image = new Image();
            sprites[sprite].image.src = sprites[sprite].img;
        }
    }

    draw() {
        const c = document.querySelector("canvas").getContext("2d");
        // Run sheets include both legs on either side of the body.
        // Center them so changing direction doesn't move the fighter.
        const running = this.image === this.sprites.run.image || this.image === this.sprites.return.image;
        const frameWidth = (this.image.width / this.frames_max) * this.scale;
        const drawX = running ? this.position.x + (this.width - frameWidth) / 2 : this.position.x;
        const shouldFlip = this.facing === -1 && !running;

        if (shouldFlip) {
            c.save();
            c.translate(
                this.position.x + this.width / 2,
                this.position.y + this.height / 2
            );
            c.scale(-1, 1);
            c.translate(
                -(this.position.x + this.width / 2),
                -(this.position.y + this.height / 2)
            );
        }

        c.drawImage(
            this.image,
            this.frames_current * (this.image.width / this.frames_max),
            0,
            this.image.width / this.frames_max,
            this.image.height,
            drawX,
            this.position.y,
            frameWidth,
            this.image.height * this.scale
        );

        if (shouldFlip) {
            c.restore();
        }

        this.drawDodge(c);
    }

    drawDodge(c) {
        const cx = this.position.x + this.width / 2;
        if (this.dodgeFlashTicks > 0) {
            c.save();
            c.globalAlpha = Math.min(1, this.dodgeFlashTicks / DODGE_FLASH_TICKS);
            c.fillStyle = "#9dff8a";
            c.font = "bold 26px sans-serif";
            c.textAlign = "center";
            c.fillText("DODGE", cx, this.position.y + 28);
            c.restore();
        }
    }

    tickAttackWindows() {
        if (this.meleeTicks > 0) {
            this.meleeTicks--;
            if (this.meleeTicks === 0) this.melee = false;
        }
        if (this.comboTicks > 0) {
            this.comboTicks--;
            if (this.comboTicks === 0) this.combo = false;
        }
        if (this.hitstunTicks > 0) {
            this.hitstunTicks--;
        }
        if (this.meleeCooldown > 0) this.meleeCooldown--;
        if (this.specialCooldown > 0) this.specialCooldown--;
        if (this.dodgeFlashTicks > 0) this.dodgeFlashTicks--;
    }

    inHitstun() {
        return this.hitstunTicks > 0;
    }

    isAirborne() {
        const canvas = document.querySelector("canvas");
        // A few px of slack so "just left the ground" still counts as a dodge window.
        return this.position.y + this.height < canvas.height - flat_point - 4;
    }

    flashDodge() {
        this.dodgeFlashTicks = DODGE_FLASH_TICKS;
    }

    // Getting tagged cancels your own swing so you can't trade out of hitstun.
    applyHitstun(ticks) {
        this.melee = false;
        this.meleeTicks = 0;
        this.combo = false;
        this.comboTicks = 0;
        this.hitstunTicks = ticks;
        this.velocity.x = 0;
    }

    canMelee() {
        return this.meleeCooldown <= 0 && !this.melee && !this.combo;
    }

    canSpecial() {
        return this.specialCooldown <= 0 && !this.melee && !this.combo;
    }

    canJump() {
        return this.jumpCooldown <= 0;
    }

    stepPhysics() {
        stepMovement(this, document.querySelector("canvas"));
        this.tickAttackWindows();
    }

    update() {
        this.draw();
        this.stepPhysics();
    }

    attack() {
        if (!this.canMelee()) return false;
        this.switch_sprite("hit");
        this.melee = true;
        this.meleeTicks = ATTACK_ACTIVE_TICKS;
        this.meleeCooldown = MELEE_COOLDOWN_TICKS;
        return true;
    }

    power() {
        if (!this.canSpecial()) return false;
        this.power_c = 0;
        this.switch_sprite("kick");
        this.combo = true;
        this.comboTicks = ATTACK_ACTIVE_TICKS;
        this.specialCooldown = SPECIAL_COOLDOWN_TICKS;
        return true;
    }

    hit() {
        this.applyHitstun(HITSTUN_LIGHT_TICKS);
        this.switch_sprite("getHit");
        this.health = Math.max(0, this.health - melee_damage);
        const audio = new Audio();
        audio.src = "./static/sfx/hit.mp3";
        audio.play();
    }

    heavyHit() {
        this.applyHitstun(HITSTUN_HEAVY_TICKS);
        this.switch_sprite("getHit");
        this.health = Math.max(0, this.health - combo_damage);
        const audio = new Audio();
        audio.src = "./static/sfx/combo.wav";
        audio.play();
    }

    switch_sprite(sprite) {
        if (
            sprite !== "getHit" && this.image === this.sprites.hit.image &&
            this.frames_current < this.sprites.hit.frames_max - 1
        )
            return;
        if (
            sprite !== "getHit" && this.image === this.sprites.kick.image &&
            this.frames_current < this.sprites.kick.frames_max - 1
        )
            return;
        if (
            this.image === this.sprites.getHit.image &&
            this.frames_current < this.sprites.getHit.frames_max - 1
        )
            return;
        let cfg;
        switch (sprite) {
            case "idle":
                cfg = this.sprites.idle;
                break;
            case "run":
                cfg = this.sprites.run;
                break;
            case "return":
                cfg = this.sprites.return;
                break;
            case "hit":
                cfg = this.sprites.hit;
                break;
            case "kick":
                cfg = this.sprites.kick;
                break;
            case "jump":
                cfg = this.sprites.jump;
                break;
            case "getHit":
                cfg = this.sprites.getHit;
                break;
            default:
                return;
        }
        if (this.image !== cfg.image) {
            this.image = cfg.image;
            this.frames_max = cfg.frames_max;
            this.frames_current = 0;
            this.frames_elapsed = 0;
            this.frames_hold = spriteHold(sprite);
        }
    }

    // Joiner path: host is the authority, so skip the local attack lock and
    // just show whatever sheet + frame the snapshot says.
    applyRemoteVisual(spriteName, frame) {
        const cfg = this.sprites[spriteName] || this.sprites.idle;
        if (!cfg || !cfg.image) return;
        if (this.image !== cfg.image) {
            this.image = cfg.image;
            this.frames_max = cfg.frames_max;
            this.frames_hold = spriteHold(spriteName);
            this.frames_elapsed = 0;
        }
        const max = Math.max(0, this.frames_max - 1);
        const f = typeof frame === "number" && isFinite(frame) ? frame : 0;
        this.frames_current = Math.max(0, Math.min(f, max));
    }
}

function inReach(attacker, defender, reach, top, bottom) {
    const distance = (defender.position.x - attacker.position.x) * attacker.facing;
    return distance >= 0 && distance <= reach &&
        attacker.position.y + bottom >= defender.position.y &&
        attacker.position.y + top <= defender.position.y + defender.height;
}

export function melee_box({ box1, box2 }) {
    return inReach(box1, box2, MELEE_REACH, 60, 110);
}

export function combo_box({ box1, box2 }) {
    return inReach(box1, box2, COMBO_REACH, -250, 350);
}

export let background_img, city, flat, player_one, player_two;

export function initGameObjects() {
    background_img = new Background({
        position: { x: 0, y: 0 },
        img: "./static/img/back.png",
    });
    city = new Background({
        position: { x: -1920, y: 450 },
        img: "./static/img/cityPartCom.png",
    });
    flat = new Background({
        position: { x: 0, y: 560 },
        img: "./static/img/flat.png",
    });

    player_one = new Sprite({
        position: { x: 180, y: 70 },
        velocity: { x: 0, y: 3 },
        img: "./static/img/narratorIdle.png",
        frames_max: 2,
        scale: 1.06,
        sprites: {
            idle: { img: "./static/img/narratorIdle.png", frames_max: 2 },
            run: { img: "./static/img/narratorRun.png", frames_max: 4 },
            return: { img: "./static/img/narratorReturn.png", frames_max: 4 },
            hit: { img: "./static/img/narratorHit.png", frames_max: 2 },
            kick: { img: "./static/img/narratorCombo.png", frames_max: 2 },
            jump: { img: "./static/img/narratorJump.png", frames_max: 2 },
            getHit: { img: "./static/img/narratorgetHit.png", frames_max: 3 },
        },
    });

    player_two = new Sprite({
        position: { x: 1590, y: 70 },
        velocity: { x: 0, y: 3 },
        img: "./static/img/tylerIdle.png",
        frames_max: 2,
        scale: 1.06,
        sprites: {
            idle: { img: "./static/img/tylerIdle.png", frames_max: 2 },
            run: { img: "./static/img/tylerRun.png", frames_max: 4 },
            return: { img: "./static/img/tylerReturn.png", frames_max: 4 },
            hit: { img: "./static/img/tylerHit.png", frames_max: 2 },
            kick: { img: "./static/img/tylerCombo.png", frames_max: 2 },
            jump: { img: "./static/img/tylerJump.png", frames_max: 2 },
            getHit: { img: "./static/img/tylergetHit.png", frames_max: 3 },
        },
    });

    player_two.facing = -1;
}
