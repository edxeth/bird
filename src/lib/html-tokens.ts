/**
 * A small HTML tokenizer: just enough of the HTML Living Standard's tokenization rules to tell which start tags of a
 * page are elements, so that text which only looks like a tag (in a quoted attribute value, a comment, or a script,
 * style, textarea or title) is not taken for one. Scripting is treated as disabled, as for a client that does not run
 * the page's scripts: <noscript> content is parsed as HTML.
 */

export type HtmlStartTag = {
  /** Tag name in ASCII lowercase. */
  readonly name: string;
  /**
   * Attribute values as written, with character references not yet decoded (see decodeAttributeValue). Names are in
   * ASCII lowercase; for a repeated name the first value counts, as in browsers.
   */
  readonly attributes: ReadonlyMap<string, string>;
  /** Inside a <template>: the element is inert and takes no effect on the page. */
  readonly inTemplate: boolean;
};

// Elements whose content is text up to their end tag (raw text and escapable raw text elements). <script> follows its
// own rules (scriptDataEnd), and <plaintext> runs to the end of the page.
const RAW_TEXT_ELEMENTS = new Set(['style', 'xmp', 'iframe', 'noembed', 'noframes', 'textarea', 'title']);
const HTML_WHITESPACE = new Set(['\t', '\n', '\f', '\r', ' ']);
const ASCII_LETTER_REGEX = /[A-Za-z]/;
const ASCII_UPPER_REGEX = /[A-Z]/g;

function asciiLowercase(value: string): string {
  return value.replace(ASCII_UPPER_REGEX, (char) => char.toLowerCase());
}

function isWhitespace(char: string | undefined): boolean {
  return char !== undefined && HTML_WHITESPACE.has(char);
}

function isAsciiLetter(char: string | undefined): boolean {
  return char !== undefined && ASCII_LETTER_REGEX.test(char);
}

/** Whether html holds the tag opening `prefix` (such as `</script`) at index, ended by whitespace, / or >. */
function opensTag(html: string, index: number, prefix: string): boolean {
  const end = index + prefix.length;
  const after = html[end];
  return asciiLowercase(html.slice(index, end)) === prefix && (isWhitespace(after) || after === '/' || after === '>');
}

/** Index after a comment whose `<!--` ends just before start; an unclosed comment runs to the end. */
function commentEnd(html: string, start: number): number {
  if (html[start] === '>') {
    return start + 1;
  }
  if (html.startsWith('->', start)) {
    return start + 2;
  }
  const ends = [html.indexOf('-->', start), html.indexOf('--!>', start)].filter((index) => index !== -1);
  if (ends.length === 0) {
    return html.length;
  }
  const end = Math.min(...ends);
  return end + (html.startsWith('-->', end) ? 3 : 4);
}

/** Index after a bogus comment (`<!doctype …>`, `<?…>`, `</ …>`): it runs to the next >. */
function bogusCommentEnd(html: string, start: number): number {
  const end = html.indexOf('>', start);
  return end === -1 ? html.length : end + 1;
}

/** Index of the end tag of a raw text element whose content starts at start, or the end of the page. */
function rawTextEnd(html: string, start: number, name: string): number {
  const prefix = `</${name}`;
  for (let index = html.indexOf('</', start); index !== -1; index = html.indexOf('</', index + 2)) {
    if (opensTag(html, index, prefix)) {
      return index;
    }
  }
  return html.length;
}

/**
 * Index of the end tag of a script whose content starts at start, or the end of the page. Inside `<!--` a
 * `<script` makes the next `</script` part of the text (the "double escaped" states of the standard).
 */
function scriptDataEnd(html: string, start: number): number {
  let state: 'data' | 'escaped' | 'doubleEscaped' = 'data';
  for (let index = start; index < html.length; index += 1) {
    if (state !== 'data' && html.startsWith('-->', index)) {
      state = 'data';
      index += 2;
      continue;
    }
    if (html[index] !== '<') {
      continue;
    }
    if (state === 'data' && html.startsWith('<!--', index)) {
      // Stay on the dashes: `<!-->` closes again at once.
      state = 'escaped';
      index += 1;
      continue;
    }
    if (opensTag(html, index, '</script')) {
      if (state !== 'doubleEscaped') {
        return index;
      }
      state = 'escaped';
      index += '</script'.length - 1;
      continue;
    }
    if (state === 'escaped' && opensTag(html, index, '<script')) {
      state = 'doubleEscaped';
      index += '<script'.length - 1;
    }
  }
  return html.length;
}

type ReadTag = { name: string; attributes: Map<string, string>; end: number };

/** Reads a tag whose name starts at start, up to and including its >; undefined when the page ends inside it. */
function readTag(html: string, start: number): ReadTag | undefined {
  let index = start;
  while (index < html.length && !isWhitespace(html[index]) && html[index] !== '/' && html[index] !== '>') {
    index += 1;
  }
  const name = asciiLowercase(html.slice(start, index));
  const attributes = new Map<string, string>();
  while (true) {
    while (isWhitespace(html[index]) || html[index] === '/') {
      index += 1;
    }
    if (index >= html.length) {
      return undefined;
    }
    if (html[index] === '>') {
      return { name, attributes, end: index + 1 };
    }
    // An attribute name runs to whitespace, /, > or =; a leading = belongs to the name.
    const nameStart = index;
    index += 1;
    while (
      index < html.length &&
      !isWhitespace(html[index]) &&
      html[index] !== '/' &&
      html[index] !== '>' &&
      html[index] !== '='
    ) {
      index += 1;
    }
    const attributeName = asciiLowercase(html.slice(nameStart, index));
    while (isWhitespace(html[index])) {
      index += 1;
    }
    let value = '';
    if (html[index] === '=') {
      index += 1;
      while (isWhitespace(html[index])) {
        index += 1;
      }
      const quote = html[index];
      if (quote === '"' || quote === "'") {
        const close = html.indexOf(quote, index + 1);
        if (close === -1) {
          return undefined;
        }
        value = html.slice(index + 1, close);
        index = close + 1;
      } else {
        const valueStart = index;
        while (index < html.length && !isWhitespace(html[index]) && html[index] !== '>') {
          index += 1;
        }
        value = html.slice(valueStart, index);
      }
    }
    if (!attributes.has(attributeName)) {
      attributes.set(attributeName, value);
    }
  }
}

/** The start tags of a page that are elements, in page order. A tag the page ends inside is not an element. */
export function htmlStartTags(html: string): HtmlStartTag[] {
  const tags: HtmlStartTag[] = [];
  let templateDepth = 0;
  let index = 0;
  while (index < html.length) {
    const lessThan = html.indexOf('<', index);
    if (lessThan === -1) {
      break;
    }
    const next = html[lessThan + 1];
    if (html.startsWith('<!--', lessThan)) {
      index = commentEnd(html, lessThan + 4);
    } else if (next === '!' || next === '?') {
      index = bogusCommentEnd(html, lessThan + 2);
    } else if (next === '/') {
      const afterSlash = html[lessThan + 2];
      if (isAsciiLetter(afterSlash)) {
        const tag = readTag(html, lessThan + 2);
        if (!tag) {
          break;
        }
        if (tag.name === 'template' && templateDepth > 0) {
          templateDepth -= 1;
        }
        index = tag.end;
      } else if (afterSlash === '>') {
        index = lessThan + 3;
      } else {
        index = bogusCommentEnd(html, lessThan + 2);
      }
    } else if (isAsciiLetter(next)) {
      const tag = readTag(html, lessThan + 1);
      if (!tag) {
        break;
      }
      tags.push({ name: tag.name, attributes: tag.attributes, inTemplate: templateDepth > 0 });
      if (tag.name === 'plaintext') {
        break;
      }
      if (tag.name === 'template') {
        templateDepth += 1;
      }
      index =
        tag.name === 'script'
          ? scriptDataEnd(html, tag.end)
          : RAW_TEXT_ELEMENTS.has(tag.name)
            ? rawTextEnd(html, tag.end, tag.name)
            : tag.end;
    } else {
      index = lessThan + 1;
    }
  }
  return tags;
}

const NAMED_REFERENCES: ReadonlyMap<string, string> = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
]);
// Named references that browsers also decode without the semicolon (a subset of the legacy names).
const LEGACY_NAMED_REFERENCES = new Set(['amp', 'lt', 'gt', 'quot']);
const CHARACTER_REFERENCE_REGEX = /&(?:#[xX]([0-9a-fA-F]+);?|#([0-9]+);?|([A-Za-z][A-Za-z0-9]*)(;?))/g;

function isDecodableCodePoint(codePoint: number): boolean {
  // NUL, surrogates and values past U+10FFFF become U+FFFD, and C1 values map to Windows-1252 characters in browsers.
  return (
    codePoint > 0 &&
    codePoint <= 0x10ffff &&
    !(codePoint >= 0xd800 && codePoint <= 0xdfff) &&
    !(codePoint >= 0x80 && codePoint <= 0x9f)
  );
}

/**
 * An attribute value with its character references decoded, as a browser reads it; undefined when it holds a
 * reference this decoder cannot be sure about (a named reference other than amp, lt, gt, quot and apos, or a numeric
 * one that browsers replace). Text such as `&t=2` in a URL query is not a reference and stays as it is.
 */
export function decodeAttributeValue(value: string): string | undefined {
  let unsure = false;
  const decoded = value.replace(
    CHARACTER_REFERENCE_REGEX,
    (
      match,
      hex: string | undefined,
      decimal: string | undefined,
      name: string | undefined,
      semicolon: string,
      offset: number,
    ) => {
      if (hex !== undefined || decimal !== undefined) {
        const codePoint = hex === undefined ? Number.parseInt(decimal ?? '', 10) : Number.parseInt(hex, 16);
        if (!isDecodableCodePoint(codePoint)) {
          unsure = true;
          return match;
        }
        return String.fromCodePoint(codePoint);
      }
      const key = name ?? '';
      // Without a semicolon and followed by =, a name is never decoded in an attribute value (as in a URL query).
      if (!semicolon && value[offset + match.length] === '=') {
        return match;
      }
      const known = NAMED_REFERENCES.get(key);
      if (known !== undefined && (semicolon || LEGACY_NAMED_REFERENCES.has(key))) {
        return known;
      }
      unsure = true;
      return match;
    },
  );
  return unsure ? undefined : decoded;
}
