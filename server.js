const express = require('express');
const app = express();
const httpServer = require('http').Server(app);
const WebSocket = require('uws');

const minify = require('@node-minify/core');
const gcc = require('@node-minify/google-closure-compiler');
const htmlMinifier = require('@node-minify/html-minifier');
const cleanCSS = require('@node-minify/clean-css');

const util = require('./client/shared/util.js');
const createBinaryFrame = util.createBinaryFrame;

const env = require('./env.json')[process.env.NODE_ENV || 'development'];

const config = require('./lib/config.js').config;
const CONSTANTS = require('./lib/config.js').CONSTANTS;
const CLASSES = require('./lib/classes.js').CLASSES;
const resolveDeaths = require('./lib/combat.js').resolveDeaths;
const ProjectileSystem = require('./lib/projectiles.js');
const BroadcastQueue = require('./lib/broadcastQueue.js');
const characters = require('./lib/characters.js');
const NPC = characters.NPC;
const Player = characters.Player;

if (env.production) {
    console.log('Server started in production mode.');

    // the minification directory's name and location is "./minified"
    console.log('Minifying the primary minification target...');
    minify({
        compressor: gcc,
        input: './client/game.js',
        output: './minified/game.js', // it overwrites the file
        sync: true,
        callback: function (err, min) {
            console.log('Primary minification complete.');
        }
    });

    minify({
        compressor: htmlMinifier,
        sync: true,
        input: './client/index.html',
        output: './minified/index.html'
    });

    minify({
        compressor: cleanCSS,
        sync: true,
        input: './client/styles/style.css',
        output: './minified/style.css'
    });

    app.get('/', function (req, res) {
        res.sendFile('index.html', { root: __dirname + '/minified' });
    }).get('/game.js', function (req, res) {
        res.sendFile('game.js', { root: __dirname + '/minified' });
    }).get('/styles/style.css', function (req, res) {
        res.sendFile('style.css', { root: __dirname + '/minified' });
    }).get('/babylon.custom.js', function (req, res) {
        res.sendFile('babylon.custom.min.js', { root: __dirname + '/client' });
    });
}

app.use(express.static(__dirname + '/client'));

const PORT = process.env.PORT || config.PORT;
httpServer.listen(PORT, function () {
    console.log(`HTTP server started on port ${PORT}.`);
});

function transmit(data, websocket) {
    if (websocket.readyState === WebSocket.OPEN)
        websocket.send(data);
}

class Game {
    constructor() {
        this.characters = [];
        this.mapSize = config.mapSize; // width and height
        this.broadcastQueue = new BroadcastQueue();
        this.projectileSystem = new ProjectileSystem();
        // used IDs
        this.usedCharacterIDs = [];

        // begin websocket server definition

        this.ws_server = new WebSocket.Server({ server: httpServer });

        this.ws_server.on('connection', websocket => {
            websocket.isAlive = true; // create this property for the sake of implementing ping-pong heartbeats

            websocket.on('message', message => {
                if (typeof message === 'string') {
                    const data = JSON.parse(message);

                    if (data.type === 'join') {
                        websocket.player = this.createHumanPlayer(data.class);
                        websocket.player.websocket = websocket; // for removing a player when their Player object is known

                        // send welcome message. the player's id
                        transmit(createBinaryFrame(3, [
                            { type: 'Uint32', value: websocket.player.id },
                            { type: 'Float32', value: websocket.player.maxExperiencePoints }
                        ]), websocket);

                        // notify the rest of the room of the new player
                        const message = [
                            { type: 'Uint32', value: websocket.player.id },
                            { type: 'Float32', value: websocket.player.x },
                            { type: 'Float32', value: websocket.player.z },
                            { type: 'Float32', value: websocket.player.angle },
                            { type: 'Int8', value: 1 }, // player type and not an NPC type
                            { type: 'Uint32', value: websocket.player.stats.maxHealth },
                            { type: 'Uint8', value: websocket.player.class.number },
                            { type: 'Uint8', value: websocket.player.binaryName.length }
                        ];
                        for (let i = 0; i < websocket.player.binaryName.length; i++) {
                            message.push({ type: 'Uint8', value: websocket.player.binaryName[i] });
                        }
                        this.broadcast(createBinaryFrame(4, message), websocket);
                    }

                    // a player has requested map data such as players
                    if (data.type === 'request_map_data') {
                        // send list of players and NPCs
                        this.characters.forEach(character => {
                            const message = [
                                { type: 'Uint32', value: character.id },
                                { type: 'Float32', value: character.x },
                                { type: 'Float32', value: character.z },
                                { type: 'Float32', value: character.angle },
                                { type: 'Int8', value: character.isHumanPlayer ? 1 : 0 }, // 1 if is a player and 0 if an NPC
                                { type: 'Uint32', value: character.stats.maxHealth },
                                { type: 'Uint8', value: character.isHumanPlayer ? character.class.number : 0 }
                            ];
                            if (character.isHumanPlayer) {
                                message.push({ type: 'Uint8', value: character.binaryName.length });
                                for (let i = 0; i < character.binaryName.length; i++) {
                                    message.push({ type: 'Uint8', value: character.binaryName[i] });
                                }
                            }
                            transmit(createBinaryFrame(4, message), websocket);
                        });
                    }
                }

                if (message instanceof ArrayBuffer) {
                    const client_dataview = new DataView(message);

                    // player wants to shoot a projectile
                    if (client_dataview.getUint8(0) === 2) {
                        websocket.player.attack(client_dataview.getUint8(1));
                    }

                    // player wants to move
                    if (client_dataview.getUint8(0) === 3) {
                        const player = websocket.player;
                        player.move(client_dataview.getUint8(1));
                    }
                }
            });

            websocket.on('close', () => {
                if (this.characters.find(character => character === websocket.player)) {
                    this.characters.splice(this.characters.indexOf(websocket.player), 1);
                    this.broadcast(createBinaryFrame(6, [{ type: 'Uint32', value: websocket.player.id }]), websocket);
                }
            });

            websocket.on('pong', () => websocket.isAlive = true);
        });

        // end of websocket server definition

        // ping-pong heartbeat
        setInterval(() => {
            this.ws_server.clients.forEach(websocket => {
                if (websocket.isAlive === false) {
                    return websocket.terminate();
                }

                websocket.isAlive = false;
                if (websocket.readyState === WebSocket.OPEN) {
                    websocket.ping();
                }
            });
        }, config.pingTime);

        // intervals

        setInterval(() => {
            this.physicsLoop();
        }, config.physicsTickRate);

        setInterval(() => {
            this.gameLogicLoop();
        }, config.physicsTickRate);

        setInterval(() => {
            this.sendNetworkUpdates();
        }, config.networkUpdatePulseRate);

        // end intervals

        // create NPCs
        for (let i = 0; i < 3; i++) {
            this.createNPC();
        }
    }

    createHumanPlayer(classSelection) {
        switch (classSelection) {
            case CONSTANTS.CLASS_NUMBERS.MAGE:
                return new Player(this, CLASSES.MAGE);
            case CONSTANTS.CLASS_NUMBERS.WARRIOR:
                return new Player(this, CLASSES.WARRIOR);
            case CONSTANTS.CLASS_NUMBERS.ARCHER:
                return new Player(this, CLASSES.ARCHER);
            default:
                return new Player(this, CLASSES.MAGE);
        }
    }

    createNPC() {
        return new NPC(this);
    }

    physicsLoop() {
        // projectile movement
        this.projectileSystem.move();

        // player and NPC movement
        this.characters.filter(character => {
            return character.isMoving;
        })
            .filter(character => { // collision detection with the map boundary
                if (character.angle === CONSTANTS.DIRECTIONS.UP) {
                    if (character.z + (character.collisionBoxSize / 2) + character.speed > this.mapSize) {
                        character.isMoving = false;
                        return false;
                    }
                } else if (character.angle === CONSTANTS.DIRECTIONS.LEFT) {
                    if (character.x - (character.collisionBoxSize / 2) - character.speed < 0) {
                        character.isMoving = false;
                        return false;
                    }
                } else if (character.angle === CONSTANTS.DIRECTIONS.DOWN) {
                    if (character.z - (character.collisionBoxSize / 2) - character.speed < 0) {
                        character.isMoving = false;
                        return false;
                    }
                } else if (character.angle === CONSTANTS.DIRECTIONS.RIGHT) {
                    if (character.x + (character.collisionBoxSize / 2) + character.speed > this.mapSize) {
                        character.isMoving = false;
                        return false;
                    }
                }

                return true;
            })
            .forEach(character => {
                character.x += Math.sin(character.angle) * character.speed;
                character.z += Math.cos(character.angle) * character.speed;
                character.isMoving = false;
            });
    }

    gameLogicLoop() {
        this.projectileSystem.removeExpired();
        this.projectileSystem.resolveCollisions(this.characters);
        resolveDeaths(this);
        this.runNPCs();
    }

    runNPCs() {
        this.characters.filter(character => {
            return (!character.isHumanPlayer && character.isAlive);
        })
            .forEach(npc => {
                npc.run();
            });
    }

    sendNetworkUpdates() {
        // send player and NPC orientations
        const orientations = [];
        orientations.push({ type: 'Uint16', value: this.characters.length });
        this.characters.forEach(character => {
            orientations.push({ type: 'Uint32', value: character.id });
            orientations.push({ type: 'Float32', value: character.x });
            orientations.push({ type: 'Float32', value: character.z });
            orientations.push({ type: 'Float32', value: character.angle });
        });
        this.broadcast(createBinaryFrame(1, orientations));

        // send character healths
        const healths = [];
        healths.push({ type: 'Uint16', value: this.characters.length });
        this.characters.forEach(character => {
            healths.push({ type: 'Uint32', value: character.id });
            healths.push({ type: 'Int32', value: character.health });
        });
        this.broadcast(createBinaryFrame(9, healths));

        // flush messages queued during this tick (death notices, hits, etc.)
        this.broadcastQueue.flush(
            (data, exception) => this.broadcast(data, exception),
            (data, websocket) => transmit(data, websocket)
        );
    }

    addDelayedBroadcast(data, exception = null) {
        this.broadcastQueue.addBroadcast(data, exception);
    }

    addDelayedTransmitPlayer(data, player) {
        this.broadcastQueue.addTransmit(data, player);
    }

    broadcast(data, exception = null) {
        this.ws_server.clients.forEach(client => {
            if (client !== exception && client.readyState === WebSocket.OPEN)
                client.send(data);
        });
    }
}

const game = new Game();
