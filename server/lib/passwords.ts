import { AppError } from './errors.ts';

/** Words that make a long password easy to guess. What remains after removing them must still be substantial. */
const COMMON = [
  'password', 'passwort', 'passcode', 'passw', 'admin', 'administrator', 'root', 'login', 'welcome', 'letmein',
  'qwertyuiop', 'qwerty', 'asdfghjkl', 'asdfgh', 'zxcvbnm', 'zxcvbn', 'iloveyou', 'monkey', 'dragon', 'football',
  'baseball', 'cricket', 'princess', 'sunshine', 'superman', 'batman', 'master', 'shadow', 'trustno', 'whatever',
  'starwars', 'computer', 'internet', 'changeme', 'secret', 'default', 'abcdefghijklmnopqrstuvwxyz', 'abcdefgh', 'abcdef', 'abcd', 'abc',
  'pakistan', 'islamabad', 'lahore', 'karachi', 'rawalpindi', 'bismillah', 'allah', 'muhammad', 'mohammad', 'khan',
  'cheema', 'hostels', 'hostel', 'brand', 'boys', 'flats', 'vip', 'owner', 'manager', 'accountant', 'warden', 'user', 'test',
].sort((a, b) => b.length - a.length);
const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i' };

function isEasy(password: string, username: string) {
  if (new Set(password.toLowerCase()).size < 5) return true;
  const plain = password.toLowerCase(), leet = plain.replace(/[013457@$!]/g, (c) => LEET[c]!);
  const names = username.toLowerCase().length > 2 ? [username.toLowerCase()] : [];
  return [plain, leet].some((text) => {
    let rest = text;
    for (const word of [...names, ...COMMON]) rest = rest.replaceAll(word, ' ');
    return rest !== text && rest.replace(/[^\p{L}]/gu, '').length < 4;
  }) || /^[\d\W_]+$/.test(plain) && /^(\d)\1*$|^(0?123456789|987654321)/.test(plain.replace(/\D/g, ''));
}

export function passwordProblem(password: string, username: string): string | null {
  if (password.length < 12) return 'Use at least 12 characters.';
  if (password.length > 200) return 'Use at most 200 characters.';
  if (isEasy(password, username)) return 'This password is too easy to guess. Try three or four unrelated words.';
  return null;
}
export function requireGoodPassword(password: string, username: string) {
  const problem = passwordProblem(password, username);
  if (problem) throw new AppError(problem, 400, 'weak_password', { password: problem });
}
