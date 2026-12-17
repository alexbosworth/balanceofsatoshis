const {bold} = require('colorette');
const {dim} = require('colorette');
const {green} = require('colorette');

const emptyTokens = ' ';
const level0 = 1e3;
const level1 = 1e6;
const level2 = 4294967;
const tokensAsBigTokens = tokens => (tokens / 1e8).toFixed(8);

/** Format liquidity with a peer for display

  {
    [is_monochrome]: <Avoid Applying Colors Bool>
    tokens: <Liquidity Tokens Number>
    usable: <Liquidity That Is Not Held In Reserve Tokens Number>
  }

  @returns
  {
    display: <Display Formatted Liquidity String>
  }
*/
module.exports = args => {
  // Exit early and display nothing when there is no liquidity
  if (!args.tokens) {
    return {display: emptyTokens};
  }

  const amount = tokensAsBigTokens(args.tokens);

  // Exit early and avoid styles when in monochrome mode
  if (!!args.is_monochrome) {
    return {display: amount};
  }

  // The full amount is shown, but it stands out by how much of it can be
  // used: a balance that is all channel reserve cannot be moved
  if (args.usable < level0) {
    return {display: dim(amount)};
  }

  if (args.usable < level1) {
    return {display: amount};
  }

  if (args.usable < level2) {
    return {display: green(amount)};
  }

  return {display: bold(green(amount))};
};
