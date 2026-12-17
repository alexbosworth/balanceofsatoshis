const {formatTokens} = require('ln-sync');

const {feePaidHeading} = require('./constants');
const {feePaidTotalsHeading} = require('./constants');
const {feeRateHeading} = require('./constants');
const {feeRateTotalsHeading} = require('./constants');

const asTokens = mtokens => Number(BigInt(mtokens) / BigInt(1e3));
const formatFiat = (amount, fiat) => `${amount.toFixed(2)} ${fiat}`;
const {isArray} = Array;
const otherRates = 'Other';
const percent = rate => `${(rate / 1e4).toFixed(2)}%`;
const rateDivisor = BigInt(1e6);
const sumOf = arr => arr.reduce((sum, n) => sum + n, Number());
const sumOfBig = arr => arr.reduce((sum, n) => sum + BigInt(n), BigInt(0));
const tokensAsBigUnit = tokens => (tokens / 1e8).toFixed(8);

/** Table rows for groups of forwards that paid similar fee rates

  {
    [fiat]: <Fiat Currency Of Amounts String>
    groups: [{
      count: <Forwards Count Number>
      fee: <Total Fee Earned Amount Number>
      fee_mtokens: <Total Fee Earned Millitokens String>
      [is_other]: <Group Is The Forwards That Are In No Other Group Bool>
      [max_rate]: <Highest Usual Fee Rate Of Group Parts Per Million Number>
      median_rate: <Median Fee Rate Of Group Parts Per Million Number>
      [min_rate]: <Lowest Usual Fee Rate Of Group Parts Per Million Number>
      mtokens: <Total Forwarded Millitokens String>
      tokens: <Total Forwarded Amount Number>
    }]
    [is_paid]: <Groups Are Of Payments Sent And Not Of Forwards Bool>
    [median_rate]: <Median Fee Rate Of Forwards Parts Per Million Number>
  }

  @throws
  <Error>

  @returns
  {
    rows: [[<Table Cell String>]]
    summary: [[<Table Cell String>]]
  }
*/
module.exports = args => {
  if (!isArray(args.groups)) {
    throw new Error('ExpectedArrayOfGroupsForFeeRateRows');
  }

  // A fee rate in parts per million and as a percentage
  const shown = rate => {
    return rate === undefined ? String() : `${rate} (${percent(rate)})`;
  };

  // The fee rate that a set of forwards paid overall
  const average = (fee, mtokens) => {
    // Exit early when nothing was forwarded
    if (!BigInt(mtokens)) {
      return String();
    }

    return shown(Number(BigInt(fee) * rateDivisor / BigInt(mtokens)));
  };

  // Fee amounts are small, so they are shown in full
  const earned = (fee, mtokens) => {
    // Exit early when the fee is a fiat amount
    if (!!args.fiat) {
      return formatFiat(fee, args.fiat);
    }

    return tokensAsBigUnit(asTokens(mtokens));
  };

  const forwarded = (amount, mtokens) => {
    // Exit early when the amount is a fiat amount
    if (!!args.fiat) {
      return formatFiat(amount, args.fiat);
    }

    return formatTokens({tokens: asTokens(mtokens)}).display;
  };

  const rows = args.groups.map(group => {
    const isSingleRate = group.max_rate === group.min_rate;
    const range = `${group.min_rate}-${group.max_rate}`;

    const rates = isSingleRate ? String(group.min_rate) : range;

    return [
      !!group.is_other ? otherRates : rates,
      average(group.fee_mtokens, group.mtokens),
      shown(group.median_rate),
      forwarded(group.tokens, group.mtokens),
      earned(group.fee, group.fee_mtokens),
      String(group.count),
    ];
  });

  const fees = sumOfBig(args.groups.map(n => n.fee_mtokens)).toString();
  const total = sumOfBig(args.groups.map(n => n.mtokens)).toString();

  // The totals are in the order of the columns of the rows
  const totals = [
    average(fees, total),
    shown(args.median_rate),
    forwarded(sumOf(args.groups.map(n => n.tokens)), total),
    earned(sumOf(args.groups.map(n => n.fee)), fees),
    String(sumOf(args.groups.map(n => n.count))),
  ];

  // Payments have fees that were paid, forwards have fees that were earned
  const heading = !!args.is_paid ? feePaidHeading : feeRateHeading;
  const sums = !!args.is_paid ? feePaidTotalsHeading : feeRateTotalsHeading;

  return {rows: [heading].concat(rows), summary: [sums, totals]};
};
