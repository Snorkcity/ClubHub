import assert from "node:assert/strict";
import { test } from "node:test";
import { selectLineupTeam } from "../src/lib/lineup-team";

const first = { teamId: 9 };
const second = { teamId: 12 };

test("opens the selected coaching team without a second chooser", () => {
  assert.equal(selectLineupTeam([first, second], 12), second);
  assert.equal(selectLineupTeam([first], 9), first);
});

test("opens a sole coaching team automatically from the club-wide view", () => {
  assert.equal(selectLineupTeam([first], null), first);
});

test("requires a choice only when the club-wide view has multiple coaching teams", () => {
  assert.equal(selectLineupTeam([first, second], null), undefined);
});

test("never silently substitutes another team for the selected team", () => {
  assert.equal(selectLineupTeam([first], 12), undefined);
  assert.equal(selectLineupTeam([first, second], 99), undefined);
  assert.equal(selectLineupTeam([], null), undefined);
});
