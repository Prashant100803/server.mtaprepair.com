// Password rules for staff accounts (admins and technicians): they can see customer
// names, phone numbers and addresses, so require something stronger than customer accounts.
export const STAFF_PASSWORD_MIN = 10;

export function staffPasswordProblem(pw) {
  if (typeof pw !== 'string' || pw.length < STAFF_PASSWORD_MIN) return `Password must be at least ${STAFF_PASSWORD_MIN} characters.`;
  if (Buffer.byteLength(pw, 'utf8') > 72) return 'Password is too long (max 72 bytes).';
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return 'Password must contain at least one letter and one number.';
  if (/^(tech123|admin123|password|12345)/i.test(pw)) return 'That password is too common. Please choose another.';
  return null;
}
