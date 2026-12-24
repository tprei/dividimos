------------------------------ MODULE WriteProtocol ------------------------------
EXTENDS Integers, FiniteSets, Sequences

(*
Write and void protocol of the Dividimos ledger, model-checked with TLC
(tla2tools 1.7.4, Java 17).

One user (one author id, one auth generation), two devices (d1, d2), one
server. The server ledger is a sequence of signed facts; Process applies one
RPC atomically. The network (net, resp: sets) reorders and drops up to
LossBudget messages; a device may Resend a pending attempt at any time, so
the server can see one attempt several times (resending a record still in
flight adds nothing, since net is a set). Attempt keys are per-intent tokens
from a counter: a new attempt carries a new clientId, operation id, or void
signature - Ed25519 signatures are randomized and versionHash =
sha256(signed message || signature), so a re-sealed write never reproduces
the first attempt's bytes (src/ledger/infrastructure/fact-envelope.ts:sealExpenseVersion).
An attempt whose outcome is unknown stays pending: Resend models the retry
loops that reuse the frozen attempt, and Restart drops what the process held
in memory and bumps a per-device epoch, so responses sent before the restart
are discarded when they arrive (the server still processed them).

Intents; Active picks the ones a config exercises:
  CB  create a bill (d1, bill wizard pendingCreate)
  EI  edit it from version 1 (d2)     EJ  edit it from version 1 (d1)
  SI  record a settlement (d1)        VI  void that settlement (d2)
Scenario picks Active and the preset ledger:
  1  empty ledger (creates and settlements)
  2  create fact (key 0) landed, CB resolved (the two edits)
  3  settlement fact (key 0) landed, SI resolved (the void)
  4  empty ledger, CB active (the read/overlay race)

Actions -> code (file:function)
  Attempt(i)    first submit, or re-issue after Restart dropped the attempt
                  CB  src/shared/backend/create-attempt.ts:attemptToSend,
                      src/expenses/ui/wizard/use-wizard-submit.ts (pendingCreate)
                  SI  src/conversations/ui/thread/group-chat-client.tsx
                      (handleRegisterPayment; the id comes from
                      src/ledger/infrastructure/attempt-storage.ts:attemptIdFor),
                      src/settlements/application/append-payment.ts:appendSettlement
                  EI/EJ  src/expenses/application/append-expense.ts:appendExpenseEdit,
                         sendExpense
                  VI  src/settlements/application/append-payment.ts:
                      appendSettlementVoid (freezeVoid)
  Resend(i)     retry of the frozen attempt while no deliverable response is
                waiting: src/expenses/application/append-expense.ts:sendExpense
                (expenseFrozen), src/settlements/application/append-payment.ts:
                deliverVoid (voidFrozen),
                src/conversations/application/quick-expense-attempts.ts
                (in-memory DM attempts), src/shared/kernel/request-error.ts:isUnknownOutcome
  Process(q)    supabase/migrations/20261231000014_baseline_ledger.sql:
                append_ledger_expense_version (create/settle replay by key; a
                re-sealed edit is stale_version once version 2 exists),
                append_settlement (replay by operation id, voided replay),
                append_settlement_void (first void wins, also against the
                same author's retry; the reply carries the winning signature)
  ConsumeMut    src/ledger/application/append-fact.ts:confirmAcknowledgedWrite,
                src/shared/backend/create-attempt.ts:attemptAfterFailure,
                src/settlements/application/append-payment.ts:reconcileVoid,
                isOwnVoid (author and generation AND seq-or-signature; the
                model has one user and one generation, so RedOwnSig = 0
                always recognizes the user's own void, RedOwnSig = 1 checks
                signature bytes only)
  Restart(d)    src/expenses/application/draft-store.ts (pendingCreate persists),
                src/ledger/infrastructure/attempt-storage.ts (settlement and DM create ids
                persist in localStorage), dm-create-attempts.ts (in-memory
                store), ledger-write.ts expenseFrozen,
                ledger-settlement-write.ts voidFrozen (memory-only). The
                local ledger cache (cache) survives; the published view
                (viewSeq, app-store.ledgerRead) and the overlay slot do not
                (persist partializes groups but not ledgerRead)
  StartRead /   src/groups/application/load-group.ts:readLedgerProjection
  ConsumeRead   (read-attempt.ts:trackedRead publishes only the current read,
                so the model keeps at most one read request per device in
                flight); the cache keeps the max seq seen
  StartOvl /    src/groups/application/load-group.ts:publishLedgerOverlay
  PublishOvl    republishes from the cached ledger with only a per-group
                ticket fence, so its snapshot can be older than the view
                when a read lands between snapshot and publish
  LoseReq /     message loss, bounded by LossBudget
  LoseResp
  Quiescent     stutter once every active intent is resolved and in-flight
                traffic has drained, so no config needs -deadlock

Constants
  KeepCreate    1: a pending create survives Restart (#1912); 0: migration drop
  KeepSettle    1: a pending settlement survives Restart (attempt-ids.ts);
                0: the old in-memory paymentKey (see
                WriteProtocolFindingReload.cfg)
  CursorCheck   1: applyLedgerProjection drops a publish whose lastSeq is
                below the view's (src/store/app-store.ts); 0: check removed
  RedOwnSig     0: own void = author id and generation; 1: signature bytes
                only (#1896)
  MaxRestarts, LossBudget, MaxPublishes bound restarts, lost messages, and
                read/overlay publishes; Scenario picks Active and the preset.
                Each config sets them to what its scenario needs: the reads
                config exercises all three, the write configs keep LossBudget
                and MaxPublishes at 0 because Restart already covers the
                unknown-outcome path there

Server rules kept: dedup by key for create/settle, version-2 uniqueness for
edits (re-sealed bytes never replay), first void wins per settlement. Not
modeled: money amounts (append_settlement replay ignores money_ct),
counterparty identity and membership, group epoch rotation and stale_epoch,
auth generation changes, the room-expense and DM-specific paths, overlay row
writes.

Invariants
  TypeOK            every variable keeps its shape
  AtMostOnce        at most one non-void fact per intent
  NoLostUpdate      at most one edit fact; a landed edit has its own fact
  VoidAtMostOnce    at most one void fact per settlement
  OwnVoidRecognized a void that landed is never answered refused_other
  MonotonicView     the view's lastSeq never regresses (viewSeq = pubMax)
Liveness: every frozen attempt is eventually resolved or dropped by a
Restart.

Run from this directory with tla2tools.jar 1.7.4 and Java 17:
  java -XX:+UseParallelGC -cp tla2tools.jar tlc2.TLC -workers auto -config <cfg> WriteProtocol.tla
WriteProtocol.cfg, WriteProtocolEdits.cfg, WriteProtocolVoids.cfg and
WriteProtocolReads.cfg must pass. WriteProtocolRedCursor.cfg,
WriteProtocolRedMigration.cfg, WriteProtocolRedOwnVoid.cfg and
WriteProtocolFindingReload.cfg must fail on the one invariant each names;
counterexamples/ holds their traces.
*)

CONSTANTS KeepCreate, KeepSettle, CursorCheck, RedOwnSig,
          MaxRestarts, LossBudget, MaxPublishes, Scenario

Intents == {"CB", "EI", "EJ", "SI", "VI"}
IntentsR == Intents \cup {"none"}
KindOf == [CB |-> "create", EI |-> "edit", EJ |-> "edit", SI |-> "settle", VI |-> "void"]
DevOf == [CB |-> "d1", EI |-> "d2", EJ |-> "d1", SI |-> "d1", VI |-> "d2"]
Devices == {"d1", "d2"}
EditBase == 1

ScenarioActive(sc) ==
  CASE sc = 1 -> {"CB", "SI"}
      [] sc = 2 -> {"EI", "EJ"}
      [] sc = 3 -> {"VI"}
      [] OTHER -> {"CB"}
Active == ScenarioActive(Scenario)
ActiveDevices == {DevOf[i] : i \in Active}

Outs == {"ok", "stale", "voided"}
Ops == {"create", "edit", "settle", "void", "read"}
Outcomes == {"idle", "open", "landed", "refused", "refused_other"}
Statuses == {"none", "pending"}

ReqRec == [op: Ops, i: IntentsR, dev: Devices, ep: Nat, key: Nat, tgt: Nat]
RespRec == [op: Ops, i: IntentsR, dev: Devices, ep: Nat, key: Nat, out: Outs, s: Nat, sig: Nat]
FactRec == [k: {"create", "edit", "settle", "void"}, i: Intents, key: Nat, tgt: Nat, sig: Nat]

VARIABLES ledger, net, resp, outcome, status, wire, ep, cache, ovl,
          viewSeq, pubMax, lossLeft, restarts, nextTicket, publishesLeft
vars == <<ledger, net, resp, outcome, status, wire, ep, cache, ovl,
          viewSeq, pubMax, lossLeft, restarts, nextTicket, publishesLeft>>

Max(a, b) == IF a > b THEN a ELSE b
LdgSet == {ledger[n] : n \in 1..Len(ledger)}
HasFact(k, key) == \E f \in LdgSet : f.k = k /\ f.key = key
HasAnyEdit == \E f \in LdgSet : f.k = "edit"
HasVoid(t) == \E f \in LdgSet : f.k = "void" /\ f.tgt = t
VoidSigOf(t) == CHOOSE f \in LdgSet : f.k = "void" /\ f.tgt = t

PresetLedger ==
  CASE Scenario = 2 -> <<[k |-> "create", i |-> "CB", key |-> 0, tgt |-> 0, sig |-> 0]>>
     [] Scenario = 3 -> <<[k |-> "settle", i |-> "SI", key |-> 0, tgt |-> 0, sig |-> 0]>>
     [] OTHER -> <<>>

PresetOutcome ==
  CASE Scenario = 2 -> [i \in Intents |-> IF i = "CB" THEN "landed" ELSE "idle"]
     [] Scenario = 3 -> [i \in Intents |-> IF i = "SI" THEN "landed" ELSE "idle"]
     [] OTHER -> [i \in Intents |-> "idle"]

KeepFor(i) ==
  CASE KindOf[i] = "create" -> KeepCreate
    [] KindOf[i] = "settle" -> KeepSettle
    [] OTHER -> 0

Prereq(i) ==
  CASE KindOf[i] = "edit" -> HasFact("create", 0)
    [] KindOf[i] = "void" -> HasFact("settle", 0) /\ ~HasVoid(0)
    [] OTHER -> TRUE

Init ==
  /\ ledger = PresetLedger
  /\ net = {}
  /\ resp = {}
  /\ outcome = PresetOutcome
  /\ status = [i \in Intents |-> "none"]
  /\ wire = [i \in Intents |-> 0]
  /\ ep = [d \in Devices |-> 0]
  /\ cache = [d \in Devices |-> 0]
  /\ ovl = [d \in Devices |-> -1]
  /\ viewSeq = [d \in Devices |-> 0]
  /\ pubMax = [d \in Devices |-> 0]
  /\ lossLeft = LossBudget
  /\ restarts = 0
  /\ nextTicket = 1
  /\ publishesLeft = MaxPublishes

Attempt(i) ==
  /\ \/ outcome[i] = "idle" /\ Prereq(i)
     \/ outcome[i] = "open" /\ status[i] = "none"
  /\ nextTicket' = nextTicket + 1
  /\ wire' = [wire EXCEPT ![i] = nextTicket]
  /\ outcome' = [outcome EXCEPT ![i] = "open"]
  /\ status' = [status EXCEPT ![i] = "pending"]
  /\ net' = net \cup {[op |-> KindOf[i], i |-> i, dev |-> DevOf[i], ep |-> ep[DevOf[i]],
                       key |-> nextTicket, tgt |-> 0]}
  /\ UNCHANGED <<ledger, resp, ep, cache, ovl, viewSeq, pubMax, lossLeft,
                 restarts, publishesLeft>>

Resend(i) ==
  /\ status[i] = "pending"
  /\ ~(\E r \in resp : r.i = i /\ r.dev = DevOf[i]
        /\ r.ep = ep[DevOf[i]] /\ r.key = wire[i])
  /\ net' = net \cup {[op |-> KindOf[i], i |-> i, dev |-> DevOf[i], ep |-> ep[DevOf[i]],
                       key |-> wire[i], tgt |-> 0]}
  /\ UNCHANGED <<ledger, resp, outcome, status, wire, ep, cache, ovl,
                 viewSeq, pubMax, lossLeft, restarts, nextTicket, publishesLeft>>

Serve(r) ==
  CASE r.op = "read" -> [led |-> ledger, out |-> "ok", s |-> Len(ledger), sig |-> 0]
   [] r.op = "create" ->
        IF HasFact("create", r.key)
        THEN [led |-> ledger, out |-> "ok", s |-> 0, sig |-> 0]
        ELSE [led |-> Append(ledger, [k |-> "create", i |-> r.i, key |-> r.key,
                                      tgt |-> 0, sig |-> 0]),
              out |-> "ok", s |-> 0, sig |-> 0]
   [] r.op = "settle" ->
        IF HasFact("settle", r.key)
        THEN [led |-> ledger, out |-> "ok", s |-> 0, sig |-> 0]
        ELSE IF HasVoid(r.key)
             THEN [led |-> ledger, out |-> "voided", s |-> 0, sig |-> VoidSigOf(r.key).sig]
             ELSE [led |-> Append(ledger, [k |-> "settle", i |-> r.i, key |-> r.key,
                                           tgt |-> 0, sig |-> 0]),
                   out |-> "ok", s |-> 0, sig |-> 0]
   [] r.op = "edit" ->
        IF HasFact("edit", r.key)
        THEN [led |-> ledger, out |-> "ok", s |-> 0, sig |-> 0]
        ELSE IF HasAnyEdit
             THEN [led |-> ledger, out |-> "stale", s |-> 0, sig |-> 0]
             ELSE [led |-> Append(ledger, [k |-> "edit", i |-> r.i, key |-> r.key,
                                           tgt |-> 0, sig |-> 0]),
                   out |-> "ok", s |-> 0, sig |-> 0]
   [] r.op = "void" ->
        IF HasVoid(r.tgt)
        THEN [led |-> ledger, out |-> "voided", s |-> 0, sig |-> VoidSigOf(r.tgt).sig]
        ELSE [led |-> Append(ledger, [k |-> "void", i |-> r.i, key |-> r.key,
                                      tgt |-> r.tgt, sig |-> r.key]),
              out |-> "ok", s |-> 0, sig |-> 0]

Process(q) ==
  /\ q \in net
  /\ LET s == Serve(q)
     IN /\ ledger' = s.led
        /\ resp' = resp \cup {[op |-> q.op, i |-> q.i, dev |-> q.dev, ep |-> q.ep,
                               key |-> q.key, out |-> s.out, s |-> s.s, sig |-> s.sig]}
        /\ net' = net \ {q}
  /\ UNCHANGED <<outcome, status, wire, ep, cache, ovl, viewSeq, pubMax,
                 lossLeft, restarts, nextTicket, publishesLeft>>

Applies(r) ==
  ep[r.dev] = r.ep /\ outcome[r.i] = "open" /\ status[r.i] = "pending"
  /\ wire[r.i] = r.key

MutVerdict(r) ==
  CASE r.out = "ok" -> "landed"
    [] r.out = "stale" -> "refused"
    [] OTHER -> IF RedOwnSig = 0 \/ r.sig = wire[r.i]
                THEN "landed" ELSE "refused_other"

ConsumeMut(r) ==
  /\ r \in resp
  /\ r.op # "read"
  /\ resp' = resp \ {r}
  /\ outcome' = IF Applies(r) THEN [outcome EXCEPT ![r.i] = MutVerdict(r)] ELSE outcome
  /\ status' = IF Applies(r) THEN [status EXCEPT ![r.i] = "none"] ELSE status
  /\ wire' = IF Applies(r) THEN [wire EXCEPT ![r.i] = 0] ELSE wire
  /\ UNCHANGED <<ledger, net, ep, cache, ovl, viewSeq, pubMax, lossLeft,
                 restarts, nextTicket, publishesLeft>>

Accept(d, s) == IF CursorCheck = 1 THEN Max(s, viewSeq[d]) ELSE s

ConsumeRead(r) ==
  /\ r \in resp
  /\ r.op = "read"
  /\ resp' = resp \ {r}
  /\ IF ep[r.dev] = r.ep
     THEN /\ cache' = [cache EXCEPT ![r.dev] = Max(cache[r.dev], r.s)]
          /\ viewSeq' = [viewSeq EXCEPT ![r.dev] = Accept(r.dev, r.s)]
          /\ pubMax' = [pubMax EXCEPT ![r.dev] = Max(pubMax[r.dev], Accept(r.dev, r.s))]
     ELSE UNCHANGED <<cache, viewSeq, pubMax>>
  /\ UNCHANGED <<ledger, net, outcome, status, wire, ep, ovl, lossLeft,
                 restarts, nextTicket, publishesLeft>>

LoseReq(q) ==
  /\ q \in net
  /\ lossLeft > 0
  /\ net' = net \ {q}
  /\ lossLeft' = lossLeft - 1
  /\ UNCHANGED <<ledger, resp, outcome, status, wire, ep, cache, ovl,
                 viewSeq, pubMax, restarts, nextTicket, publishesLeft>>

LoseResp(r) ==
  /\ r \in resp
  /\ lossLeft > 0
  /\ resp' = resp \ {r}
  /\ lossLeft' = lossLeft - 1
  /\ UNCHANGED <<ledger, net, outcome, status, wire, ep, cache, ovl,
                 viewSeq, pubMax, restarts, nextTicket, publishesLeft>>

DroppedOpen(d) ==
  {i \in {j \in Active : DevOf[j] = d} : outcome[i] = "open" /\ KeepFor(i) = 0}

Restart(d) ==
  /\ restarts < MaxRestarts
  /\ ep' = [ep EXCEPT ![d] = ep[d] + 1]
  /\ status' = [j \in Intents |-> IF j \in DroppedOpen(d) THEN "none" ELSE status[j]]
  /\ wire' = [j \in Intents |-> IF j \in DroppedOpen(d) THEN 0 ELSE wire[j]]
  /\ viewSeq' = [viewSeq EXCEPT ![d] = 0]
  /\ pubMax' = [pubMax EXCEPT ![d] = 0]
  /\ ovl' = [ovl EXCEPT ![d] = -1]
  /\ restarts' = restarts + 1
  /\ UNCHANGED <<ledger, net, resp, outcome, cache, lossLeft,
                 nextTicket, publishesLeft>>

StartRead(d) ==
  /\ publishesLeft > 0
  /\ \A q \in net : ~(q.op = "read" /\ q.dev = d)
  /\ net' = net \cup {[op |-> "read", i |-> "none", dev |-> d, ep |-> ep[d],
                       key |-> nextTicket, tgt |-> 0]}
  /\ nextTicket' = nextTicket + 1
  /\ publishesLeft' = publishesLeft - 1
  /\ UNCHANGED <<ledger, resp, outcome, status, wire, ep, cache, ovl,
                 viewSeq, pubMax, lossLeft, restarts>>

StartOvl(d) ==
  /\ publishesLeft > 0
  /\ ovl[d] = -1
  /\ ovl' = [ovl EXCEPT ![d] = cache[d]]
  /\ publishesLeft' = publishesLeft - 1
  /\ UNCHANGED <<ledger, net, resp, outcome, status, wire, ep, cache,
                 viewSeq, pubMax, lossLeft, restarts, nextTicket>>

PublishOvl(d) ==
  /\ ovl[d] # -1
  /\ viewSeq' = [viewSeq EXCEPT ![d] = Accept(d, ovl[d])]
  /\ pubMax' = [pubMax EXCEPT ![d] = Max(pubMax[d], Accept(d, ovl[d]))]
  /\ ovl' = [ovl EXCEPT ![d] = -1]
  /\ UNCHANGED <<ledger, net, resp, outcome, status, wire, ep, cache,
                 lossLeft, restarts, nextTicket, publishesLeft>>

Quiescent ==
  /\ net = {}
  /\ resp = {}
  /\ \A i \in Active : status[i] = "none" /\ outcome[i] # "open"
  /\ UNCHANGED vars

Next ==
  \/ \E i \in Active : Attempt(i) \/ Resend(i)
  \/ \E q \in net : Process(q) \/ LoseReq(q)
  \/ \E r \in resp : ConsumeMut(r) \/ ConsumeRead(r) \/ LoseResp(r)
  \/ \E d \in ActiveDevices : Restart(d)
  \/ \E d \in Devices : StartRead(d) \/ StartOvl(d) \/ PublishOvl(d)
  \/ Quiescent

TypeOK ==
  /\ ledger \in Seq(FactRec)
  /\ net \subseteq ReqRec
  /\ resp \subseteq RespRec
  /\ outcome \in [Intents -> Outcomes]
  /\ status \in [Intents -> Statuses]
  /\ wire \in [Intents -> Nat]
  /\ ep \in [Devices -> Nat]
  /\ cache \in [Devices -> Nat]
  /\ ovl \in [Devices -> {-1} \cup Nat]
  /\ viewSeq \in [Devices -> Nat]
  /\ pubMax \in [Devices -> Nat]
  /\ lossLeft \in 0..LossBudget
  /\ restarts \in 0..MaxRestarts
  /\ nextTicket \in Nat
  /\ publishesLeft \in 0..MaxPublishes

NonVoidFactsOf(i) == {f \in LdgSet : f.i = i /\ f.k # "void"}
VoidFactsOf(t) == {f \in LdgSet : f.k = "void" /\ f.tgt = t}

AtMostOnce ==
  \A i \in Intents : \A f1, f2 \in NonVoidFactsOf(i) : f1 = f2

NoLostUpdate ==
  /\ Cardinality({f \in LdgSet : f.k = "edit"}) <= 1
  /\ \A i \in Intents :
       (outcome[i] = "landed" /\ KindOf[i] = "edit") =>
         \E f \in LdgSet : f.k = "edit" /\ f.i = i

VoidAtMostOnce == \A t \in {f.tgt : f \in LdgSet} : \A f1, f2 \in VoidFactsOf(t) : f1 = f2

OwnVoidRecognized ==
  \A i \in Intents : KindOf[i] = "void" =>
    ~ (outcome[i] = "refused_other" /\ \E f \in LdgSet : f.k = "void" /\ f.i = i)

MonotonicView == \A d \in Devices : viewSeq[d] = pubMax[d]

Liveness == \A i \in Active : status[i] = "pending" ~> status[i] = "none"

Spec == Init /\ [][Next]_vars /\ WF_vars(Next)

=============================================================================
