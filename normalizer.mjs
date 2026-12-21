import { readdirSync, readFileSync, writeFileSync } from "node:fs";

const NEWLINE = 10;
const CARRIAGE_RETURN = 13;
const PLUS = 43;
const HASH = 35;
const DIGIT_ZERO = 48;
const DIGIT_NINE = 57;

// Calling code, whether it has the trunk prefix 0, and the national lengths allowed.
const COUNTRIES = [
  [1, 0, [10]],
  [20, 1, [8, 9, 10]],
  [27, 1, [9]],
  [30, 0, [10]],
  [31, 1, [9]],
  [32, 1, [8, 9]],
  [33, 1, [9]],
  [34, 0, [9]],
  [39, 0, [6, 7, 8, 9, 10, 11]],
  [40, 1, [9]],
  [41, 1, [9]],
  [44, 1, [9, 10]],
  [45, 0, [8]],
  [46, 1, [7, 8, 9]],
  [47, 0, [8]],
  [48, 0, [9]],
  [49, 1, [6, 7, 8, 9, 10, 11]],
  [51, 1, [8, 9]],
  [52, 0, [10]],
  [55, 1, [10, 11]],
  [56, 0, [9]],
  [60, 1, [8, 9, 10]],
  [61, 1, [9]],
  [64, 1, [8, 9, 10]],
  [65, 0, [8]],
  [66, 1, [8, 9]],
  [81, 1, [9, 10]],
  [82, 1, [8, 9, 10]],
  [84, 1, [9, 10]],
  [86, 1, [10, 11]],
  [90, 1, [10]],
  [91, 1, [10]],
  [92, 1, [9, 10]],
  [94, 1, [9]],
  [212, 1, [9]],
  [234, 1, [8, 10]],
  [254, 1, [9]],
  [351, 0, [9]],
  [353, 1, [7, 8, 9]],
  [380, 1, [9]],
  [420, 0, [9]],
  [852, 0, [8]],
  [886, 1, [8, 9]],
  [966, 1, [9]],
  [971, 1, [8, 9]],
  [972, 1, [8, 9]],
];

// Indexed by the first three digits of the digits, holding the calling code, its
// digit count, the allowed national lengths as a bit set, and the trunk flag.
const BY_LEADING_DIGITS = new Int32Array(1000);

for (const [callingCode, hasTrunk, lengths] of COUNTRIES) {
  let lengthMask = 0;
  for (const length of lengths) lengthMask |= 1 << length;
  const codeDigits = callingCode < 10 ? 1 : callingCode < 100 ? 2 : 3;
  const span = 10 ** (3 - codeDigits);
  const base = callingCode * span;
  const entry = callingCode | (codeDigits << 10) | (lengthMask << 12) | (hasTrunk << 24);
  for (let offset = 0; offset < span; offset++) BY_LEADING_DIGITS[base + offset] = entry;
}

const EXTENSION_WORDS = ["extension", "ext.", "ext"];

// 0 other, 1 digit, 2 noise, 3 letter or hash, 4 plus
const CHAR_CLASS = new Uint8Array(256);
for (let byte = 48; byte <= 57; byte++) CHAR_CLASS[byte] = 1;
for (const byte of [32, 9, 45, 46, 47, 40, 41]) CHAR_CLASS[byte] = 2;
for (let byte = 65; byte <= 90; byte++) CHAR_CLASS[byte] = 3;
for (let byte = 97; byte <= 122; byte++) CHAR_CLASS[byte] = 3;
CHAR_CLASS[HASH] = 3;
CHAR_CLASS[PLUS] = 4;

function matchesWord(source, at, end, word) {
  if (at + word.length > end) return false;
  for (let index = 0; index < word.length; index++) {
    if ((source[at + index] | 32) !== word.charCodeAt(index)) return false;
  }
  return true;
}

// A tail is an extension when it is a marker, blanks, one to six digits, blanks, end.
function isExtension(source, at, end) {
  const folded = source[at] | 32;
  let cursor;
  if (folded === HASH || folded === 120) cursor = at + 1;
  else if (folded !== 101) return false;
  else if (matchesWord(source, at, end, EXTENSION_WORDS[0])) cursor = at + 9;
  else if (matchesWord(source, at, end, EXTENSION_WORDS[1])) cursor = at + 4;
  else if (matchesWord(source, at, end, EXTENSION_WORDS[2])) cursor = at + 3;
  else return false;

  while (cursor < end && (source[cursor] === 32 || source[cursor] === 9)) cursor++;
  let digits = 0;
  while (cursor < end && source[cursor] >= DIGIT_ZERO && source[cursor] <= DIGIT_NINE) {
    cursor++;
    digits++;
  }
  if (digits < 1 || digits > 6) return false;
  while (cursor < end && (source[cursor] === 32 || source[cursor] === 9)) cursor++;
  return cursor === end;
}

function writeInvalid(out, position) {
  out[position++] = 73;
  out[position++] = 78;
  out[position++] = 86;
  out[position++] = 65;
  out[position++] = 76;
  out[position++] = 73;
  out[position++] = 68;
  out[position++] = NEWLINE;
  return position;
}

function writeAnswer(source, start, end, out, position, digits) {
  let digitCount = 0;
  let hasPlus = false;
  let at = start;

  for (; at < end; at++) {
    const byte = source[at];
    const kind = CHAR_CLASS[byte];
    if (kind === 1) {
      digits[digitCount++] = byte;
    } else if (kind === 2) {
      continue;
    } else if (kind === 3) {
      break;
    } else if (kind === 4 && !hasPlus && digitCount === 0) {
      hasPlus = true;
    } else {
      return writeInvalid(out, position);
    }
  }

  if (at < end && !isExtension(source, at, end)) return writeInvalid(out, position);
  if (digitCount === 0) return writeInvalid(out, position);

  let codeStart = 0;
  if (!hasPlus) {
    if (digitCount >= 2 && digits[0] === DIGIT_ZERO && digits[1] === DIGIT_ZERO) {
      codeStart = 2;
    } else if (digitCount >= 3 && digits[0] === DIGIT_ZERO && digits[1] === 49 && digits[2] === 49) {
      codeStart = 3;
    } else if (digits[0] === DIGIT_ZERO) {
      return writeInvalid(out, position);
    } else if (digitCount === 10 && digits[0] >= 50) {
      out[position++] = PLUS;
      out[position++] = 49;
      for (let index = 0; index < 10; index++) out[position++] = digits[index];
      out[position++] = NEWLINE;
      return position;
    }
  }

  if (digitCount - codeStart < 3) return writeInvalid(out, position);
  const leadingDigits =
    (digits[codeStart] - DIGIT_ZERO) * 100 +
    (digits[codeStart + 1] - DIGIT_ZERO) * 10 +
    (digits[codeStart + 2] - DIGIT_ZERO);
  const entry = BY_LEADING_DIGITS[leadingDigits];
  if (entry === 0) return writeInvalid(out, position);

  const callingCode = entry & 1023;
  const codeDigits = (entry >> 10) & 3;
  const lengthMask = (entry >> 12) & 4095;
  const hasTrunk = (entry >> 24) & 1;

  let nationalStart = codeStart + codeDigits;
  let nationalLength = digitCount - nationalStart;
  if (nationalLength < 1) return writeInvalid(out, position);
  if (hasTrunk && digits[nationalStart] === DIGIT_ZERO) {
    nationalStart++;
    nationalLength--;
  }
  if (nationalLength < 6 || nationalLength > 11 || !((lengthMask >> nationalLength) & 1)) {
    return writeInvalid(out, position);
  }
  if (digits[nationalStart] === DIGIT_ZERO && callingCode !== 39) return writeInvalid(out, position);
  if (callingCode === 1 && digits[nationalStart] < 50) return writeInvalid(out, position);

  out[position++] = PLUS;
  for (let index = codeStart, stop = codeStart + codeDigits; index < stop; index++) {
    out[position++] = digits[index];
  }
  for (let index = nationalStart, stop = nationalStart + nationalLength; index < stop; index++) {
    out[position++] = digits[index];
  }
  out[position++] = NEWLINE;
  return position;
}

const inputDir = process.env.MAKEFUN_INPUT_DIR || "/input";
const outputDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
const inputNames = readdirSync(inputDir);
// The test file is the one named for the test, not simply the first entry, so a
// stray file beside it cannot be read in its place.
const inputName = inputNames.find((name) => name.endsWith(".in")) || inputNames[0];
const source = readFileSync(inputDir + "/" + inputName);
const out = Buffer.allocUnsafe(source.length * 8 + 64);
const digits = new Uint8Array(128);

let position = 0;
let lineStart = 0;
// Every line but the last piece ends at a line feed, and lastBreak tells where
// the final one is, so the scan below needs no end of buffer test per byte.
const lastBreak = source.lastIndexOf(NEWLINE);
while (lineStart <= lastBreak) {
  let lineEnd = lineStart;
  while (source[lineEnd] !== NEWLINE) lineEnd++;
  let contentEnd = lineEnd;
  if (contentEnd > lineStart && source[contentEnd - 1] === CARRIAGE_RETURN) contentEnd--;
  position = writeAnswer(source, lineStart, contentEnd, out, position, digits);
  lineStart = lineEnd + 1;
}
// Whatever stands after the last line feed is one last line without its break.
if (lineStart < source.length) {
  let contentEnd = source.length;
  if (contentEnd > lineStart && source[contentEnd - 1] === CARRIAGE_RETURN) contentEnd--;
  position = writeAnswer(source, lineStart, contentEnd, out, position, digits);
}

writeFileSync(outputDir + "/" + inputName.replace(/\.in$/, ".out"), out.subarray(0, position));
