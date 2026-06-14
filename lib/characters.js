// Character hierarchy: the shared Character base, AI-driven NPC, and
// human-controlled Player.

const util = require('../client/shared/util.js');
const createBinaryFrame = util.createBinaryFrame;
const AABBCollision = util.AABBCollision;

const config = require('./config.js').config;
const CONSTANTS = require('./config.js').CONSTANTS;

const pointInCircleCollision = require('./combat.js').pointInCircleCollision;
const randomUint32ID = require('./identifiers.js').randomUint32ID;
const generatePlayerName = require('./names.js').generatePlayerName;

class Character {
    /**
     * Base class for characters, human and NPC.
     * @param {Game} game Game instance
     * @param {boolean} isHumanPlayer true for human player and false for NPC
     */
    constructor(game, isHumanPlayer) {
        this.game = game;
        this.id = randomUint32ID(game.characters, game.usedCharacterIDs);
        this.isHumanPlayer = isHumanPlayer;

        // collision
        this.collisionBoxSize = config.character.collisionBoxSize;

        // initial orientation
        this.x = Math.random() * (this.game.mapSize - this.collisionBoxSize);
        this.z = Math.random() * (this.game.mapSize - this.collisionBoxSize);
        this.angle = CONSTANTS.DIRECTIONS.DOWN; // facing south. it doesn't have to be zero

        // movement
        this.speed = config.character.defaultSpeed;
        this.isMoving = false;

        this.stats = config.character.defaultStats;
        this.health = this.stats.maxHealth; // has to be a signed 32-bit integer for negative health values

        this.isAlive = true;
        this.deathTime = 0;

        this.combat = {}; // cooldowns, etc.

        this.level = 1;

        // table of damage recieved by other characters. for distributing experience points and scores. a list of pairs with .player and .damage members
        this.damageTable = [];

        game.characters.push(this);
    }

    /**
     * moves up, left, down, or right
     * @param {Number} direction 1 = up, 2 = left, 3 = down, 4 = right
     */
    move(direction) {
        if (this.isAlive) { // will need to do additional checks for stuff like stuns. collision detection will be handled outside this function and thus by the collision detection routine
            switch (direction) {
                case CONSTANTS.MOVEMENT.UP:
                    this.angle = CONSTANTS.DIRECTIONS.UP;
                    break;
                case CONSTANTS.MOVEMENT.LEFT:
                    this.angle = CONSTANTS.DIRECTIONS.LEFT;
                    break;
                case CONSTANTS.MOVEMENT.DOWN:
                    this.angle = CONSTANTS.DIRECTIONS.DOWN;
                    break;
                case CONSTANTS.MOVEMENT.RIGHT:
                    this.angle = CONSTANTS.DIRECTIONS.RIGHT;
                    break;
            }

            this.isMoving = true;
        }
    }

    /**
     * moves to a specific location. will need to add collision checking that accounts for collision box sizes on collision
     * @param {Number} x The target location's x coordinate
     * @param {Number} z The target location's z coordinate
     * @param {Number} distanceThreshold how far from the target
     * @return {boolean} `true` if is moving, `false` if not moving
     */
    moveTo(x, z, distanceThreshold = 5) {
        const movementDistanceThreshold = this.speed; // how far from an axis
        if (Math.abs(x - this.x) > distanceThreshold || Math.abs(z - this.z) > distanceThreshold) { // has not yet arrived at target location
            if (Math.abs(x - this.x) > movementDistanceThreshold) {
                if (this.x - x > 0) {
                    this.move(CONSTANTS.MOVEMENT.LEFT);
                } else {
                    this.move(CONSTANTS.MOVEMENT.RIGHT);
                }
            } else if (Math.abs(z - this.z) > movementDistanceThreshold) {
                if (this.z - z > 0) {
                    this.move(CONSTANTS.MOVEMENT.DOWN);
                } else {
                    this.move(CONSTANTS.MOVEMENT.UP);
                }
            }

            return true;
        }

        return false;
    }

    reset() {
        this.angle = CONSTANTS.DIRECTIONS.DOWN;
        this.isMoving = false;
        this.speed = config.character.defaultSpeed;
        this.stats = config.character.defaultStats;
        this.health = this.stats.maxHealth;
        this.isAlive = true;
        this.combat = {};
        this.x = Math.random() * (this.game.mapSize - this.collisionBoxSize);
        this.z = Math.random() * (this.game.mapSize - this.collisionBoxSize);
        this.damageTable = [];
    }

    takeDamage(damage, attacker) {
        this.health -= damage;

        if (attacker.isHumanPlayer) {
            const damagePair = this.damageTable.find(damagePair => damagePair.player === attacker);
            if (damagePair) {
                damagePair.damage += damage;
            } else {
                this.damageTable.push({ player: attacker, damage: damage });
            }

            this.game.addDelayedTransmitPlayer(createBinaryFrame(7, [
                { type: 'Uint8', value: 0 }, // damage done by the attacking player
                { type: 'Uint32', value: damage },
                { type: 'Uint32', value: this.id } // target to display damage text above
            ]), attacker);
        }

        if (this.isHumanPlayer) {
            this.game.addDelayedTransmitPlayer(createBinaryFrame(7, [
                { type: 'Uint8', value: 1 }, // damage done to the player
                { type: 'Uint32', value: damage }
            ]), this);
        } else {
            const aggroPair = this.aggroTable.find(aggroPair => aggroPair.player === attacker);
            if (aggroPair) {
                aggroPair.aggro += damage;
            } else {
                this.aggroTable.push({ player: attacker, aggro: damage });
            }
        }
    }
}

class NPC extends Character {
    constructor(game) {
        super(game, false);

        this.aggroTable = []; // a list of player-aggro pairs (.player and .aggro object names)
        this.aggroRadius = 10;
        this.speed = 0.7;

        this.leashLocation = { x: this.x, z: this.z };
        this.leashRadius = 40;
        this.isDeaggroing = false;

        this.combat.attackTime = 0;
    }

    /**
     * Per-tick AI driver. Reads as a simple state machine:
     *   1. if pulled too far from home, drop aggro and head back (leashing)
     *   2. while leashing, keep returning until home is reached
     *   3. otherwise prune stale targets, then either pursue or scan for one
     */
    run() {
        if (this.hasLeftLeashRange()) {
            this.beginDeaggro();
        }

        if (this.isDeaggroing) {
            this.returnToLeash();
            return;
        }

        this.forgetInvalidTargets();

        if (this.aggroTable.length !== 0) {
            this.pursue();
        } else {
            this.aggroScan();
        }
    }

    // true when the NPC has wandered outside its leash radius.
    hasLeftLeashRange() {
        return !pointInCircleCollision(this, this.leashLocation, this.leashRadius);
    }

    // Drop all targets and speed up to rush back toward the leash point.
    beginDeaggro() {
        this.isDeaggroing = true;
        this.aggroTable = [];
        this.speed = 3;
    }

    // Travel back to the leash point; on arrival, resume normal behaviour and heal.
    returnToLeash() {
        if (this.moveTo(this.leashLocation.x, this.leashLocation.z)) {
            return; // still on the way home
        }

        this.isDeaggroing = false;
        // have to find a way to organize this for specific mobs
        this.speed = 0.9;
        this.health = this.stats.maxHealth;
    }

    // Remove targets that have died or left the game.
    forgetInvalidTargets() {
        this.aggroTable = this.aggroTable.filter(aggroPair => {
            return this.game.characters.includes(aggroPair.player) && aggroPair.player.isAlive;
        });
    }

    // NPC aggro initiation/human player detection by NPC
    aggroScan() {
        if (this.aggroTable.length === 0) { // if not aggroed already
            this.game.characters.filter(character => {
                return (character.isHumanPlayer && character.isAlive);
            })
                .forEach(humanPlayer => {
                    if (pointInCircleCollision(humanPlayer, this, this.aggroRadius)) {
                        this.aggroTable.push({ player: humanPlayer, aggro: 10 });
                        this.game.addDelayedTransmitPlayer(createBinaryFrame(2, [{ type: 'Uint32', value: this.id }]), humanPlayer); // only display the aggro icon on detection and not when the player initiates the fight
                    }
                });
        }
    }

    // NPC chases a target
    pursue() {
        const target = this.highestAggroTarget();

        // chase the target with the highest aggro
        if (this.moveTo(target.x, target.z)) {
            // NPC-NPC collision detection and anti-overlapping
            this.game.characters.filter(character => {
                return (!character.isHumanPlayer && character.isAlive && character !== this);
            })
                .forEach(fellowNPC => {
                    if (AABBCollision(this, fellowNPC, { x: this.speed, z: this.speed })) {
                        // the mobile NPC will move to the left or right of the fellow NPC
                        this.angle += (Math.random() < 0.5 ? -1 : 1) * (Math.PI * (1 / 2));
                    }
                });
        } else { // attack the player
            if (Date.now() - this.combat.attackTime > 2000) {
                this.combat.attackTime = Date.now();
                target.takeDamage(1, this);
                this.game.addDelayedBroadcast(createBinaryFrame(10, [{ type: 'Uint32', value: this.id }]));
            }
        }
    }

    // Pick the player on the aggro table with the most threat. Assumes the
    // table is non-empty (callers gate on aggroTable.length).
    highestAggroTarget() {
        let maximumAggro = 0;
        let target = this.aggroTable[0].player; // would need to deal with players who decreased their enemity
        this.aggroTable.forEach(aggroPair => {
            if (aggroPair.aggro > maximumAggro) {
                maximumAggro = aggroPair.aggro;
                target = aggroPair.player;
            }
        });
        return target;
    }

    reset() {
        super.reset();

        this.aggroTable = [];
        this.speed = 0.9;
        this.leashLocation = { x: this.x, z: this.z };
        this.isDeaggroing = false;

        this.combat.attackTime = 0;
    }
}

class Player extends Character {
    constructor(game, characterClass) {
        super(game, true);

        this.score = 0;
        this.experiencePoints = 0;
        this.maxExperiencePoints = (this.level + 1) * Math.log(this.level + 1);

        this.class = characterClass;
        this.stats = this.class.stats;
        this.health = this.stats.maxHealth;
        this.combat.attackATime = this.combat.attackBTime = 0;

        const generatedName = generatePlayerName();
        this.name = generatedName.name;
        this.binaryName = generatedName.binaryName;
    }

    attack(number) { // 1 (A) or 2 (B)
        switch (number) {
            case 1:
                return this.class.attackA(this);
            case 2:
                return this.class.attackB(this);
        }
    }
}

module.exports = { Character, NPC, Player };
