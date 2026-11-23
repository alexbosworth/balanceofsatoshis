const {equal} = require('node:assert').strict;
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const {decodeCbor} = require('./../../encryption');
const decryptWithSecret = require('./../../encryption/decrypt_with_secret');
const encryptToSecret = require('./../../encryption/encrypt_to_secret');

const bufferAsHex = buffer => buffer.toString('hex');
const plain = bufferAsHex(Buffer.alloc(100, 3));
const secret = bufferAsHex(Buffer.alloc(32, 1));
const shortTagLength = 4;

const tests = [
  {
    args: {tag: bufferAsHex(Buffer.alloc(8))},
    description: 'An auth tag that is not a buffer is not accepted',
    error: [400, 'ExpectedAuthTagToDecryptWithSecret'],
  },
  {
    args: {tag_length: shortTagLength},
    description: 'A shortened auth tag is not accepted',
    error: [400, 'ExpectedFullLengthAuthTagToDecryptWithSecret'],
  },
  {
    args: {secret: bufferAsHex(Buffer.alloc(32, 2))},
    description: 'A different secret does not decrypt the data',
    error: [503, 'FailedToDecryptMessage'],
  },
  {
    args: {},
    description: 'Encrypted data is decrypted with the secret',
    expected: {plain},
  },
];

tests.forEach(({args, description, error, expected}) => {
  return test(description, async () => {
    const {cipher} = await encryptToSecret({plain, secret});

    const encryption = decodeCbor({cbor: cipher}).value;

    const decrypting = decryptWithSecret({
      encrypted: encryption.encrypted,
      iv: encryption.iv,
      salt: encryption.salt,
      secret: args.secret || secret,
      settings: encryption.settings,
      tag: args.tag || encryption.tag.subarray(0, args.tag_length),
    });

    if (!!error) {
      await rejects(decrypting, err => {
        const [code, message] = err;

        equal(code, error[0], 'Got expected error code');
        equal(message, error[1], 'Got expected error message');

        return true;
      });
    } else {
      equal((await decrypting).plain, expected.plain, 'Got the plain data');
    }

    return;
  });
});
