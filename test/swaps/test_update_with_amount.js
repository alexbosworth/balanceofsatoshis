const {deepEqual} = require('node:assert').strict;
const test = require('node:test');

const updateWithAmount = require('./../../swaps/update_with_amount');

const fractionRequest = 'lnbc10005n1p54twgqpp5qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq9qrsqqdqzvssp5zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zygsnp4qvdcf32k0vfxgsyet5ldt246q4jaw8scx3sysx0lnstlt6w4m5rc7cqzzsluf7r950m5n43a46qgzys3xnx35ywwemfx9ggdutm477uvkqant3n9ejsfeacd9djhfk8jqmkf0eavdw2nsg228c4yydgxukal9xngqq022njs';
const noAmountRequest = 'lnbc1pvjluezpp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdpl2pkx2ctnv5sxxmmwwd5kgetjypeh2ursdae8g6twvus8g6rfwvs8qun0dfjkxaq8rkx3yf5tcsyz3d73gafnh3cax9rn449d9p5uxz9ezhhypd0elx87sjle52x86fux2ypatgddc6k63n7erqz25le42c4u4ecky03ylcqca784w';
const request = 'lnbc20m1pvjluezpp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqhp58yjmdan79s6qqdhdzgynm4zwqd5d7xmw5fk98klysy043l2ahrqsfpp3qjmp7lwpagxun9pygexvgpjdc4jdj85fr9yq20q82gphp2nflc7jtzrcazrra7wwgzxqc8u7754cdlpfrmccae92qgzqvzq2ps8pqqqqqqpqqqqq9qqqvpeuqafqxu92d8lr6fvg0r5gv0heeeqgcrqlnm6jhphu9y00rrhy4grqszsvpcgpy9qqqqqqgqqqqq7qqzqj9n4evl6mr5aj9f58zp6fyjzup6ywn3x6sk8akg5v4tgn2q8g4fhx05wf6juaxu9760yp46454gpg5mtzgerlzezqcqvjnhjh8z3g2qqdhhwkj';

const tests = [
  {
    args: {update: {external_pay_deposit_request: request}},
    description: 'A deposit to pay is shown with its amount',
    expected: {
      update: {
        amount_to_pay: '0.02000000',
        external_pay_deposit_request: request,
      },
    },
  },
  {
    args: {
      update: {
        external_funding_pay_to_fund_swap_offchain: request,
        must_be_in_through: 'peer',
      },
    },
    description: 'Funding to pay is shown with its amount',
    expected: {
      update: {
        amount_to_pay: '0.02000000',
        external_funding_pay_to_fund_swap_offchain: request,
        must_be_in_through: 'peer',
      },
    },
  },
  {
    args: {update: {external_pay_deposit_request: fractionRequest}},
    description: 'An amount with a fraction of a token is shown exactly',
    expected: {
      update: {
        amount_to_pay: '0.00001000500',
        external_pay_deposit_request: fractionRequest,
      },
    },
  },
  {
    args: {update: {external_pay_deposit_request: noAmountRequest}},
    description: 'A request with no amount is shown as it is',
    expected: {update: {external_pay_deposit_request: noAmountRequest}},
  },
  {
    args: {update: {external_pay_deposit_request: 'request'}},
    description: 'A request that cannot be read is shown as it is',
    expected: {update: {external_pay_deposit_request: 'request'}},
  },
  {
    args: {update: {waiting_for_swap_funding: true}},
    description: 'An update that asks for no payment is not changed',
    expected: {update: {waiting_for_swap_funding: true}},
  },
];

tests.forEach(({args, description, expected}) => {
  return test(description, () => {
    deepEqual(updateWithAmount(args), expected, 'Got expected update');

    return;
  });
});
