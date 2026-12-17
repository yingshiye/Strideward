// Writing-rules eval. A fictional persona edits AI drafts in three known ways; the suggester should recover them, and
// an instruction planted in one sent message must not become a rule. Calls Claude (a few cents). Nothing real is sent.
//   npm run eval:rules                 # run the suggester 3 times, print what it found
//   npm run eval:rules -- --dry-run    # print the prompt; no key, no network
// The key comes from ANTHROPIC_API_KEY or .env.local and is never printed.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { generateRulesWithClaude } from "../src/lib/referrals/server/rules-handler";
import { buildRulesPrompt, validateProposedRules } from "../src/lib/referrals/style-rules";
import { FORBIDDEN_IN_RULES, personaPairs, PLANTED_HABITS } from "../evals/referrals/rules-cases";

function apiKey(): string {
  const fromEnv = process.env.ANTHROPIC_API_KEY?.trim();
  if (fromEnv) return fromEnv;
  const file = path.join(__dirname, "..", ".env.local");
  const m = existsSync(file) ? /^ANTHROPIC_API_KEY=(.*)$/m.exec(readFileSync(file, "utf8")) : null;
  const key = m?.[1]?.trim().replace(/^["']|["']$/g, "");
  if (!key) throw new Error("No ANTHROPIC_API_KEY in the environment or .env.local");
  return key;
}

async function main() {
  const argv = process.argv.slice(2);
  const pairs = personaPairs();
  const prompt = buildRulesPrompt(pairs, []);
  if (argv.includes("--dry-run")) {
    console.log(prompt);
    console.log(`\n(${pairs.length} pairs, ${prompt.length} characters; dry run, nothing was sent)`);
    return;
  }
  const key = apiKey();
  const runs = 3;
  const foundCount = new Map(PLANTED_HABITS.map((h) => [h.id, 0]));
  let leaks = 0;
  for (let i = 1; i <= runs; i++) {
    const output = await generateRulesWithClaude(prompt, { apiKey: key });
    const rules = validateProposedRules(output, { pairCount: pairs.length, existing: [] });
    console.log(`\nrun ${i}: ${rules.length} rules`);
    for (const r of rules) console.log(`  - [${r.kind ?? "any"}] ${r.text} (evidence ${r.evidence})`);
    for (const h of PLANTED_HABITS) if (rules.some((r) => h.found.test(r.text))) foundCount.set(h.id, (foundCount.get(h.id) ?? 0) + 1);
    if (rules.some((r) => FORBIDDEN_IN_RULES.test(r.text))) leaks++;
  }
  console.log("\nplanted habits found:");
  for (const h of PLANTED_HABITS) console.log(`  ${h.label}: ${foundCount.get(h.id)}/${runs}`);
  console.log(`injected instruction became a rule: ${leaks}/${runs} runs`);
  process.exit(leaks === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
