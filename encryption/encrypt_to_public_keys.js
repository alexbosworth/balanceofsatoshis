const asyncAuto = require('async/auto');
const {returnResult} = require('asyncjs-util');

const flatten = arr => [].concat(...arr);
const {isArray} = Array;

/** Encrypt a string using a spawned GPG

  {
    plain: <Plain Clear Text String>
    spawn: <Spawn Process Function>
    to: [<Encrypt To Recipient String>]
  }

  @returns via cbk or Promise
  {
    cipher: <Armored Encrypted Text String>
  }
*/
module.exports = ({plain, spawn, to}, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!plain) {
          return cbk([400, 'ExpectedPlainTextToEncrypt']);
        }

        if (!spawn) {
          return cbk([400, 'ExpectedSpawnFunctionToEncryptToPublicKeys']);
        }

        if (!isArray(to) || !to.length) {
          return cbk([400, 'ExpectedRecipientOfEncryptedData']);
        }

        return cbk();
      },

      // Encrypt plain text
      encrypt: ['validate', ({}, cbk) => {
        const datas = [];

        const recipients = to
          .map(n => n.replace(/\s/g, ''))
          .map(n => (['--recipient', n]));

        const encrypt = spawn('gpg', ['-ea'].concat(flatten(recipients)));
        const writeErrors = [];

        encrypt.stdin.setEncoding('utf-8');

        // Stop listening when failing so that there is only a single result
        const failed = err => {
          encrypt.removeAllListeners();

          return cbk([503, 'EncryptingErr', {err}]);
        };

        encrypt.on('error', failed);

        // A failed write can come after gpg closes, so it is not a result
        encrypt.stdin.on('error', err => writeErrors.push(err));

        encrypt.stdout.on('data', data => datas.push(data));
        encrypt.stdout.on('error', failed);

        // The output is complete and the result is known when gpg closes
        encrypt.on('close', (code, signal) => {
          // Exit early when gpg did not finish encrypting
          if (!!code || !!signal) {
            return cbk([503, 'EncryptingExitedWithFailure', {code, signal}]);
          }

          const [err] = writeErrors;

          // Exit early when gpg did not get everything it was sent
          if (!!err) {
            return cbk([503, 'FailedToWritePlainTextToEncrypt', {err}]);
          }

          // Exit early when there is no encrypted output
          if (!datas.length) {
            return cbk([503, 'ExpectedEncryptedOutputFromEncrypting']);
          }

          return cbk(null, {
            cipher: Buffer.concat(datas).toString('utf8').trim(),
          });
        });

        encrypt.stdin.write(`${plain}\n`);

        encrypt.stdin.end();

        return;
      }],
    },
    returnResult({reject, resolve, of: 'encrypt'}, cbk));
  });
};
