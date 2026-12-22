-- Legacy one-off owner seed retired: do not use hardcoded IDs or password hashes.
-- Provision or reset the administrator through an authorized, environment-specific
-- procedure against the current schema; use a unique password and fresh salt.
-- This file intentionally fails rather than write a default credential.
DO $$
BEGIN
  RAISE EXCEPTION 'Legacy owner seed is disabled; use the authorized administrator provisioning or reset procedure.';
END;
$;
