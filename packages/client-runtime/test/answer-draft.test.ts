import { test } from "node:test";
import assert from "node:assert/strict";
import { answersFrom, chooseOption, emptyDraft, sendsOnClick, writeReply } from "../src/answer-draft.ts";

const shares = { question: "Which share count?", options: [{ label: "Basic" }, { label: "Diluted" }], multiSelect: false };
const period = { question: "Which period?", options: [{ label: "FY2024" }, { label: "FY2025" }], multiSelect: false };
const peers = { question: "Which peers?", options: [{ label: "OTP" }, { label: "PKO" }, { label: "MBK" }], multiSelect: true };

test("one single-choice question is answered with one click", () => {
  assert.equal(sendsOnClick([shares]), true);
  assert.equal(sendsOnClick([shares, period]), false);
  assert.equal(sendsOnClick([peers]), false);
});

test("with several questions, nothing is sent until every one has an answer", () => {
  let draft = chooseOption(emptyDraft, shares, "Diluted");
  assert.equal(answersFrom([shares, period], draft), undefined);
  draft = chooseOption(draft, period, "FY2025");
  assert.deepEqual(answersFrom([shares, period], draft), { "Which share count?": "Diluted", "Which period?": "FY2025" });
});

test("a single-choice question keeps the last option picked", () => {
  const draft = chooseOption(chooseOption(emptyDraft, shares, "Basic"), shares, "Diluted");
  assert.deepEqual(answersFrom([shares], draft), { "Which share count?": "Diluted" });
});

test("a multiple-choice question toggles options and sends them in the harness's order", () => {
  let draft = chooseOption(emptyDraft, peers, "PKO");
  draft = chooseOption(draft, peers, "OTP");
  draft = chooseOption(draft, peers, "MBK");
  draft = chooseOption(draft, peers, "MBK");
  assert.deepEqual(answersFrom([peers], draft), { "Which peers?": "OTP, PKO" });
  // Unpicking every option leaves the question unanswered.
  const none = chooseOption(chooseOption(draft, peers, "OTP"), peers, "PKO");
  assert.equal(answersFrom([peers], none), undefined);
});

test("a written reply answers its own question and wins over picked options", () => {
  let draft = chooseOption(emptyDraft, shares, "Basic");
  draft = writeReply(draft, shares, "  Diluted, but exclude the 2026 convertible  ");
  draft = writeReply(draft, period, "   ");
  assert.equal(answersFrom([shares, period], draft), undefined);
  draft = writeReply(draft, period, "TTM to Q3 2026");
  assert.deepEqual(answersFrom([shares, period], draft), {
    "Which share count?": "Diluted, but exclude the 2026 convertible",
    "Which period?": "TTM to Q3 2026",
  });
});
