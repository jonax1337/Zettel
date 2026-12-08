export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 256;

export type PasswordProblems = { password?: string; repeat?: string };
export type ChangeProblems = { current?: string; password?: string; repeat?: string };

const NO_REPEAT = "Wiederhole das Passwort.";

/** The server hashes the NFC form and counts code points (`checkPasswordPolicy`): so does this, or "é" typed two ways would count differently. */
const lengthOf = (password: string): number => [...password.normalize("NFC")].length;

function lengthProblem(password: string): string | undefined {
  if (password.length === 0) return `Gib ein Passwort mit mindestens ${MIN_PASSWORD_LENGTH} Zeichen ein.`;
  if (/\p{Surrogate}/u.test(password.normalize("NFC"))) return "Das Passwort enthält ungültige Zeichen.";
  const length = lengthOf(password);
  if (length < MIN_PASSWORD_LENGTH) return `Das Passwort hat ${length} Zeichen, mindestens ${MIN_PASSWORD_LENGTH} sind nötig.`;
  if (length > MAX_PASSWORD_LENGTH) return `Das Passwort hat ${length} Zeichen, höchstens ${MAX_PASSWORD_LENGTH} sind erlaubt.`;
  return undefined;
}

const mismatch = (password: string, repeat: string): string | undefined =>
  repeat === password ? undefined : "Die beiden Passwörter stimmen nicht überein.";

/** What is wrong with a new password and its repetition, per field; an empty object when nothing. */
export function passwordProblems(password: string, repeat: string): PasswordProblems {
  const problems: PasswordProblems = {};
  const short = lengthProblem(password);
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
