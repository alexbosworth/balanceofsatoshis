const printableText = require('./printable_text');

const {entries} = Object;
const {fromEntries} = Object;
const {isArray} = Array;
const isNamed = n => !!n && typeof n.name === 'string';
const isText = n => typeof n === 'string';
const shown = ['description', 'name', 'short'];
const textOf = text => printableText({text}).printable;

/** Remove terminal control characters and colors from what a question shows

  {
    question: {
      [choices]: [<Choice Object or String>]
      [default]: <Default Answer Value>
      [message]: <Question Message String>
      [validate]: <Validate Answer Function>
    }
  }

  @returns
  {
    question: <Printable Question Object>
  }
*/
module.exports = ({question}) => {
  const printable = {...question};

  if (isText(question.message)) {
    printable.message = textOf(question.message);
  }

  // What validation says about an answer is shown
  if (!!question.validate) {
    printable.validate = async (...answer) => {
      const validity = await question.validate(...answer);

      return isText(validity) ? textOf(validity) : validity;
    };
  }

  // Exit early when there are no choices, a default answer is shown as text
  if (!isArray(question.choices)) {
    const answer = question.default;

    return {
      question: {
        ...printable,
        default: isText(answer) ? textOf(answer) : answer,
      },
    };
  }

  printable.choices = question.choices.map(choice => {
    // A text choice is its own value, so the value is kept as it was
    if (isText(choice) && textOf(choice) !== choice) {
      return {name: textOf(choice), value: choice};
    }

    // Exit early when the choice has no details that are shown
    if (!isNamed(choice)) {
      return choice;
    }

    const details = entries(choice).map(([key, value]) => {
      const isShown = shown.includes(key) && isText(value);

      return [key, isShown ? textOf(value) : value];
    });

    // A choice with no value has its name as its value
    const value = choice.value === undefined ? choice.name : choice.value;

    return {...fromEntries(details), value};
  });

  return {question: printable};
};
