const {deepEqual} = require('node:assert').strict;
const test = require('node:test');

const printableQuestion = require('./../../commands/printable_question');

const separator = {separator: '---', type: 'separator'};

const tests = [
  {
    args: {question: {message: 'Pay?', name: 'ok', type: 'input'}},
    description: 'A regular question is not changed',
    expected: {
      question: {
        default: undefined,
        message: 'Pay?',
        name: 'ok',
        type: 'input',
      },
    },
  },
  {
    args: {
      question: {
        default: 'ali\u001b[1mas',
        message: 'Pay 5 to a\rPay 1 to \u001b[8mb?',
        name: 'ok',
      },
    },
    description: 'Control characters are removed from the message and default',
    expected: {
      question: {
        default: 'ali[1mas',
        message: 'Pay 5 to aPay 1 to [8mb?',
        name: 'ok',
      },
    },
  },
  {
    args: {question: {default: 5, message: 'Amount?', type: 'number'}},
    description: 'A default answer that is not text is not changed',
    expected: {question: {default: 5, message: 'Amount?', type: 'number'}},
  },
  {
    args: {
      question: {
        choices: [
          'regular',
          'te\u001b[2Jxt',
          separator,
          {name: 'named', value: 1},
          {description: 'de\rtails', name: 'na\rmed', short: 's\rh', value: 2},
          {name: 'no\u0007value'},
        ],
        default: 'te\u001b[2Jxt',
        message: 'Which?',
      },
    },
    description: 'Control characters are removed from what choices show',
    expected: {
      question: {
        choices: [
          'regular',
          {name: 'te[2Jxt', value: 'te\u001b[2Jxt'},
          separator,
          {name: 'named', value: 1},
          {description: 'details', name: 'named', short: 'sh', value: 2},
          {name: 'novalue', value: 'no\u0007value'},
        ],
        default: 'te\u001b[2Jxt',
        message: 'Which?',
      },
    },
  },
];

tests.forEach(({args, description, expected}) => {
  return test(description, () => {
    const {question} = printableQuestion(args);

    deepEqual(question, expected.question, 'Got expected printable question');

    return;
  });
});

const validations = [
  {
    args: {validity: 'Too much for ali\u001b[2Jas\r'},
    description: 'Control characters are removed from a validation message',
    expected: {validity: 'Too much for ali[2Jas'},
  },
  {
    args: {validity: true},
    description: 'An answer that is valid is still valid',
    expected: {validity: true},
  },
  {
    args: {validity: false},
    description: 'An answer that is not valid is still not valid',
    expected: {validity: false},
  },
];

validations.forEach(({args, description, expected}) => {
  return test(description, async () => {
    const {question} = printableQuestion({
      question: {message: 'Amount?', validate: answer => args.validity},
    });

    const validity = await question.validate('answer');

    deepEqual(validity, expected.validity, 'Got expected validity');

    return;
  });
});
