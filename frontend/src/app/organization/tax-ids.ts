// Without the spaces, dots, dashes and slashes it is printed with, as the server writes it.
export function taxIdWritten(text: string): string {
  return text.replace(/[\s.\-/]/g, '');
}

// A German organization's VAT id: DE and nine digits, the last a check digit (ISO 7064, MOD 11,10),
// as the analysis checks one on an invoice. None is fine too.
export function germanVatId(text: string): boolean {
  const id = taxIdWritten(text).toUpperCase();
  if (!id) {
    return true;
  }
  if (!/^DE\d{9}$/.test(id)) {
    return false;
  }
  let product = 10;
  for (let position = 2; position < 10; position++) {
    const sum = (Number(id[position]) + product) % 10;
    product = ((sum === 0 ? 10 : sum) * 2) % 11;
  }
  return (11 - product) % 10 === Number(id[10]);
}

// The digits of a German tax number: 10 or 11 as the states' tax offices print it, 13 in the
// federal notation. None is fine too.
export function germanTaxNumber(text: string): boolean {
  const digits = taxIdWritten(text);
  return !digits || /^(\d{10,11}|\d{13})$/.test(digits);
}
