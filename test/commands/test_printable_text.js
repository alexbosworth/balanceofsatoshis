const {equal} = require('node:assert').strict;
const test = require('node:test');

const {createColors} = require('colorette');

const printableText = require('./../../commands/printable_text');

const {bold, gray, green, greenBright} = createColors({useColor: true});

const tests = [
  {
    args: {text: 'alias'},
    description: 'Regular text is not changed',
    expected: {printable: 'alias'},
  },
  {
    args: {text: 'first line\n\tsecond line 🤖'},
    description: 'Lines, tabs and emoji are kept',
    expected: {printable: 'first line\n\tsecond line 🤖'},
  },
  {
    args: {text: greenBright('alias')},
    description: 'Colors are removed',
    expected: {printable: '[92malias[39m'},
  },
  {
    args: {is_keeping_colors: true, text: bold(green(gray('alias')))},
    description: 'Colors that are used in output are kept when keeping colors',
    expected: {printable: bold(green(gray('alias')))},
  },
  {
    args: {
      is_keeping_colors: true,
      text: '\u001b[30m\u001b[40mblack\u001b[0m\u001b[5mblink\u001b[38;5;0m',
    },
    description: 'Styles that are not used in output are removed',
    expected: {printable: '[30m[40mblack[0m[5mblink[38;5;0m'},
  },
  {
    args: {
      is_keeping_colors: true,
      text: 'shown\u001b[8mhidden\u001b[08mhidden\u001b[008mhidden',
    },
    description: 'Hiding text is removed',
    expected: {printable: 'shown[8mhidden[08mhidden[008mhidden'},
  },
  {
    args: {
      is_keeping_colors: true,
      text: 'a\u001b[2Jb\u001b[1;1Hc\u001b]0;title\u0007d',
    },
    description: 'Screen clearing, cursor moves and titles are removed',
    expected: {printable: 'a[2Jb[1;1Hc]0;titled'},
  },
  {
    args: {text: 'Pay 5 to\rPay 1 to\u0008\u007f\u009b2J'},
    description: 'Carriage returns and other control characters are removed',
    expected: {printable: 'Pay 5 toPay 1 to2J'},
  },
  {
    args: {text: 'abc‮def⁦ghi'},
    description: 'Text direction overrides are removed',
    expected: {printable: 'abcdefghi'},
  },
];

tests.forEach(({args, description, expected}) => {
  return test(description, () => {
    const {printable} = printableText(args);

    equal(printable, expected.printable, 'Got expected printable text');

    return;
  });
});
