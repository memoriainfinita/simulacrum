// Decodes a pairing code (version 1) from a file and prints its ICE candidate and connection lines.
import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
const text = readFileSync(process.argv[2], 'utf8').trim();
const sdp = inflateRawSync(Buffer.from(text.slice(2), 'base64url')).toString('utf8');
console.log(`type=${text[1]}`);
for (const l of sdp.split(/\r?\n/)) if (/^(a=candidate|c=|a=ice-|a=setup|a=fingerprint|m=)/.test(l)) console.log(l.slice(0, 140));
