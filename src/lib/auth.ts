// Sign-in is username + 6-digit PIN. Supabase Auth only knows email + password,
// so the username maps to a placeholder address that never receives mail
// ("Confirm email" must stay OFF in Supabase) and the PIN is the password,
// which Supabase stores as a bcrypt hash.
export const USERNAME_RE = /^[a-z0-9_.]{3,20}$/;
export const PIN_RE = /^\d{6}$/;
const DOMAIN = "users.reelpick.app";

export const normalizeUsername = (raw: string) => raw.trim().toLowerCase().replace(/^@/, "");
export const usernameToEmail = (username: string) => `${normalizeUsername(username)}@${DOMAIN}`;
export const emailToUsername = (email: string | null | undefined) =>
  email?.endsWith(`@${DOMAIN}`) ? email.slice(0, -DOMAIN.length - 1) : null;
