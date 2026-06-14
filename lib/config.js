// Static game configuration and shared enums.

const config = {
    PORT: 3000,
    networkUpdatePulseRate: 1000 / 15,
    physicsTickRate: 1000 / 15,
    character: {
        defaultSpeed: 1,
        collisionBoxSize: 2, // a square
        defaultStats: {
            maxHealth: 10,
            attack: 10,
            defense: 10,
            crit: 0.1
        }
    },
    mapSize: 50,
    pingTime: 1000 * 40
};

const CONSTANTS = {

    DIRECTIONS: {
        UP: Math.PI * (0 / 2),
        LEFT: -Math.PI * (1 / 2),
        DOWN: Math.PI * (2 / 2),
        RIGHT: -Math.PI * (3 / 2)
    },

    MOVEMENT: {
        UP: 1,
        LEFT: 2,
        DOWN: 3,
        RIGHT: 4
    },

    CLASS_NUMBERS: {
        MAGE: 1,
        WARRIOR: 2,
        ARCHER: 3
    }
};

module.exports = { config, CONSTANTS };
