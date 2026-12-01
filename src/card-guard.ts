/**
 * The API's card-number guard, run before a request leaves this process, so card data never
 * reaches the wire at all. A port of the service's own check (api-conventions, "Card-number
 * guard"); the service still runs its own and stays the authority.
 *
 * A refusal never repeats the value: card data must not end up in an error or a log.
 */
import { InvalidRequestError } from './errors.js';

/** True when a digit string has a card brand's prefix at that brand's length and passes Luhn. */
export function cardShaped(digits: string): boolean {
  const n = digits.length;
  if (n < 13 || n > 19 || !/^[0-9]+$/.test(digits)) return false;
  const p2 = Number(digits.slice(0, 2));
  const p3 = Number(digits.slice(0, 3));
  const p4 = Number(digits.slice(0, 4));
  let brand: boolean;
  if (digits[0] === '4') brand = n === 13 || n === 16 || n === 19; // Visa
  else if ((p2 >= 51 && p2 <= 55) || (p4 >= 2221 && p4 <= 2720)) brand = n === 16; // Mastercard
  else if (p2 === 34 || p2 === 37) brand = n === 15; // American Express
  else if (p4 >= 3528 && p4 <= 3589) brand = n >= 16 && n <= 19; // JCB
  else if ((p3 >= 300 && p3 <= 305) || p2 === 36 || p2 === 38 || p2 === 39) brand = n >= 14 && n <= 19; // Diners Club
  else if (p4 === 6011 || (p3 >= 644 && p3 <= 649) || p2 === 62 || p2 === 65) brand = n >= 16 && n <= 19; // Discover, UnionPay
  else brand = false;
  return brand && luhnOk(digits);
}

function luhnOk(digits: string): boolean {
  let total = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = digits.charCodeAt(digits.length - 1 - i) - 48;
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    total += d;
  }
  return total % 10 === 0;
}

// Separators a card number is written with: space, the two no-break spaces, dash, dot, slash
// and underscore.
const DIGIT_GROUP_RUN = /[0-9   \-./_]+/g;
const DIGIT_GROUP = /[0-9]+/g;
// 16 digits, 19 digits, American Express, 14-digit Diners Club, and the old 13-digit Visa.
const CARD_GROUPINGS = new Set(['4,4,4,4', '4,4,4,4,3', '4,6,5', '4,6,4', '4,4,5']);

/**
 * True when the text holds something shaped like a card number: one unbroken run of digits,
 * or digit groups split the way a card number is written, that is card shaped.
 */
export function looksLikeCardNumber(text: string): boolean {
  for (const run of text.matchAll(DIGIT_GROUP_RUN)) {
    const groups = run[0].match(DIGIT_GROUP) ?? [];
    const sizes = groups.map((g) => g.length);
    for (let start = 0; start < groups.length; start++) {
      if (cardShaped(groups[start]!)) return true;
      for (const width of [3, 4, 5]) {
        if (start + width > groups.length) continue;
        if (CARD_GROUPINGS.has(sizes.slice(start, start + width).join(',')) &&
            cardShaped(groups.slice(start, start + width).join(''))) return true;
      }
    }
  }
  return false;
}

const LETTER = /\p{L}/u;
const DECIMAL_DIGIT = /\p{Nd}/u;

/** The value of a Unicode decimal digit. Decimal digits come in runs of ten from a zero. */
function digitValue(ch: string): number {
  let cp = ch.codePointAt(0)!;
  let zero = cp;
  while (zero > 0 && DECIMAL_DIGIT.test(String.fromCodePoint(zero - 1))) zero--;
  return (cp - zero) % 10;
}

/**
 * The keyed `nonce` rule: a genuine nonce must never be refused, so a value holding a letter
 * passes. A value with no letter is refused when its digits, read as one number whatever the
 * separators or digit forms, start with a card number.
 */
export function nonceLooksLikeCardNumber(value: string): boolean {
  const folded = value.normalize('NFKC');
  if (LETTER.test(folded)) return false;
  let digits = '';
  for (const ch of folded) {
    if (DECIMAL_DIGIT.test(ch)) digits += String(digitValue(ch));
  }
  if (digits.length < 13 || digits.length > 29) return false;
  for (let length = 13; length <= Math.min(digits.length, 19); length++) {
    if (cardShaped(digits.slice(0, length))) return true;
  }
  return false;
}

const CARD_DATA_MESSAGE =
  'looks like a card number; card data must never be sent to this API. Use opaque identifiers, ' +
  'and take card entry through the hosted card form or a terminal.';

function refuse(param: string): never {
  throw new InvalidRequestError({
    message: `${param} ${CARD_DATA_MESSAGE}`,
    type: 'invalid_request',
    code: 'parameter_invalid',
    param,
  });
}

/** @internal Refuse a free-text field that looks like a card number. */
export function guardText(param: string, value: unknown): void {
  if (typeof value === 'string' && looksLikeCardNumber(value)) refuse(param);
}

/** @internal Refuse metadata whose keys or values look like card numbers. */
export function guardMetadata(param: string, value: unknown): void {
  if (value === null || typeof value !== 'object') return;
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    // The key itself is never echoed: it may be the card number.
    if (looksLikeCardNumber(k)) refuse(param);
    if (typeof v === 'string' && looksLikeCardNumber(v)) refuse(param);
  }
}

/** @internal Refuse a nonce that is a card number. */
export function guardNonce(param: string, value: unknown): void {
  if (typeof value === 'string' && nonceLooksLikeCardNumber(value)) refuse(param);
}
