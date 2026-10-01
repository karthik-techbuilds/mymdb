// Reset someone's PIN (there's no email, so this is the "forgot PIN" path).
//   node --env-file=.env.local scripts/reset-pin.mjs <username> <new 6-digit PIN>
// Uses the secret key, so run it only on your own machine.
const [username, pin] = process.argv.slice(2);
if (!/^[a-z0-9_.]{3,20}$/.test(username ?? "") || !/^\d{6}$/.test(pin ?? "")) {
  console.error("usage: node --env-file=.env.local scripts/reset-pin.mjs <username> <6-digit PIN>");
  process.exit(1);
}
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY;
const headers = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
const email = `${username}@users.reelpick.app`;

// Find the user by their placeholder email (fine for a friends-sized user list).
let user;
for (let page = 1; !user; page++) {
  const res = await fetch(`${url}/auth/v1/admin/users?page=${page}&per_page=200`, { headers }).then((r) => r.json());
  if (!res.users?.length) break;
  user = res.users.find((u) => u.email === email);
}
if (!user) {
  console.error(`No user @${username}`);
  process.exit(1);
}
const res = await fetch(`${url}/auth/v1/admin/users/${user.id}`, {
  method: "PUT",
  headers,
  body: JSON.stringify({ password: pin }),
});
console.log(res.ok ? `PIN for @${username} reset. Tell them the new PIN privately.` : `Failed: ${await res.text()}`);
