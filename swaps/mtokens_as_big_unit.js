const fractionDigits = 3;
const mtokensPerBigUnit = BigInt(1e11);
const precision = 11;

/** Format an exact amount of millitokens in big units

  {
    mtokens: <Millitokens String>
  }

  @returns
  {
    amount: <Big Unit Amount String>
  }
*/
module.exports = ({mtokens}) => {
  const big = BigInt(mtokens) / mtokensPerBigUnit;
  const rest = BigInt(mtokens) % mtokensPerBigUnit;

  const decimals = rest.toString().padStart(precision, '0');

  const fraction = decimals.slice(-fractionDigits);

  // Exit early when there is a fraction of a token: it adds 3 decimal places
  if (!!Number(fraction)) {
    return {amount: `${big}.${decimals}`};
  }

  return {amount: `${big}.${decimals.slice(Number(), -fractionDigits)}`};
};
