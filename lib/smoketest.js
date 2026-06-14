// Lightweight smoke test for the server refactor.
//
// 1. Requires every lib module (catches load/syntax errors across the split).
// 2. Unit-checks the two systems whose old "splice-while-iterating" drains
//    were buggy: ProjectileSystem (expiry + first-hit consumption) and
//    BroadcastQueue (full drain). Also checks death/reward settlement.
// 3. Boots the real server.js in-process and runs its physics/logic/network
//    loops, proving the main-loop wiring has no syntax/require/runtime errors.
//    The native `uws` socket binary is stubbed because it has no prebuilt
//    binary for this Node version (the server's only platform-specific dep);
//    everything else -- the HTTP listener, Game, and the loops -- is real.
//
// Run with: npm test   (exits non-zero on any failure)

const assert = require('assert');
const path = require('path');

const ProjectileSystem = require('./projectiles.js');
const BroadcastQueue = require('./broadcastQueue.js');
const resolveDeaths = require('./combat.js').resolveDeaths;

// Requiring these proves they load cleanly (no syntax/require errors).
require('./config.js');
require('./classes.js');
require('./characters.js');
require('./identifiers.js');
require('./names.js');

let failures = 0;
function check(name, fn) {
    try {
        fn();
        console.log('  PASS  ' + name);
    } catch (error) {
        failures += 1;
        console.log('  FAIL  ' + name + ' -> ' + error.message);
    }
}

console.log('ProjectileSystem');

check('removeExpired drops every expired projectile, including adjacent ones', () => {
    const system = new ProjectileSystem();
    const fresh = { creationTime: 9000, x: 0, z: 0, angle: 0, speed: 0 };
    system.add({ creationTime: 0, x: 0, z: 0, angle: 0, speed: 0 }); // expired
    system.add({ creationTime: 0, x: 0, z: 0, angle: 0, speed: 0 }); // expired (adjacent)
    system.add(fresh);
    system.removeExpired(3000, 10000);
    assert.strictEqual(system.projectiles.length, 1);
    assert.strictEqual(system.projectiles[0], fresh);
});

check('resolveCollisions damages only the first target hit, then consumes the projectile', () => {
    const system = new ProjectileSystem();
    system.add({ x: 5, z: 5, collisionBoxSize: 2, owner: 999, baseDamage: 1 });

    const makeChar = id => ({
        id: id,
        x: 5, z: 5,
        collisionBoxSize: 2,
        isAlive: true,
        stats: { defense: 10 },
        hits: 0,
        takeDamage: function () { this.hits += 1; }
    });
    const attacker = { id: 999, x: 100, z: 100, collisionBoxSize: 2, isAlive: true, stats: { attack: 10, crit: 0 } };
    const first = makeChar(1);
    const second = makeChar(2);

    system.resolveCollisions([attacker, first, second]);

    assert.strictEqual(first.hits, 1, 'first target should be damaged exactly once');
    assert.strictEqual(second.hits, 0, 'projectile must stop at the first target');
    assert.strictEqual(system.projectiles.length, 0, 'projectile should be consumed on hit');
});

check('resolveCollisions keeps projectiles that hit nothing', () => {
    const system = new ProjectileSystem();
    const flying = { x: 5, z: 5, collisionBoxSize: 1, owner: 1, baseDamage: 1 };
    system.add(flying);
    const far = { id: 2, x: 100, z: 100, collisionBoxSize: 1, isAlive: true, stats: { defense: 10 }, takeDamage() {} };
    system.resolveCollisions([far]);
    assert.strictEqual(system.projectiles.length, 1);
    assert.strictEqual(system.projectiles[0], flying);
});

console.log('BroadcastQueue');

check('flush delivers every queued message and clears the buffers', () => {
    const queue = new BroadcastQueue();
    queue.addBroadcast('b0');
    queue.addBroadcast('b1');
    queue.addBroadcast('b2');
    queue.addBroadcast('b3');
    queue.addTransmit('t0', { websocket: 'wsA' });
    queue.addTransmit('t1', { websocket: 'wsB' });
    queue.addTransmit('t2', { websocket: 'wsC' });

    const broadcasted = [];
    const transmitted = [];
    queue.flush(
        data => broadcasted.push(data),
        (data, websocket) => transmitted.push(data + '@' + websocket)
    );

    assert.deepStrictEqual(broadcasted, ['b0', 'b1', 'b2', 'b3']);
    assert.deepStrictEqual(transmitted, ['t0@wsA', 't1@wsB', 't2@wsC']);

    // buffers must be empty after a flush
    let again = 0;
    queue.flush(() => { again += 1; }, () => { again += 1; });
    assert.strictEqual(again, 0);
});

console.log('death/reward settlement');

check('dead NPC is reset (not removed) and its damagers gain experience', () => {
    const transmits = [];
    const game = {
        characters: [],
        addDelayedBroadcast: () => {},
        addDelayedTransmitPlayer: (data, player) => transmits.push(player)
    };
    const damager = { isHumanPlayer: true, level: 1, experiencePoints: 0, maxExperiencePoints: 100 };
    const npc = {
        health: 0, isHumanPlayer: false, level: 2,
        damageTable: [{ player: damager, damage: 5 }],
        didReset: false,
        reset: function () { this.didReset = true; }
    };
    game.characters.push(npc);

    resolveDeaths(game);

    assert.strictEqual(npc.isAlive, false);
    assert.strictEqual(npc.didReset, true, 'NPC should be reset');
    assert.strictEqual(game.characters.length, 1, 'NPC should remain in the game');
    assert.ok(damager.experiencePoints > 0, 'damager should gain experience');
    assert.strictEqual(transmits.length, 1, 'one reward frame queued');
});

check('dead human player is removed from the game', () => {
    const broadcasts = [];
    const transmits = [];
    const game = {
        characters: [],
        addDelayedBroadcast: data => broadcasts.push(data),
        addDelayedTransmitPlayer: data => transmits.push(data)
    };
    const human = {
        health: 0, isHumanPlayer: true, level: 1,
        experiencePoints: 0, maxExperiencePoints: 100,
        damageTable: [], websocket: 'wsH'
    };
    game.characters.push(human);

    resolveDeaths(game);

    assert.strictEqual(human.isAlive, false);
    assert.strictEqual(game.characters.length, 0, 'human player should be removed');
    assert.strictEqual(broadcasts.length, 1, 'one death broadcast queued');
    assert.strictEqual(transmits.length, 1, 'one death frame queued to the player');
});

// Boots server.js in this process with the native socket layer stubbed, then
// lets the game loops tick a few times. Resolves once the server reports its
// HTTP listener is up; rejects if a loop throws or startup never happens.
function bootCheck() {
    return new Promise((resolve, reject) => {
        const projectRoot = path.join(__dirname, '..');

        // Replace the native `uws` addon with a minimal transport stub so the
        // server can boot without the platform-specific binary.
        const uwsPath = require.resolve('uws', { paths: [projectRoot] });
        class StubServer {
            constructor() { this.clients = new Set(); }
            on() { return this; }
        }
        function StubWebSocket() {}
        StubWebSocket.Server = StubServer;
        StubWebSocket.OPEN = 1;
        require.cache[uwsPath] = {
            id: uwsPath, filename: uwsPath, loaded: true,
            exports: StubWebSocket, children: [], paths: []
        };

        let started = false;
        const originalLog = console.log;
        console.log = function () {
            if (Array.prototype.join.call(arguments, ' ').indexOf('HTTP server started on port') !== -1) {
                started = true;
            }
        };

        const onUncaught = error => {
            cleanup();
            reject(new Error('a game loop threw: ' + error.message));
        };

        function cleanup() {
            console.log = originalLog;
            process.removeListener('uncaughtException', onUncaught);
        }

        process.once('uncaughtException', onUncaught);

        try {
            require(path.join(projectRoot, 'server.js'));
        } catch (error) {
            cleanup();
            return reject(error);
        }

        // physics/logic/network intervals run at ~15 Hz; wait long enough for
        // each to fire several times against the default NPCs.
        setTimeout(() => {
            cleanup();
            if (started) {
                resolve('HTTP server started on port ' + (process.env.PORT || 3000) + '.');
            } else {
                reject(new Error('startup log not observed (is port 3000 already in use?)'));
            }
        }, 500);
    });
}

console.log('server boot');
bootCheck()
    .then(output => {
        console.log('  PASS  server starts and listens');
        console.log('        ' + output.split('\n').join('\n        '));
        report();
    })
    .catch(error => {
        failures += 1;
        console.log('  FAIL  server boot -> ' + error.message);
        report();
    });

function report() {
    console.log('');
    if (failures === 0) {
        console.log('All smoke tests passed.');
        process.exit(0);
    } else {
        console.log(failures + ' smoke test(s) failed.');
        process.exit(1);
    }
}
