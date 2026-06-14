// Random player name generation and string-to-buffer helper.

const fs = require('fs');
const path = require('path');

const firstNames = fs.readFileSync(path.join(__dirname, '..', 'usernames', 'first.txt')).toString().split('\n');
const secondNames = fs.readFileSync(path.join(__dirname, '..', 'usernames', 'second.txt')).toString().split('\n');

function stringToArrayBuffer(string) {
    const arraybuffer = new Uint8Array(string.length);
    for (let i = 0; i < string.length; i++) {
        arraybuffer[i] = string.charCodeAt(i);
    }
    return arraybuffer;
}

/**
 * Builds a random display name and its binary (Uint8Array) representation.
 * @return {{ name: string, binaryName: Uint8Array }}
 */
function generatePlayerName() {
    let firstName = firstNames[parseInt(Math.random() * firstNames.length)];
    firstName = firstName.charAt(0).toUpperCase() + firstName.slice(1);
    let secondName = secondNames[parseInt(Math.random() * secondNames.length)];
    secondName = secondName.charAt(0).toUpperCase() + secondName.slice(1);
    const name = firstName + secondName + Math.floor(Math.random() * 9999 + 1).toString();

    return { name: name, binaryName: stringToArrayBuffer(name) };
}

module.exports = { generatePlayerName, stringToArrayBuffer };
