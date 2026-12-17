const {createHash} = require('node:crypto');

const {componentsOfTransaction} = require('@alexbosworth/blockchain');
const {idForTransaction} = require('@alexbosworth/blockchain');
const {numberAsCompactInt} = require('@alexbosworth/blockchain');
const {transactionFromComponents} = require('@alexbosworth/blockchain');

const bufferAsHex = buffer => buffer.toString('hex');
const coinbaseVout = 0xffffffff;
const commitmentPrefix = '6a24aa21a9ed';
const {concat} = Buffer;
const hash256 = n => sha256(sha256(n));
const headerByteLength = 80;
const hexAsBuffer = hex => Buffer.from(hex, 'hex');
const isEven = n => !(n % 2);
const merkleRootStartIndex = 36;
const nullHash = Buffer.alloc(32);
const sha256 = preimage => createHash('sha256').update(preimage).digest();
const spendable = '51';

/** Make a block that has transactions in it

  {
    transactions: [<Raw Transaction Hex String>]
  }

  @returns
  {
    block: <Raw Block Hex String>
  }
*/
module.exports = ({transactions}) => {
  // The root of a merkle tree: an odd hash out is paired with itself
  const rootOf = hashes => {
    // Exit early when the root is reached
    if (hashes.length === [hashes].length) {
      return hashes[0];
    }

    const parents = hashes.map((left, i) => {
      const right = hashes[i + [left].length] || left;

      return isEven(i) ? hash256(concat([left, right])) : undefined;
    });

    return rootOf(parents.filter(n => !!n));
  };

  const hasWitness = transactions.some(transaction => {
    const {inputs} = componentsOfTransaction({transaction});

    return inputs.some(n => !!n.witness && !!n.witness.length);
  });

  // The hash of a transaction is its id in reversed byte order
  const hashOf = transaction => {
    return hexAsBuffer(idForTransaction({transaction}).id).reverse();
  };

  // Witness data is committed to in a tree that has no coinbase hash
  const witnesses = transactions.map(n => hash256(hexAsBuffer(n)));

  const witnessRoot = rootOf([nullHash].concat(witnesses));

  const commitment = hash256(concat([witnessRoot, nullHash]));

  // A block starts with a coinbase, which commits to any witness data
  const coinbase = transactionFromComponents({
    inputs: [{
      id: bufferAsHex(nullHash),
      script: '',
      sequence: coinbaseVout,
      vout: coinbaseVout,
      witness: hasWitness ? [bufferAsHex(nullHash)] : undefined,
    }],
    locktime: 0,
    outputs: [{
      script: `${commitmentPrefix}${bufferAsHex(commitment)}`,
      tokens: 0,
    },
    {
      script: spendable,
      tokens: 0,
    }],
    version: 2,
  });

  const all = [coinbase.transaction].concat(transactions);

  const header = Buffer.alloc(headerByteLength);

  // The header commits to the transactions
  rootOf(all.map(hashOf)).copy(header, merkleRootStartIndex);

  const block = concat([
    header,
    numberAsCompactInt({number: all.length}).encoded,
    ...all.map(hexAsBuffer),
  ]);

  return {block: bufferAsHex(block)};
};
