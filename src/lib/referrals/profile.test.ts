import { test } from "node:test";
import assert from "node:assert/strict";
import { findCommonGround, historyFrom, readProfileFields } from "./profile";

const TEXT = "Nadia Okafor\nSoftware Engineer II at Lumen   Labs\nEducation: State U · Robotics Club";
const MINE = { schools: ["State U"], employers: ["Northwind"] };

test("keeps only values that appear in the pasted text", () => {
  const got = readProfileFields({ full_name: "Nadia Okafor", title: "Staff Engineer", company: "Lumen Labs" }, TEXT);
  assert.deepEqual(got, { fullName: "Nadia Okafor", title: "", company: "Lumen Labs" });
  assert.equal(readProfileFields("nope", TEXT), null);
});

test("suggests a shared school before a shared employer", () => {
  assert.deepEqual(findCommonGround(`${TEXT}\nNorthwind`, "", MINE), { relationship: "alumni", hook: "We both went to State U" });
  assert.deepEqual(findCommonGround("Engineer, previously at Northwind.", "", MINE), { relationship: "coworker", hook: "We both worked at Northwind" });
});

test("matches whole words only, and claims nothing without a match", () => {
  assert.deepEqual(findCommonGround("Studied at State University", "Engineer", MINE), { relationship: null, hook: null });
  assert.deepEqual(findCommonGround("Hi", "University Recruiter", MINE), { relationship: "recruiter", hook: null });
});

test("history takes schools from education and employers from work sections", () => {
  const got = historyFrom([
    { organization: "State U", layout_kind: "education", section: "Education" },
    { organization: "Northwind", layout_kind: "entry", section: "Experience" },
    { organization: "Northwind", layout_kind: "entry", section: "Work experience" },
    { organization: "Side Project", layout_kind: "entry", section: "Projects" },
  ]);
  assert.deepEqual(got, { schools: ["State U"], employers: ["Northwind"] });
});
