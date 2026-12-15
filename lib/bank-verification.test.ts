import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import type { VerificationRecord } from "./bank-verification";

const load = createRequire(import.meta.url);
const { bankMatchBadgeStatus, viewMatchStatus, viewRiskReasons } =
  load("./bank-verification.ts") as typeof import("./bank-verification");

const deposit: VerificationRecord = {
  kind: "deposit", id: "deposit", userId: "user", userName: "Test", userUsername: null,
  status: "PENDING", amount: 500, reference: "012345", paymentAccountId: "account",
  submittedAt: "2026-12-14T04:10:00Z", approvedAt: null, declaredTransferAt: null,
  bankAmount: 500, bankCode: "012345", bankAt: "2026-12-14T04:09:00Z",
  bankCheckedAt: "2026-12-14T04:10:01Z", bankTransactionId: "transaction",
  bankCounterparty: "Sender", bankDeviceSerial: null, hasBankScreenshot: true,
  matchStatus: "PENDING_REVIEW", riskLevel: "LOW", riskReasons: ["COUNTERPARTY_MISMATCH"],
};

test("only the badge changes for a linked deposit with a different sender name", () => {
  for (const status of ["PENDING", "APPROVED"] as const) {
    const row = { ...deposit, status };
    assert.equal(bankMatchBadgeStatus(row), "MATCHED");
    assert.equal(viewMatchStatus(row), "PENDING_REVIEW");
    assert.deepEqual(viewRiskReasons(row), ["COUNTERPARTY_MISMATCH"]);
  }
});

test("incomplete or conflicting evidence still requires review", () => {
  const cases: Partial<VerificationRecord>[] = [
    { bankTransactionId: null }, { bankCheckedAt: null },
    { bankAmount: 501 }, { bankCode: "112345" }, { reference: null },
    { riskReasons: ["COUNTERPARTY_MISMATCH", "NO_SCREENSHOT"] },
    { riskReasons: ["DUPLICATE_REFERENCE"] }, { kind: "withdrawal" },
  ];
  for (const patch of cases) {
    assert.equal(bankMatchBadgeStatus({ ...deposit, ...patch }, Date.parse(deposit.submittedAt)), "PENDING_REVIEW");
  }
});

test("a staff flag and an overdue missing transaction retain their own badges", () => {
  assert.equal(bankMatchBadgeStatus({ ...deposit, matchStatus: "SUSPICIOUS" }), "SUSPICIOUS");
  assert.equal(bankMatchBadgeStatus(
    { ...deposit, bankCheckedAt: null, bankTransactionId: null, matchStatus: "UNVERIFIED" },
    Date.parse("2026-12-16T04:10:00Z"),
  ), "NO_BANK_TRANSACTION");
});
