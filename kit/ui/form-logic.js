/**
 * Kit ui form logic: the decisions the form controls make, as pure functions.
 *
 * Owns:  `Kit.uiLogic` members for the many-line text field (line ends, row and length limits, what is said about
 *        the limit), the select (option checks, the option a native select's text leads back to) and the file
 *        field (the kinds a field takes, the size limit, the refusals in words, reading a chosen file once).
 * Does not own: any element or event (kit/ui/field.js applies these decisions to the DOM), or the decoding of
 *        bytes into text: the caller passes the decoder in, so this file runs in node and is unit-tested by
 *        tools/test-kit.js.
 *
 * Every refusal of a bad prop names the component, the prop, what was given and the fix, because the person
 * reading it is a developer who has just written the wrong call.
 *
 * @layer models
 * @needs core ui/logic
 */
(() => {
  // ---- shared: naming a value in a message, and a plural --------------------------------------------------

  /** A value as a message quotes it: text in quotes, anything else as it prints (`undefined`, `NaN`, `2.5`). */
  const quoted = (value) => (typeof value === 'string' ? JSON.stringify(value) : String(value));

  /** `1 character`, `2 characters`. */
  const countOf = (amount, noun) => `${amount} ${noun}${amount === 1 ? '' : 's'}`;

  /** Is this a whole number of at least `least` and at most `most`? A string of digits is not a number. */
  const isWholeNumberBetween = (value, least, most) => Number.isInteger(value) && value >= least && value <= most;

  // ---- TextArea --------------------------------------------------------------------------------------------

  /**
   * The limits of the many-line text field.
   * @typedef {Object} TextAreaLimits
   * @property {number} defaultRows lines tall when `rows` is not given: enough to see a few lines of a paste at once
   * @property {number} mostRows the tallest a field may be asked to be: past this a person scrolls the field, and a
   *   page that wants more has a layout problem a larger `rows` does not fix
   */
  const TEXT_AREA_LIMITS = Object.freeze({ defaultRows: 4, mostRows: 40 });

  /** Carriage return then line feed (Windows), or a carriage return alone (old Mac): each is one line end. */
  const LINE_END_PATTERN = /\r\n?/g;

  /**
   * The text with every line end written as one newline. A browser does this to what a person types or pastes;
   * a value the caller sets from a file or a server has not been through that, and would count its line ends twice.
   * @param {?string} text
   * @returns {string} '' when there is no text
   * @example lineEndsAsNewlines('one\r\ntwo') // 'one\ntwo'
   */
  const lineEndsAsNewlines = (text) => (text === undefined || text === null ? '' : String(text).replace(LINE_END_PATTERN, '\n'));

  /**
   * Checks the size options of a many-line text field and fills in the defaults.
   * @param {{rows?: number, maxLength?: number}} options
   * @returns {{rows: number, maxLength: (number|undefined)}} `maxLength` is undefined for no limit
   * @throws when `rows` or `maxLength` is not a whole number in range, naming the prop and the fix
   * @example textAreaRules({ maxLength: 500 }) // { rows: 4, maxLength: 500 }
   */
  const textAreaRules = ({ rows, maxLength } = {}) => {
    const { defaultRows, mostRows } = TEXT_AREA_LIMITS;
    if (rows !== undefined && !isWholeNumberBetween(rows, 1, mostRows))
      throw new Error(`Kit.ui.TextArea: \`rows\` must be a whole number from 1 to ${mostRows} (lines tall; ${defaultRows} when left out) but got ${quoted(rows)}. Pass e.g. rows=${defaultRows}, or leave it out.`);
    if (maxLength !== undefined && maxLength !== null && !isWholeNumberBetween(maxLength, 1, Number.MAX_SAFE_INTEGER))
      throw new Error(`Kit.ui.TextArea: \`maxLength\` must be a whole number of characters, 1 or more, but got ${quoted(maxLength)}. Pass e.g. maxLength=500, or leave it out for no limit.`);
    return { rows: rows === undefined ? defaultRows : rows, maxLength: maxLength === null ? undefined : maxLength };
  };

  /** The second unit of a character made of two (an emoji): UTF-16 keeps these in 0xDC00 to 0xDFFF. */
  const isLowSurrogate = (unit) => unit >= 0xdc00 && unit <= 0xdfff;

  /**
   * Cuts text to a limit counted in UTF-16 units, as a native `maxlength` counts, without ever splitting a
   * character made of two units (an emoji): a cut that would halve one drops the whole character.
   * @param {string} text
   * @param {number} [maxLength] units; undefined keeps everything
   * @returns {{text: string, dropped: number}} what is kept and how many units were left out
   * @complexity O(1) time for text within the limit, O(text length) space for a cut
   * @example limitText('hello!', 5) // { text: 'hello', dropped: 1 }
   */
  const limitText = (text, maxLength) => {
    if (maxLength === undefined || text.length <= maxLength) return { text, dropped: 0 };
    // A low surrogate at the cut means its high surrogate (the unit before) would be kept alone: drop both.
    const cutAt = isLowSurrogate(text.charCodeAt(maxLength)) ? maxLength - 1 : maxLength;
    return { text: text.slice(0, cutAt), dropped: text.length - cutAt };
  };

  /**
   * What the field says about its limit: a count to show, and a notice for the moments that matter.
   * @param {{length: number, maxLength?: number, dropped?: number}} state `dropped`: units the last edit lost to the limit
   * @returns {{count: string, notice: string, isFull: boolean}} both texts are '' when there is no limit (or nothing to say)
   * @example lengthNotes({ length: 12, maxLength: 200, dropped: 0 }).count // '12 of 200 characters'
   */
  const lengthNotes = ({ length, maxLength, dropped = 0 }) => {
    if (maxLength === undefined) return { count: '', notice: '', isFull: false };
    const isFull = length >= maxLength;
    const limit = countOf(maxLength, 'character');
    const lost = countOf(dropped, 'character');
    const notice = dropped > 0 ? `${lost} did not fit and ${dropped === 1 ? 'was' : 'were'} left out. The limit is ${limit}.` : isFull ? `The limit of ${limit} is reached.` : '';
    return { count: `${length} of ${limit}`, notice, isFull };
  };

  // ---- Select ----------------------------------------------------------------------------------------------

  /**
   * One choice of a select.
   * @typedef {Object} SelectOption
   * @property {string|number} id what `value` and `onChange` carry; unique among the options (compared as text) and never empty text: a native select
   *   holds '' for "nothing chosen", so '' would be two meanings at once (leave `value` out for no choice; name a real choice 'none')
   * @property {string} label what the person reads
   * @property {boolean} [disabled] shown but not pickable
   */

  /** Is this missing as an option's id: nothing, or empty text (which a native select uses for "no choice")? */
  const isMissingId = (id) => id === undefined || id === null || id === '';

  /**
   * Checks a select's options once and finds the chosen one.
   * @param {SelectOption[]} options
   * @param {string|number|null} [value] the chosen option's id; undefined or null means nothing is chosen
   * @returns {{options: SelectOption[], chosen: ?SelectOption}} `chosen` is null when nothing is
   * @throws when the list is empty or malformed, an option's id is missing or empty text, two options share an id, or
   *   `value` names no option; each message names the prop, what was given and the fix
   * @complexity O(options) time and space
   * @example selectRules([{ id: 'a', label: 'A' }], 'a').chosen.label // 'A'
   */
  const selectRules = (options, value) => {
    if (!Array.isArray(options) || options.length === 0)
      throw new Error(`Kit.ui.Select: \`options\` must be a list of at least one { id, label } but got ${Array.isArray(options) ? 'an empty list' : quoted(options)}. Pass e.g. options=[{ id: 'a', label: 'First' }].`);
    options.forEach((option, index) => {
      const place = `option ${index + 1} of \`options\``;
      if (option && option.id === '') throw new Error(`Kit.ui.Select: ${place} has the empty text as its \`id\`, which a native select uses for "nothing chosen". Give it another id such as "none", and leave \`value\` out when nothing is chosen.`);
      if (!option || isMissingId(option.id)) throw new Error(`Kit.ui.Select: ${place} has no \`id\` (it is ${quoted(option && option.id)}). Give it one: a short text or a number, unique among the options.`);
      if (typeof option.label !== 'string' || option.label === '') throw new Error(`Kit.ui.Select: ${place} (id ${quoted(String(option.id))}) has no \`label\`. Give it one: the text a person reads.`);
    });
    // Ids are told apart as the text a native select holds, so 1 and '1' would be one choice to it.
    const firstOfId = new Map();
    options.forEach((option, index) => {
      const key = String(option.id);
      if (firstOfId.has(key)) throw new Error(`Kit.ui.Select: options ${firstOfId.get(key) + 1} and ${index + 1} share the id ${quoted(key)}. Give every option an id of its own.`);
      firstOfId.set(key, index);
    });
    if (value === undefined || value === null) return { options, chosen: null };
    const chosen = options.find((option) => String(option.id) === String(value));
    if (!chosen) throw new Error(`Kit.ui.Select: \`value\` is ${quoted(value)}, which is not the id of any option (${options.map((option) => option.id).join(', ')}). Pass one of those ids, or leave \`value\` out for no choice.`);
    return { options, chosen };
  };

  /**
   * The option a native select's text leads back to, so a number id stays a number.
   * @param {SelectOption[]} options
   * @param {string} text what `event.target.value` holds
   * @returns {SelectOption|undefined} undefined when the text names no option
   * @complexity O(options) time, O(1) space
   */
  const optionOfText = (options, text) => options.find((option) => String(option.id) === text);

  // ---- FileField -------------------------------------------------------------------------------------------

  const BYTES_PER_KB = 1024;

  /**
   * The limits of the file field.
   * @typedef {Object} FileLimits
   * @property {number} defaultMaxBytes the size taken when `maxBytes` is not given: 5 MB, far above any pasted map or
   *   statblock, and small enough that reading it into memory twice (bytes and text) is harmless
   * @property {number} mostMaxBytes the largest a field may be asked to take: 256 MB; past this a page should
   *   stream the file itself, which this field does not do
   */
  const FILE_LIMITS = Object.freeze({ defaultMaxBytes: 5 * BYTES_PER_KB * BYTES_PER_KB, mostMaxBytes: 256 * BYTES_PER_KB * BYTES_PER_KB });

  /** The ways a chosen file is read. `text` also hands the bytes over; `bytes` never makes text. */
  const FILE_READS = Object.freeze(['text', 'bytes']);

  /** Units of size in words, smallest first. */
  const SIZE_UNITS = Object.freeze(['KB', 'MB', 'GB']);

  /** Sizes are written to one decimal place: a tenth of a unit is as fine as a person reading "1.5 KB" cares for. */
  const TENTHS = 10;

  /**
   * A size in words: bytes below 1 KB, then KB, MB or GB with at most one decimal.
   * @param {number} bytes a whole number of bytes, 0 or more
   * @returns {string} `0 bytes`, `1 byte`, `1.5 KB`, `5 MB`
   * @complexity O(1) time and space (at most two unit steps)
   * @example bytesInWords(1536) // '1.5 KB'
   */
  const bytesInWords = (bytes) => {
    if (bytes < BYTES_PER_KB) return countOf(bytes, 'byte');
    const roundedToTenth = (amount) => Math.round(amount * TENTHS) / TENTHS;
    let amount = bytes / BYTES_PER_KB;
    let unitIndex = 0;
    // Round first, then step up, so 1048575 bytes reads "1 MB" and never "1024 KB".
    while (roundedToTenth(amount) >= BYTES_PER_KB && unitIndex < SIZE_UNITS.length - 1) {
      amount /= BYTES_PER_KB;
      unitIndex += 1;
    }
    return `${roundedToTenth(amount)} ${SIZE_UNITS[unitIndex]}`;
  };

  /** An extension with its dot (`.txt`, `.tar.gz`), lower case. */
  const EXTENSION_KIND = /^\.[a-z0-9][a-z0-9._+-]*$/;
  /** A media type (`application/json`) or a family of them (`image/*`), lower case. */
  const MEDIA_KIND = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/(?:[a-z0-9][a-z0-9!#$&^_.+-]*|\*)$/;

  /**
   * Checks the options of a file field and fills in the defaults.
   * @param {{accept?: string, maxBytes?: number, read?: 'text'|'bytes'}} options `accept`: kinds as an `<input accept>`
   *   writes them, comma separated (`.txt, application/json, image/*`)
   * @returns {{accept: string[], maxBytes: number, read: 'text'|'bytes'}} `accept` as trimmed lower-case kinds; empty takes any file
   * @throws when a kind is not an extension, media type or family, or a limit is out of range; each message names the prop and the fix
   * @complexity O(kinds) time and space
   * @example fileRules({ accept: '.txt, .md' }).accept // ['.txt', '.md']
   */
  const fileRules = ({ accept, maxBytes, read } = {}) => {
    if (accept !== undefined && accept !== null && typeof accept !== 'string')
      throw new Error(`Kit.ui.FileField: \`accept\` must be text such as ".txt, application/json" but got ${quoted(typeof accept)}. Pass the kinds as one comma-separated string, or leave it out to take any file.`);
    const kinds = String(accept || '').split(',').map((kind) => kind.trim().toLowerCase()).filter(Boolean);
    kinds.forEach((kind) => {
      if (!EXTENSION_KIND.test(kind) && !MEDIA_KIND.test(kind))
        throw new Error(`Kit.ui.FileField: \`accept\` holds ${quoted(kind)}, which is not a kind of file. Write an extension with its dot (.txt), a media type (application/json) or a family (image/*).`);
    });
    const { defaultMaxBytes, mostMaxBytes } = FILE_LIMITS;
    if (maxBytes !== undefined && !isWholeNumberBetween(maxBytes, 1, mostMaxBytes))
      throw new Error(`Kit.ui.FileField: \`maxBytes\` must be a whole number of bytes from 1 to ${mostMaxBytes} (${bytesInWords(mostMaxBytes)}) but got ${quoted(maxBytes)}. Pass e.g. maxBytes=${defaultMaxBytes}, or leave it out for ${bytesInWords(defaultMaxBytes)}.`);
    if (read !== undefined && !FILE_READS.includes(read))
      throw new Error(`Kit.ui.FileField: \`read\` must be "text" or "bytes" but got ${quoted(read)}. Pass one of those, or leave it out to read text.`);
    return { accept: kinds, maxBytes: maxBytes === undefined ? defaultMaxBytes : maxBytes, read: read === undefined ? 'text' : read };
  };

  /**
   * Is a file one of the kinds? An extension matches the end of the name, a media type the whole type, a family its start.
   * @param {string[]} kinds from `fileRules`; empty takes every file
   * @param {{name: string, type?: string}} file `type` may be '' where the system does not know it
   * @returns {boolean}
   * @complexity O(kinds) time, O(1) space
   * @example acceptsFile(['.txt'], { name: 'Notes.TXT', type: '' }) // true
   */
  const acceptsFile = (kinds, { name, type = '' }) => {
    if (kinds.length === 0) return true;
    const lowerName = name.toLowerCase();
    const lowerType = type.toLowerCase();
    return kinds.some((kind) => {
      if (kind.startsWith('.')) return lowerName.endsWith(kind);
      if (kind.endsWith('/*')) return lowerType.startsWith(kind.slice(0, -1));
      return lowerType === kind;
    });
  };

  /**
   * @typedef {Object} FileRefusal
   * @property {'kind'|'size'|'not-text'|'unreadable'} reason which rule refused it
   * @property {string} name the file's name
   * @property {string} message what a person is told: the file, the cause and the fix
   */

  /** Builds a refusal. */
  const refusal = (reason, name, message) => ({ reason, name, message });

  /**
   * The refusal for a file over the size limit, given the size it really has. Sizes are written in rounded
   * words; when the file and the limit round to the same words ("20 KB" and "20 KB") both are given in bytes, so
   * the sentence never says a file is too large for a limit it appears to equal.
   */
  const tooLarge = (name, size, rules) => {
    const sizeWords = bytesInWords(size);
    const limitWords = bytesInWords(rules.maxBytes);
    const isAmbiguous = sizeWords === limitWords;
    return refusal('size', name, `"${name}" is ${isAmbiguous ? countOf(size, 'byte') : sizeWords}, and this field takes files up to ${isAmbiguous ? countOf(rules.maxBytes, 'byte') : limitWords}. Choose a smaller file.`);
  };

  /**
   * Judges a chosen file by what the system says of it, before a byte is read: its kind, then its stated size.
   * @param {{name: string, type?: string, size: number}} source
   * @param {{accept: string[], maxBytes: number}} rules from `fileRules`
   * @returns {?FileRefusal} null when the file may be read
   */
  const fileRefusal = (source, rules) => {
    if (!acceptsFile(rules.accept, source))
      return refusal('kind', source.name, `"${source.name}" is not a kind of file this field takes (${rules.accept.join(', ')}). Choose a file of one of those kinds.`);
    return source.size > rules.maxBytes ? tooLarge(source.name, source.size, rules) : null;
  };

  /**
   * @typedef {Object} TakenFile
   * @property {string} name
   * @property {string} type the media type the system gave it, '' when unknown
   * @property {number} size bytes actually read
   * @property {?string} text its content as UTF-8 text, line ends as they were; null when read as bytes
   * @property {Uint8Array} bytes its content
   */

  /**
   * Reads a chosen file once and hands it over as plain data, or says in words why not. Never throws: every
   * failure is a refusal, because a person who picked the wrong file needs a sentence, not an exception.
   * @param {{name: string, type?: string, size: number, arrayBuffer: function(): Promise<ArrayBuffer>}} source a `File`
   * @param {{accept: string[], maxBytes: number, read: 'text'|'bytes'}} rules from `fileRules`
   * @param {function(Uint8Array): string} decode bytes to text, throwing on bytes that are not UTF-8
   *   (`new TextDecoder('utf-8', { fatal: true }).decode`)
   * @returns {Promise<{file: ?TakenFile, refusal: ?FileRefusal}>} exactly one of the two is null
   * @complexity O(file size) time and space
   */
  const takeFile = async (source, rules, decode) => {
    const early = fileRefusal(source, rules);
    if (early) return { file: null, refusal: early };
    let bytes;
    try {
      bytes = new Uint8Array(await source.arrayBuffer());
    } catch (cause) {
      return { file: null, refusal: refusal('unreadable', source.name, `"${source.name}" could not be read. Check the file is still where it was, then choose it again.`) };
    }
    // The size a file states is a claim; the bytes in hand are the fact.
    if (bytes.length > rules.maxBytes) return { file: null, refusal: tooLarge(source.name, bytes.length, rules) };
    let text = null;
    if (rules.read === 'text') {
      try {
        text = decode(bytes);
      } catch (cause) {
        return { file: null, refusal: refusal('not-text', source.name, `"${source.name}" is not plain text (it does not read as UTF-8). Choose a text file.`) };
      }
    }
    return { file: { name: source.name, type: source.type || '', size: bytes.length, text, bytes }, refusal: null };
  };

  Object.assign(Kit.uiLogic, {
    TEXT_AREA_LIMITS, lineEndsAsNewlines, textAreaRules, limitText, lengthNotes,
    selectRules, optionOfText,
    FILE_LIMITS, fileRules, acceptsFile, bytesInWords, fileRefusal, takeFile,
  });
})();
