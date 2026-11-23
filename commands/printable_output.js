const printableText = require('./printable_text');

const {entries} = Object;
const {fromEntries} = Object;
const {isArray} = Array;
const isError = n => n instanceof Error;
const isPlain = n => !!n && typeof n === 'object' && n.constructor === Object;
const isText = n => typeof n === 'string';

/** Remove terminal control characters from the text within an output value

  {
    [is_keeping_colors]: <Keep Color Codes Used In Output Bool>
    [output]: <Output Array, Error, Object, String or Other Value>
  }

  @returns
  {
    [printable]: <Printable Output Value>
  }
*/
const printableOutput = args => {
  const textOf = text => {
    return printableText({
      text,
      is_keeping_colors: args.is_keeping_colors,
    }).printable;
  };

  const valueOf = output => {
    return printableOutput({
      output,
      is_keeping_colors: args.is_keeping_colors,
    }).printable;
  };

  // Exit early when the output is text
  if (isText(args.output)) {
    return {printable: textOf(args.output)};
  }

  // Exit early when the output is a list of values
  if (isArray(args.output)) {
    return {printable: args.output.map(valueOf)};
  }

  // Exit early when the output is an error, its message and stack are text
  if (isError(args.output)) {
    const error = new Error(textOf(args.output.message));

    // Details of the error, like those of a remote error, are kept
    entries(args.output).forEach(([key, value]) => {
      return error[textOf(key)] = valueOf(value);
    });

    error.stack = textOf(args.output.stack || String());

    return {printable: error};
  }

  // Exit early when there is no text within the output
  if (!isPlain(args.output)) {
    return {printable: args.output};
  }

  const attributes = entries(args.output).map(([key, value]) => {
    return [textOf(key), valueOf(value)];
  });

  return {printable: fromEntries(attributes)};
};

module.exports = printableOutput;
