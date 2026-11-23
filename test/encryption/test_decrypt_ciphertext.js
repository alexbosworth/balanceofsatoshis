const {equal} = require('node:assert').strict;
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const {decryptCiphertext} = require('./../../encryption');

const makeSpawn = args => {
  return () => {
    return {
      on: (event, cbk) => {
        if (!!args.is_failing_start && event === 'error') {
          return cbk('err');
        }

        if (!args.is_failing_start && !args.is_error && event === 'close') {
          return cbk(args.code, args.signal);
        }

        return;
      },
      removeAllListeners: () => {},
      stdout: {on: (event, cbk) => {
        if (!!args.is_error && event === 'error') {
          return cbk('err');
        }

        if (!args.is_error && !args.is_no_data && event === 'data') {
          return cbk(Buffer.from('clear'));
        }

        return;
      }},
      stdin: {
        end: () => {},
        on: (event, cbk) => {
          if (!!args.is_failing_write && event === 'error') {
            return cbk('err');
          }

          return;
        },
        setEncoding: () => {},
        write: () => {},
      },
    };
  };
};

const tests = [
  {
    args: {},
    description: 'A cipher text to decrypt required',
    error: [400, 'ExpectedCiphertextToDecrypt'],
  },
  {
    args: {cipher: 'cipher'},
    description: 'A spawn function to decrypt required',
    error: [400, 'ExpectedSpawnFunctionToDecryptCiphertext'],
  },
  {
    args: {cipher: 'cipher', spawn: makeSpawn({is_error: true})},
    description: 'A decryption fail error is passed back',
    error: [503, 'DecryptionFail', {err: 'err'}],
  },
  {
    args: {cipher: 'cipher', spawn: makeSpawn({is_failing_start: true})},
    description: 'A failure to start decrypting is passed back',
    error: [503, 'DecryptionFail', {err: 'err'}],
  },
  {
    args: {cipher: 'cipher', spawn: makeSpawn({code: 2})},
    description: 'A decryption that exits with a failure code is an error',
    error: [503, 'DecryptionExitedWithFailure', {code: 2, signal: undefined}],
  },
  {
    args: {cipher: 'cipher', spawn: makeSpawn({signal: 'SIGTERM'})},
    description: 'A decryption that is stopped by a signal is an error',
    error: [
      503,
      'DecryptionExitedWithFailure',
      {code: undefined, signal: 'SIGTERM'},
    ],
  },
  {
    args: {cipher: 'cipher', spawn: makeSpawn({is_failing_write: true})},
    description: 'A failure to write what to decrypt is an error',
    error: [503, 'FailedToWriteCiphertextToDecrypt', {err: 'err'}],
  },
  {
    args: {cipher: 'cipher', spawn: makeSpawn({is_no_data: true})},
    description: 'A decryption fail error is passed back on no data returned',
    error: [503, 'FailedToDecrypt'],
  },
  {
    args: {cipher: 'cipher', spawn: makeSpawn({})},
    description: 'A clear text result is returned',
    expected: {clear: 'clear'},
  },
];

tests.forEach(({args, description, error, expected}) => {
  return test(description, async () => {
    if (!!error) {
      await rejects(decryptCiphertext(args), error, 'Got expected error');
    } else {
      const {clear} = await decryptCiphertext(args);

      equal(clear, expected.clear, 'Got expected clear text output');
    }

    return;
  });
});
