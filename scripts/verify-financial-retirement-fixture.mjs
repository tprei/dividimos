const GUARD_ORDER = [
  "public.expenses",
  "public.expense_versions",
  "public.settlements",
  "public.guests",
  "public.group_balances",
  "guest_credentials.claim_tokens",
  "public.assignment_rooms.expense_id",
  "public.group_events.expense_id",
  "public.group_events.settlement_id",
  "public.users.pix_key_encrypted",
];

const PROTECTED_OBJECTS_INTACT = `SELECT to_regclass('guest_credentials.claim_tokens') IS NOT NULL
    AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'expenses_current_version_fk')
    AND EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.users'::regclass
                  AND attname = 'pix_key_encrypted' AND NOT attisdropped) AS intact`;

async function actAs(database, userId) {
  await database.query("SELECT set_config('request.jwt.claims', $1, true)", [
    JSON.stringify({ sub: userId, role: "authenticated" }),
  ]);
}

async function clearBill(database, userId, participants) {
  await actAs(database, userId);
  const { rows: [group] } = await database.query(
    "SELECT public.create_group(p_name => 'Guarda', p_member_ids => '{}'::uuid[]) ->> 'groupId' AS id",
  );
  await database.query(
    `SELECT public.create_expense(p_client_id => gen_random_uuid(), p_group_id => $1, p_occurred_on => '2026-11-27',
       p_title => 'Conta antiga', p_merchant_name => NULL, p_expense_type => 'single_amount', p_total_cents => 1000,
       p_service_fee_bps => 0, p_fixed_fee_cents => 0, p_payload => $2::jsonb, p_chave_acesso => NULL)`,
    [group.id, JSON.stringify({
      items: [], participants, shares: participants.length === 1 ? [1000] : [500, 500],
      payers: [{ participantIndex: 0, amountCents: 1000 }], itemAssignments: null,
    })],
  );
}

async function setPixKey(database, userId, pixCiphertext) {
  await database.query("UPDATE public.users SET pix_key_encrypted = $1 WHERE id = $2", [pixCiphertext, userId]);
}

const SCENARIOS = [
  {
    name: "one clear bill",
    seed: (database, actorId) => clearBill(database, actorId, [{ kind: "user", userId: actorId }]),
    detail: "public.expenses, public.expense_versions, public.group_events.expense_id",
  },
  {
    name: "one clear guest claim token",
    seed: async (database, actorId) => {
      await clearBill(database, actorId, [
        { kind: "user", userId: actorId },
        { kind: "guest", displayName: "Convidada guarda" },
      ]);
      const { rows: [guest] } = await database.query(
        "SELECT id FROM public.guests WHERE display_name = 'Convidada guarda'",
      );
      await database.query("SELECT public.create_guest_claim_token(p_guest_id => $1)", [guest.id]);
    },
    names: ["public.guests", "guest_credentials.claim_tokens"],
  },
  {
    name: "one old server-encrypted Pix key",
    seed: (database, actorId, sql) => setPixKey(database, actorId, sql.pixCiphertext),
    detail: "public.users.pix_key_encrypted",
  },
  {
    name: "one room pointer without an encrypted match",
    seed: async (database, actorId) => {
      await clearBill(database, actorId, [{ kind: "user", userId: actorId }]);
      const { rows: [expense] } = await database.query("SELECT id FROM public.expenses");
      await database.query(
        `INSERT INTO public.assignment_rooms (id, host_user_id, group_target, header, expense_id)
         VALUES (gen_random_uuid(), $1, '{}'::jsonb, '{}'::jsonb, $2)`,
        [actorId, expense.id],
      );
    },
    detail: "public.expenses, public.expense_versions, public.assignment_rooms.expense_id, public.group_events.expense_id",
  },
  {
    name: "every present object in guard order",
    seed: async (database, actorId, sql) => {
      await clearBill(database, actorId, [{ kind: "user", userId: actorId }]);
      await setPixKey(database, actorId, sql.pixCiphertext);
    },
    detail: "public.expenses, public.expense_versions, public.group_events.expense_id, public.users.pix_key_encrypted",
  },
];

function assertRefusal(scenario, error) {
  if (error?.code !== "P0001" || error.message !== "financial_rows_present") {
    throw new Error(`${scenario.name}: the retirement guard did not refuse with financial_rows_present`);
  }
  if (scenario.detail !== undefined) {
    if (error.detail !== scenario.detail) {
      throw new Error(`${scenario.name}: the retirement guard named "${error.detail}"`);
    }
    return;
  }
  const names = error.detail.split(", ");
  const positions = names.map((name) => GUARD_ORDER.indexOf(name));
  const ordered = positions.every((position, index) => position >= 0 && (index === 0 || position > positions[index - 1]));
  if (!ordered || !scenario.names.every((name) => names.includes(name))) {
    throw new Error(`${scenario.name}: the retirement guard named "${error.detail}"`);
  }
}

async function runScenario(database, scenario, actorId, sql) {
  await database.query("BEGIN");
  try {
    await database.query("SET LOCAL lock_timeout = '5s'");
    await scenario.seed(database, actorId, sql);
    await database.query(sql.locks);
    await database.query("SAVEPOINT before_probe");
    let refusal;
    try {
      await database.query("SELECT public.assert_financial_retirement_empty()");
    } catch (error) {
      refusal = error;
    }
    assertRefusal(scenario, refusal);
    await database.query("ROLLBACK TO SAVEPOINT before_probe");
    const { rows: [probe] } = await database.query(PROTECTED_OBJECTS_INTACT);
    if (!probe.intact) {
      throw new Error(`${scenario.name}: a refused retirement changed a protected object`);
    }
  } finally {
    await database.query("ROLLBACK");
  }
}

/**
 * Proves the installed retirement guard refuses each clear finance shape on a
 * populated base and names exactly the objects it finds. Each scenario rolls back.
 *
 * @param {import("pg").Client} database
 * @param {string} actorId the fixture's user:alice identity, which owns the seeded clear finance
 * @param {{ locks: string, body: string, pixCiphertext: string }} sql retirement lock, guard body, and Pix fixture ciphertext
 * @returns {Promise<void>}
 */
export async function assertRetirementRefusals(database, actorId, sql) {
  if (typeof actorId !== "string" || actorId === "") {
    throw new Error("the retirement refusal fixture needs the user:alice identity");
  }
  const { rows: [guard] } = await database.query(
    "SELECT prosrc FROM pg_proc WHERE oid = 'public.assert_financial_retirement_empty()'::regprocedure",
  );
  if (guard.prosrc !== sql.body) {
    throw new Error("the installed retirement guard differs from the reviewed body");
  }
  for (const scenario of SCENARIOS) {
    await runScenario(database, scenario, actorId, sql);
  }
}
