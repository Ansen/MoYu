export const MORSE_DICT = {
  // Letters
  'A': '.-', 'B': '-...', 'C': '-.-.', 'D': '-..', 'E': '.', 'F': '..-.',
  'G': '--.', 'H': '....', 'I': '..', 'J': '.---', 'K': '-.-', 'L': '.-..',
  'M': '--', 'N': '-.', 'O': '---', 'P': '.--.', 'Q': '--.-', 'R': '.-.',
  'S': '...', 'T': '-', 'U': '..-', 'V': '...-', 'W': '.--', 'X': '-..-',
  'Y': '-.--', 'Z': '--..',
  
  // Punctuation
  '.': '.-.-.-', ',': '--..--', '?': '..--..', "'": '.----.', '!': '-.-.--',
  '/': '-..-.', '(': '-.--.', ')': '-.--.-', '&': '.-...', ':': '---...',
  ';': '-.-.-.', '=': '-...-', '+': '.-.-.', '-': '-....-', '_': '..--.-',
  '"': '.-..-.', '$': '...-..-', '@': '.--.-.',
  
  // Prosighs (optional extensions for later)
  '<BT>': '-...-', '<SK>': '...-.-', '<AR>': '.-.-.', '<KN>': '-.--.'
};

export const NUMBER_MODES = {
  long: {
    '0': '-----', '1': '.----', '2': '..---', '3': '...--', '4': '....-',
    '5': '.....', '6': '-....', '7': '--...', '8': '---..', '9': '----.'
  },
  short5: {
    '1': '.-', '2': '..-', '3': '...--', '4': '....-', '5': '.....',
    '6': '-....', '7': '--...', '8': '-..', '9': '-.', '0': '-'
  },
  short10: {
    '1': '.-', '2': '..-', '3': '.--', '4': '...-', '5': '...',
    '6': '-...', '7': '--.', '8': '-..', '9': '-.', '0': '-'
  }
};

/**
 * 获取指定字符在当前模式下的摩斯电码
 * @param {string} char
 * @param {string} numberMode - 'long', 'short5', or 'short10'
 * @returns {string|null}
 */
export function getCharMorseCode(char, numberMode = 'long') {
  if (/[0-9]/.test(char)) {
    const modeDict = NUMBER_MODES[numberMode] || NUMBER_MODES.long;
    return modeDict[char] || null;
  }
  return MORSE_DICT[char] || null;
}


/**
 * O(1) 早退检测文本中是否包含至少一个可编码的摩斯字符（避免为判空执行全量分词）
 * @param {string} text
 * @param {string} numberMode - 'long', 'short5', or 'short10'
 * @returns {boolean}
 */
export function hasEncodableMorseToken(text, numberMode = 'long') {
  if (!text) return false;
  const modeDict = NUMBER_MODES[numberMode] || NUMBER_MODES.long;
  for (let i = 0; i < text.length; i++) {
    let char = text[i].toUpperCase();
    if (char === '\u2018' || char === '\u2019') char = "'";
    else if (char === '\u201C' || char === '\u201D') char = '"';
    if (modeDict[char] || MORSE_DICT[char]) {
      return true;
    }
  }
  return false;
}

/**
 * Convert a string to a sequence of Morse code tokens.
 * @param {string} text - The input text to convert.
 * @param {string} numberMode - 'long', 'short5', or 'short10'.
 * @returns {Array} Array of token objects: { char, code } (where code is string of dots and dashes, or null for spaces)
 */
export function textToMorseTokens(text, numberMode = 'long') {
  const tokens = [];
    
  for (let i = 0; i < text.length; i++) {
    let char = text[i].toUpperCase();
    if (char === '\u2018' || char === '\u2019') char = "'";
    if (char === '\u201C' || char === '\u201D') char = '"';
    
    // Spaces
    if (/\s/.test(char)) {
      // Collapse multiple spaces into one
      if (tokens.length > 0 && tokens[tokens.length - 1].code !== null) {
        tokens.push({ char: ' ', code: null, index: i });
      }
      continue;
    }
    
    let code = null;
    
    // Numbers
    if (/[0-9]/.test(char)) {
      const modeDict = NUMBER_MODES[numberMode] || NUMBER_MODES.long;
      code = modeDict[char];
    } 
    // Letters and Punctuation
    else if (MORSE_DICT[char]) {
      code = MORSE_DICT[char];
    }
    
    if (code !== null) {
      tokens.push({ char, code, index: i });
    }
  }
  
  return tokens;
}

/** Keep one word boundary, without a leading orphan gap (e.g. seek/suffix). */
export function normalizeMorseTokenGaps(tokens) {
  return tokens.filter((token, index) => token.code !== null
    || (index > 0 && tokens[index - 1].code !== null));
}
