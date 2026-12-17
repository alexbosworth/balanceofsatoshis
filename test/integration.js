const {join} = require('node:path');
const {readdirSync} = require('node:fs');
const {run} = require('node:test');
const {spec} = require('node:test/reporters');

const asyncAuto = require('async/auto');
const asyncify = require('async/asyncify');
const {cleanUpLightningClusters} = require('ln-docker-daemons');
const {prepareLightningClusters} = require('ln-docker-daemons');

const concurrency = 3;
const failureExitCode = 1;
const {keys} = Object;
const signalExitCodes = {SIGINT: 130, SIGTERM: 143};
const specs = [{size: 2}, {capacity: 1e6, size: 2}];
const timeout = 1000 * 60 * 5;

const dirs = ['integration'];

const asPath = file => join(file.path || file.parentPath, file.name);
const flatten = arr => [].concat(...arr);

const all = flatten(dirs.map(dir => {
  return readdirSync(join(__dirname, dir), {withFileTypes: true}).map(asPath);
}));

// Test files can be given to run only those, instead of every test file
const [,, ...picked] = process.argv;

const files = !picked.length ? all : picked;

const started = {abort: new AbortController()};

// Remove the templates and what the tests left in Docker when interrupted
keys(signalExitCodes).forEach(signal => {
  return process.once(signal, () => {
    const exit = () => cleanUpLightningClusters({}, () => {
      return process.exit(signalExitCodes[signal]);
    });

    started.is_interrupted = true;

    // Exit early when no test files were started
    if (!started.tests) {
      return exit();
    }

    // The test files stop, and their processes are all gone at beforeExit
    process.once('beforeExit', exit);

    return started.abort.abort();
  });
});

asyncAuto({
  // Most tests use a cluster of 2 nodes, with or without a channel: a
  // template of each is built once, and each of those tests restores a copy
  // instead of making a new cluster. The wallets of the templates are made
  // to unlock quickly, with an LND image that is built on the first run
  prepare: cbk => {
    return prepareLightningClusters({specs, is_lowscrypt: true}, cbk);
  },

  // Start the test files
  tests: ['prepare', asyncify(({}) => {
    started.tests = run({
      concurrency,
      files,
      timeout,
      signal: started.abort.signal,
    });

    return started.tests;
  })],

  // Wait for the test files to finish
  finish: ['tests', ({tests}, cbk) => {
    // A run of test files does not fail the process when a test fails
    tests.on('test:fail', () => process.exitCode = failureExitCode);

    tests.compose(spec).pipe(process.stdout);

    return tests.once('end', () => {
      // Exit early when interrupted, the interruption cleans up afterwards
      if (!!started.is_interrupted) {
        return;
      }

      return cbk();
    });
  }],

  // Remove the templates and what the tests left in Docker
  cleanUp: ['finish', ({}, cbk) => cleanUpLightningClusters({}, cbk)],
},
err => {
  // Exit early when the run went through
  if (!err) {
    return;
  }

  // The run failed to start or to clean up, so what was made is removed
  return cleanUpLightningClusters({}, () => {
    console.error(err);

    process.exitCode = failureExitCode;
  });
});
