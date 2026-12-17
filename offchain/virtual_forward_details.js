const {createHash} = require('crypto');

const {decodeTlvStream} = require('bolt01');
const {decryptPaymentOnion} = require('bolt04');
const {pointMultiply} = require('tiny-secp256k1');

const ephemeralKey = onion => onion.slice(2, 68);
const hexAsBuffer = hex => Buffer.from(hex, 'hex');
const hexAsMtokens = hex => BigInt(`0x${hex || '00'}`).toString();
const hexAsNumber = hex => Number(BigInt(`0x${hex || '00'}`));
const maxAmountHexLength = 16;
const maxCltvHexLength = 8;
const nonce = data => data.slice(0, 64);
const total = data => data.slice(64);
const sha256 = n => createHash('sha256').update(n).digest('hex');
const typeAmount = '2';
const typeCltv = '4';
const typePaymentData = '8';

/** Get the details of a forward that is sent on to a virtual node

  {
    hash: <Payment Hash Hex String>
    onion: <Onion Packet To Forward Hex String>
    private_key: <Virtual Node Private Key Hex String>
  }

  @throws
  <Error>

  @returns
  {
    is_final: <Virtual Node Is Final Hop Bool>
    [mtokens]: <Millitokens The Onion Says To Receive String>
    [payment]: <Payment Nonce Hex String>
    secret: <Virtual Node Onion Shared Secret Hex String>
    [timeout]: <CLTV Timeout Height The Onion Says To Receive Number>
    [total_mtokens]: <Total Millitokens Of All Payment Parts String>
  }
*/
module.exports = args => {
  if (!args.hash) {
    throw new Error('ExpectedPaymentHashToGetVirtualForwardDetails');
  }

  if (!args.onion) {
    throw new Error('ExpectedOnionPacketToGetVirtualForwardDetails');
  }

  if (!args.private_key) {
    throw new Error('ExpectedPrivateKeyToGetVirtualForwardDetails');
  }

  // The onion key follows the version byte
  const publicKey = hexAsBuffer(ephemeralKey(args.onion));

  const point = pointMultiply(publicKey, hexAsBuffer(args.private_key), true);

  const secret = sha256(point);

  // An onion that is not for the virtual node fails to decrypt
  const decrypted = decryptPaymentOnion({
    onion: args.onion,
    payment_hash: args.hash,
    shared_secret: secret,
  });

  const {records} = decodeTlvStream({encoded: decrypted.payload});

  // An amount or a timeout that is too long to be a valid number is ignored,
  // a failure that reports the amount cannot be made for such an onion
  const amount = records.find(({type, value}) => {
    return type === typeAmount && value.length <= maxAmountHexLength;
  });

  const cltv = records.find(({type, value}) => {
    return type === typeCltv && value.length <= maxCltvHexLength;
  });

  const data = records.find(n => n.type === typePaymentData);

  return {
    secret,
    is_final: !decrypted.onion,
    mtokens: !amount ? undefined : hexAsMtokens(amount.value),
    payment: !data ? undefined : nonce(data.value),
    timeout: !cltv ? undefined : hexAsNumber(cltv.value),
    total_mtokens: !data ? undefined : hexAsMtokens(total(data.value)),
  };
};
