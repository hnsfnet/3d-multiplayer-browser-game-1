// Owns the lifecycle of in-flight projectiles: spawning, movement, expiry,
// and collision resolution against characters.
//
// Expiry and collision both rebuild the projectile list instead of splicing
// while iterating, which avoids the skipped-element / phantom-removal bugs of
// the old in-place forEach + splice approach.

const util = require('../client/shared/util.js');
const AABBCollision = util.AABBCollision;
const combat = require('./combat.js');
const calculateDamage = combat.calculateDamage;

const DEFAULT_LIFESPAN = 3000;

class ProjectileSystem {
    constructor() {
        this.projectiles = [];
    }

    add(projectile) {
        this.projectiles.push(projectile);
    }

    // Advance every projectile along its heading by one physics step.
    move() {
        for (let i = 0; i < this.projectiles.length; i++) {
            const projectile = this.projectiles[i];
            projectile.x += Math.sin(projectile.angle) * projectile.speed;
            projectile.z += Math.cos(projectile.angle) * projectile.speed;
        }
    }

    // Drop projectiles that have outlived their lifespan.
    removeExpired(lifespan = DEFAULT_LIFESPAN, now = Date.now()) {
        this.projectiles = this.projectiles.filter(projectile => now - projectile.creationTime <= lifespan);
    }

    /**
     * Applies damage for each projectile that strikes a character and consumes
     * the projectile on its first hit.
     * @param {Array} characters Live character list to test against.
     */
    resolveCollisions(characters) {
        const survivors = [];

        for (let i = 0; i < this.projectiles.length; i++) {
            const projectile = this.projectiles[i];
            let consumed = false;

            for (let j = 0; j < characters.length; j++) {
                const character = characters[j];
                if (projectile.owner !== character.id && character.isAlive && AABBCollision(projectile, character)) {
                    const attacker = characters.find(potentialAttacker => potentialAttacker.id === projectile.owner);
                    if (attacker) {
                        character.takeDamage(calculateDamage(attacker.stats.attack, character.stats.defense, projectile.baseDamage, attacker.stats.crit), attacker);
                    }
                    consumed = true;
                    break; // a projectile is spent on the first character it hits
                }
            }

            if (!consumed) {
                survivors.push(projectile);
            }
        }

        this.projectiles = survivors;
    }
}

module.exports = ProjectileSystem;
