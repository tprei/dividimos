/** Said when somebody without an account is tapped as who paid: money can only be owed to an account. */
export function guestCannotPay(name: string): string {
  return `${name} ainda não tem cadastro`;
}
