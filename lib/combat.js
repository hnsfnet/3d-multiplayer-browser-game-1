// Combat math, geometry helpers, and end-of-tick death/reward settlement.

const util = require('../client/shared/util.js');
const createBinaryFrame = util.createBinaryFrame;

function calculateDamage(attack, defense, baseDamage, critChance) {
    return Math.round((attack / defense) * baseDamage * ((Math.random() < critChance) ? 1.5 : 1)) || 1;
}

/**
 * Performs point in circle collision detection. `point` and `circle` can be a character or other type of object. Each must have `.x` and `.z` member variables.
 * @param {*} point The point to check for. Must have `.x` and `.z` coordinate members.
 * @param {*} circle Provides the center of the circle. Must have `.x` and `.z` coordinate members.
 * @param {Number} circleRadius The radius of the circle.
 * @return `true` if the point collides with the circle, `false` otherwise.
 */
function pointInCircleCollision(point, circle, circleRadius) {
    return Math.sqrt(Math.pow(point.x - circle.x, 2) + Math.pow(point.z - circle.z, 2)) <= circleRadius;
}

/**
 * Distributes experience to the players who damaged a dead character, then
 * removes dead human players from the game and resets dead NPCs.
 *
 * Iterates over a filtered snapshot of the dead characters, so splicing the
 * live `game.characters` array inside the loop is safe.
 *
 * @param {*} game The game instance. Must expose `characters`,
 *   `addDelayedBroadcast`, and `addDelayedTransmitPlayer`.
 */
function resolveDeaths(game) {
    const deadCharacters = game.characters.filter(character => {
        if (character.health <= 0) {
            character.isAlive = false;
            return true;
        }
        return false;
    });

    deadCharacters.forEach(character => {
        distributeExperience(game, character);

        if (character.isHumanPlayer) {
            game.addDelayedBroadcast(createBinaryFrame(6, [{ type: 'Uint32', value: character.id }]), character.websocket);
            game.addDelayedTransmitPlayer(createBinaryFrame(8, []), character);
            game.characters.splice(game.characters.indexOf(character), 1);
        } else {
            character.reset();
        }
    });
}

// Splits a dead character's experience reward across the players that damaged
// it, proportional to the damage each dealt, and applies level-ups.
function distributeExperience(game, character) {
    const totalDamage = character.damageTable.reduce((accumulator, currentPair) => accumulator + currentPair.damage, 0);

    character.damageTable.forEach(damagePair => {
        const player = damagePair.player;
        const rewardPercentage = damagePair.damage / totalDamage;
        const reward = ((character.level / player.level) * ((character.isHumanPlayer) ? 1.5 : 1)) * rewardPercentage;

        player.experiencePoints += reward;

        if (player.experiencePoints >= player.maxExperiencePoints) {
            const leftOverXP = player.experiencePoints - player.maxExperiencePoints;
            player.level += 1;
            player.experiencePoints = leftOverXP;
            player.maxExperiencePoints = (player.level + 1) * Math.log(player.level + 1);
            game.addDelayedTransmitPlayer(createBinaryFrame(11, [
                { type: 'Float32', value: reward },
                { type: 'Uint8', value: player.level },
                { type: 'Float32', value: leftOverXP },
                { type: 'Float32', value: player.maxExperiencePoints }
            ]), player);
        } else {
            game.addDelayedTransmitPlayer(createBinaryFrame(11, [
                { type: 'Float32', value: reward },
                { type: 'Uint8', value: 0 },
                { type: 'Float32', value: 0 },
                { type: 'Float32', value: 0 }
            ]), player);
        }
    });
}

module.exports = { calculateDamage, pointInCircleCollision, resolveDeaths };
