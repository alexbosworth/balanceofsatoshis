const controls = /[\u0000-\u0008\u000b-\u001a\u001c-\u001f\u007f-\u009f‪-‮⁦-⁩]/g;
const escapes = /\u001b/g;
const notColors = /\u001b(?!\[(?:[123]|2[23]|3[2-69]|9[0-2])m)/g;

/** Remove terminal control characters from text

  {
    [is_keeping_colors]: <Keep Color Codes Used In Output Bool>
    text: <Text String>
  }

  @returns
  {
    printable: <Printable Text String>
  }
*/
module.exports = args => {
  const unprintable = !!args.is_keeping_colors ? notColors : escapes;

  const printable = args.text
    .replace(controls, String())
    .replace(unprintable, String());

  return {printable};
};
