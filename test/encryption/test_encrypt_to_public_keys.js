const {equal} = require('node:assert').strict;
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const {encryptToPublicKeys} = require('./../../encryption');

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
          return cbk(Buffer.from('cipher'));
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
    description: 'A plain text to encrypt required',
    error: [400, 'ExpectedPlainTextToEncrypt'],
  },
  {
    args: {plain: 'plain'},
    description: 'A spawn function to encrypt required',
    error: [400, 'ExpectedSpawnFunctionToEncryptToPublicKeys'],
  },
  {
    args: {plain: 'plain', spawn: makeSpawn({})},
    description: 'A set of recipients to encrypt to required',
    error: [400, 'ExpectedRecipientOfEncryptedData'],
  },
  {
    args: {plain: 'plain', spawn: makeSpawn({}), to: []},
    description: 'A recipient to encrypt to required',
    error: [400, 'ExpectedRecipientOfEncryptedData'],
  },
  {
    args: {plain: 'plain', spawn: makeSpawn({is_error: true}), to: ['to']},
    description: 'Encryption error passed back',
    error: [503, 'EncryptingErr', {err: 'err'}],
  },
  {
    args: {
      plain: 'plain',
      spawn: makeSpawn({is_failing_start: true}),
      to: ['to'],
    },
    description: 'A failure to start encrypting is passed back',
    error: [503, 'EncryptingErr', {err: 'err'}],
  },
  {
    args: {plain: 'plain', spawn: makeSpawn({code: 2}), to: ['to']},
    description: 'An encryption that exits with a failure code is an error',
    error: [503, 'EncryptingExitedWithFailure', {code: 2, signal: undefined}],
  },
  {
    args: {
      plain: 'plain',
      spawn: makeSpawn({is_failing_write: true}),
      to: ['to'],
    },
    description: 'A failure to write what to encrypt is an error',
    error: [503, 'FailedToWritePlainTextToEncrypt', {err: 'err'}],
  },
  {
    args: {plain: 'plain', spawn: makeSpawn({is_no_data: true}), to: ['to']},
    description: 'An encryption that has no output is an error',
    error: [503, 'ExpectedEncryptedOutputFromEncrypting'],
  },
  {
    args: {plain: 'plain', spawn: makeSpawn({}), to: ['to']},
    description: 'Cipher text is returned from plain text',
    expected: {cipher: 'cipher'},
  },
];

tests.forEach(({args, description, error, expected}) => {
  return test(description, async () => {
    if (!!error) {
      await rejects(encryptToPublicKeys(args), error, 'Got expected error');
    } else {
      const {cipher} = await encryptToPublicKeys(args);

      equal(cipher, expected.cipher, 'Got expected cipher output');
    }

    return;
  });
});
