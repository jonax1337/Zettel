export const MIN_PASSWORD_LENGTH = 12;

export type PasswordProblems = { password?: string; repeat?: string };
export type ChangeProblems = { current?: string; password?: string; repeat?: string };

const NO_REPEAT = "Wiederhole das Passwort.";

function tooShort(password: string): string | undefined {
  if (password.length === 0) return `Gib ein Passwort mit mindestens ${MIN_PASSWORD_LENGTH} Zeichen ein.`;
  if (password.length < MIN_PASSWORD_LENGTH) return `Das Passwort hat ${password.length} Zeichen, mindestens ${MIN_PASSWORD_LENGTH} sind nötig.`;
  return undefined;
}

const mismatch = (password: string, repeat: string): string | undefined =>
  repeat === password ? undefined : "Die beiden Passwörter stimmen nicht überein.";

/** What is wrong with a new password and its repetition, per field; an empty object when nothing. */
export function passwordProblems(password: string, repeat: string): PasswordProblems {
  const problems: PasswordProblems = {};
  const short = tooShort(password);
  if (short) problems.password = short;
  if (repeat === "") problems.repeat = NO_REPEAT;
  else if (!short) {
    const different = mismatch(password, repeat);
    if (different) problems.repeat = different;
  }
  return problems;
}

/** The same for changing the password: the current one is needed, and the new one has to differ from it. */
export function changeProblems(current: string, password: string, repeat: string): ChangeProblems {
  const problems: ChangeProblems = {};
  if (current === "") problems.current = "Gib dein aktuelles Passwort ein.";
  const rest = passwordProblems(password, repeat);
  if (rest.password) problems.password = rest.password;
  else if (current !== "" && password === current) problems.password = "Das neue Passwort muss sich vom aktuellen unterscheiden.";
  if (rest.repeat) problems.repeat = rest.repeat;
  return problems;
}

export const hasProblems = (problems: object): boolean => Object.keys(problems).length > 0;
