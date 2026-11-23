const asyncAuto = require('async/auto');
const {returnResult} = require('asyncjs-util');

/** Decrypt ciphertext that has been encrypted to GPG keys

  {
    cipher: <Encrypted Text String>
    spawn: <Spawn Function>
  }

  @returns via cbk or Promise
  {
    clear: <Clear Text String>
  }
*/
module.exports = ({cipher, spawn}, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!cipher) {
          return cbk([400, 'ExpectedCiphertextToDecrypt']);
        }

        if (!spawn) {
          return cbk([400, 'ExpectedSpawnFunctionToDecryptCiphertext']);
        }

        return cbk();
      },

      // Decrypt the ciphertext
      decrypt: ['validate', ({}, cbk) => {
        const datas = [];
        const decrypt = spawn('gpg', ['-d']);
        const writeErrors = [];

        decrypt.stdin.setEncoding('utf-8');

        // Stop listening when failing so that there is only a single result
        const failed = err => {
          decrypt.removeAllListeners();

          return cbk([503, 'DecryptionFail', {err}]);
        };

        decrypt.on('error', failed);

        // A failed write can come after gpg closes, so it is not a result
        decrypt.stdin.on('error', err => writeErrors.push(err));

        decrypt.stdout.on('data', data => datas.push(data));
        decrypt.stdout.on('error', failed);

        // The output is complete and the result is known when gpg closes
        decrypt.on('close', (code, signal) => {
          // Exit early when gpg did not finish decrypting
          if (!!code || !!signal) {
            return cbk([503, 'DecryptionExitedWithFailure', {code, signal}]);
          }

          const [err] = writeErrors;

          // Exit early when gpg did not get everything it was sent
          if (!!err) {
            return cbk([503, 'FailedToWriteCiphertextToDecrypt', {err}]);
          }

          if (!datas.length) {
            return cbk([503, 'FailedToDecrypt']);
          }

          return cbk(null, {
            clear: Buffer.concat(datas).toString('utf8').trim(),
          });
        });

        decrypt.stdin.write(`${cipher}`);

        decrypt.stdin.end();

        return;
      }],
    },
    returnResult({reject, resolve, of: 'decrypt'}, cbk));
  });
};
