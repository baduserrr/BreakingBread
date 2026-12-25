// prints a hash for ADMIN_PASSWORD_HASH; the typed password is hidden
const crypto = require("crypto");
const rl = require("readline").createInterface({ input: process.stdin, output: process.stdout, terminal: true });
rl.question("Password (10+ characters): ", (pw) => {
  rl.close();
  if (pw.length < 10) { console.error("\nToo short"); process.exit(1); }
  const salt = crypto.randomBytes(16).toString("hex");
  console.log("\n" + salt + ":" + crypto.scryptSync(pw, salt, 64).toString("hex"));
});
rl._writeToOutput = (t) => { if (t.startsWith("Password")) process.stdout.write(t); };
