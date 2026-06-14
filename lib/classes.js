// Player class definitions: stats and attack behaviours for each class.
//
// Attack handlers receive the acting player and mutate shared game state
// (spawning projectiles, applying melee damage) and enqueue the matching
// client-facing frames via the player's game instance.

const util = require('../client/shared/util.js');
const createBinaryFrame = util.createBinaryFrame;

const config = require('./config.js').config;
const CONSTANTS = require('./config.js').CONSTANTS;

const combat = require('./combat.js');
const calculateDamage = combat.calculateDamage;
const pointInCircleCollision = combat.pointInCircleCollision;

const CLASSES = {

    MAGE: {
        number: CONSTANTS.CLASS_NUMBERS.MAGE,
        stats: {
            maxHealth: config.character.defaultStats.maxHealth * 0.5,
            attack: config.character.defaultStats.attack * 2,
            defense: config.character.defaultStats.defense * 0.9,
            crit: config.character.defaultStats.crit * 1.1
        },
        attackA: function (player) {
            if (player.isAlive && Date.now() - player.combat.attackATime > 800) {
                const projectile = {
                    x: player.x,
                    z: player.z,
                    angle: player.angle,
                    speed: 3,
                    creationTime: Date.now(),
                    owner: player.id,
                    collisionBoxSize: 1,
                    baseDamage: 10,
                    type: null
                };
                player.game.projectileSystem.add(projectile);
                player.combat.attackATime = Date.now();
                player.game.addDelayedBroadcast(createBinaryFrame(5, [
                    { type: 'Uint8', value: 11 }, // mage class 1 attack 1
                    { type: 'Float32', value: projectile.x },
                    { type: 'Float32', value: projectile.z },
                    { type: 'Float32', value: projectile.angle },
                    { type: 'Float32', value: projectile.speed },
                    { type: 'Uint32', value: projectile.owner }
                ]));
            }
        },
        attackB: function (player) { }
    },

    WARRIOR: {
        number: CONSTANTS.CLASS_NUMBERS.WARRIOR,
        stats: {
            maxHealth: config.character.defaultStats.maxHealth * 2.5,
            attack: config.character.defaultStats.attack * 0.3,
            defense: config.character.defaultStats.defense * 2,
            crit: config.character.defaultStats.crit * 1.2
        },
        attackA: function (player) {
            if (player.isAlive && Date.now() - player.combat.attackATime > 800) {
                player.game.characters.filter(character => {
                    return character !== player && pointInCircleCollision(character, player, 10);
                })
                    .forEach(character => {
                        character.takeDamage(calculateDamage(player.stats.attack, character.stats.defense, Math.floor(Math.random() * (8 - 1 + 1) + 1), player.stats.crit), player);
                    });

                player.combat.attackATime = Date.now();

                player.game.addDelayedBroadcast(createBinaryFrame(5, [
                    { type: 'Uint8', value: 21 }, // warrior class 2 attack 1
                    { type: 'Uint32', value: player.id }
                ]));
            }
        },
        attackB: function (player) { }
    },

    ARCHER: {
        number: CONSTANTS.CLASS_NUMBERS.ARCHER,
        stats: {
            maxHealth: config.character.defaultStats.maxHealth * 1.4,
            attack: config.character.defaultStats.attack * 1.1,
            defense: config.character.defaultStats.defense * 1.5,
            crit: config.character.defaultStats.crit * 5 + 2
        },
        attackA: function (player) {
            if (player.isAlive && Date.now() - player.combat.attackATime > 800) {
                const archerProjectiles = [];
                for (let i = 0; i < 3; i++) {
                    archerProjectiles.push({
                        x: player.x,
                        z: player.z,
                        angle: player.angle + (Math.PI * (1 / 8) * i) - (Math.PI * (1 / 8)),
                        speed: 5,
                        creationTime: Date.now(),
                        owner: player.id,
                        collisionBoxSize: 2,
                        baseDamage: 1,
                        type: null
                    });
                }

                archerProjectiles.forEach(projectile => {
                    player.game.projectileSystem.add(projectile);
                    player.game.addDelayedBroadcast(createBinaryFrame(5, [
                        { type: 'Uint8', value: 31 }, // archer class 1 attack 1
                        { type: 'Float32', value: projectile.x },
                        { type: 'Float32', value: projectile.z },
                        { type: 'Float32', value: projectile.angle },
                        { type: 'Float32', value: projectile.speed },
                        { type: 'Uint32', value: projectile.owner }
                    ]));
                });

                player.combat.attackATime = Date.now();
            }
        },
        attackB: function (player) { }
    }
};

module.exports = { CLASSES };
