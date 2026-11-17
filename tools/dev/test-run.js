/**
 * A test runner for the tools' own test files: runs each test, counts those that pass, and when one fails says
 * which.
 *
 * Owns:  running a test body, the line printed for it, stopping at the first failure, and the exit code.
 * Does not own: the tests, or assertions (node's assert).
 *
 * Why it stops by setting the exit code and never by exiting: a process that exits straight after writing to a
 * pipe can lose what it wrote (seen on macOS: the last line of a failing run was gone), and the last line is
 * what `node tools/dev.js check` shows for the row. So after a failure every later test is skipped, the process
 * ends by itself, and its last line names the test that failed.
 */

/**
 * @param {Object} [options]
 * @param {function(string): void} [options.log]       where lines go; default: console.log
 * @param {function(number): void} [options.setExitCode]  default: sets process.exitCode
 * @returns {{test: function(string, function(): void): void, later: function(string, function(): Promise<*>): void, done: function(): Promise<number>}}
 *   `test` runs a body now; `later` queues one that returns a promise, each after the one before; `done` waits
 *   for those, prints the last line and resolves with how many passed
 */
const createRunner = ({ log = console.log, setExitCode = (code) => (process.exitCode = code) } = {}) => {
  let passed = 0;
  /** @type {string|null} */ let failedName = null;
  let pending = Promise.resolve();
  const pass = (name) => {
    passed += 1;
    log('  ok  ' + name);
  };
  const fail = (name, error) => {
    failedName = name;
    setExitCode(1);
    log(error && error.stack ? error.stack : String(error));
    log('  FAIL ' + name);
  };
  const test = (name, run) => {
    if (failedName !== null) return;
    try {
      run();
    } catch (error) {
      fail(name, error);
      return;
    }
    pass(name);
  };
  const later = (name, run) => {
    pending = pending.then(() => {
      if (failedName !== null) return undefined;
      return Promise.resolve()
        .then(run)
        .then(() => pass(name), (error) => fail(name, error));
    });
  };
  const done = () =>
    pending.then(() => {
      log(failedName === null ? passed + ' tests passed' : 'FAILED: ' + failedName + ' (after ' + passed + ' passed)');
      return passed;
    });
  return { test, later, done };
};

module.exports = { createRunner };
