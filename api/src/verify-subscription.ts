import { pool, query } from "./db.js";
import { SubscriptionError, activateOrganization } from "./subscriptions.js";

async function main() {
  const identifier = process.argv[2];

  if (!identifier) {
    console.error("Usage: tsx src/verify-subscription.ts <admin-email-or-organization-id>");
    process.exit(1);
  }

  const isUuid = /^[0-9a-f-]{36}$/i.test(identifier);

  const orgId = isUuid
    ? identifier
    : (
        await query<{ organization_id: string }>("select organization_id from users where email = $1", [identifier])
      )[0]?.organization_id;

  if (!orgId) {
    console.error(`No organization found for "${identifier}"`);
    await pool.end();
    process.exit(1);
  }

  try {
    const org = await activateOrganization(orgId, { months: 1, note: "Activated from the command line" });
    console.log(
      `Subscription activated for "${org.name}" (${orgId}); paid through ${org.current_period_end.toISOString()}`
    );
  } catch (err) {
    if (!(err instanceof SubscriptionError)) throw err;
    console.error(`${err.message}: ${orgId}`);
    process.exitCode = 1;
  }
  await pool.end();
}

main();
