// Fastest Log Secret Redactor: mask API keys, emails and card numbers in a
// log, in the brief's exact order, leaving every other byte untouched.
//
// Strategy (measured on the 1.8 MB practice log, in-process medians):
// - Work on the raw bytes as a latin1 string. Every character the three
//   patterns name is ASCII, bytes >= 0x80 become U+0080..U+00FF (never a
//   word character, never in any pattern class), so latin1 gives the same
//   matches as decoding UTF-8 while avoiding decode/encode cost and keeping
//   the string one-byte for the regex engine. Writing back as latin1
//   restores the original bytes exactly.
// - Keys and cards use the brief's regexes (card groups unrolled); V8's
//   regex engine beats a hand-written scanner for both (~2 ms and ~4 ms).
// - Emails are the expensive pass as a regex (~70 ms: the local-part class
//   backtracks over every word-like run). Instead scan with indexOf('@'):
//   for each '@', the local part is the maximal run of local-part
//   characters ending at the '@' (bounded by the previous match), and the
//   domain match is the rightmost dot in the maximal domain run that has
//   at least one domain character before it and at least two letters
//   after it, ending after that letter run. That is exactly what the
//   greedy regex /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
//   matches, leftmost first: a failed '@' cannot be inside a later match's
//   local part ('@' is not a local-part character), so advancing past it
//   is safe. This pass takes ~2 ms.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const LOCAL = new Uint8Array(256);
const DOMAIN = new Uint8Array(256);
const ALPHA = new Uint8Array(256);
for (let c = 0; c < 256; c++) {
  const alpha = (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
  const digit = c >= 48 && c <= 57;
  if (alpha || digit || c === 46 || c === 95 || c === 37 || c === 43 || c === 45) LOCAL[c] = 1;
  if (alpha || digit || c === 46 || c === 45) DOMAIN[c] = 1;
  if (alpha) ALPHA[c] = 1;
}

// Replace every email match in s with [EMAIL], simulating
// s.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[EMAIL]').
function redactEmails(s) {
  const n = s.length;
  let out = null;
  let last = 0;
  let pos = 0;
  for (;;) {
    const at = s.indexOf('@', pos);
    if (at < 0) break;
    let start = at;
    while (start > last && LOCAL[s.charCodeAt(start - 1)]) start--;
    if (start === at) {
      pos = at + 1;
      continue;
    }
    let domEnd = at + 1;
    while (domEnd < n && DOMAIN[s.charCodeAt(domEnd)]) domEnd++;
    let end = -1;
    for (let dot = domEnd - 1; dot > at + 1; dot--) {
      if (s.charCodeAt(dot) !== 46) continue;
      let e = dot + 1;
      while (e < domEnd && ALPHA[s.charCodeAt(e)]) e++;
      if (e - dot > 2) {
        end = e;
        break;
      }
    }
    if (end < 0) {
      pos = at + 1;
      continue;
    }
    if (out === null) out = [];
    out.push(s.slice(last, start), '[EMAIL]');
    last = end;
    pos = end;
  }
  if (out === null) return s;
  out.push(s.slice(last));
  return out.join('');
}

const inputDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const name = readdirSync(inputDir)[0];
const text = readFileSync(inputDir + '/' + name, 'latin1');
const redacted = redactEmails(
  text.replace(/(sk|pk|mfk)_[A-Za-z0-9_-]{12,}/g, '[KEY]')
).replace(/\b\d{4}[- ]?\d{4}[- ]?\d{4}[- ]?\d{4}\b/g, '[CARD]');
writeFileSync(outputDir + '/' + name.replace(/\.in$/, '.out'), redacted, 'latin1');
