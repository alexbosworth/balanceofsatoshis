const {parsePaymentRequest} = require('ln-service');

const {externalPayUpdates} = require('./constants');
const mtokensAsBigUnit = require('./mtokens_as_big_unit');

/** Add the amount to pay to a swap update that asks for a request to be paid

  {
    update: <Swap Update Object>
  }

  @returns
  {
    update: <Swap Update With Amount To Pay Object>
  }
*/
module.exports = ({update}) => {
  const type = externalPayUpdates.find(n => !!update[n]);

  // Exit early when the update does not ask for a request to be paid
  if (!type) {
    return {update};
  }

  try {
    parsePaymentRequest({request: update[type]});
  } catch (err) {
    // The request is still shown when its amount cannot be read
    return {update};
  }

  const {mtokens} = parsePaymentRequest({request: update[type]});

  // Exit early when the request does not ask for an amount
  if (!BigInt(mtokens || Number())) {
    return {update};
  }

  // The exact amount is shown, with any fraction of a token
  const {amount} = mtokensAsBigUnit({mtokens});

  return {update: {...update, amount_to_pay: amount}};
};
