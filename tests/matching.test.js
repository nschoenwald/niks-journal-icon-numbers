import "./foundry-stub.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { matchLabel } from "../scripts/matching.js";

const ALL = {
  reg_alpha_num: true, reg_num_alpha: true, reg_num: true, reg_alpha_space: true, reg_alpha_dot: true,
  reg_num_dot: true, reg_custom: ""
};

for ( const [label, expected] of Object.entries({
  "23G Crypt": "23G", "A24 Hall": "A24", "123 Gate": "123", "1st Floor": "1", "12345 Gate": null, "Ü3 Keller": "Ü3",
  "U\u03083 Keller": "Ü3", "Q Tower": "Q", "Z. Bridge": "Z", "123. Well": "123", Tavern: null, "": null
}) ) {
  test(`"${label}" gives ${expected}`, () => assert.equal(matchLabel(label, ALL), expected));
}

test("a custom pattern uses its last group", () => {
  assert.equal(matchLabel("Room 7b", {reg_custom: "^Room (\\d+)(\\w)?"}), "b");
  assert.equal(matchLabel("Room 7", {reg_custom: "^Room (\\d+)(\\w)?"}), "7");
});

test("an invalid custom pattern is ignored", t => {
  t.mock.method(console, "warn", () => {});
  assert.equal(matchLabel("12 Tavern", {...ALL, reg_custom: "("}), "12");
});
