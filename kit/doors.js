/**
 * Kit doors: doors as plain rows that open, shut and lock, and what a page asks about them.
 *
 * Owns:  Kit.doors - the door row (DoorRow); the kit's door states (STATES) and acts (ACTS) as tables; a caller's
 *        own rows and rule laid over them (configured); what an actor may do to a door now (choices); a door after
 *        an act (acted); the rows doors add to Kit.edges (edgeRows) and the doors that fill a cell (cellDoors);
 *        finding a door named from either side of its boundary (at); cleaning a door read from saved data
 *        (cleaned, and cleanedOrWhy to say why one is refused); the state a viewer who does not own a door is told
 *        (lookOf, from a state's looksLike); the words of a refusal (WORDS, a game's own through configured); and
 *        the rules the map files share for ids, plain text, plain objects, a game's own fields on a row and showing
 *        a value in a message (isId, isPlainText, isPlainObject, plainDataProblem, frozenCopy, ownFieldsOf,
 *        ownFieldsProblem, quoted).
 * Does not own: what a key is or who holds one (the caller hands in the actor's keys), whether an actor stands
 *        near enough to a door or may touch it at all (the caller's "allows" rule), drawing, or sight and movement
 *        themselves: Kit.edges, Kit.sight and Kit.measure read the rows this file makes.
 *
 * @layer models
 * @needs core sight
 */
(() => {
  // ---- tables ------------------------------------------------------------------------------------------------------

  /**
   * @typedef {Object} DoorRow   one door, as plain data that can be saved and sent
   * @property {string} id                                     unique among a map's doors
   * @property {number} x                                      column of the cell the door stands on, or beside
   * @property {number} y                                      row of that cell
   * @property {'north'|'east'|'south'|'west'|null} side       the side of cell (x, y) the door stands on, as Kit.edges
   *                                                           rows name it; null: the door fills the cell
   * @property {string} state                                  a key of the door states in force (STATES by default)
   * @property {string|null} [key]                             any text the caller chooses; whoever holds a matching key
   *                                                           may do the acts that need one. Absent or null: no lock
   * @property {string} [label]                                what the door is called ("the cellar door")
   */
  /**
   * @typedef {Object} DoorState   what a door does while it is in one state
   * @property {string} label          shown and read out ("Shut")
   * @property {boolean} blocksMove    a piece cannot pass it
   * @property {boolean} blocksSight   a line of sight, or of light, cannot pass it
   * @property {string} [looksLike]    the state a viewer who does not own the door is told it is in (lookOf); absent: itself.
   *                                   Any other field is the game's own, plain data, carried on the door's edge row and cell
   */
  /**
   * @typedef {Object} DoorAct   something done to a door that moves it from one state to another
   * @property {string} label          shown on the button that does it ("Lock")
   * @property {string[]} from         the states it can be done from
   * @property {string} to             the state it leaves the door in
   * @property {boolean} [needsKey]    only someone holding the door's key may do it
   */
  /**
   * @typedef {Object} Actor   who wants to act on a door
   * @property {string[]} [keys]   the keys they hold; absent: none. Any other field is the caller's, handed to "allows"
   */
  /**
   * @typedef {Object} DoorChoice   one act a page may offer for a door
   * @property {string} act          the act's id
   * @property {string} label
   * @property {boolean} canDo       this actor may do it now
   * @property {string} [why]        when canDo is false: why not, in words
   */
  /**
   * @callback AllowsRule   the caller's own rule, asked after the kit's (state and key) are met
   * @param {string} actId
   * @param {DoorRow} door
   * @param {Actor} actor
   * @returns {true|string}  true, or words saying why not
   */

  /**
   * The kit's door states, by id. A caller adds its own ("barred", "stuck", a gate that blocks movement only) with
   * configured({ states }).
   * @type {Object<string, DoorState>}
   */
  const STATES = freezeRows({
    open: { label: 'Open', blocksMove: false, blocksSight: false },
    shut: { label: 'Shut', blocksMove: true, blocksSight: true },
    locked: { label: 'Locked', blocksMove: true, blocksSight: true, looksLike: 'shut' },
  });

  /** The fields of a state row the kit reads; any other field is the game's own (plain data, kept as given). */
  const STATE_FIELDS = Object.freeze(['label', 'blocksMove', 'blocksSight', 'looksLike']);
  /**
   * Names a state's own field may not take: the kit's state fields, and the fields the kit puts on a door's edge
   * row (edgeRows) and on the cell a door fills (Kit.mapMake.boardOf), which carry the state's own fields beside
   * them.
   */
  const STATE_RESERVED_FIELDS = Object.freeze([...STATE_FIELDS, 'x', 'y', 'side', 'id', 'isDoor', 'state', 'doorId', 'moveCost']);

  /**
   * The kit's door acts, by id, in the order a page lists them. A caller adds its own with configured({ acts }).
   * @type {Object<string, DoorAct>}
   */
  const ACTS = freezeRows({
    open: { label: 'Open', from: ['shut'], to: 'open' },
    shut: { label: 'Shut', from: ['open'], to: 'shut' },
    lock: { label: 'Lock', from: ['shut'], to: 'locked', needsKey: true },
    unlock: { label: 'Unlock', from: ['locked'], to: 'shut', needsKey: true },
  });

  /**
   * The kit's words for a refused act, so a page shows the same sentence for the same reason. A game gives its own
   * with configured({ words }). In wrongState, "{state}" stands for the label of the state the door is in, in small
   * letters ("The door is locked").
   */
  const WORDS = Object.freeze({
    needsKey: 'Needs the key',
    noLock: 'This door has no lock',
    notAllowed: 'Not allowed now',
    wrongState: 'The door is {state}',
  });
  /** Characters in one of the words, at most. */
  const WORDS_LENGTH = 120;
  /** Where wrongState names the door's state. */
  const STATE_PLACE = '{state}';

  /** How deep the game's own fields on a row may nest (a list in an object in a list ...), at most. */
  const PLAIN_DATA_DEPTH = 16;

  /**
   * Bounds on a door read from saved data. Kept small so a hostile file cannot make a door that is costly to hold
   * or show. COORDINATE_MAX is the largest column or row Kit.edges indexes; a map passes its own board's size.
   */
  const LIMITS = Object.freeze({ ID_LENGTH: 40, LABEL_LENGTH: 60, KEY_LENGTH: 40, COORDINATE_MAX: 4094 });

  /** The sides a door can stand on, as Kit.edges names them; null is a door that fills its cell. */
  const SIDES = Object.freeze(['north', 'east', 'south', 'west']);

  /**
   * Someone with no keys: the actor when none is given.
   * @type {Actor}
   */
  const NO_ONE = Object.freeze({ keys: [] });

  // ---- plain text and ids --------------------------------------------------------------------------------------------

  /** An id: letters, digits, "-" and "_", starting with a letter or digit, so it is safe in a key, a file and a page. */
  const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
  /** Characters that would start markup if a page ever used the text as HTML. */
  const MARKUP_CHARACTERS = /[<>]/;
  /**
   * Characters plain text never holds, by their Unicode class:
   *   Cc             control characters: a tab, a new line, an escape, delete, and the C1 controls after it
   *   Cs             half of a surrogate pair standing alone: not a character, and drawn as a box or dropped
   *   Zl, Zp         the line and paragraph separators, which break a line where a page expects one
   *   Bidi_Control   the marks that turn the direction of text (as U+202E does), so a label can read differently
   *                  from the characters it holds
   */
  const NOT_PLAIN_CHARACTERS = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Bidi_Control}]/u;
  /** Characters of a text a message quotes; a longer or odd text is described instead, so no message is huge. */
  const QUOTE_LENGTH = 40;

  /**
   * Is this an id: a string of ASCII letters, digits, "-" and "_", starting with a letter or digit, at most
   * maxLength long?
   *
   * Safe for: a key in a Map or a Set, a file name, a CSS class or data attribute, a URL path part, and text drawn
   *   on a page, as it holds nothing but those characters. "__proto__" is not an id (it starts with "_").
   * Not safe for: a plain object's key read with obj[id] and no own-key test, since "constructor" and "toString"
   *   are ids: the kit reads every table with an own-key test (hasOwn). Nor a name that must differ from another
   *   in more than case ("Cellar" and "cellar" are two ids).
   * @param {*} value
   * @param {number} [maxLength]  characters; default LIMITS.ID_LENGTH. Not a number: nothing is an id
   * @returns {boolean} false for anything that is not a string (a number, a String object, null)
   * @complexity O(length of the text)
   */
  const isId = (value, maxLength = LIMITS.ID_LENGTH) => typeof value === 'string' && value.length <= maxLength && ID_PATTERN.test(value);

  /**
   * Is this short plain text: at most maxLength UTF-16 units (an emoji counts two), with no "<" or ">" and none of
   * NOT_PLAIN_CHARACTERS? Empty text is plain text.
   *
   * Safe for: drawing as text (a text node, textContent, a canvas fillText, an aria-label set as a property), where
   *   it shows as the characters it holds, on one line, in the direction they run.
   * Not safe for: HTML or an attribute written as a string ("&", quotes and "=" pass), a URL, a file path, a CSS
   *   value, a shell or a query. Nor for telling two names apart by eye: letters that look alike from two scripts,
   *   and characters that draw as nothing (a zero-width space, a joiner an emoji or a script needs), pass.
   * @param {*} value
   * @param {number} maxLength  UTF-16 units. Not a number: nothing is plain text
   * @returns {boolean} false for anything that is not a string
   * @complexity O(length of the text)
   */
  const isPlainText = (value, maxLength) =>
    typeof value === 'string' && value.length <= maxLength && !MARKUP_CHARACTERS.test(value) && !NOT_PLAIN_CHARACTERS.test(value);

  /**
   * A value as a message shows it: plain text of at most QUOTE_LENGTH in double quotes; a number, true, false,
   * null or undefined as itself; anything else (longer or odd text, a list, an object) described by its kind and
   * size. So a message about a hostile value is short, and is plain text when its own words are.
   * @param {*} value
   * @returns {string}
   * @complexity O(length of a text value)
   */
  const quoted = (value) => {
    if (typeof value === 'string') {
      if (isPlainText(value, QUOTE_LENGTH)) return '"' + value + '"';
      return 'a text of ' + value.length + ' characters' + (isPlainText(value, value.length) ? '' : ' that is not plain text');
    }
    if (typeof value === 'number' || typeof value === 'boolean' || value === null || value === undefined) return String(value);
    if (Array.isArray(value)) return 'a list of ' + value.length;
    return typeof value === 'object' ? 'an object' : 'a ' + typeof value;
  };

  // ---- plain data --------------------------------------------------------------------------------------------------

  /**
   * What is not plain data in a value, or null: plain data is text, finite numbers, true, false, null, and lists
   * and plain objects of those, nested at most PLAIN_DATA_DEPTH deep. So a game's own fields on a row can be saved,
   * sent and compared as JSON, and never run code.
   * @param {*} value
   * @param {string} [path]   where the value is, for the words ("movePoints.foot")
   * @param {number} [depth]
   * @returns {string|null} what is wrong and where ("movePoints.foot is NaN"), or null
   * @complexity O(size of the value)
   */
  const plainDataProblem = (value, path = 'the value', depth = 0) => {
    const isLeaf = value === null || typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value));
    if (isLeaf) return null;
    if (depth >= PLAIN_DATA_DEPTH) return path + ' is nested more than ' + PLAIN_DATA_DEPTH + ' deep';
    if (Array.isArray(value)) {
      const items = Array.from(value);
      const bad = items.map((item, index) => plainDataProblem(item, path + '[' + index + ']', depth + 1)).find((problem) => problem !== null);
      return bad === undefined ? null : bad;
    }
    if (!isPlainObject(value)) return path + ' is ' + quoted(value);
    const bad = Object.keys(value).map((name) => plainDataProblem(value[name], path + '.' + name, depth + 1)).find((problem) => problem !== null);
    return bad === undefined ? null : bad;
  };

  /**
   * A frozen copy of plain data (see plainDataProblem; check it first), so a caller changing its own object later
   * changes nothing the kit holds. -0 becomes 0.
   * @param {*} value
   * @returns {*}
   * @complexity O(size of the value)
   */
  const frozenCopy = (value) => {
    if (Array.isArray(value)) return Object.freeze(Array.from(value, frozenCopy));
    if (value !== null && typeof value === 'object') return Object.freeze(Object.fromEntries(Object.keys(value).map((name) => [name, frozenCopy(value[name])])));
    return value === 0 ? 0 : value;
  };

  /** The fields of a row that are not the kit's: the game's own. */
  const ownFieldsOf = (row, kitFields) => Object.fromEntries(Object.keys(row).filter((name) => !kitFields.includes(name)).map((name) => [name, row[name]]));

  /**
   * Why a row's own fields are refused, or null: each must be plain data, under a name the kit does not use.
   * @param {Object} row
   * @param {ReadonlyArray<string>} kitFields       the fields the kit reads (checked by the caller)
   * @param {ReadonlyArray<string>} reservedFields  names an own field may not take
   * @returns {string|null} words that follow the row's name
   */
  const ownFieldsProblem = (row, kitFields, reservedFields) => {
    const own = ownFieldsOf(row, kitFields);
    const clash = Object.keys(own).find((name) => reservedFields.includes(name));
    if (clash !== undefined) return 'has its own field ' + quoted(clash) + ', a name the kit uses; fix: name it otherwise (the kit uses ' + reservedFields.join(', ') + ')';
    const problem = Object.keys(own).map((name) => plainDataProblem(own[name], name)).find((found) => found !== null);
    return problem === undefined ? null : 'has an own field that is not plain data: ' + problem + '; fix: a game\'s own fields are plain data: text, finite numbers, true, false, null, and lists and plain objects of those';
  };

  // ---- checks ------------------------------------------------------------------------------------------------------

  /**
   * Freeze a table and each row in it (and a row's "from" list), so no caller changes the kit's rows by accident.
   * @template T
   * @param {T} table
   * @returns {T} the same table, frozen
   */
  function freezeRows(table) {
    Object.values(table).forEach((row) => {
      if (Array.isArray(row.from)) Object.freeze(row.from);
      Object.freeze(row);
    });
    return Object.freeze(table);
  }

  const hasOwn = (table, key) => typeof key === 'string' && Object.getOwnPropertyDescriptor(table, key) !== undefined;
  /** An object made as {} or Object.create(null) is: not a list, a class instance, a date or a map. As Kit.viewerView's. */
  const isPlainObject = (value) => value !== null && typeof value === 'object' && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
  const isCellNumber = (value, most) => Number.isInteger(value) && value >= 0 && value <= most;
  const shown = quoted;

  /** @param {string} where @param {string} message @returns {never} */
  function fail(where, message) {
    throw new Error('Kit.doors.' + where + ': ' + message);
  }

  /**
   * What is wrong with a door row, if anything.
   * @param {*} door
   * @param {Object<string, DoorState>} states   the states in force
   * @returns {string|null} the cause and the fix, or null for a good row
   */
  function doorProblem(door, states) {
    if (!isPlainObject(door)) return 'the door is ' + shown(door) + '; fix: pass { id, x, y, side, state }';
    if (!isId(door.id)) return 'door id ' + shown(door.id) + ' is not an id; fix: use up to ' + LIMITS.ID_LENGTH + ' letters, digits, "-" or "_"';
    if (!isCellNumber(door.x, LIMITS.COORDINATE_MAX) || !isCellNumber(door.y, LIMITS.COORDINATE_MAX)) return 'door "' + door.id + '" is at (' + quoted(door.x) + ', ' + quoted(door.y) + '); fix: give its cell as whole numbers from 0';
    if (door.side !== null && !SIDES.includes(door.side)) return 'door "' + door.id + '" has side ' + shown(door.side) + '; fix: use "north", "east", "south", "west", or null for a door that fills its cell';
    if (!hasOwn(states, door.state)) return 'door "' + door.id + '" is in state ' + shown(door.state) + '; fix: use one of ' + Object.keys(states).join(', ') + ', or add the state with Kit.doors.configured({ states })';
    if (door.key !== undefined && door.key !== null && typeof door.key !== 'string') return 'door "' + door.id + '" has key ' + shown(door.key) + '; fix: give the key as text, or null for no lock';
    if (door.label !== undefined && typeof door.label !== 'string') return 'door "' + door.id + '" has label ' + shown(door.label) + '; fix: give the label as text, or leave it out';
    return null;
  }

  /** Throw when a door row is bad. @param {*} door @param {Object<string, DoorState>} states @param {string} where */
  function checkDoor(door, states, where) {
    const problem = doorProblem(door, states);
    if (problem) fail(where, problem);
  }

  /** Throw when a list of doors is not a list of good rows. */
  function checkDoors(doors, states, where) {
    if (!Array.isArray(doors)) fail(where, 'needs a list of doors (got ' + shown(doors) + '); fix: pass an array, empty for none');
    doors.forEach((door) => checkDoor(door, states, where));
  }

  /**
   * The keys an actor holds.
   * @param {*} actor
   * @param {string} where
   * @returns {string[]}
   */
  function keysOf(actor, where) {
    if (actor === undefined || actor === null) return [];
    if (!isPlainObject(actor)) fail(where, 'the actor is ' + shown(actor) + '; fix: pass { keys: [...] }, or leave it out for someone with no keys');
    if (actor.keys === undefined) return [];
    if (!Array.isArray(actor.keys) || !actor.keys.every((key) => typeof key === 'string')) fail(where, 'the actor\'s keys are ' + shown(actor.keys) + '; fix: give a list of key texts');
    return actor.keys;
  }

  // ---- building a set of doors from tables -----------------------------------------------------------------------------

  /**
   * @typedef {Object} DoorTables   the rows in force for one set of door functions
   * @property {Object<string, DoorState>} states
   * @property {Object<string, DoorAct>} acts
   * @property {AllowsRule|null} allows
   * @property {Object<string, string>} words   the words of a refusal (WORDS, or a game's own)
   */

  /** Check one state row a caller lays over the kit's: the kit's fields, then its own. */
  function checkStateRow(id, row) {
    const isGood = isId(id) && isPlainObject(row) && typeof row.label === 'string' && typeof row.blocksMove === 'boolean' && typeof row.blocksSight === 'boolean' &&
      (row.looksLike === undefined || isId(row.looksLike));
    if (!isGood) fail('configured', 'state ' + quoted(id) + ' is ' + rowWords(row) + '; fix: give { label, blocksMove: true|false, blocksSight: true|false, looksLike?: a state id } under an id of letters, digits, "-" or "_"');
    const ownProblem = ownFieldsProblem(row, STATE_FIELDS, STATE_RESERVED_FIELDS);
    if (ownProblem !== null) fail('configured', 'state "' + id + '" ' + ownProblem);
  }

  /** A row in a message: its fields by name, each value quoted, so a hostile value cannot fill the message. */
  const rowWords = (row) => (isPlainObject(row) ? '{ ' + Object.keys(row).map((name) => name + ': ' + quoted(row[name])).join(', ') + ' }' : quoted(row));

  /**
   * Throw unless every state's looksLike names a state in force that looks like itself, so what a viewer who does
   * not own a door is told is always a state, one step away.
   */
  function checkLooks(states) {
    Object.keys(states).forEach((id) => {
      const look = states[id].looksLike;
      if (look === undefined || look === id) return;
      if (!hasOwn(states, look)) fail('configured', 'state "' + id + '" looks like ' + quoted(look) + ', which is not a state in force; fix: use one of ' + Object.keys(states).join(', ') + ', or add that state in the same call');
      if (states[look].looksLike !== undefined && states[look].looksLike !== look) fail('configured', 'state "' + id + '" looks like "' + look + '", which looks like "' + states[look].looksLike + '" in turn; fix: name the state it is shown as, "' + states[look].looksLike + '"');
    });
  }

  /** A copy of a caller's state row: the kit's fields, then its own as frozen plain data. */
  const stateCopy = (row) => {
    const kitPart = { label: row.label, blocksMove: row.blocksMove, blocksSight: row.blocksSight, ...(row.looksLike === undefined ? {} : { looksLike: row.looksLike }) };
    return { ...kitPart, ...frozenCopy(ownFieldsOf(row, STATE_FIELDS)) };
  };

  /** The words of a refusal with a caller's laid over the kit's, each checked. */
  function wordsOver(base, given) {
    if (!isPlainObject(given)) fail('configured', 'words is ' + quoted(given) + '; fix: pass { ' + Object.keys(WORDS).join('?, ') + '? }');
    Object.keys(given).forEach((name) => {
      if (!hasOwn(WORDS, name)) fail('configured', 'unknown word ' + quoted(name) + '; fix: the words are ' + Object.keys(WORDS).join(', '));
      const isGood = isPlainText(given[name], WORDS_LENGTH) && given[name].length > 0;
      if (!isGood) fail('configured', 'word ' + name + ' is ' + quoted(given[name]) + '; fix: plain text of 1 to ' + WORDS_LENGTH + ' characters, with no angle brackets or control characters');
    });
    return Object.freeze({ ...base, ...given });
  }

  /** Check one act row against the states in force. */
  function checkActRow(id, row, states) {
    const shape = '{ label, from: [state ids], to: state id, needsKey?: true|false }';
    const isGood = isId(id) && isPlainObject(row) && typeof row.label === 'string' && Array.isArray(row.from) && row.from.length > 0 &&
      (row.needsKey === undefined || typeof row.needsKey === 'boolean');
    if (!isGood) fail('configured', 'act "' + id + '" is ' + JSON.stringify(row) + '; fix: give ' + shape);
    const unknown = [row.to, ...row.from].find((stateId) => !hasOwn(states, stateId));
    if (unknown !== undefined) fail('configured', 'act "' + id + '" names state ' + shown(unknown) + '; fix: use one of ' + Object.keys(states).join(', ') + ', or add that state in the same call');
  }

  /** The options configured() reads, by name. */
  const OPTION_NAMES = ['states', 'acts', 'allows', 'words'];

  /**
   * The tables a caller's options lay over a set of tables.
   * @param {DoorTables} base
   * @param {*} options
   * @returns {DoorTables}
   */
  function tablesOver(base, options) {
    if (!isPlainObject(options)) fail('configured', 'options are ' + shown(options) + '; fix: pass { states?, acts?, allows?, words? }');
    const unknown = Object.keys(options).find((name) => !OPTION_NAMES.includes(name));
    if (unknown !== undefined) fail('configured', 'unknown option "' + unknown + '"; fix: the options are ' + OPTION_NAMES.join(', '));
    const givenStates = options.states === undefined ? {} : options.states;
    const givenActs = options.acts === undefined ? {} : options.acts;
    if (!isPlainObject(givenStates) || !isPlainObject(givenActs)) fail('configured', 'states and acts are tables of rows by id; fix: pass objects such as { barred: { label, blocksMove, blocksSight } }');
    if (options.allows !== undefined && typeof options.allows !== 'function') fail('configured', 'allows is ' + shown(options.allows) + '; fix: pass a function (act, door, actor) -> true or words saying why not');
    Object.entries(givenStates).forEach(([id, row]) => checkStateRow(id, row));
    const states = freezeRows({ ...base.states, ...Object.fromEntries(Object.entries(givenStates).map(([id, row]) => [id, stateCopy(row)])) });
    checkLooks(states);
    Object.entries(givenActs).forEach(([id, row]) => checkActRow(id, row, states));
    const acts = freezeRows({ ...base.acts, ...structuredRows(givenActs) });
    const words = options.words === undefined ? base.words : wordsOver(base.words, options.words);
    return { states, acts, allows: options.allows === undefined ? base.allows : options.allows, words };
  }

  /** Copies of a caller's rows (and their "from" lists), so freezing them leaves the caller's own objects alone. */
  const structuredRows = (table) => Object.fromEntries(Object.entries(table).map(([id, row]) => [id, Array.isArray(row.from) ? { ...row, from: [...row.from] } : { ...row }]));

  /**
   * Why this actor may not do this act to this door now, or null when they may. The door's state is not asked
   * here: the caller has checked the act can be done from it.
   * @param {DoorTables} tables
   * @param {DoorRow} door
   * @param {string} actId
   * @param {string[]} keys
   * @param {Actor} actor
   * @returns {string|null}
   */
  function refusal(tables, door, actId, keys, actor) {
    const act = tables.acts[actId];
    if (act.needsKey === true && typeof door.key !== 'string') return tables.words.noLock;
    if (act.needsKey === true && !keys.includes(door.key)) return tables.words.needsKey;
    if (!tables.allows) return null;
    const answer = tables.allows(actId, door, actor);
    if (answer === true) return null;
    return typeof answer === 'string' && answer.length > 0 ? answer : tables.words.notAllowed;
  }

  /**
   * The door functions over one set of tables.
   * @param {DoorTables} tables
   * @returns {Object} the members of Kit.doors
   */
  function doorsOver(tables) {
    const { states, acts } = tables;

    /**
     * Every act that can be done from the door's state, each saying whether this actor may do it now. This is the
     * list a page puts in a confirm panel.
     * @param {DoorRow} door
     * @param {Actor} [actor]  absent: someone with no keys
     * @returns {DoorChoice[]} in the order of the acts table
     * @complexity O(acts)
     * @example Kit.doors.choices({ id: 'cellar', x: 3, y: 2, side: 'east', state: 'shut', key: 'iron' })
     *   // [{ act: 'open', label: 'Open', canDo: true }, { act: 'lock', label: 'Lock', canDo: false, why: 'Needs the key' }]
     */
    const choices = (door, actor) => {
      checkDoor(door, states, 'choices');
      const keys = keysOf(actor, 'choices');
      const possible = Object.keys(acts).filter((actId) => acts[actId].from.includes(door.state));
      return possible.map((actId) => {
        const why = refusal(tables, door, actId, keys, actor || NO_ONE);
        return why === null ? { act: actId, label: acts[actId].label, canDo: true } : { act: actId, label: acts[actId].label, canDo: false, why };
      });
    };

    /**
     * The door after an act, as a new row. A refused act returns the same door and why.
     * @param {DoorRow} door
     * @param {string} actId     a key of the acts table
     * @param {Actor} [actor]    absent: someone with no keys
     * @returns {{ok: boolean, door: DoorRow, why?: string}}
     * @throws when the door is not a door row, or the act is not one of the acts table
     * @example Kit.doors.acted(door, 'unlock', { keys: ['iron'] }) // { ok: true, door: { ...door, state: 'shut' } }
     */
    const acted = (door, actId, actor) => {
      checkDoor(door, states, 'acted');
      if (!hasOwn(acts, actId)) fail('acted', 'unknown act ' + shown(actId) + '; fix: use one of ' + Object.keys(acts).join(', ') + ', or add the act with Kit.doors.configured({ acts })');
      const keys = keysOf(actor, 'acted');
      if (!acts[actId].from.includes(door.state)) return { ok: false, door, why: tables.words.wrongState.split(STATE_PLACE).join(states[door.state].label.toLowerCase()) };
      const why = refusal(tables, door, actId, keys, actor || NO_ONE);
      return why === null ? { ok: true, door: { ...door, state: acts[actId].to } } : { ok: false, door, why };
    };

    /**
     * The rows doors with a side add to Kit.edges: each blocks what its state blocks, and carries its state's own
     * fields (a game's "breakDifficulty", say) beside the kit's.
     * @param {DoorRow[]} doors
     * @returns {Array<{x: number, y: number, side: string, blocksSight: boolean, blocksMove: boolean, isDoor: true, id: string, state: string, label: string}>}
     *   label: the door's own, or its state's
     * @complexity O(doors)
     * @example Kit.sight.fov(grid, 1, 1, { radius: 8, blocks, edges: Kit.edges([...walls, ...Kit.doors.edgeRows(doors)]) })
     */
    const edgeRows = (doors) => {
      checkDoors(doors, states, 'edgeRows');
      return doors.filter((door) => door.side !== null).map((door) => ({
        ...ownFieldsOf(states[door.state], STATE_FIELDS),
        x: door.x,
        y: door.y,
        side: door.side,
        blocksSight: states[door.state].blocksSight,
        blocksMove: states[door.state].blocksMove,
        isDoor: true,
        id: door.id,
        state: door.state,
        label: typeof door.label === 'string' ? door.label : states[door.state].label,
      }));
    };

    /**
     * The doors that fill a cell (side null). What each blocks is its state's row: STATES[door.state].
     * @param {DoorRow[]} doors
     * @returns {DoorRow[]}
     * @complexity O(doors)
     */
    const cellDoors = (doors) => {
      checkDoors(doors, states, 'cellDoors');
      return doors.filter((door) => door.side === null);
    };

    /**
     * The door standing on one side of a cell, whichever side of the boundary names it: the east side of (3, 2)
     * and the west side of (4, 2) find the same door. With side null, the door that fills cell (x, y).
     * @param {DoorRow[]} doors
     * @param {number} x
     * @param {number} y
     * @param {'north'|'east'|'south'|'west'|null} side
     * @returns {DoorRow|null} the last such door in the list (as Kit.edges keeps the later row), or null
     * @complexity O(doors + the cells of the rectangle that holds them): it indexes the doors with Kit.edges. To ask
     *   about many boundaries, index once: Kit.edges(Kit.doors.edgeRows(doors)).at(x, y, side)
     */
    const at = (doors, x, y, side) => {
      checkDoors(doors, states, 'at');
      if (!Number.isInteger(x) || !Number.isInteger(y)) fail('at', 'the cell is (' + x + ', ' + y + '); fix: give whole numbers');
      if (side === null) return doors.filter((door) => door.side === null && door.x === x && door.y === y).pop() || null;
      if (!SIDES.includes(side)) fail('at', 'side ' + shown(side) + ' is not a side; fix: use "north", "east", "south", "west", or null for a door that fills its cell');
      const sided = doors.filter((door) => door.side !== null);
      const found = Kit.edges(sided.map((door, index) => ({ x: door.x, y: door.y, side: door.side, index }))).at(x, y, side);
      return found ? sided[found.index] : null;
    };

    /**
     * Why a door read from saved data is refused, or null: its row (doorProblem), then the bounds on its texts and
     * its cell.
     * @param {*} untrusted
     * @param {Object} bounds   LIMITS with a map's own laid over them
     * @returns {string|null} the cause and the fix, in words a person can act on
     */
    const savedDoorProblem = (untrusted, bounds) => {
      const problem = doorProblem(untrusted, states);
      if (problem !== null) return problem;
      const { id, x, y, key, label } = untrusted;
      const name = 'door ' + quoted(id);
      if (!isId(id, bounds.ID_LENGTH)) return 'door id ' + quoted(id) + ' is longer than ' + bounds.ID_LENGTH + ' characters (ID_LENGTH); fix: a shorter id';
      if (x > bounds.COORDINATE_MAX || y > bounds.COORDINATE_MAX) return name + ' is at (' + x + ', ' + y + '), past column or row ' + bounds.COORDINATE_MAX + '; fix: put it on the map';
      if (key !== undefined && key !== null && !isPlainText(key, bounds.KEY_LENGTH)) return name + ' has key ' + quoted(key) + '; fix: plain text of at most ' + bounds.KEY_LENGTH + ' characters (KEY_LENGTH), or null for no lock';
      if (label !== undefined && !isPlainText(label, bounds.LABEL_LENGTH)) return name + ' has label ' + quoted(label) + '; fix: plain text of at most ' + bounds.LABEL_LENGTH + ' characters (LABEL_LENGTH), with no angle brackets or control characters';
      return null;
    };

    /**
     * A door read from saved data, checked, saying why when it is refused.
     * @param {*} untrusted
     * @param {Object} [limits]  LIMITS, or a map's own bounds (COORDINATE_MAX: its largest column or row)
     * @returns {{ok: true, door: DoorRow, why: null} | {ok: false, door: null, why: string}} the door a copy holding
     *   only the known fields; why the cause and the fix, plain text a page may draw as text
     * @complexity O(length of its texts)
     */
    const cleanedOrWhy = (untrusted, limits = LIMITS) => {
      const bounds = { ...LIMITS, ...(isPlainObject(limits) ? limits : {}) };
      const why = savedDoorProblem(untrusted, bounds);
      if (why !== null) return { ok: false, door: null, why };
      const { id, x, y, side, state, key, label } = untrusted;
      const door = { id, x, y, side, state };
      return { ok: true, door: { ...door, ...(key === undefined ? {} : { key }), ...(label === undefined ? {} : { label }) }, why: null };
    };

    /**
     * A door read from saved data, checked: a copy holding only the known fields, or null when any is bad. To
     * say why, use cleanedOrWhy.
     * @param {*} untrusted
     * @param {Object} [limits]  LIMITS, or a map's own bounds (COORDINATE_MAX: its largest column or row)
     * @returns {DoorRow|null}
     * @complexity O(length of its texts)
     */
    const cleaned = (untrusted, limits = LIMITS) => cleanedOrWhy(untrusted, limits).door;

    /**
     * The same functions with a caller's rows laid over these ones.
     * @param {{states?: Object<string, DoorState>, acts?: Object<string, DoorAct>, allows?: AllowsRule}} [options]
     * @returns {Object} the members of Kit.doors, over the merged tables
     * @throws when an option is unknown, a row is malformed or an act names a state that is not in force
     * @example
     * const doors = Kit.doors.configured({
     *   states: { barred: { label: 'Barred', blocksMove: true, blocksSight: true } },
     *   acts: { bar: { label: 'Bar', from: ['shut'], to: 'barred' }, unbar: { label: 'Lift the bar', from: ['barred'], to: 'shut' } },
     *   allows: (act, door, actor) => (act === 'unbar' && !actor.isInside ? 'Barred from the other side' : true),
     * });
     */
    const configured = (options = {}) => doorsOver(tablesOver(tables, options));

    /**
     * What is wrong with a door row under these states, or null.
     * @param {*} door
     * @returns {string|null} the cause and the fix
     */
    const problemOf = (door) => doorProblem(door, states);

    /**
     * The state to tell a viewer who does not own a door in this state: its row's looksLike, or the state itself.
     * A locked door looks shut.
     * @param {string} stateId   a state in force
     * @returns {string} a state in force that looks like itself
     * @throws when the state is not one in force
     * @complexity O(1)
     * @example Kit.doors.lookOf('locked') // 'shut'
     */
    const lookOf = (stateId) => {
      if (!hasOwn(states, stateId)) fail('lookOf', 'unknown state ' + quoted(stateId) + '; fix: use one of ' + Object.keys(states).join(', ') + ', or add the state with Kit.doors.configured({ states })');
      const look = states[stateId].looksLike;
      return look === undefined ? stateId : look;
    };

    /**
     * A state row's own fields, the game's (everything but STATE_FIELDS), as Kit.mapMake.boardOf puts them on the
     * cell a door fills.
     * @param {string} stateId   a state in force
     * @returns {Object}
     */
    const stateOwnFields = (stateId) => ownFieldsOf(states[stateId], STATE_FIELDS);

    return {
      STATES: states, ACTS: acts, WORDS: tables.words, LIMITS, SIDES, choices, acted, edgeRows, cellDoors, at, cleaned, cleanedOrWhy, configured, problemOf, lookOf, stateOwnFields,
      isId, isPlainText, quoted, isPlainObject, plainDataProblem, frozenCopy, ownFieldsOf, ownFieldsProblem,
    };
  }

  Kit.doors = doorsOver({ states: STATES, acts: ACTS, allows: null, words: WORDS });
})();
