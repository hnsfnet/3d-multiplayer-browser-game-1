// Buffers messages produced mid-tick so they can all be flushed together at
// the next network pulse.
//
// Flushing swaps each buffer for a fresh empty array before iterating, so a
// handler that enqueues new messages (or any re-entrancy) cannot drop or
// double-send entries -- the bug that the old "splice while forEach-ing"
// drain was prone to.
class BroadcastQueue {
    constructor() {
        this.broadcasts = [];
        this.transmits = [];
    }

    // Queue a frame to be broadcast to everyone (optionally excluding one client).
    addBroadcast(data, exception = null) {
        this.broadcasts.push({ data: data, exception: exception });
    }

    // Queue a frame to be sent to a single player at flush time.
    addTransmit(data, player) {
        this.transmits.push({ data: data, player: player });
    }

    /**
     * Drains both buffers.
     * @param {(data: *, exception: *) => void} broadcast Sends to all clients.
     * @param {(data: *, websocket: *) => void} transmit Sends to one socket.
     */
    flush(broadcast, transmit) {
        const broadcasts = this.broadcasts;
        this.broadcasts = [];
        for (let i = 0; i < broadcasts.length; i++) {
            broadcast(broadcasts[i].data, broadcasts[i].exception);
        }

        const transmits = this.transmits;
        this.transmits = [];
        for (let i = 0; i < transmits.length; i++) {
            transmit(transmits[i].data, transmits[i].player.websocket);
        }
    }
}

module.exports = BroadcastQueue;
